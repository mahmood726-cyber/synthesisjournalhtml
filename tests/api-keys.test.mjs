// API keys: a program, or somebody's own page, acting as one person on the
// self-contained server, and what a key must never be able to do.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../server/main.mjs';
import {accounts} from '../server/accounts.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const PASSWORD = 'a long made-up password';
let folder;
before(async () => (folder = await mkdtemp(path.join(tmpdir(), 'pj-keys-'))));
after(() => rm(folder, {recursive: true, force: true, maxRetries: 5}));

function visitor(address) {
	const kept = new Map();
	return createServerSite({base: address.replace(/\/$/, ''), storage: browserStorage(() => ({
		getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
}

/** One request as a program would send it, with nothing but the key */
const send = (address, key, route, {method = 'POST', input = {}, bytes, headers = {}} = {}) =>
	new Promise((resolve, reject) => {
		const url = new URL(address);
		const body = method === 'GET' ? undefined : bytes ?? JSON.stringify(input);
		const sent = httpRequest({host: url.hostname, port: url.port, path: `/api/${route}`, method,
			headers: {host: url.host, ...(key ? {authorization: `Bearer ${key}`} : {}),
				...(body === undefined ? {} : {'content-type': bytes ? 'application/octet-stream' : 'application/json',
					'content-length': Buffer.byteLength(body)}),
				...headers}}, (response) => {
			const parts = [];
			response.on('data', (part) => parts.push(part));
			response.on('end', () => {
				const whole = Buffer.concat(parts);
				let value = whole;
				try {
					value = JSON.parse(whole.toString());
				} catch { /* a file */ }
				resolve({status: response.statusCode, headers: response.headers, value});
			});
		});
		sent.on('error', reject);
		sent.end(body);
	});

const pdf = (words) => new TextEncoder().encode(`%PDF-1.7\n${words}\n`);

describe('API keys', () => {
	let running;
	let manager;
	let author;
	let journal;
	let all;
	let reading;
	let authors;

	before(async () => {
		running = await start({dataDir: path.join(folder, 'data'), port: 0, log: () => {}});
		manager = visitor(running.address);
		await manager.auth.setup({journal: 'Key Journal', slug: 'keys', review_model: 'open',
			email: 'manager@example.org', password: PASSWORD});
		[journal] = await manager.store.select('journals', {slug: 'keys'});
		const {link} = await manager.auth.invite('author@example.org');
		author = visitor(running.address);
		await author.auth.accept(link.split('#/link/')[1], PASSWORD);
	});
	after(() => running.close());

	const as = (key, route, options) => send(running.address, key, route, options);
	const paper = (key, title) => as(key, 'rpc', {input: {fn: 'create_submission', args: {p_journal: journal.id,
		p_title: title, p_abstract: 'Made up.', p_author_name: 'Ada Author'}}});
	const papers = async () => (await running.data.own('select title from public.submissions order by title'))
		.map((r) => r.title);

	test('are made only with the password, and shown once', async () => {
		await assert.rejects(manager.auth.keys.make('wrong password!', {name: 'x', days: 30, readOnly: false}),
			{status: 403});
		for (const [details, why] of [[{name: ' '}, /name the key/], [{name: 'x', days: 0}, /1 to 365/],
			[{name: 'x', days: 366}, /1 to 365/], [{name: 'x', days: 1.5}, /1 to 365/],
			[{name: 'x', readOnly: 'no'}, /only read/]]) {
			await assert.rejects(manager.auth.keys.make(PASSWORD, {days: 30, readOnly: false, ...details}), why);
		}
		assert.deepEqual(await manager.auth.keys.list(), []);

		const made = await manager.auth.keys.make(PASSWORD, {name: 'Script', days: 30, readOnly: false});
		all = made.key;
		assert.match(all, /^pjk_[A-Za-z0-9_-]{43}$/);
		assert.equal(made.record.hint, all.slice(-4));
		reading = (await manager.auth.keys.make(PASSWORD, {name: 'Reader', days: 30, readOnly: true})).key;
		authors = (await author.auth.keys.make(PASSWORD, {name: 'Mine', days: 30, readOnly: false})).key;

		const kept = JSON.stringify(await running.data.own('select * from local.api_keys'));
		assert.ok(![all, reading, authors].some((key) => kept.includes(key.slice(4))), 'a key was kept');
		const listed = await manager.auth.keys.list();
		assert.deepEqual(listed.map((k) => k.name), ['Script', 'Reader']);
		assert.ok(!JSON.stringify(listed).includes(all.slice(4)));
		const trail = await running.data.own(`select action from public.audit_log where action like 'API key%'`);
		assert.equal(trail.length, 3);
		assert.ok(!JSON.stringify(trail).includes('pjk_'));
	});

	test('are never read by people through the database', async () => {
		await assert.rejects(running.data.asUser(manager.auth.user().id, 'select * from local.api_keys'),
			/permission denied/);
	});

	test('act as their owner, and no further', async () => {
		const found = await as(all, 'select', {input: {table: 'journals'}});
		assert.equal(found.status, 200);
		assert.equal(found.value.rows[0].name, 'Key Journal');

		assert.equal((await as(all, 'invite', {input: {email: 'new@example.org', role: 'editor', name: 'N'}})).status,
			200);
		assert.equal((await as(authors, 'invite', {input: {email: 'other@example.org'}})).status, 403);
		assert.equal((await as(authors, 'rpc', {input: {fn: 'appoint', args: {p_journal: journal.id,
			p_email: 'author@example.org', p_role: 'manager'}}})).status, 403);

		const made = await paper(authors, 'By key');
		assert.equal(made.status, 200);
		const add = await as(authors, 'rpc', {input: {fn: 'add_file',
			args: {p_submission: made.value.value, p_kind: 'manuscript', p_extension: 'pdf'}}});
		const at = `file?path=${encodeURIComponent(add.value.value)}`;
		assert.equal((await as(authors, at, {method: 'PUT', bytes: pdf('by key')})).status, 200);
		const back = await as(authors, at, {method: 'GET'});
		assert.deepEqual(new Uint8Array(back.value), pdf('by key'));
		assert.equal((await as(null, at, {method: 'GET'})).status >= 400, true);
	});

	test('say what can be asked for', async () => {
		const answer = await as(reading, 'functions');
		assert.equal(answer.status, 200);
		assert.ok(answer.value.tables.includes('submissions'));
		const create = answer.value.functions.find((f) => f.name === 'create_submission');
		assert.match(create.arguments, /p_journal/);
		assert.equal((await as(null, 'functions')).status, 401);
	});

	test('that only read can change nothing', async () => {
		assert.equal((await as(reading, 'select', {input: {table: 'submissions'}})).status, 200);
		const asked = await as(reading, 'rpc', {input: {fn: 'journal_people', args: {p_journal: journal.id}}});
		assert.equal(asked.status, 200);
		assert.ok(asked.value.value.length);

		const before = await papers();
		const refused = await paper(reading, 'Must not appear');
		assert.equal(refused.status, 403);
		assert.match(refused.value.message, /only read/);
		assert.deepEqual(await papers(), before);
		for (const [route, options] of [['invite', {input: {email: 'z@example.org'}}],
			['crossref/send', {input: {}}], ['crossref/lookup', {input: {}}], ['crossref/check', {input: {}}],
			['file?path=x', {method: 'PUT', bytes: pdf('no')}], ['sign-out', {}]]) {
			const answer = await as(reading, route, options);
			// Signing out reads no key at all, and must leave the key working
			if (route !== 'sign-out') assert.equal(answer.status, 403, route);
		}
		assert.equal((await running.data.own(`select 1 from local.links where email = 'z@example.org'`)).length, 0);
		assert.equal((await as(reading, 'select', {input: {table: 'journals'}})).status, 200);
	});

	test('cannot change a password or make, list or revoke keys', async () => {
		const [{id}] = await manager.auth.keys.list();
		for (const [route, input] of [['password', {current: PASSWORD, next: `${PASSWORD} 2`}], ['keys', {}],
			['keys/make', {password: PASSWORD, name: 'Child', days: 30, readOnly: false}],
			['keys/revoke', {id}]]) {
			for (const key of [all, reading]) {
				const answer = await as(key, route, {input});
				assert.equal(answer.status, 403, route);
				assert.match(answer.value.message, /password/);
			}
		}
		assert.equal((await manager.auth.keys.list()).length, 2);
	});

	test('are not taken from the address, or from a page elsewhere', async () => {
		assert.equal((await as(null, `select?key=${all}`, {input: {table: 'submissions'}})).status >= 400, true);
		const elsewhere = await as(all, 'select',
			{input: {table: 'journals'}, headers: {origin: 'https://elsewhere.example'}});
		assert.equal(elsewhere.status, 403);
		assert.equal(elsewhere.headers['access-control-allow-origin'], undefined);
		const own = await as(all, 'select',
			{input: {table: 'journals'}, headers: {origin: new URL(running.address).origin}});
		assert.equal(own.status, 200);
	});

	test('are refused when unknown, run out or revoked', async () => {
		const unknown = await as(`pjk_${'a'.repeat(43)}`, 'select', {input: {table: 'journals'}});
		assert.equal(unknown.status, 401);
		assert.match(unknown.value.message, /not valid/);

		const listed = await manager.auth.keys.list();
		const script = listed.find((k) => k.name === 'Script');
		assert.ok(script.used_at);
		await assert.rejects(author.auth.keys.revoke(script.id), {status: 404});
		await assert.rejects(manager.auth.keys.revoke('not-an-id'), {status: 404});
		await manager.auth.keys.revoke(script.id);
		assert.equal((await as(all, 'select', {input: {table: 'journals'}})).status, 401);

		await running.data.own(`update local.api_keys set expires_at = now() - interval '1 second'
			where name = 'Reader'`);
		assert.equal((await as(reading, 'select', {input: {table: 'journals'}})).status, 401);
		assert.deepEqual(await manager.auth.keys.list(), []);
	});

	test('end when the password is changed', async () => {
		assert.equal((await as(authors, 'select', {input: {table: 'journals'}})).status, 200);
		await author.auth.changePassword(PASSWORD, `${PASSWORD} 2`);
		assert.equal((await as(authors, 'select', {input: {table: 'journals'}})).status, 401);
		assert.deepEqual(await author.auth.keys.list(), []);
	});

	test('end when the password is reset by a link', async () => {
		const {key} = await author.auth.keys.make(`${PASSWORD} 2`, {name: 'Again', days: 1, readOnly: true});
		const token = await accounts(running.data).link('author@example.org', 'reset');
		// A link waiting to be used changes nothing yet
		assert.equal((await as(key, 'select', {input: {table: 'journals'}})).status, 200);
		await author.auth.accept(token, `${PASSWORD} 2`);
		assert.equal((await as(key, 'select', {input: {table: 'journals'}})).status, 401);
	});

	test('are limited in number', async () => {
		const make = (n) => author.auth.keys.make(`${PASSWORD} 2`, {name: `k${n}`, days: 1, readOnly: true});
		for (let n = 0; n < 20; n += 1) await make(n);
		await assert.rejects(make(20), {status: 409});
	});
});
