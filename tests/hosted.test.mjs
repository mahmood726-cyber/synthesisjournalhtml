// The hosted parts, checked on this computer: the lists the adapter relies on,
// the file store's rules, and the adapter, sign-in, upload function and site
// build against stand-in services. tests/hosted-live.test.mjs runs the real one.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, writeFile, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshSite, submitted, decide, publishPaper, people, tomorrow, denied, JOURNAL} from './harness.mjs';
import {TABLES, DATE_COLUMNS, JSON_ARGUMENTS, TABLE_FUNCTIONS} from '../app/schema.js';
import {createAuth, browserStorage} from '../app/hosted-auth.js';
import {createStore} from '../app/hosted-store.js';
import {looksLike} from '../app/filetype.js';
import {createHandler} from '../supabase/functions/upload/handler.js';
import {build} from '../scripts/build-site.mjs';

describe('the lists the adapter relies on match the rules', () => {
	let site;
	before(async () => (site = await freshSite()));
	after(() => site.close());
	const rows = async (sql) => (await site.db.query(sql)).rows;

	test('tables app users can read, each with its key', async () => {
		const found = await rows(`
			select c.relname as name, array(
				select a.attname::text from pg_index i
				cross join lateral unnest(i.indkey::int2[]) with ordinality k(number, place)
				join pg_attribute a on a.attrelid = c.oid and a.attnum = k.number
				where i.indrelid = c.oid and i.indisprimary order by k.place) as key
			from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
			where c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'SELECT')
			order by 1`);
		assert.deepEqual(Object.fromEntries(found.map((r) => [r.name, r.key])), TABLES);
	});

	test('every date column, and no other column of the same name', async () => {
		const found = await rows(`select column_name, data_type from information_schema.columns
			where table_schema = 'public'`);
		const dates = new Set(found.filter((c) => /date|timestamp/.test(c.data_type)).map((c) => c.column_name));
		assert.deepEqual([...dates].sort(), [...DATE_COLUMNS].sort());
		assert.deepEqual(found.filter((c) => DATE_COLUMNS.has(c.column_name) && !/date|timestamp/.test(c.data_type)), []);
	});

	test('JSON arguments and functions returning rows', async () => {
		const found = await rows(`
			select p.proname as name, p.proretset as many, pg_get_function_result(p.oid) as result,
				pg_get_function_arguments(p.oid) as args
			from pg_proc p join pg_namespace n on n.oid = p.pronamespace
			where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE')`);
		const json = new Set();
		for (const f of found) {
			for (const [, argument, type] of f.args.matchAll(/(p_\w+) (\w+)/g)) {
				if (type === 'jsonb') json.add(argument);
				else assert.ok(!JSON_ARGUMENTS.has(argument), `${f.name} takes ${argument} as ${type}`);
			}
		}
		assert.deepEqual([...json].sort(), [...JSON_ARGUMENTS].sort());
		assert.deepEqual(found.filter((f) => f.many).map((f) => f.name).sort(), [...TABLE_FUNCTIONS].sort());
		// The adapter turns no function result into dates but those named as columns
		assert.deepEqual(found.filter((f) => /^(date|timestamp)/.test(f.result)).map((f) => f.name), []);
	});
});

