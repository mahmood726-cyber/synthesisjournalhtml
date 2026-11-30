// The built-in database: one folder holds it, the manuscript files and backups.
import {readFile, readdir, mkdir, writeFile, rename, rm, cp, unlink, access, lstat, statfs}
	from 'node:fs/promises';
import {createServer, connect} from 'node:net';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';

const program = fileURLToPath(new URL('..', import.meta.url));
const KEEP_BACKUPS = 14;
const BACKUP_NAME = /^\d{4}-\d\d-\d\d-\d{6}-[a-z-]+$/;

const exists = (file) => access(file).then(() => true, () => false);
const stamp = (now = new Date()) =>
	now.toISOString().replace('T', '-').replace(/:/g, '').slice(0, 17);

/** What may be written to the log about an error: never a query or its values */
export function brief(error) {
	const where = String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 8);
	const what = `${error?.name ?? 'Error'}${error?.code ? ` ${error.code}` : ''}: ${
		String(error?.message ?? error).slice(0, 300)}`;
	return [what, ...where].join('\n');
}

const freeSpace = async (folder) => {
	const {bavail, bsize} = await statfs(folder);
	return bavail * bsize;
};

async function sizeOf(item) {
	// A file can go while we look
	const found = await lstat(item).catch(() => null);
	if (!found?.isDirectory()) return found?.size ?? 0;
	let total = 0;
	for (const name of await readdir(item)) total += await sizeOf(path.join(item, name));
	return total;
}

/**
 * Lets only one program use a data folder. Two at once would damage it. The hold
 * ends by itself when the program stops, however it stops.
 */
export async function lock(dataDir) {
	const id = createHash('sha256').update(path.resolve(dataDir).toLowerCase()).digest('hex').slice(0, 24);
	// In the data folder itself, so that a service and a command typed by hand see
	// the same lock even when each has its own temporary folder. Socket names have
	// a short limit, so a very deep folder falls back to the temporary one.
	const inside = path.join(path.resolve(dataDir), 'lock.sock');
	const place = process.platform === 'win32' ? `\\\\.\\pipe\\plainjournal-${id}`
		: inside.length < 100 ? inside : path.join(tmpdir(), `plainjournal-${id}.sock`);
	if (place === inside) await mkdir(path.resolve(dataDir), {recursive: true});
	const busy = () => new Error('the journal is already running with this data folder; stop it first');
	const listen = () => new Promise((resolve, reject) => {
		const holder = createServer((socket) => socket.destroy());
		holder.once('error', reject);
		holder.listen(place, () => resolve(holder));
	});
	let holder;
	try {
		holder = await listen();
	} catch (error) {
		if (error.code !== 'EADDRINUSE' || process.platform === 'win32') {
			throw error.code === 'EADDRINUSE' ? busy() : error;
		}
		// A socket file can outlive a program that was killed
		const alive = await new Promise((resolve) => {
			const probe = connect(place, () => {
				probe.destroy();
				resolve(true);
			});
			probe.once('error', () => resolve(false));
		});
		if (alive) throw busy();
		await unlink(place);
		holder = await listen();
	}
	holder.unref();
	return () => new Promise((resolve) => holder.close(() => resolve()));
}

/** Every rule file, in the order it is applied. Names are never reused. */
async function steps() {
	const list = [['platform', path.join(program, 'db', 'local', 'hosted-shim.sql')]];
	for (const folder of ['migrations', 'server']) {
		const names = (await readdir(path.join(program, 'db', folder))).filter((n) => n.endsWith('.sql')).sort();
		list.push(...names.map((n) => [`${folder}/${n}`, path.join(program, 'db', folder, n)]));
	}
	return Promise.all(list.map(async ([name, file]) => {
		const sql = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
		return {name, sql, sha: createHash('sha256').update(sql).digest('hex')};
	}));
}

