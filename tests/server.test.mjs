// The self-contained server: accounts, the web interface, files, one whole
// manuscript, and the care of the data (restarts, crashes, updates, backups).
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readdir, readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {createServer, connect} from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {inspect} from 'node:util';
import path from 'node:path';
import {start, readSettings, dataFolder, inviteNamed} from '../server/main.mjs';
import {openDatabase, restore, listBackups} from '../server/database.mjs';
import {serve} from '../server/http.mjs';
import * as signing from '../server/accounts.mjs';
import {mailer, mailSettings, judge} from '../server/mail.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {statements, statementsVia} from './harness.mjs';

const {accounts, limiter, hashPassword, matches} = signing;
const PASSWORD = 'a long made-up password';
const main = fileURLToPath(new URL('../server/main.mjs', import.meta.url));
const quiet = () => {};
let folder;
before(async () => (folder = await mkdtemp(path.join(tmpdir(), 'pj-server-'))));
after(() => rm(folder, {recursive: true, force: true, maxRetries: 5}));
const place = (name) => path.join(folder, name);

/** A browser's view of the server, with its own remembered sign-in */
function visitor(address) {
	const kept = new Map();
	const storage = browserStorage(() => ({getItem: (k) => kept.get(k) ?? null,
		setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}));
	return createServerSite({base: address.replace(/\/$/, ''), storage});
}
const setup = {journal: 'Test Journal', slug: 'test', review_model: 'double_anonymous',
	email: 'manager@example.org', password: PASSWORD};
const tokenIn = (link) => link.split('#/link/')[1];

/** Invites a person and has them make their account */
async function join(running, manager, email) {
	const {link} = await manager.auth.invite(email);
	const person = visitor(running.address);
	await person.auth.accept(tokenIn(link), PASSWORD);
	return person;
}

const pdf = (words) => new TextEncoder().encode(`%PDF-1.7\n${words}\n`);

async function submit(author, journal, title) {
	const paper = await author.store.rpc('create_submission', {p_journal: journal, p_title: title,
		p_abstract: 'Abstract', p_author_name: 'Ada Author', p_coauthors: '[]'});
	const paths = {};
	for (const kind of ['manuscript', 'anonymised_manuscript']) {
		paths[kind] = await author.store.rpc('add_file', {p_submission: paper, p_kind: kind, p_extension: 'pdf'});
		await author.store.upload(paths[kind], pdf(`${kind} of ${title}`));
	}
	await statementsVia(author.store, paper);
	await author.store.rpc('submit_submission', {p_submission: paper});
	return {paper, paths};
}

/** A raw request, for headers a browser would not let a page choose */
const raw = (address, {path: route = '/', method = 'GET', headers = {}, body} = {}) =>
	new Promise((resolve, reject) => {
		const url = new URL(address);
		const sent = httpRequest({host: url.hostname, port: url.port, path: route, method,
			headers: {host: url.host, ...headers}}, (response) => {
			let text = '';
			response.on('data', (part) => (text += part));
			response.on('end', () => resolve({status: response.statusCode, headers: response.headers, text}));
		});
		sent.on('error', reject);
		sent.end(body);
	});