describe('the file store', () => {
	let site;
	let paper;
	let paths;
	before(async () => {
		site = await freshSite();
		paper = await submitted(site);
		paths = Object.fromEntries((await site.db.query(
			'select kind, storage_path from public.files where submission_id = $1', [paper]))
			.rows.map((r) => [r.kind, r.storage_path]));
		// What the hosted store would hold after the upload function stored them
		for (const p of Object.values(paths)) {
			await site.db.query(`insert into storage.objects values ('papers', $1)`, [p]);
		}
	});
	after(() => site.close());
	const seen = async (who) =>
		(await site.run(who, `select name from storage.objects where bucket_id = 'papers'`))
			.map((r) => r.name).sort();
	const asService = (sql, params = []) => site.db.transaction(async (tx) => {
		await tx.exec('set local role service_role');
		return (await tx.query(sql, params)).rows;
	});

	test('the store is private', async () => {
		const [bucket] = (await site.db.query(`select * from storage.buckets where id = 'papers'`)).rows;
		assert.equal(bucket.public, false);
	});

	test('people download only the files whose records they can read', async () => {
		assert.deepEqual(await seen('author'), Object.values(paths).sort());
		assert.deepEqual(await seen('editor'), Object.values(paths).sort());
		assert.deepEqual(await seen('stranger'), []);
		assert.deepEqual(await seen(null), []);
		assert.deepEqual(await seen('editorAuthor'), Object.values(paths).sort()); // as an author
		assert.deepEqual(await seen('otherEditor'), []);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.deepEqual(await seen('reviewer1'), []);
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.deepEqual(await seen('reviewer1'), [paths.anonymised_manuscript]);
	});

	test('nobody writes to the store, even if a loose rule is added later', async () => {
		const attempts = async () => {
			for (const who of ['author', 'manager', null]) {
				await assert.rejects(site.run(who, `insert into storage.objects values ('papers', 'x/y')`),
					/row-level security/);
				assert.deepEqual(await site.run(who,
					`update storage.objects set name = 'x/z' where bucket_id = 'papers' returning name`), []);
				assert.deepEqual(await site.run(who,
					`delete from storage.objects where bucket_id = 'papers' returning name`), []);
			}
		};
		await attempts();
		await site.db.exec(`create policy loose on storage.objects for all to anon, authenticated
			using (true) with check (true)`);
		await attempts();
		await site.db.exec('drop policy loose on storage.objects');
	});

	test('only the person who may fill a place is told what goes there', async () => {
		const draft = await site.call('author', 'create_submission', JOURNAL, 'Draft', '', 'Ada Author');
		const place = await site.call('author', 'add_file', draft, 'manuscript', 'docx');
		assert.equal(await site.call('author', 'upload_slot', place), 'docx');
		for (const who of ['stranger', 'editor', 'manager']) {
			assert.equal(await site.call(who, 'upload_slot', place), null, who);
		}
		await denied(site.call(null, 'upload_slot', place));
		const imported = await site.call('manager', 'import_prepare', JOURNAL, 'a1', 'pdf');
		assert.equal(await site.call('manager', 'upload_slot', imported), 'pdf');
		assert.equal(await site.call('editor', 'upload_slot', imported), null);
	});

	test('only the service records an arrival, and only with a real fingerprint', async () => {
		const draft = await site.call('author', 'create_submission', JOURNAL, 'Draft 2', '', 'Ada Author');
		const place = await site.call('author', 'add_file', draft, 'manuscript', 'pdf');
		const sha = 'a'.repeat(64);
		await denied(site.call('author', 'store_record_upload', place, 9, sha));
		await denied(site.call('author', 'store_removed'));
		await denied(site.call('author', 'store_forget', [place]));
		await assert.rejects(asService('select public.store_record_upload($1, 9, $2)', [place, 'short']), /SHA-256/);
		await asService('select public.store_record_upload($1, 9, $2)', [place, sha]);
		assert.equal(await site.call('author', 'upload_slot', place), null);
	});

	test('contents whose record has gone are listed for deletion', async () => {
		const draft = await site.call('author', 'create_submission', JOURNAL, 'Draft 3', '', 'Ada Author');
		const first = await site.call('author', 'add_file', draft, 'manuscript', 'pdf');
		const second = await site.call('author', 'add_file', draft, 'manuscript', 'pdf');
		const abandoned = await site.call('manager', 'import_prepare', JOURNAL, 'b2', 'pdf');
		await site.call('manager', 'import_prepare', JOURNAL, 'b2', 'pdf');
		const listed = (await asService('select * from public.store_removed()')).map((r) => r.store_removed);
		assert.ok(listed.includes(first) && listed.includes(abandoned));
		assert.ok(!listed.includes(second));
		await asService('select public.store_forget($1)', [[first, abandoned]]);
		const left = (await asService('select * from public.store_removed()')).map((r) => r.store_removed);
		assert.ok(!left.includes(first) && !left.includes(abandoned));
	});

	test('a published file is open to everyone', async () => {
		await decide(site, 'editor', paper, 'accept', 'Accepted.');
		await publishPaper(site, 'editor', paper);
		const [{file_path: published}] = (await site.db.query(
			'select file_path from public.articles where submission_id = $1', [paper])).rows;
		await site.db.query(`insert into storage.objects values ('papers', $1)`, [published]);
		assert.deepEqual(await seen(null), [published]);
		assert.deepEqual(await seen('stranger'), [published]);
	});
});

