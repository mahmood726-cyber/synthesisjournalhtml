// The screens talk to a "store" with four verbs: select, rpc, upload, download.
// This one runs the real database rules inside the browser for the demo. A hosted
// service adapter has to offer the same four verbs.
import {seed} from './demo-data.js';

// Functions that return rows; every other function returns one value
const TABLE_FUNCTIONS = new Set([
	'author_feedback', 'author_names', 'imported_articles', 'journal_people', 'reviewer_choices',
	'withheld_submissions',
]);
// Submissions are held to 5 MB by the screens; imported articles may be larger
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const name = (value) => {
	if (!/^[a-z_]+$/.test(value)) throw new Error(`bad name: ${value}`);
	return value;
};

/**
 * @param {object} PGlite  the database class
 * @param {(path: string) => Promise<string>} loadText  reads a project file
 * @param {string} [dataDir]  where to keep data; nothing keeps it in memory
 */
export async function openStore({PGlite, loadText, dataDir}) {
	const db = new PGlite(dataDir);
	await db.waitReady;

	const files = JSON.parse(await loadText('db/migrations.json'));
	const scripts = [await loadText('db/local/hosted-shim.sql')];
	for (const file of files) scripts.push(await loadText(`db/migrations/${file}`));
	// Changes whenever the rules change, so old demo data is not reused
	const version = String(scripts.join('').split('').reduce(
		(hash, c) => (Math.imul(hash, 31) + c.charCodeAt(0)) | 0, 7));

	/** Runs one statement exactly as the hosted API would for this person */
	const asUser = (userId, sql, params = []) =>
		db.transaction(async (tx) => {
			await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
			await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? '']);
			return (await tx.query(sql, params)).rows;
		});

	function session(userId) {
		const select = (table, where = {}) => {
			const keys = Object.keys(where);
			const filter = keys.map((k, i) => `${name(k)} = $${i + 1}`).join(' and ');
			return asUser(userId,
				`select * from public.${name(table)}${filter ? ` where ${filter}` : ''}`,
				keys.map((k) => where[k]));
		};
		const rpc = async (fn, args = {}) => {
			const keys = Object.keys(args);
			const named = keys.map((k, i) => `${name(k)} => $${i + 1}`).join(', ');
			const rows = await asUser(userId, `select * from public.${name(fn)}(${named})`,
				keys.map((k) => args[k]));
			return TABLE_FUNCTIONS.has(fn) ? rows : rows[0]?.[fn];
		};
		const upload = async (path, bytes) => {
			if (!bytes.length) throw new Error('the file is empty');
			if (bytes.length > MAX_FILE_BYTES) throw new Error('the file is larger than 20 MB');
			const [may] = await asUser(userId, 'select app.may_upload($1) as ok', [path]);
			if (!may?.ok) throw new Error('not allowed');
			// What a hosted file store does: keep the contents, then record their arrival
			await db.transaction(async (tx) => {
				// No "on conflict": a stored file can never be overwritten
				await tx.query('insert into demo.files (path, content) values ($1, $2)', [path, bytes]);
				await tx.query(
					`select app.record_upload(path, octet_length(content), encode(sha256(content), 'hex'))
					 from demo.files where path = $1`, [path]);
			});
		};
		const download = async (path) => {
			// A published article's file is public; anything else needs sight of its record
			const published = await asUser(userId,
				'select 1 from public.articles where file_path = $1', [path]);
			const visible = published.length ? published : await asUser(userId,
				'select 1 from public.files where storage_path = $1', [path]);
			if (!visible.length) throw new Error('not allowed');
			const {rows} = await db.query('select content from demo.files where path = $1', [path]);
			if (!rows.length) throw new Error('the file is missing');
			return rows[0].content;
		};
		return {userId, select, rpc, upload, download};
	}

	const [{exists}] = (await db.query("select to_regclass('demo.meta') is not null as exists")).rows;
	if (exists) {
		const {rows} = await db.query('select version from demo.meta');
		if (rows[0]?.version !== version) return {stale: true, close: () => db.close()};
	} else {
		const [{partial}] = (await db.query(
			"select to_regclass('public.journals') is not null as partial")).rows;
		if (partial) return {stale: true, close: () => db.close()};
		for (const sql of scripts) await db.exec(sql);
		await db.exec(`create schema demo;
			create table demo.files (path text primary key, content bytea not null);`);
		await seed({db, session});
		// Written last: its presence means set-up finished
		await db.exec('create table demo.meta (version text not null)');
		await db.query('insert into demo.meta values ($1)', [version]);
	}
	return {session, close: () => db.close()};
}