describe('a running journal', () => {
	let running;
	let manager;
	let author;
	let reviewer;
	let journal;
	let first;
	before(async () => {
		running = await start({dataDir: place('main'), port: 0, log: quiet});
		manager = visitor(running.address);
	});
	after(() => running.close());

	test('is set up once, all or nothing', async () => {
		assert.equal((await manager.site()).setup, true);
		await assert.rejects(manager.auth.setup({...setup, review_model: 'none'}), /check constraint/);
		await assert.rejects(manager.auth.setup({...setup, password: 'short'}), /at least 10/);
		await assert.rejects(manager.auth.setup({...setup, email: 'a b'}), /e-mail/);
		assert.equal((await running.data.own('select 1 from auth.users')).length, 0);
		await manager.auth.setup(setup);
		await assert.rejects(visitor(running.address).auth.setup({...setup, slug: 'two', email: 'x@example.org'}),
			/already set up/);
		assert.deepEqual(await manager.site(), {setup: false, code: false,
			journal: {slug: 'test', name: 'Test Journal'}, mail: false, public: '/journal/'});
		[journal] = await manager.store.select('journals', {slug: 'test'});
	});

	test('keeps no password or token in readable form', async () => {
		const everything = JSON.stringify([
			await running.data.own('select * from local.passwords'),
			await running.data.own('select * from local.sessions')]);
		assert.doesNotMatch(everything, new RegExp(PASSWORD));
		assert.match(everything, /scrypt\$/);
		assert.ok(await matches(PASSWORD, await hashPassword(PASSWORD)));
	});

	test('brings people in by a link that works once', async () => {
		const {link} = await manager.auth.invite('Author@Example.org ');
		assert.ok(link.startsWith(`${running.address}#/link/`));
		author = visitor(running.address);
		assert.deepEqual(await author.auth.look(tokenIn(link)), {email: 'author@example.org', purpose: 'join'});
		await assert.rejects(author.auth.accept(tokenIn(link), 'short'), /at least 10/);
		await author.auth.accept(tokenIn(link), PASSWORD);
		assert.equal(author.auth.user().email, 'author@example.org');
		await assert.rejects(visitor(running.address).auth.accept(tokenIn(link), PASSWORD), /used or has run out/);
		await assert.rejects(manager.auth.invite('author@example.org'), /already has an account/);
		await assert.rejects(author.auth.invite('friend@example.org'), /not allowed/);
		await assert.rejects(visitor(running.address).auth.invite('friend@example.org'), /sign in/);
		await assert.rejects(visitor(running.address).auth.emailLink('author@example.org'), /cannot send e-mail/);
	});

	test('adds a person and their part in one step', async () => {
		const parts = async () => Object.fromEntries((await manager.store.rpc('journal_people', {p_journal: journal.id}))
			.map((p) => [`${p.email} ${p.role}`, p.name]));
		await assert.rejects(manager.auth.invite('rev@example.org', {role: 'reviewer'}), /name/);
		await assert.rejects(manager.auth.invite('rev@example.org', {role: 'owner'}), /what they will do/);
		const asReviewer = await manager.auth.invite('rev@example.org', {role: 'reviewer', name: 'Rev One'});
		const asEditor = await manager.auth.invite('ed@example.org', {role: 'editor', name: 'Ed Two'});
		assert.ok(!('rev@example.org reviewer' in await parts()), 'listed before the account exists');
		for (const {link} of [asReviewer, asEditor]) {
			await visitor(running.address).auth.accept(tokenIn(link), PASSWORD);
		}
		assert.equal((await parts())['rev@example.org reviewer'], 'Rev One');
		assert.ok('ed@example.org editor' in await parts());
		// Somebody with an account already is added at once
		assert.deepEqual(await manager.auth.invite('rev@example.org', {role: 'editor', name: 'Rev One'}), {added: true});
		const editor = visitor(running.address);
		await editor.auth.signIn('ed@example.org', PASSWORD);
		await assert.rejects(editor.auth.invite('x@example.org', {role: 'manager', name: 'X'}), /not allowed/);
	});

	test('an invitation gives nothing if its sender has since lost the right', async () => {
		await manager.auth.invite('second@example.org', {role: 'manager', name: 'Second'})
			.then(({link}) => visitor(running.address).auth.accept(tokenIn(link), PASSWORD));
		const second = visitor(running.address);
		await second.auth.signIn('second@example.org', PASSWORD);
		const {link} = await second.auth.invite('puppet@example.org', {role: 'editor', name: 'P'});
		await manager.store.rpc('revoke_role', {p_journal: journal.id, p_user: second.auth.user().id, p_role: 'manager'});
		await visitor(running.address).auth.accept(tokenIn(link), PASSWORD);
		const people = await manager.store.rpc('journal_people', {p_journal: journal.id});
		assert.deepEqual(people.filter((p) => p.email === 'puppet@example.org'), []);
	});

	test('a second link replaces the first, and old links run out', async () => {
		const one = tokenIn((await manager.auth.invite('late@example.org')).link);
		const two = tokenIn((await manager.auth.invite('late@example.org')).link);
		await assert.rejects(manager.auth.look(one), /run out/);
		await running.data.own(`update local.links set expires_at = now() - interval '1 second'`);
		await assert.rejects(manager.auth.look(two), /run out/);
		await assert.rejects(visitor(running.address).auth.accept(two, PASSWORD), /run out/);
	});

	test('a join link never takes over an account made since', async () => {
		const token = tokenIn((await manager.auth.invite('twice@example.org')).link);
		await running.data.db.transaction((tx) =>
			accounts(running.data).create(tx, 'twice@example.org', 'scrypt$a$b'));
		await assert.rejects(visitor(running.address).auth.accept(token, PASSWORD), /already has an account/);
	});

	test('signs in only with the right password, and slows guessing', async () => {
		const person = visitor(running.address);
		await assert.rejects(person.auth.signIn('author@example.org', 'wrong password!'), /address or password/);
		await assert.rejects(person.auth.signIn('nobody@example.org', PASSWORD), /address or password/);
		await person.auth.signIn(' AUTHOR@example.org', PASSWORD);
		await person.auth.signOut();
		assert.equal(person.auth.user(), null);
		for (let i = 0; i < 8; i += 1) {
			await assert.rejects(person.auth.signIn('guessed@example.org', 'no'), /wrong/);
		}
		await assert.rejects(person.auth.signIn('guessed@example.org', 'no'), /too many tries/);
		let clock = 0;
		const rule = limiter(1, 1, () => clock);
		rule.take('a');
		assert.throws(() => rule.take('a'), /too many/);
		clock = 61_000;
		rule.take('a');
	});

	test('a session ends when unused, when signed out and when the password changes', async () => {
		const one = visitor(running.address);
		const two = visitor(running.address);
		await one.auth.signIn('author@example.org', PASSWORD);
		await two.auth.signIn('author@example.org', PASSWORD);
		await assert.rejects(one.auth.changePassword('wrong password!', `${PASSWORD} 2`), /present password/);
		await one.auth.changePassword(PASSWORD, `${PASSWORD} 2`);
		await assert.rejects(two.store.select('submissions'), {status: 401});
		assert.equal(two.auth.user(), null);
		assert.deepEqual(await one.store.select('submissions'), []);
		await one.auth.changePassword(`${PASSWORD} 2`, PASSWORD);
		await running.data.own(`update local.sessions set seen_at = now() - interval '13 hours'`);
		await assert.rejects(one.store.select('submissions'), /sign-in has ended/);
		await manager.auth.signIn('manager@example.org', PASSWORD);
		await author.auth.signIn('author@example.org', PASSWORD);
	});

	test('carries a manuscript from submission to publication', async () => {
		reviewer = await join(running, manager, 'reviewer@example.org');
		first = await submit(author, journal.id, 'First paper');
		const outsider = visitor(running.address);
		await assert.rejects(outsider.store.download(first.paths.manuscript), /not allowed/);
		await assert.rejects(reviewer.store.download(first.paths.manuscript), /not allowed/);
		await assert.rejects(outsider.store.select('submissions'), /permission denied/);

		await manager.store.rpc('add_reviewer', {p_journal: journal.id, p_email: 'reviewer@example.org', p_name: 'Rui'});
		const assignment = await manager.store.rpc('invite_reviewer', {p_submission: first.paper,
			p_reviewer: reviewer.auth.user().id, p_due: '2999-01-01'});
		await reviewer.store.rpc('respond_to_invitation', {p_assignment: assignment, p_accept: true});
		assert.deepEqual(await reviewer.store.download(first.paths.anonymised_manuscript),
			pdf('anonymised_manuscript of First paper'));
		await assert.rejects(reviewer.store.download(first.paths.manuscript), /not allowed/);
		await reviewer.store.rpc('submit_review', {p_assignment: assignment, p_to_author: 'Good.',
			p_to_editor: 'Private.', p_recommendation: 'accept'});
		const [row] = await reviewer.store.select('review_assignments', {id: assignment});
		assert.ok(row.due_date instanceof Date && row.invited_at instanceof Date);

		const version = async () => (await manager.store.select('submissions', {id: first.paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: first.paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Accepted.', p_reviews_seen: [assignment], p_requests_seen: []});
		assert.match(JSON.stringify(await author.store.rpc('author_feedback', {p_submission: first.paper})), /Good\./);
		const published = await manager.store.rpc('add_file',
			{p_submission: first.paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(published, pdf('the article'));
		await assert.rejects(manager.store.rpc('publish', {p_submission: first.paper, p_expected_version: -1,
			p_details: '{}'}), /reload first/);
		await manager.store.rpc('publish', {p_submission: first.paper, p_expected_version: await version(),
			p_details: JSON.stringify({volume: '1',
			proof_reason: 'Made-up test paper; no proof was sent.'})});
		const [article] = await outsider.store.select('articles', {journal_id: journal.id});
		assert.ok(article.published_at instanceof Date);
		assert.deepEqual(await outsider.store.download(article.file_path), pdf('the article'));
	});

	test('checks files, never overwrites them, and deletes replaced ones', async () => {
		const paper = await author.store.rpc('create_submission',
			{p_journal: journal.id, p_title: 'Files', p_abstract: '', p_author_name: 'Ada'});
		const add = () => author.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'});
		const one = await add();
		await assert.rejects(author.store.upload(one, new TextEncoder().encode('MZ')), /real PDF/);
		await assert.rejects(reviewer.store.upload(one, pdf('theirs')), /not allowed/);
		await assert.rejects(visitor(running.address).store.upload(one, pdf('x')), /sign in/);
		await author.store.upload(one, pdf('one'));
		await assert.rejects(author.store.upload(one, pdf('again')), /not allowed/);
		const onDisk = (p) => readFile(path.join(place('main'), 'files', ...p.split('/'))).then(() => true, () => false);
		assert.equal(await onDisk(one), true);
		const two = await add();
		await author.store.upload(two, pdf('two'));
		assert.equal(await onDisk(one), false);
		assert.equal(await onDisk(two), true);
		for (const bad of ['../settings.json', `${two}/../../x`, '', 'a/b']) {
			await assert.rejects(author.store.download(bad), /not a file place|not allowed/, bad);
		}
		const third = await author.store.rpc('add_file',
			{p_submission: paper, p_kind: 'anonymised_manuscript', p_extension: 'pdf'});
		const both = await Promise.allSettled(
			[author.store.upload(third, pdf('a')), author.store.upload(third, pdf('b'))]);
		assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
		assert.match(String(both.find((r) => r.status === 'rejected').reason), /already arriving|not allowed/);
		const kept = new TextDecoder().decode(await author.store.download(third));
		assert.equal(kept.includes(both[0].status === 'fulfilled' ? '\na\n' : '\nb\n'), true);
	});

	test('on a public address, set-up needs the code from the server', async () => {
		const data = await openDatabase(place('public'), {log: quiet});
		const publicAddress = 'https://journal.example/';
		let site = await serve({data, port: 0, publicAddress});
		try {
			const code = (await readFile(path.join(place('public'), 'setup-code'), 'utf8')).trim();
			assert.match(code, /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
			// The code stays the same if the program restarts before it is used
			await site.close();
			site = await serve({data, port: 0, publicAddress});
			const at = `http://127.0.0.1:${site.server.address().port}`;
			const send = (host, more) => raw(at, {path: '/api/setup', method: 'POST',
				body: JSON.stringify({...setup, ...more}), headers: {host, 'content-type': 'application/json'}});
			for (const host of ['journal.example', new URL(at).host]) {
				assert.equal((await send(host, {})).status, 403, host);
				assert.equal((await send(host, {code: 'aaaa-bbbb-cccc-dddd'})).status, 403, host);
			}
			assert.equal((await send('journal.example', {code: ` ${code.toUpperCase()} `})).status, 200);
			await assert.rejects(readFile(path.join(place('public'), 'setup-code')), /ENOENT/);
			// Further guesses are slowed
			const guesses = [];
			for (let i = 0; i < 12; i += 1) guesses.push((await send('journal.example', {code: 'aaaa'})).status);
			assert.equal(guesses.at(-1), 429);
		} finally {
			await site.close();
			await data.close();
		}
	});

	test('shows nothing but its own pages and refuses tricks', async () => {
		const at = running.address;
		const page = await raw(at);
		assert.equal(page.status, 200);
		assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
		assert.equal(page.headers['x-content-type-options'], 'nosniff');
		for (const route of ['/db/migrations/0001_tables.sql', '/server/main.mjs', '/settings.json',
			'/app/../server/main.mjs', '/app/%2e%2e/server/main.mjs', '/app/..%2fpackage.json', '/app/%E0%A4%A']) {
			assert.notEqual((await raw(at, {path: route})).status, 200, route);
		}
		// Another site pointing its own name at this computer
		assert.equal((await raw(at, {headers: {host: 'evil.example'}})).status, 421);
		const post = (headers, body = '{"table":"journals"}') =>
			raw(at, {path: '/api/select', method: 'POST', headers, body});
		const json = {'content-type': 'application/json'};
		assert.equal((await post(json)).status, 200);
		assert.equal((await post({...json, origin: 'http://evil.example'})).status, 403);
		assert.equal((await post({...json, origin: 'null'})).status, 403);
		assert.equal((await post({'content-type': 'text/plain'})).status, 415);
		assert.equal((await post(json, 'nonsense')).status, 400);
		assert.equal((await post(json, 'null')).status, 400);
		assert.equal((await post({...json, authorization: 'Bearer made-up'})).status, 401);
		assert.equal((await post(json, `{"table":"${'x'.repeat(1_100_000)}"}`).catch(() => ({status: 413}))).status, 413);
		assert.equal((await raw(at, {path: '/api/constructor', method: 'POST', headers: json, body: '{}'})).status, 404);
	});

	test('gives no way to the account tables or to the service’s own functions', async () => {
		for (const table of ['reviewer_pool', 'local.passwords', 'passwords', 'auth.users']) {
			await assert.rejects(manager.store.select(table), /bad name/, table);
		}
		await assert.rejects(manager.store.select('journals', {'id or true --': 1}), /bad name/);
		for (const fn of ['store_claim_mail', 'store_removed', 'pg_sleep']) {
			await assert.rejects(manager.store.rpc(fn, {}), /permission denied|does not exist|not allowed|went wrong/, fn);
		}
		await assert.rejects(manager.store.rpc('local.applied'), /bad name/);
		await assert.rejects(manager.store.rpc('publish', {'p_submission => null); drop table x; --': 1}), /bad name/);
		await assert.rejects(running.data.asUser(manager.auth.user().id, 'select * from local.passwords'),
			/permission denied/);
	});

	test('cannot be opened twice', async () => {
		await assert.rejects(openDatabase(place('main'), {log: quiet}), /already running/);
	});

	test('keeps everything across a restart', async () => {
		await running.close();
		running = await start({dataDir: place('main'), port: 0, log: quiet});
		manager = visitor(running.address);
		await manager.auth.signIn('manager@example.org', PASSWORD);
		const [article] = await manager.store.select('articles');
		assert.deepEqual(await manager.store.download(article.file_path), pdf('the article'));
		assert.equal((await listBackups(place('main'))).filter((n) => n.endsWith('-daily')).length, 1);
	});

	test('restores a backup, keeping what it replaces', async () => {
		const saved = await running.data.backup('by-hand');
		await manager.store.rpc('update_journal',
			{p_journal: journal.id, p_name: 'Renamed', p_issn: null, p_contact: null, p_about: '{}'});
		const [article] = await manager.store.select('articles');
		await assert.rejects(restore(place('main'), saved), /already running/);
		await running.close();
		await assert.rejects(restore(place('main'), place('nowhere')), /not a complete backup/);
		// Onto an empty folder, as when moving to another computer
		await restore(place('moved'), saved);
		const aside = await restore(place('main'), saved);
		assert.ok((await readdir(aside)).includes('db'));
		for (const name of ['main', 'moved']) {
			running = await start({dataDir: place(name), port: 0, log: quiet});
			const person = visitor(running.address);
			await person.auth.signIn('manager@example.org', PASSWORD);
			assert.equal((await person.store.select('journals'))[0].name, 'Test Journal');
			assert.deepEqual(await person.store.download(article.file_path), pdf('the article'));
			if (name === 'main') await running.close();
		}
	});
});

describe('updating the program', () => {
	const rule = (name, sql) => ({name, sql, sha: sql});
	test('backs up, applies only what is new, and refuses other histories', async () => {
		const dir = place('updates');
		const logged = [];
		const one = rule('one', 'create table public.one (n int)');
		const two = rule('two', 'create table public.two (n int)');
		let data = await openDatabase(dir, {rules: [one], log: (m) => logged.push(m)});
		await data.close();
		assert.deepEqual(await listBackups(dir), []);
		data = await openDatabase(dir, {rules: [one, two], log: (m) => logged.push(m)});
		await data.close();
		assert.equal((await listBackups(dir)).filter((n) => n.endsWith('-before-update')).length, 1);
		assert.match(logged.join(), /backup/);
		await assert.rejects(openDatabase(dir, {rules: [one], log: quiet}), /newer version/);
		await assert.rejects(openDatabase(dir, {rules: [rule('one', 'changed'), two], log: quiet}), /differs/);
		// A change that fails leaves the data as it was
		await assert.rejects(openDatabase(dir, {log: quiet,
			rules: [one, two, rule('three', 'create table public.three (n int); select 1/0')]}), /division/);
		data = await openDatabase(dir, {rules: [one, two], log: quiet});
		assert.equal((await data.own("select to_regclass('public.three') as t"))[0].t, null);
		await data.close();
	});
});

describe('settings', () => {
	test('start with safe values and refuse unsafe ones', async () => {
		const dir = place('settings');
		assert.deepEqual(await readSettings(dir), {port: 8321, address: null, mail: null});
		for (const wrong of ['{', '{"port":"x"}', '{"address":"http://journal.example/"}',
			'{"mail":{"host":"h"}}', '{"mail":{"host":"h","from":"f","user":"u"}}']) {
			await writeFile(path.join(dir, 'settings.json'), wrong);
			await assert.rejects(readSettings(dir), Error, wrong);
		}
		assert.equal(dataFolder(null, {LOCALAPPDATA: 'C:\\L'}, 'win32'), path.join('C:\\L', 'plainjournal'));
		assert.equal(dataFolder('x', {}), path.resolve('x'));
	});
});

describe('being stopped without warning', () => {
	test('loses nothing that was acknowledged', async () => {
		const dir = place('killed');
		await mkdir(dir);
		await writeFile(path.join(dir, 'settings.json'), '{"port": 0}');
		const launch = () => new Promise((resolve, reject) => {
			const child = spawn(process.execPath, [main, 'start', '--data', dir], {stdio: ['ignore', 'pipe', 'inherit']});
			let said = '';
			child.stdout.on('data', (part) => {
				said += part;
				const found = /running at (\S+)/.exec(said);
				if (found) resolve({child, address: found[1]});
			});
			child.once('exit', (code) => reject(new Error(`stopped early (${code}): ${said}`)));
		});
		const kept = [];
		let journal;
		for (let round = 0; round < 4; round += 1) {
			const {child, address} = await launch();
			const person = visitor(address);
			if (!round) await person.auth.setup(setup);
			else await person.auth.signIn(setup.email, PASSWORD);
			journal ??= (await person.store.select('journals'))[0].id;
			for (const {paper, paths, title} of kept) {
				const [found] = await person.store.select('submissions', {id: paper});
				assert.equal(found?.status, 'submitted', title);
				assert.deepEqual(await person.store.download(paths.manuscript), pdf(`manuscript of ${title}`));
			}
			// Work until killed at an arbitrary moment
			const exited = new Promise((resolve) => child.once('exit', resolve));
			setTimeout(() => child.kill('SIGKILL'), 700 + round * 400);
			for (let i = 0; ; i += 1) {
				const title = `Paper ${round}-${i}`;
				try {
					kept.push({title, ...await submit(person, journal, title)});
				} catch {
					break;
				}
			}
			await exited;
		}
		assert.ok(kept.length >= 4, `only ${kept.length} papers were written`);
	});
});

/** A mail server that accepts everything and remembers it */
function mailbox() {
	const letters = [];
	const server = createServer((socket) => {
		let data = null;
		let letter = {to: []};
		let rest = '';
		socket.write('220 ready\r\n');
		socket.on('data', (chunk) => {
			rest += chunk.toString('utf8');
			let end;
			while ((end = rest.indexOf('\r\n')) >= 0) {
				const line = rest.slice(0, end);
				rest = rest.slice(end + 2);
				if (data !== null) {
					if (line === '.') {
						letters.push({...letter, text: data.replace(/=\n/g, '').replace(/=3D/g, '=')});
						data = null;
						letter = {to: []};
						socket.write('250 stored\r\n');
					} else data += `${line}\n`;
				} else if (/^EHLO|^HELO/i.test(line)) socket.write('250 hello\r\n');
				else if (/^RCPT TO:/i.test(line)) {
					if (line.includes('bounce@')) socket.write('550 no such person\r\n');
					else {
						letter.to.push(line.slice(8).replace(/[<>]/g, '').trim());
						socket.write('250 ok\r\n');
					}
				} else if (/^DATA/i.test(line)) {
					data = '';
					socket.write('354 go on\r\n');
				} else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
				else socket.write('250 ok\r\n');
			}
		});
	});
	return {letters, server, listen: () => new Promise((resolve) =>
		server.listen(0, '127.0.0.1', () => resolve(server.address().port)))};
}
const until = async (condition) => {
	for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((r) => setTimeout(r, 25));
	assert.ok(condition(), 'waited too long');
};

describe('with a mail account', () => {
	const box = mailbox();
	let data;
	let site;
	let post;
	let manager;
	before(async () => {
		const port = await box.listen();
		data = await openDatabase(place('mail'), {log: quiet});
		post = mailer(mailSettings({host: '127.0.0.1', port, from: 'journal@example.org'}), {log: quiet});
		site = await serve({data, port: 0, post});
		manager = visitor(site.address);
		await manager.auth.setup(setup);
	});
	after(async () => {
		await site.close();
		await data.close();
		box.server.close();
	});
	const linkIn = (letter) => /#\/link\/([\w-]+)/.exec(letter.text)?.[1];

	test('a person an author named gets a link to make their own account, which gives no role', async () => {
		const before_ = box.letters.length;
		await inviteNamed(data, post, site.address, {email: 'named@example.org', full_name: 'Dr Named Person',
			journal: 'Journal of Inventions', reminder: false, has_account: false});
		await until(() => box.letters.length === before_ + 1);
		const letter = box.letters.at(-1);
		assert.deepEqual(letter.to, ['named@example.org']);
		assert.match(letter.text, /Nothing happens unless you/);
		const named = visitor(site.address);
		await named.auth.accept(linkIn(letter), PASSWORD);
		assert.deepEqual(await named.store.select('journal_roles', {user_id: named.auth.user().id}), []);
		assert.deepEqual(await data.own('select 1 from public.reviewer_pool where user_id = $1', [named.auth.user().id]), []);
		box.letters.length = before_;
	});

	test('invitations are only e-mailed, never shown', async () => {
		const answer = await manager.auth.invite('new@example.org');
		assert.deepEqual(answer, {sent: true});
		await until(() => box.letters.length === 1);
		assert.deepEqual(box.letters[0].to, ['new@example.org']);
		await visitor(site.address).auth.accept(linkIn(box.letters[0]), PASSWORD);
	});

	test('anyone can ask for a link, and learns nothing about who has an account', async () => {
		const anyone = visitor(site.address);
		assert.deepEqual(await anyone.auth.emailLink('stranger@example.org'), {});
		assert.deepEqual(await anyone.auth.emailLink('new@example.org'), {});
		await until(() => box.letters.length === 3);
		const reset = box.letters.find((l, i) => i && l.to[0] === 'new@example.org');
		assert.deepEqual(await anyone.auth.look(linkIn(reset)), {email: 'new@example.org', purpose: 'reset'});
		await anyone.auth.accept(linkIn(reset), `${PASSWORD} new`);
		await assert.rejects(visitor(site.address).auth.signIn('new@example.org', PASSWORD), /wrong/);
		for (let i = 0; i < 4; i += 1) await anyone.auth.emailLink('stranger@example.org');
		await assert.rejects(anyone.auth.emailLink('stranger@example.org'), /too many/);
	});

	test('sends the journal’s messages once switched on', async () => {
		const [journal] = await manager.store.select('journals');
		await manager.store.rpc('set_automatic_mail', {p_journal: journal.id, p_on: true});
		/** With mail on, a new person's link arrives by e-mail */
		const joinByMail = async (email) => {
			await manager.auth.invite(email);
			await until(() => box.letters.some((l) => l.to[0] === email));
			const person = visitor(site.address);
			await person.auth.accept(linkIn(box.letters.find((l) => l.to[0] === email)), PASSWORD);
			return person;
		};
		const {paper} = await submit(await joinByMail('writer@example.org'), journal.id, 'Mailed paper');
		const judgeOf = await joinByMail('judge@example.org');
		await manager.store.rpc('add_reviewer', {p_journal: journal.id, p_email: 'judge@example.org', p_name: 'J'});
		await manager.store.rpc('invite_reviewer',
			{p_submission: paper, p_reviewer: judgeOf.auth.user().id, p_due: '2999-01-01'});
		const before_ = box.letters.length;
		await post.run({own: data.own, address: site.address});
		await post.run({own: data.own, address: site.address});
		await until(() => box.letters.length === before_ + 1);
		assert.match(box.letters.at(-1).text, /Mailed paper/);
		assert.ok((await manager.store.select('messages', {submission_id: paper}))[0].sent_at);
	});

	test('says so when an invitation cannot be e-mailed', async () => {
		await assert.rejects(manager.auth.invite('bounce@example.org'), /could not be e-mailed/);
	});

	test('judges the mail server’s refusals', async () => {
		await assert.rejects(post.send({to: 'bounce@example.org', subject: 's', text: 't'}), (error) => {
			assert.equal(judge(error), 'failed');
			return true;
		});
		const nowhere = mailer(mailSettings({host: '127.0.0.1', port: 1, from: 'j@example.org'}), {log: quiet});
		await assert.rejects(nowhere.send({to: 'a@example.org', subject: 's', text: 't'}), (error) => {
			assert.equal(judge(error), 'wait');
			return true;
		});
		assert.equal(judge({responseCode: 451, command: 'DATA'}), 'retry');
		assert.equal(judge({responseCode: 550, command: 'MAIL FROM'}), 'wait');
	});
});

/** A server on its own data, spoken to as strangers in different places might */
async function boot(name, {publicAddress, ...more} = {}) {
	const data = await openDatabase(place(name), {log: quiet});
	const logged = [];
	const site = await serve({data, port: 0, publicAddress, log: (m) => logged.push(m), ...more});
	const port = site.server.address().port;
	const at = `http://127.0.0.1:${port}`;
	const host = publicAddress ? new URL(publicAddress).host : `127.0.0.1:${port}`;
	const headers = ({from, token}) => ({host, ...(from ? {'x-forwarded-for': from} : {}),
		...(token ? {authorization: `Bearer ${token}`} : {})});
	const send = async (route, input = {}, who = {}) => {
		const answer = await raw(at, {path: `/api/${route}`, method: 'POST', body: JSON.stringify(input),
			headers: {...headers(who), 'content-type': 'application/json'}});
		return {status: answer.status, ...JSON.parse(answer.text)};
	};
	const put = async (where, bytes, who) => (await raw(at, {path: `/api/file?path=${encodeURIComponent(where)}`,
		method: 'PUT', body: bytes, headers: {...headers(who), 'content-length': bytes.length}})).status;
	/** Starts a request and sends only the beginning of what it promised */
	const held = ({route, method = 'POST', length = 1000, part = '', ...who}) => {
		const socket = connect(port, '127.0.0.1');
		let said = '';
		let answered;
		const answer = new Promise((resolve) => (answered = resolve));
		socket.on('data', (chunk) => {
			said += chunk;
			const found = /^HTTP\/1\.1 (\d{3})/.exec(said);
			if (found) answered(Number(found[1]));
		});
		socket.on('error', () => {});
		socket.on('close', () => answered(null));
		const lines = Object.entries({...headers(who), 'content-length': length,
			'content-type': 'application/json'}).map(([k, v]) => `${k}: ${v}\r\n`).join('');
		socket.write(`${method} /api/${route} HTTP/1.1\r\n${lines}\r\n${part}`);
		return {socket, answer};
	};
	const upload = (where, who, more_ = {}) => held({route: `file?path=${encodeURIComponent(where)}`,
		method: 'PUT', part: '%PDF-1.7\n', ...who, ...more_});
	/** Sets the journal up and signs the manager in */
	const begin = async () => {
		const code = publicAddress && (await readFile(path.join(place(name), 'setup-code'), 'utf8')).trim();
		const made = await send('setup', {...setup, code});
		assert.equal(made.status, 200, made.message);
		return made;
	};
	return {data, site, port, at, host, logged, send, put, held, upload, begin,
		async close() {
			await site.close();
			await data.close();
		}};
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** What a promise gives, if it does so soon */
async function soon(promise, ms = 3000) {
	let timer;
	try {
		return await Promise.race([promise,
			new Promise((resolve) => (timer = setTimeout(resolve, ms, 'no answer')))]);
	} finally {
		clearTimeout(timer);
	}
}
const eventually = async (condition) => {
	for (let i = 0; i < 200; i += 1) {
		if (await condition()) return;
		await pause(25);
	}
	assert.fail('waited too long');
};
/** The lengths of every text put into one Unicode form while `work` runs */
async function normalised(work) {
	const lengths = [];
	const real = String.prototype.normalize;
	String.prototype.normalize = function (...args) {
		lengths.push(this.length);
		return real.apply(this, args);
	};
	try {
		await work();
	} finally {
		String.prototype.normalize = real;
	}
	return lengths;
}
const HOME = 'https://journal.example/';
const MANAGER = setup.email;

/** A signed-in author with empty places waiting for files */
async function places(on, manager, count) {
	const [journal] = (await on.send('select', {table: 'journals'})).rows;
	const {link} = await on.send('invite', {email: 'writer@example.org'}, {token: manager.token});
	const author = await on.send('link/accept', {token: tokenIn(link), password: PASSWORD});
	const rpc = async (fn, args) => {
		const answer = await on.send('rpc', {fn, args}, {token: author.token});
		assert.equal(answer.status, 200, answer.message);
		return answer.value;
	};
	const open = [];
	for (let i = 0; i < count; i += 1) {
		const paper = await rpc('create_submission',
			{p_journal: journal.id, p_title: `Paper ${i}`, p_abstract: 'A', p_author_name: 'Ada'});
		open.push(await rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'}));
	}
	return {author, open};
}

describe('signing in under attack', () => {
	let on;
	let id;
	before(async () => {
		on = await boot('guard', {publicAddress: HOME});
		id = (await on.begin()).user.id;
	});
	after(() => on.close());

	test('looks at the length of a password before doing anything with it', async () => {
		const long = 'a'.repeat(5000);
		const {token} = await on.send('sign-in', {email: MANAGER, password: PASSWORD});
		const lengths = await normalised(async () => {
			assert.equal((await on.send('sign-in', {email: 'nobody@example.org', password: long})).status, 403);
			assert.equal((await on.send('password', {current: long, next: PASSWORD}, {token})).status, 403);
			assert.equal((await on.send('password', {current: PASSWORD, next: long}, {token})).status, 400);
			assert.equal(await matches(long, await hashPassword(PASSWORD)), false);
			await assert.rejects(hashPassword(long), /at most 200/);
		});
		assert.ok(!lengths.includes(5000), 'a long password was worked on');
		// The sign-in and link routes take very little
		const much = 'x'.repeat(20_000);
		for (const route of ['sign-in', 'sign-out', 'link', 'link/accept', 'email-link', 'setup', 'password', 'invite']) {
			assert.equal((await on.send(route, {much}, {token})).status, 413, route);
		}
	});

	test('does not count requests that are not even a password', async () => {
		const from = '192.0.2.1';
		for (let i = 0; i < 12; i += 1) {
			for (const password of [{toString: 0, valueOf: 0}, ['x'], undefined, 'y'.repeat(300)]) {
				assert.equal((await on.send('sign-in', {email: MANAGER, password}, {from})).status, 403);
			}
		}
		assert.equal((await on.send('sign-in', {email: {}, password: PASSWORD}, {from})).status, 400);
		assert.equal((await on.send('sign-in', {email: MANAGER, password: PASSWORD}, {from})).status, 200);
	});

	test('keeps a block however many other names are tried', () => {
		const rule = limiter(8, 15);
		for (let i = 0; i < 8; i += 1) rule.take('blocked');
		for (let i = 0; i < 7; i += 1) rule.take('nearly');
		for (let i = 0; i < 25_000; i += 1) rule.take(`other ${i}`);
		assert.throws(() => rule.take('blocked'), /too many/);
		rule.take('nearly');
		assert.throws(() => rule.take('nearly'), /too many/);
	});

	test('limits one place trying many accounts, but not people who get it right', async () => {
		// 100 in a running journal; fewer here to keep the test short
		const people = accounts(on.data, {limits: {place: 12}});
		for (let i = 0; i < 15; i += 1) await people.signIn(MANAGER, PASSWORD, 'office');
		const tried = await Promise.allSettled(Array.from({length: 17},
			(_, i) => people.signIn(`name${i}@example.org`, PASSWORD, 'one place')));
		const refused = (status) => tried.filter((r) => r.reason?.status === status).length;
		assert.deepEqual([refused(403), refused(429)], [12, 5]);
		await people.signIn(MANAGER, PASSWORD, 'elsewhere');
	});

	test('does not let strangers lock the manager out', async () => {
		const wrong = (from) => on.send('sign-in', {email: MANAGER, password: 'wrong password!!'}, {from});
		for (let i = 1; i <= 8; i += 1) {
			for (let n = 0; n < 8; n += 1) await wrong(`198.51.100.${i}`);
		}
		// Under attack each further place gets only a few tries
		const further = [];
		for (let n = 0; n < 5; n += 1) further.push((await wrong('198.51.100.99')).status);
		assert.deepEqual(further, [403, 403, 403, 429, 429]);
		assert.equal((await on.send('sign-in', {email: MANAGER, password: PASSWORD}, {from: '203.0.113.9'})).status, 200);
	});

	test('stops very many places, but not one the owner has used', async () => {
		const people = accounts(on.data, {limits: {careful: 4, ceiling: 8}});
		await people.signIn(MANAGER, PASSWORD, 'home');
		const outcomes = [];
		for (let i = 0; i < 12; i += 1) {
			await people.signIn(MANAGER, 'wrong password!!', `stranger ${i}`).catch((e) => outcomes.push(e.status));
		}
		assert.deepEqual(outcomes, [403, 403, 403, 403, 403, 403, 403, 403, 429, 429, 429, 429]);
		await assert.rejects(people.signIn(MANAGER, PASSWORD, 'new place'), {status: 429});
		await people.signIn(MANAGER, PASSWORD, 'home');
	});

	test('counts an IPv6 network as one place', async () => {
		const wrong = async (from) => (await on.send('sign-in',
			{email: 'six@example.org', password: 'wrong password!!'}, {from})).status;
		for (let i = 1; i <= 8; i += 1) assert.equal(await wrong(`2001:db8:1:2::${i}`), 403);
		assert.equal(await wrong('2001:0DB8:0001:0002:ffff:eeee:dddd:cccc'), 429);
		assert.equal(await wrong('2001:db8:1:3::1'), 403);
		assert.equal(await wrong('::ffff:192.0.2.7'), 403);
	});

	test('lets no sign-in or password change under way outlive a new password', async () => {
		const theirs = await hashPassword('the owners brand new password');
		let meanwhile = null;
		// As the server, but the owner resets between the check and what follows it
		const people = accounts({db: on.data.db, own: async (sql, params) => {
			const rows = await on.data.own(sql, params);
			if (meanwhile && /^select hash from local\.passwords/.test(sql)) {
				const reset = meanwhile;
				meanwhile = null;
				await reset();
			}
			return rows;
		}});
		const reset = async () => {
			await on.data.own('update local.passwords set hash = $2 where user_id = $1', [id, theirs]);
			await on.data.own('delete from local.sessions where user_id = $1', [id]);
		};
		const stored = async () => (await on.data.own('select hash from local.passwords where user_id = $1', [id]))[0].hash;
		const sessions = async () => (await on.data.own('select 1 from local.sessions where user_id = $1', [id])).length;
		const original = await stored();
		const restoreOwn = () => on.data.own('update local.passwords set hash = $2 where user_id = $1', [id, original]);
		try {
			meanwhile = reset;
			await assert.rejects(people.signIn(MANAGER, PASSWORD, 'thief'), {status: 403});
			assert.equal(await sessions(), 0);
			await restoreOwn();
			meanwhile = reset;
			await assert.rejects(people.changePassword(id, PASSWORD, 'the thiefs new password'), {status: 403});
			assert.equal(await stored(), theirs);
			assert.equal(await sessions(), 0);
		} finally {
			await restoreOwn();
		}
		// An honest change signs this device in again, and only this one
		const {token} = await on.send('sign-in', {email: MANAGER, password: PASSWORD});
		const changed = await on.send('password', {current: PASSWORD, next: `${PASSWORD} 2`}, {token});
		assert.equal((await on.send('select', {table: 'submissions'}, {token: changed.token})).status, 200);
		assert.equal((await on.send('select', {table: 'submissions'}, {token})).status, 401);
		await on.send('password', {current: `${PASSWORD} 2`, next: PASSWORD}, {token: changed.token});
	});

	test('cancels the links that were waiting when a password is reset', async () => {
		const sign = () => on.send('sign-in', {email: MANAGER, password: PASSWORD});
		let {token} = await sign();
		const invite = async (email, more) => tokenIn((await on.send('invite', {email, ...more}, {token})).link);
		const puppet = await invite('puppet@example.org', {role: 'manager', name: 'P'});
		const friend = await invite('friend@example.org');
		const people = accounts(on.data);
		const unrelated = await people.link('unrelated@example.org', 'join');
		const older = await people.link(MANAGER, 'join');
		// Someone who knows the old password cannot cancel the owner's way back
		const reset = await people.link(MANAGER, 'reset');
		({token} = await on.send('password', {current: PASSWORD, next: `${PASSWORD} 2`}, {token}));
		assert.equal((await on.send('link/accept', {token: reset, password: PASSWORD})).status, 200);
		for (const old of [puppet, friend, older]) {
			assert.equal((await on.send('link', {token: old})).status, 410);
		}
		assert.equal((await on.send('link', {token: unrelated})).status, 200);
		// Nor can a request from before the reset still make one
		await assert.rejects(people.link('late@example.org', 'join', {session: token}), /sign-in has ended/);
	});

	test('keeps queries and their values out of the log', async () => {
		await on.data.own('alter table local.sessions rename to sessions_away');
		try {
			const answer = await on.send('sign-in', {email: MANAGER, password: PASSWORD}, {from: '203.0.113.77'});
			assert.equal(answer.status, 500);
		} finally {
			await on.data.own('alter table local.sessions_away rename to sessions');
		}
		const said = on.logged.map((m) => inspect(m, {depth: 5})).join('\n');
		assert.match(said, /sign-in[\s\S]*sessions/);
		assert.doesNotMatch(said, /insert into|delete from|scrypt\$|params|[0-9a-f]{64}/i);
	});
});

describe('using up what the server has', () => {
	let on;
	let manager;
	let author;
	let open;
	before(async () => {
		on = await boot('load', {publicAddress: HOME});
		manager = await on.begin();
		({author, open} = await places(on, manager, 7));
	});
	after(() => on.close());
	const waiting = () => readdir(path.join(place('load'), 'arriving')).catch(() => []);

	test('checks a link before hashing, and hashes only a few passwords at a time', async () => {
		const lengths = await normalised(async () => {
			assert.equal((await on.send('link/accept', {token: 'nope', password: 'p'.repeat(137)})).status, 410);
		});
		assert.ok(!lengths.includes(137), 'hashed before the link was checked');
		const all = Array.from({length: 6}, () => hashPassword(PASSWORD));
		assert.deepEqual(signing.hashing.state(), {running: 2, waiting: 4});
		await Promise.all(all);
		const queue = signing.turns(1, 1);
		const slow = () => pause(20);
		const two = [queue(slow), queue(slow)];
		await assert.rejects(queue(slow), {status: 503});
		await Promise.all(two);
		await queue(slow);
	});

	test('takes only a little from a visitor', async () => {
		const much = {table: 'journals', where: {slug: 'x'.repeat(100_000)}};
		assert.equal((await on.send('select', much)).status, 413);
		assert.equal((await on.send('rpc', {fn: 'author_names', args: much.where})).status, 413);
		assert.equal((await on.send('select', much, {token: author.token})).status, 200);
	});

	test('bounds the unfinished requests one place may hold', async () => {
		const many = Array.from({length: 130}, () => on.held({route: 'select', from: '198.51.100.1'}));
		try {
			assert.equal(await soon(Promise.race(many.map((m) => m.answer))), 429);
			assert.equal((await on.send('select', {table: 'journals'}, {from: '203.0.113.1'})).status, 200);
		} finally {
			for (const m of many) m.socket.destroy();
		}
		await eventually(async () => (await on.send('select', {table: 'journals'},
			{from: '198.51.100.1'})).status === 200);
	});

	test('claims a place before reading the file for it', async () => {
		const who = {token: author.token};
		const first = on.upload(open[0], who);
		let second;
		try {
			await eventually(async () => (await waiting()).length === 1);
			second = on.upload(open[0], who);
			assert.equal(await soon(second.answer), 409);
		} finally {
			second?.socket.destroy();
			// A broken connection frees the place and leaves nothing behind
			first.socket.destroy();
		}
		await eventually(async () => !(await waiting()).length);
		await eventually(async () => await on.put(open[0], pdf('whole'), who) === 200);
	});

	test('limits uploads in hand and their size, without waiting for the rest', async () => {
		const who = {token: author.token};
		const sent = open.slice(1, 5).map((where) => on.upload(where, who));
		try {
			await eventually(async () => (await waiting()).length === 4);
			sent.push(on.upload(open[5], who));
			assert.equal(await soon(sent.at(-1).answer), 429);
		} finally {
			for (const one of sent) one.socket.destroy();
		}
		await eventually(async () => !(await waiting()).length);
		const large = on.upload(open[5], who, {length: 21 * 1024 * 1024});
		try {
			assert.equal(await soon(large.answer), 413);
		} finally {
			large.socket.destroy();
		}
		// The same without saying the size first
		const status = await new Promise((resolve) => {
			const request = httpRequest({host: '127.0.0.1', port: on.port, method: 'PUT',
				path: `/api/file?path=${encodeURIComponent(open[5])}`,
				headers: {host: on.host, authorization: `Bearer ${author.token}`}}, (r) => resolve(r.statusCode));
			request.on('error', () => resolve('cut off'));
			for (let i = 0; i < 21; i += 1) request.write(Buffer.alloc(1024 * 1024, 32));
			request.end();
		});
		assert.equal(status, 413);
		await eventually(async () => !(await waiting()).length);
		assert.equal(await on.put(open[5], pdf('fits'), who), 200);
	});

	test('stores nothing for someone signed out while the file was arriving', async () => {
		const {token} = await on.send('sign-in', {email: 'writer@example.org', password: PASSWORD});
		const body = '%PDF-1.7\nlate\n';
		const sent = on.upload(open[6], {token}, {length: body.length, part: body.slice(0, 9)});
		try {
			await eventually(async () => (await waiting()).length === 1);
			await on.send('sign-out', {}, {token});
			sent.socket.write(body.slice(9));
			assert.equal(await soon(sent.answer), 401);
		} finally {
			sent.socket.destroy();
		}
		assert.deepEqual(await on.data.own('select 1 from storage.objects where name = $1', [open[6]]), []);
		assert.deepEqual(await waiting(), []);
	});

	test('does not wait for ever for what was promised', async () => {
		// Long enough that a busy test machine is not mistaken for a slow sender
		const quick = await boot('slow', {patience: {small: 1500, stall: 1500}});
		try {
			const boss = await quick.begin();
			const {author: writer, open: [where]} = await places(quick, boss, 1);
			for (const make of [() => quick.held({route: 'select'}), () => quick.held({route: 'sign-in'}),
				() => quick.held({route: 'rpc', token: writer.token}), () => quick.upload(where, {token: writer.token})]) {
				const sent = make();
				try {
					assert.equal(await soon(sent.answer, 8000), 408);
				} finally {
					sent.socket.destroy();
				}
			}
			assert.equal(await quick.put(where, pdf('in time'), {token: writer.token}), 200);
			assert.ok(quick.site.server.headersTimeout <= 20_000);
		} finally {
			await quick.close();
		}
	});

	test('sends a large article piece by piece to any number of readers', async () => {
		const staff = {token: manager.token};
		const writer = {token: author.token};
		const rpc = async (who, fn, args) => {
			const answer = await on.send('rpc', {fn, args}, who);
			assert.equal(answer.status, 200, answer.message);
			return answer.value;
		};
		const [journal] = (await on.send('select', {table: 'journals'})).rows;
		const paper = await rpc(writer, 'create_submission',
			{p_journal: journal.id, p_title: 'Large', p_abstract: 'A', p_author_name: 'Ada'});
		for (const kind of ['manuscript', 'anonymised_manuscript']) {
			const where = await rpc(writer, 'add_file', {p_submission: paper, p_kind: kind, p_extension: 'pdf'});
			assert.equal(await on.put(where, pdf(kind), writer), 200);
		}
		const [me] = (await on.send('select', {table: 'submission_authors', where: {submission_id: paper}}, writer)).rows;
		await rpc(writer, 'describe_submission', {p_submission: paper, p_competing: 'None', p_funding: '',
			p_authors: JSON.stringify([{email: me.email, family_name: 'Ada'}])});
		await rpc(writer, 'declare_statements',
			{p_submission: paper, p_statements: JSON.stringify(statements([me.email]))});
		await rpc(writer, 'submit_submission', {p_submission: paper});
		const version = async () => (await on.send('select', {table: 'submissions', where: {id: paper}}, staff)).rows[0].version;
		await rpc(staff, 'record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Yes.', p_reviews_seen: [], p_requests_seen: []});
		const printed = await rpc(staff, 'add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		const large = Buffer.alloc(20 * 1024 * 1024 - 10, 'A');
		large.write('%PDF-1.7\n');
		// The published file must be one Google Scholar reads: at most 5 MB, and with text on its pages
		assert.ok(await on.put(printed, large, staff) >= 400, 'a published PDF over 5 MB is refused');
		const scan = Buffer.from(['%PDF-1.7', '1 0 obj', '<< /Type /XObject /Subtype /Image /Length 4 >>', 'stream', 'xxxx', 'endstream', 'endobj', '%%EOF'].join(String.fromCharCode(10)));
		assert.ok(await on.put(printed, scan, staff) >= 400, 'a published PDF with only pictures of pages is refused');
		const text = Buffer.from(['%PDF-1.7', '1 0 obj', '<< /Length 25 >>', 'stream', 'BT (Results) Tj ET', 'endstream', 'endobj', '%%EOF'].join(String.fromCharCode(10)));
		assert.equal(await on.put(printed, text, staff), 200);
		// What is sent piece by piece is the large file itself, put in place beside the record
		await writeFile(path.join(place('load'), 'files', ...printed.split('/')), large);
		await rpc(staff, 'publish', {p_submission: paper, p_expected_version: await version(),
			p_details: JSON.stringify({proof_reason: 'Made-up test paper; no proof was sent.'})});

		const route = `/journal/articles/${paper}/article.pdf`;
		const get = (method = 'GET') => new Promise((resolve, reject) => {
			httpRequest({host: '127.0.0.1', port: on.port, path: route, method, agent: false,
				headers: {host: on.host}}, resolve).on('error', reject).end();
		});
		const whole = async (response) => {
			const parts = [];
			for await (const part of response) parts.push(part);
			return Buffer.concat(parts);
		};
		const readers = await Promise.all(Array.from({length: 25}, async () => whole(await get())));
		assert.ok(readers.every((r) => r.equals(large)));
		const head = await get('HEAD');
		assert.equal(Number(head.headers['content-length']), large.length);
		assert.equal((await whole(head)).length, 0);
		// A reader who is slow: what is not yet sent has not been loaded either
		const response = await get();
		assert.equal(Number(response.headers['content-length']), large.length);
		response.pause();
		await pause(200);
		await writeFile(path.join(place('load'), 'files', ...printed.split('/')), Buffer.alloc(large.length, 'B'));
		assert.equal((await whole(response)).at(-1), 'B'.charCodeAt(0));
	});
});

describe('e-mail under attack', () => {
	let on;
	let manager;
	const letters = [];
	before(async () => {
		on = await boot('post', {publicAddress: HOME,
			post: {send: async (m) => letters.push(m), start() {}, async stop() {}}});
		manager = await on.begin();
	});
	after(() => on.close());
	const ask = (email, from) => on.send('email-link', {email}, {from});
	const invite = (email, more) => on.send('invite', {email, ...more}, {token: manager.token});
	const to = (email) => letters.filter((l) => l.to === email);
	const newest = (email) => /#\/link\/([\w-]+)/.exec(to(email).at(-1).text)[1];

	test('keeps the part an invitation named when a link is asked for', async () => {
		await invite('newed@example.org', {role: 'editor', name: 'New Ed'});
		const first = newest('newed@example.org');
		const kept = () => on.data.own(`select role, name, invited_by, expires_at from local.links
			where email = 'newed@example.org' and used_at is null`);
		const earlier = await kept();
		assert.equal((await ask('newed@example.org', '198.51.100.8')).status, 200);
		await eventually(() => to('newed@example.org').length === 2);
		assert.deepEqual(await kept(), earlier);
		assert.equal((await on.send('link', {token: first})).status, 410);
		await on.send('link/accept', {token: newest('newed@example.org'), password: PASSWORD});
		assert.deepEqual(await on.data.own(`select r.role from public.journal_roles r
			join auth.users u on u.id = r.user_id where u.email = 'newed@example.org'`), [{role: 'editor'}]);
		// A lapsed invitation comes back without a part
		await invite('lapsed@example.org', {role: 'editor', name: 'L'});
		await on.data.own(`update local.links set expires_at = now() - interval '1 second'
			where email = 'lapsed@example.org'`);
		await ask('lapsed@example.org', '198.51.100.8');
		await eventually(async () => (await on.data.own(`select 1 from local.links
			where email = 'lapsed@example.org' and role is null and expires_at > now()`)).length === 1);
	});

	test('keeps strangers’ messages apart from resets and invitations', async () => {
		assert.equal((await invite('waiting@example.org', {role: 'editor', name: 'W'})).status, 200);
		// One address can be asked for only so often, which must not stop an invitation
		for (let i = 0; i < 5; i += 1) await ask('friend@example.org', '198.51.100.9');
		assert.equal((await ask('friend@example.org', '198.51.100.9')).status, 429);
		assert.equal((await invite('friend@example.org')).status, 200);
		await pause(100);
		letters.length = 0;
		for (let from = 1; from <= 7; from += 1) {
			for (let i = 0; i < 20; i += 1) {
				assert.deepEqual(await ask(`victim${from}-${i}@example.net`, `198.51.100.${from + 20}`), {status: 200});
			}
		}
		await pause(100);
		const toStrangers = letters.filter((l) => l.to.endsWith('@example.net')).length;
		assert.ok(toStrangers <= 30, `${toStrangers} messages to strangers`);
		// The same answer, whoever has an account
		assert.deepEqual(await ask('another@example.net', '203.0.113.50'), {status: 200});
		assert.deepEqual(await ask(MANAGER, '203.0.113.50'), {status: 200});
		assert.deepEqual(await ask('waiting@example.org', '203.0.113.50'), {status: 200});
		await eventually(() => to(MANAGER).length === 1 && to('waiting@example.org').length === 1);
		assert.equal(to('another@example.net').length, 0);
		for (let i = 0; i < 40; i += 1) {
			assert.equal((await invite(`colleague${i}@example.org`)).status, 200, `invitation ${i}`);
		}
	});

	test('lets the set-up code be entered whatever others have tried', async () => {
		const fresh = await boot('code', {publicAddress: HOME});
		try {
			const guess = async (from) => (await fresh.send('setup', {...setup, code: 'aaaa'}, {from})).status;
			const tried = [];
			for (let i = 0; i < 12; i += 1) tried.push(await guess('198.51.100.7'));
			assert.equal(tried.at(-1), 429);
			const code = (await readFile(path.join(place('code'), 'setup-code'), 'utf8')).trim();
			// Slips elsewhere in the form do not use up tries
			for (let i = 0; i < 12; i += 1) {
				assert.equal((await fresh.send('setup', {...setup, code, password: 'short'},
					{from: '203.0.113.1'})).status, 400);
			}
			assert.equal((await fresh.send('setup', {...setup, code}, {from: '203.0.113.1'})).status, 200);
		} finally {
			await fresh.close();
		}
	});
});

describe('a backup that cannot be made', () => {
	const backups = (dir) => readdir(path.join(dir, 'backups'));

	test('leaves nothing half made, and says why', async () => {
		const dir = place('nobackup');
		let free = Number.MAX_SAFE_INTEGER;
		const data = await openDatabase(dir, {log: quiet, freeBytes: async () => free});
		try {
			await rename(path.join(dir, 'files'), path.join(dir, 'files-away'));
			await assert.rejects(data.backup('by-hand'), /ENOENT/);
			assert.deepEqual(await backups(dir), []);
			await rename(path.join(dir, 'files-away'), path.join(dir, 'files'));
			// One left by a program that was killed goes at the next backup
			await mkdir(path.join(dir, 'backups', '2020-01-01-000000-daily.partial'));
			free = 1000;
			await assert.rejects(data.backup('by-hand'), /not enough free disk space/);
			assert.deepEqual(await backups(dir), []);
			free = Number.MAX_SAFE_INTEGER;
			await data.backup('by-hand');
			assert.equal((await backups(dir)).length, 1);
		} finally {
			await data.close();
		}
	});

	test('does not stop the journal from starting', async () => {
		const dir = place('blocked');
		let running = await start({dataDir: dir, port: 0, log: quiet});
		await visitor(running.address).auth.setup(setup);
		await running.close();
		await rm(path.join(dir, 'backups'), {recursive: true, force: true});
		await writeFile(path.join(dir, 'backups'), 'a file where the folder should be');
		const said = [];
		running = await start({dataDir: dir, port: 0, log: (m) => said.push(m)});
		try {
			await visitor(running.address).auth.signIn(setup.email, PASSWORD);
			assert.match(said.join(), /Backup failed/);
		} finally {
			await running.close();
		}
	});
});