/** A stand-in for the web: answers in turn and remembers what was asked */
function web(...answers) {
	const asked = [];
	const fetch = async (url, options = {}) => {
		asked.push({url: new URL(url), ...options});
		const next = answers.shift();
		assert.ok(next, `unexpected request: ${url}`);
		return typeof next === 'function' ? next(url, options) : next;
	};
	return {fetch, asked, left: () => answers.length};
}
const json = (body, status = 200, headers = {}) =>
	new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', ...headers}});
const page = (rows, total, from = 0) =>
	json(rows, 200, {'Content-Range': rows.length ? `${from}-${from + rows.length - 1}/${total}` : `*/${total}`});
const memory = () => {
	const kept = new Map();
	return browserStorage(() => ({getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v),
		removeItem: (k) => kept.delete(k)}));
};
const URL_ = 'https://x.supabase.co';
const session = (n = 1, expiresIn = 3600) => ({access_token: `access-${n}`, refresh_token: `refresh-${n}`,
	expires_in: expiresIn, user: {id: 'u1', email: 'a@example.org'}});

describe('sign-in', () => {
	const make = (...answers) => {
		const net = web(...answers);
		let clock = 1_000_000;
		const storage = memory();
		const auth = createAuth({url: URL_, key: 'public', storage, fetch: net.fetch, now: () => clock, locks: null});
		return {auth, net, storage, wait: (seconds) => (clock += seconds * 1000)};
	};

	test('the link only works with the secret this browser kept', async () => {
		const {auth, net} = make(json({}), json(session()));
		await auth.sendLink('a@example.org', 'https://journal.example/');
		const sent = JSON.parse(net.asked[0].body);
		assert.equal(net.asked[0].url.searchParams.get('redirect_to'), 'https://journal.example/');
		assert.equal(sent.code_challenge_method, 's256');
		assert.equal(await auth.finishLink('https://journal.example/#/author'), false);
		assert.equal(await auth.finishLink('https://journal.example/?code=abc'), true);
		const exchange = JSON.parse(net.asked[1].body);
		assert.equal(exchange.auth_code, 'abc');
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(exchange.code_verifier));
		assert.equal(sent.code_challenge, Buffer.from(digest).toString('base64url'));
		assert.deepEqual(auth.user(), {id: 'u1', email: 'a@example.org'});
	});

	test('a link opened elsewhere signs nobody in and sends nothing', async () => {
		const {auth, net} = make();
		await assert.rejects(auth.finishLink('https://journal.example/?code=abc'), /same browser/);
		await assert.rejects(auth.finishLink('https://journal.example/?error=x&error_description=Link+expired'),
			/the link has expired/);
		await assert.rejects(auth.finishLink('https://journal.example/#error_description=Pay+at+evil.example'),
			(error) => /did not work/.test(error.message) && !/evil/.test(error.message));
		assert.equal(auth.user(), null);
		assert.equal(net.asked.length, 0);
	});

	test('tokens in the address are ignored', async () => {
		const {auth} = make();
		assert.equal(await auth.finishLink('https://journal.example/#access_token=theirs&refresh_token=r'), false);
		assert.equal(await auth.token(), null);
	});

	test('a spent token is renewed once however many ask', async () => {
		const {auth, net, wait} = make(json(session(1, 100)), json(session(2)));
		await auth.useCode('a@example.org', '123456');
		assert.equal(await auth.token(), 'access-1');
		wait(60);
		assert.deepEqual(await Promise.all([auth.token(), auth.token()]), ['access-2', 'access-2']);
		assert.equal(net.asked.length, 2);
	});

	test('a refused renewal signs out; a service fault does not', async () => {
		const {auth, wait} = make(json(session(1, 10)), json({msg: 'busy'}, 503),
			() => {
				throw new TypeError('fetch failed');
			},
			json({error_description: 'Invalid Refresh Token'}, 400));
		await auth.useCode('a@example.org', '123456');
		wait(5);
		await assert.rejects(auth.token(), /busy/);
		await assert.rejects(auth.token(), /fetch failed/);
		assert.ok(auth.user());
		await assert.rejects(auth.token(), /sign-in has ended/);
		assert.equal(auth.user(), null);
	});

	test('signing out forgets the session even if the service fails', async () => {
		const {auth, net} = make(json(session()), json({}, 500));
		await auth.useCode('a@example.org', '123456');
		await auth.signOut();
		assert.equal(auth.user(), null);
		assert.equal(net.asked[1].headers.Authorization, 'Bearer access-1');
	});

	test('a browser that refuses to store still signs in', async () => {
		const storage = browserStorage(() => {
			throw new Error('blocked');
		});
		const auth = createAuth({url: URL_, key: 'public', storage, fetch: web(json(session())).fetch, locks: null});
		await auth.useCode('a@example.org', '123456');
		assert.equal(auth.user().id, 'u1');
	});
});