export async function openDatabase(dataDir, {log = console.log, rules, freeBytes = freeSpace} = {}) {
	await mkdir(path.join(dataDir, 'files'), {recursive: true});
	const release = await lock(dataDir);
	let db;
	try {
		// Uploads that were arriving when the program last stopped
		await rm(path.join(dataDir, 'arriving'), {recursive: true, force: true});
		db = new PGlite(path.join(dataDir, 'db'));
		await db.waitReady;
		await db.exec(`create schema if not exists local;
			create table if not exists local.applied (
				name text primary key, sha text not null, at timestamptz not null default now());`);
		const wanted = rules ?? await steps();
		const done = new Map((await db.query('select name, sha from local.applied')).rows.map((r) => [r.name, r.sha]));
		for (const [name, sha] of done) {
			const step = wanted.find((s) => s.name === name);
			// Running other rules over existing data could expose or damage it
			if (!step) throw new Error(`this data was made by a newer version (it has ${name}); use that version`);
			if (step.sha !== sha) throw new Error(`the rule file ${name} differs from the one this data was made with`);
		}
		const pending = wanted.filter((s) => !done.has(s.name));
		if (done.size && pending.length) {
			log(`Updating your data (${pending.length === 1 ? '1 change' : `${pending.length} changes`}). A backup is made first.`);
			await backup(db, dataDir, 'before-update', freeBytes);
		}
		for (const {name, sql, sha} of pending) {
			await db.transaction(async (tx) => {
				await tx.exec(sql);
				await tx.query('insert into local.applied (name, sha) values ($1, $2)', [name, sha]);
			});
		}
	} catch (error) {
		await db?.close().catch(() => {});
		await release();
		throw error;
	}

	/**
	 * Runs one statement exactly as this person (null: a visitor). With
	 * `readOnly`, the database itself refuses anything that would change a record.
	 */
	const asUser = (userId, sql, params = [], {readOnly = false} = {}) => db.transaction(async (tx) => {
		// Must come first: it cannot be turned back once anything has been asked
		if (readOnly) await tx.exec('set transaction read only');
		await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
		await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? '']);
		return (await tx.query(sql, params)).rows;
	});
	/** Runs one statement with the server's own rights */
	const own = async (sql, params = []) => (await db.query(sql, params)).rows;

	// File changes and backups take turns, so a backup is never half way
	let queue = Promise.resolve();
	const exclusive = (work) => {
		const turn = queue.then(work);
		queue = turn.catch(() => {});
		return turn;
	};

	return {db, dataDir, asUser, own, exclusive,
		backup: (reason) => exclusive(() => backup(db, dataDir, reason, freeBytes)),
		async close() {
			await queue;
			await db.close();
			await release();
		}};
}

/** Copies the database and every file into a new folder under backups/ */
async function backup(db, dataDir, reason, freeBytes) {
	const folder = path.join(dataDir, 'backups');
	const final = path.join(folder, `${stamp()}-${reason}`);
	const partial = `${final}.partial`;
	await mkdir(folder, {recursive: true});
	// Left by a backup that was cut short; only one program uses this folder
	for (const name of await readdir(folder)) {
		if (name.endsWith('.partial')) await rm(path.join(folder, name), {recursive: true, force: true});
	}
	// The database packs smaller than it lies, so this asks for a little too much
	const needed = await sizeOf(path.join(dataDir, 'db')) + await sizeOf(path.join(dataDir, 'files'));
	// Where the free space cannot be told, the copy is simply tried
	const free = await freeBytes(folder).catch(() => null);
	if (free !== null && free < needed) {
		const mb = (bytes) => Math.ceil(bytes / (1024 * 1024));
		throw new Error(`not enough free disk space for a backup: about ${mb(needed)} MB is needed, ${
			mb(free)} MB is free in ${folder}`);
	}
	try {
		await mkdir(partial);
		const dump = await db.dumpDataDir('gzip');
		await writeFile(path.join(partial, 'db.tar.gz'), Buffer.from(await dump.arrayBuffer()));
		await cp(path.join(dataDir, 'files'), path.join(partial, 'files'), {recursive: true});
		// Renamed only once complete
		await rm(final, {recursive: true, force: true});
		await rename(partial, final);
	} catch (error) {
		await rm(partial, {recursive: true, force: true}).catch(() => {});
		throw error;
	}
	const old = (await listBackups(dataDir)).slice(0, -KEEP_BACKUPS);
	for (const name of old) await rm(path.join(folder, name), {recursive: true, force: true});
	return final;
}

/** Complete backups, oldest first */
export async function listBackups(dataDir) {
	try {
		return (await readdir(path.join(dataDir, 'backups'))).filter((n) => BACKUP_NAME.test(n)).sort();
	} catch (error) {
		if (error.code === 'ENOENT') return [];
		throw error;
	}
}

/**
 * Puts a backup in place. What was there before is moved aside, never deleted.
 */
export async function restore(dataDir, from) {
	const dump = path.join(from, 'db.tar.gz');
	if (!await exists(dump) || !await exists(path.join(from, 'files'))) {
		throw new Error(`${from} is not a complete backup`);
	}
	await mkdir(dataDir, {recursive: true});
	const release = await lock(dataDir);
	try {
		const incoming = path.join(dataDir, 'restoring');
		await rm(incoming, {recursive: true, force: true});
		await mkdir(incoming);
		const db = new PGlite({dataDir: path.join(incoming, 'db'),
			loadDataDir: new Blob([await readFile(dump)], {type: 'application/gzip'})});
		await db.waitReady;
		// Proves the copy opens and holds our data before anything is moved
		await db.query('select count(*) from local.applied');
		await db.close();
		await cp(path.join(from, 'files'), path.join(incoming, 'files'), {recursive: true});
		let aside;
		for (const part of ['db', 'files']) {
			if (await exists(path.join(dataDir, part))) {
				aside ??= path.join(dataDir, `replaced-${stamp()}`);
				await mkdir(aside, {recursive: true});
				await rename(path.join(dataDir, part), path.join(aside, part));
			}
			await rename(path.join(incoming, part), path.join(dataDir, part));
		}
		await rm(incoming, {recursive: true, force: true});
		return aside;
	} finally {
		await release();
	}
}
