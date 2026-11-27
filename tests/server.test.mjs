// The self-contained server: accounts, the web interface, files, one whole
// manuscript, and the care of the data (restarts, crashes, updates, backups).
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readdir, readFile, writeFile, mkdir} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start, readSettings, dataFolder} from '../server/main.mjs';
import {openDatabase, restore, listBackups} from '../server/database.mjs';
import {serve} from '../server/http.mjs';
import {accounts, limiter, hashPassword, matches} from '../server/accounts.mjs';
import {mailer, mailSettings, judge} from '../server/mail.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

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
			p_details: JSON.stringify({volume: '1'})});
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
			assert.equal((await send('journal.example', {code})).status, 429);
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