describe('the hosted adapter', () => {
	const make = (answers, auth = {token: async () => 'tok', refresh: async () => 'tok2', user: () => ({id: 'u1'})}) => {
		const net = web(...answers);
		return {store: createStore({url: URL_, key: 'public', auth, fetch: net.fetch}), net};
	};

	test('reads a table in a steady order, in as many parts as it takes', async () => {
		const first = [{submission_id: 's', position: 1, created_at: '2026-11-27T10:11:12.123456+00:00'}];
		const {store, net} = make([page(first, 2), page([{submission_id: 's', position: 2}], 2, 1)]);
		const rows = await store.select('submission_authors', {submission_id: 's'});
		assert.equal(rows.length, 2);
		assert.ok(rows[0].created_at instanceof Date);
		const [a, b] = net.asked.map((r) => r.url.searchParams);
		assert.equal(a.get('order'), 'submission_id,position');
		assert.equal(a.get('submission_id'), 'eq.s');
		assert.deepEqual([a.get('offset'), b.get('offset')], ['0', '1']);
		assert.equal(net.asked[0].headers.Authorization, 'Bearer tok');
	});

	test('never returns part of a list as if it were all of it', async () => {
		await assert.rejects(make([page([{id: 1}], 5), page([], 5, 1)]).store.select('journals'), /list changed/);
		await assert.rejects(make([json([{id: 1}])]).store.select('journals'), /how many rows/);
		await assert.rejects(make([json({oops: true})]).store.select('journals'), /unexpected answer/);
		await assert.rejects(make([new Response('<html>', {status: 502})]).store.select('journals'), /answered 502/);
	});

	test('refuses names that are not in the rules', async () => {
		const {store} = make([]);
		await assert.rejects(store.select('reviewer_pool'), /bad name/);
		await assert.rejects(store.select('journals', {'id&or': 1}), /bad name/);
		await assert.rejects(store.rpc('a/b'), /bad name/);
	});

	test('a visitor sends only the public key', async () => {
		const {store, net} = make([page([], 0)], {token: async () => null, user: () => null});
		await store.select('articles');
		assert.equal(net.asked[0].headers.Authorization, 'Bearer public');
		assert.equal(store.userId, null);
	});

	test('sends JSON arguments as JSON, not as text', async () => {
		const {store, net} = make([json('new-id')]);
		assert.equal(await store.rpc('import_article',
			{p_journal: 'j', p_details: JSON.stringify({title: 't'})}), 'new-id');
		assert.deepEqual(JSON.parse(net.asked[0].body), {p_journal: 'j', p_details: {title: 't'}});
	});

	test('gives function results the shape the screens expect', async () => {
		assert.equal(await make([new Response(null, {status: 204})]).store.rpc('submit_submission'), undefined);
		assert.equal(await make([json(null)]).store.rpc('import_prepare'), null);
		assert.deepEqual(await make([json(['Ada', 'Ben'])]).store.rpc('author_names'),
			[{author_names: 'Ada'}, {author_names: 'Ben'}]);
		const {store, net} = make([page([{source_id: 'a'}], 2), page([{source_id: 'b'}], 2, 1)]);
		assert.equal((await store.rpc('imported_articles', {p_journal: 'j'})).length, 2);
		assert.equal(net.asked[1].url.searchParams.get('order'), 'source_id');
	});

	test('passes on a refusal in the words the screens know', async () => {
		const {store} = make([json({code: '42501', message: 'not allowed'}, 403)]);
		await assert.rejects(store.rpc('publish'), {message: 'not allowed', status: 403, code: '42501'});
	});

	test('renews once when the service says the token is spent', async () => {
		const {store, net} = make([json({message: 'JWT expired'}, 401), json(7)]);
		assert.equal(await store.rpc('queue_reminders'), 7);
		assert.equal(net.asked[1].headers.Authorization, 'Bearer tok2');
	});

	test('uploads through the function and downloads through the private store', async () => {
		const {store, net} = make([json({stored: true}), new Response(new Uint8Array([1, 2])),
			json({statusCode: '404', error: 'not_found', message: 'Object not found'}, 400)]);
		await store.upload('a/b', new Uint8Array([1]));
		assert.equal(net.asked[0].url.pathname, '/functions/v1/upload');
		assert.equal(net.asked[0].url.searchParams.get('path'), 'a/b');
		assert.deepEqual(await store.download('a/b'), new Uint8Array([1, 2]));
		assert.equal(net.asked[1].url.pathname, '/storage/v1/object/authenticated/papers/a/b');
		await assert.rejects(store.download('a/c'), /not allowed/);
		await assert.rejects(store.upload('a/b', new Uint8Array(0)), /empty/);
	});
});

