// The screens talk to a "store" with four verbs: select, rpc, upload, download.
// This one runs the real database rules inside the browser for the demo. A hosted
// service adapter has to offer the same four verbs.
import {seed} from './demo-data.js';
import {makeVerbs} from './sql-verbs.js';
import {MAX_STORED_BYTES} from './filetype.js';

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
		const {select, rpc: call} = makeVerbs((sql, params) => asUser(userId, sql, params));
		// The embedded database does not save to the browser's storage at the end of a
		// transaction, so a change made just before the page closed would be lost
		const saved = () => db.syncToFs();
		const rpc = async (name, args) => {
			const result = await call(name, args);
			await saved();
			return result;
		};
		const upload = async (path, bytes) => {
			if (!bytes.length) throw new Error('the file is empty');
			if (bytes.length > MAX_STORED_BYTES) throw new Error('the file is larger than 20 MB');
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
			await saved();
		};
		const download = async (path) => {
			// A journal's own cover: its record's read rules say who may see it
			const covers = await asUser(userId, 'select 1 from public.issue_covers where storage_path = $1', [path]);
			// A published article's file is public; anything else needs sight of its record
			// A released preprint's file is public too
			const published = await asUser(userId, `select 1 from public.articles where file_path = $1
				or $1 in (select p.value from jsonb_each_text(figure_places) p)
				or appendices @> jsonb_build_array(jsonb_build_object('place', $1::text))
				union all select 1 from public.preprint_versions where file_path = $1`, [path]);
			// Visitors have no file records to look in
			const visible = covers.length ? covers : published.length || !userId ? published : await asUser(userId,
				`select 1 from public.files where storage_path = $1
				 union all select 1 from public.full_text_figures where storage_path = $1
				 union all select 1 from public.appendices where storage_path = $1`, [path]);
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