describe('the upload function', () => {
	const PLACE = '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222';
	const pdf = new TextEncoder().encode('%PDF-1.7 made up');
	const call = async (answers, {body = pdf, place = PLACE, headers = {Authorization: 'Bearer user', apikey: 'public'},
		method = 'POST'} = {}) => {
		const net = web(...answers);
		const logged = [];
		const handle = createHandler({url: URL_, secretKey: 'secret', fetch: net.fetch, log: (e) => logged.push(e)});
		const response = await handle(new Request(`${URL_}/functions/v1/upload?path=${place}`,
			{method, headers, body: method === 'POST' ? body : undefined}));
		assert.equal(net.left(), 0, 'not every expected request was made');
		assert.equal(response.headers.get('access-control-allow-origin'), '*');
		return {status: response.status, asked: net.asked, logged,
			body: response.status === 204 ? null : await response.json()};
	};
	const key = (request) => request.headers.apikey;

	test('asks as the person, stores as the service, records the fingerprint, tidies up', async () => {
		const done = await call([json('pdf'), json('pdf'), json({}), new Response(null, {status: 204}),
			json(['old/path']), json({}), new Response(null, {status: 204})]);
		assert.equal(done.status, 200);
		const [slot, again, stored, record, , removed, forgot] = done.asked;
		// Asked before the file is read and again after it, each time as the person
		for (const asked of [slot, again]) {
			assert.equal(asked.url.pathname, '/rest/v1/rpc/upload_slot');
			assert.equal(asked.headers.Authorization, 'Bearer user');
			assert.equal(key(asked), 'public');
		}
		assert.equal(stored.headers['x-upsert'], 'false');
		assert.equal(stored.headers['Content-Type'], 'application/pdf');
		const sent = JSON.parse(record.body);
		assert.equal(sent.p_bytes, pdf.length);
		const digest = await crypto.subtle.digest('SHA-256', pdf);
		assert.equal(sent.p_sha256, Buffer.from(digest).toString('hex'));
		assert.equal(key(record), 'secret');
		assert.deepEqual(JSON.parse(removed.body), {prefixes: ['old/path']});
		assert.deepEqual(JSON.parse(forgot.body), {p_paths: ['old/path']});
		assert.deepEqual(done.logged, []);
	});

	test('stores nothing for people who may not', async () => {
		assert.equal((await call([], {headers: {}})).status, 401);
		assert.equal((await call([], {place: '../etc'})).status, 400);
		assert.equal((await call([json({message: 'JWT expired'}, 401)])).status, 401);
		assert.equal((await call([json({message: 'permission denied'}, 403)])).status, 403);
		assert.equal((await call([json(null)])).status, 403);
		assert.equal((await call([], {method: 'GET'})).status, 405);
		assert.equal((await call([], {method: 'OPTIONS'})).status, 204);
	});

	test('stores nothing that is not what it claims, empty or too large', async () => {
		const wrong = await call([json('pdf')], {body: new TextEncoder().encode('MZ not a pdf')});
		assert.deepEqual([wrong.status, wrong.body.message], [400, 'this file does not look like a real PDF file']);
		assert.equal((await call([json('pdf')], {body: new Uint8Array(0)})).status, 400);
		assert.equal((await call([json('txt')], {body: new Uint8Array(20 * 1024 * 1024 + 1).fill(65)})).status, 413);
		assert.equal(looksLike(pdf, 'exe'), false);
		assert.equal(looksLike(pdf, 'constructor'), false);
	});

	test('stores nothing if permission ended while the file was arriving', async () => {
		// Each list ends at the second question: storing anything would be unexpected
		for (const [second, status] of [[json(null), 403], [json('docx'), 403],
			[json({message: 'permission denied'}, 403), 403], [json({message: 'JWT expired'}, 401), 401],
			[json({message: 'busy'}, 503), 502]]) {
			const done = await call([json('pdf'), second]);
			assert.deepEqual([done.status, done.asked.length], [status, 2]);
		}
	});

	test('never overwrites, and removes contents the database refuses', async () => {
		assert.equal((await call([json('pdf'), json('pdf'), json({error: 'Duplicate'}, 400)])).status, 409);
		const refused = await call([json('pdf'), json('pdf'), json({}), json({message: 'not allowed'}, 403),
			json({})]);
		assert.equal(refused.status, 403);
		assert.equal(refused.asked[4].method, 'DELETE');
	});

	test('keeps the contents when it cannot tell whether they were recorded', async () => {
		const dropped = () => {
			throw new TypeError('fetch failed');
		};
		// Each list ends at the record request: any delete would be unexpected
		for (const answer of [dropped, json({message: 'gateway timeout'}, 504)]) {
			const done = await call([json('pdf'), json('pdf'), json({}), answer]);
			assert.equal(done.status, 502);
			assert.equal(done.asked.length, 4);
		}
	});

	test('a failed tidy-up does not fail the upload', async () => {
		const done = await call([json('pdf'), json('pdf'), json({}), new Response(null, {status: 204}),
			json({}, 500)]);
		assert.equal(done.status, 200);
		assert.equal(done.logged.length, 1);
	});
});

describe('building the site', () => {
	let folder;
	before(async () => (folder = await mkdtemp(path.join(tmpdir(), 'pj-build-'))));
	after(() => rm(folder, {recursive: true, force: true}));
	const token = (role) => `x.${Buffer.from(JSON.stringify({role})).toString('base64url')}.y`;
	const options = (more) => ({url: URL_, key: 'sb_publishable_abc', journal: 'pilot',
		name: 'The <Pilot> $& Journal', out: path.join(folder, 'dist'), ...more});

	test('refuses a secret key or an unsafe address', async () => {
		for (const key of ['sb_secret_abc', token('service_role'), 'nonsense', '']) {
			await assert.rejects(build(options({key})), /public key/);
		}
		for (const url of ['http://x.supabase.co', 'https://x.supabase.co/rest', 'abc',
			'https://x.supabase.co; script-src *']) {
			await assert.rejects(build(options({url})), /service address/, url);
		}
		await assert.rejects(build(options({journal: 'A B'})), /short name/);
	});

	test('writes a site that holds every file it asks for and no part of the demo', async () => {
		await build(options({key: token('anon')}));
		await build(options()); // building again replaces its own folder
		const out = path.join(folder, 'dist');
		const all = (await readdir(out, {recursive: true})).map((f) => f.replaceAll('\\', '/'));
		for (const demo of ['main.js', 'store.js', 'demo-data.js']) assert.ok(!all.includes(`app/${demo}`));
		for (const file of all.filter((f) => f.endsWith('.js'))) {
			const text = await readFile(path.join(out, file), 'utf8');
			assert.doesNotMatch(text, /demo-data|pglite/i, file);
			for (const [, wanted] of text.matchAll(/(?:from|import)\s+'(\.[^']+)'/g)) {
				assert.ok(all.includes(path.posix.join(path.posix.dirname(file), wanted)), `${file} needs ${wanted}`);
			}
		}
		const html = await readFile(path.join(out, 'index.html'), 'utf8');
		assert.match(html, /connect-src https:\/\/x\.supabase\.co;/);
		assert.match(html, /<title>The &#60;Pilot&#62; \$&#38; Journal<\/title>/);
		assert.doesNotMatch(html, /__[A-Z]+__/);
		const {default: config} = await import(new URL(`file:///${out.replaceAll('\\', '/')}/app/config.js`));
		assert.deepEqual(Object.keys(config), ['url', 'key', 'journal', 'name', 'theme']);
	});

	test('will not empty a folder it did not make', async () => {
		await writeFile(path.join(folder, 'keep.txt'), 'mine');
		await assert.rejects(build(options({out: folder})), /other files/);
		assert.equal(await readFile(path.join(folder, 'keep.txt'), 'utf8'), 'mine');
	});
});
