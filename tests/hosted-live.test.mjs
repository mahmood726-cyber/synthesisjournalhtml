// The hosted parts against a real Supabase service running on this computer or a
// build server: real sign-in e-mails, row rules, file store and upload function,
// then the built site in a real browser.
//
// Needs a throwaway service: it makes journals and accounts. Never point it at a
// service holding real data. Start one with:
//   npm run hosted:prepare && supabase start
// and set API_URL, PUBLISHABLE_KEY (or ANON_KEY), SECRET_KEY (or
// SERVICE_ROLE_KEY), MAILPIT_URL and DB_URL, as "supabase status -o env" prints
// them. psql must be installed. For e-mail, supabase/functions/.env must point the
// mail function at this test's stand-in (see .github/workflows/hosted.yml), and
// MAIL_CRON_SECRET must be set here to the same value.
import {test, before, after, describe} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createAuth, browserStorage} from '../app/hosted-auth.js';
import {createStore} from '../app/hosted-store.js';
import {build} from '../scripts/build-site.mjs';
import {statementsVia} from './harness.mjs';
import {fillStatements} from './ui-statements.mjs';

const env = process.env;
const url = env.API_URL;
const key = env.PUBLISHABLE_KEY || env.ANON_KEY;
const secret = env.SECRET_KEY || env.SERVICE_ROLE_KEY;
const mail = env.MAILPIT_URL || env.INBUCKET_URL;
const database = env.DB_URL;
const SITE_PORT = 8100; // listed in supabase/config.toml as an allowed return address
const SITE = `http://127.0.0.1:${SITE_PORT}/`;
const run = Date.now().toString(36);

if (!url || !key || !secret || !mail || !database) {
	throw new Error('set API_URL, PUBLISHABLE_KEY or ANON_KEY, SECRET_KEY or SERVICE_ROLE_KEY, MAILPIT_URL and DB_URL');
}
// This test writes freely, so it only runs against a service on this machine
for (const service of [url, database]) {
	assert.ok(['127.0.0.1', 'localhost'].includes(new URL(service).hostname),
		'the live test runs only against a local service');
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const address = (who) => `${who}-${run}@example.org`;

/** The newest sign-in e-mail to an address: its link and code */
async function letter(to) {
	for (let tries = 0; tries < 60; tries += 1) {
		const found = await (await fetch(`${mail}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
		if (found.messages?.length) {
			const {ID} = found.messages[0];
			const {HTML} = await (await fetch(`${mail}/api/v1/message/${ID}`)).json();
			const link = /href="([^"]+)"/.exec(HTML)?.[1].replaceAll('&amp;', '&');
			const code = /<strong>(\d{6,10})<\/strong>/.exec(HTML)?.[1];
			assert.ok(link && code, `the e-mail lacks a link or a code: ${HTML}`);
			await fetch(`${mail}/api/v1/messages`, {method: 'DELETE',
				headers: {'Content-Type': 'application/json'}, body: JSON.stringify({IDs: [ID]})});
			return {link, code};
		}
		await wait(500);
	}
	throw new Error(`no e-mail arrived for ${to}`);
}

/** Where the e-mailed link sends the browser */
async function follow(link) {
	const response = await fetch(link, {redirect: 'manual'});
	const next = response.headers.get('location');
	assert.ok(next, `the link did not send the browser on: ${response.status}`);
	return next;
}

function visitor() {
	const kept = new Map();
	const storage = browserStorage(() => ({getItem: (k) => kept.get(k) ?? null,
		setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}));
	const auth = createAuth({url, key, storage, locks: null});
	return {auth, store: createStore({url, key, auth})};
}

async function signIn(who, how = 'link') {
	const person = visitor();
	await person.auth.sendLink(address(who), SITE);
	const {link, code} = await letter(address(who));
	if (how === 'link') assert.equal(await person.auth.finishLink(await follow(link)), true);
	else await person.auth.useCode(address(who), code);
	assert.equal(person.auth.user().email, address(who));
	return {...person, id: person.auth.user().id, email: address(who)};
}

/** Runs SQL as the database owner, as the dashboard's SQL editor does */
const sql = (statement) => execFileSync('psql', [database, '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement],
	{encoding: 'utf8'}).trim();

/** The statements of docs/hosting.md; every value here is made up by this test */
function makeJournal(slug, name, managerAddress) {
	const id = sql(`insert into public.journals (slug, name, review_model)
		values ('${slug}', '${name}', 'double_anonymous') returning id`).split(/\s/)[0];
	const made = sql(`insert into public.journal_roles (journal_id, user_id, role)
		select j.id, u.id, 'manager' from public.journals j, auth.users u
		where j.slug = '${slug}' and u.email = '${managerAddress}' and u.email_confirmed_at is not null`);
	assert.equal(made, 'INSERT 0 1');
	return {id};
}

const pdf = (words) => new TextEncoder().encode(`%PDF-1.7\n${words}\n`);
const inStore = async (place) => (await fetch(`${url}/storage/v1/object/authenticated/papers/${place}`,
	{headers: {apikey: secret, Authorization: `Bearer ${secret}`}})).ok;
const due = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

let manager;
let author;
let reviewer;
let stranger;
let journal;

describe('sign-in on the real service', () => {
	test('by the e-mailed link and by the code', async () => {
		manager = await signIn('manager');
		author = await signIn('author', 'code');
		reviewer = await signIn('reviewer');
		stranger = await signIn('stranger');
		journal = makeJournal(`live-${run}`, 'Live Test Journal', manager.email);
	});

	test('a link is useless in another browser', async () => {
		const asked = visitor();
		await asked.auth.sendLink(address('elsewhere'), SITE);
		const back = await follow((await letter(address('elsewhere'))).link);
		await assert.rejects(visitor().auth.finishLink(back), /same browser/);
		assert.equal(await asked.auth.finishLink(back), true);
	});

	test('nobody gets in with an unproved address and a password', async () => {
		const response = await fetch(`${url}/auth/v1/signup`, {method: 'POST',
			headers: {apikey: key, 'Content-Type': 'application/json'},
			body: JSON.stringify({email: address('unproved'), password: 'a-long-made-up-password-1'})});
		const body = await response.json();
		assert.equal(body.access_token, undefined, 'e-mail confirmation is switched off');
	});

	test('a token can be renewed and signing out ends the session', async () => {
		const person = await signIn('renews');
		const first = await person.auth.token();
		const second = await person.auth.refresh(first);
		assert.ok(second);
		assert.deepEqual(await person.store.select('submissions'), []);
		await person.auth.signOut();
		assert.equal(await person.auth.token(), null);
	});
});

describe('a manuscript on the real service', () => {
	let paper;
	let blind;
	let full;
	let assignment;
	const files = async () => Object.fromEntries(
		(await author.store.select('files', {submission_id: paper})).map((f) => [f.kind, f.storage_path]));

	test('the author submits, and only real files from the right person are stored', async () => {
		paper = await author.store.rpc('create_submission', {p_journal: journal.id, p_title: 'A made-up trial',
			p_abstract: 'Abstract', p_author_name: 'Ada Author', p_coauthors: '[]'});
		const add = (kind) => author.store.rpc('add_file', {p_submission: paper, p_kind: kind, p_extension: 'pdf'});
		const first = await add('manuscript');
		await assert.rejects(author.store.upload(first, new TextEncoder().encode('not a pdf')), /real PDF/);
		await assert.rejects(stranger.store.upload(first, pdf('theirs')), /not allowed/);
		await assert.rejects(visitor().store.upload(first, pdf('anyone')), /not allowed|sign in/);
		// Writing straight into the file store, round the function
		const direct = await fetch(`${url}/storage/v1/object/papers/${first}`, {method: 'POST',
			headers: {apikey: key, Authorization: `Bearer ${await author.auth.token()}`,
				'Content-Type': 'application/pdf'}, body: pdf('direct')});
		assert.equal(direct.ok, false, 'the author wrote straight into the file store');
		assert.equal(await inStore(first), false);
		await author.store.upload(first, pdf('first try'));
		await assert.rejects(author.store.upload(first, pdf('again')), /not allowed/);

		full = pdf('by Ada Author');
		blind = pdf('names removed');
		await author.store.upload(await add('manuscript'), full);
		// The replaced contents are deleted after the next upload
		assert.equal(await inStore(first), false, 'a replaced file stayed in the store');
		await author.store.upload(await add('anonymised_manuscript'), blind);
		await author.store.rpc('describe_submission', {p_submission: paper,
			p_authors: JSON.stringify([{email: author.email, affiliation: 'Nowhere'}]),
			p_competing: 'None', p_funding: ''});
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		assert.deepEqual(await author.store.download((await files()).manuscript), full);
	});

	test('other people and visitors see nothing of it', async () => {
		const {manuscript} = await files();
		for (const person of [stranger, visitor()]) {
			await assert.rejects(person.store.download(manuscript), /not allowed/);
		}
		assert.deepEqual(await stranger.store.select('submissions'), []);
		await assert.rejects(visitor().store.select('submissions'), /permission denied|not allowed/);
		await assert.rejects(visitor().store.rpc('submit_submission', {p_submission: paper}), /permission denied|not allowed/);
		await assert.rejects(stranger.store.rpc('store_removed'), /permission denied|not allowed/);
	});

	test('a reviewer gets only the copy with names removed, then sends a review', async () => {
		const paths = await files();
		await manager.store.rpc('add_reviewer', {p_journal: journal.id, p_email: reviewer.email, p_name: 'Rui Reviewer'});
		const choices = await manager.store.rpc('reviewer_choices', {p_submission: paper});
		assert.equal(choices.find((c) => c.user_id === reviewer.id)?.full_name, 'Rui Reviewer');
		assignment = await manager.store.rpc('invite_reviewer',
			{p_submission: paper, p_reviewer: reviewer.id, p_due: due});
		await reviewer.store.rpc('respond_to_invitation', {p_assignment: assignment, p_accept: true});
		assert.deepEqual(await reviewer.store.download(paths.anonymised_manuscript), blind);
		await assert.rejects(reviewer.store.download(paths.manuscript), /not allowed/);
		// Double-anonymous: asking for the authors is refused outright
		await assert.rejects(reviewer.store.rpc('author_names', {p_submission: paper}), /not allowed/);
		await reviewer.store.rpc('submit_review', {p_assignment: assignment, p_to_author: 'Report drop-outs.',
			p_to_editor: 'PRIVATE', p_recommendation: 'accept'});
		const [mine] = await reviewer.store.select('review_assignments', {id: assignment});
		assert.ok(mine.due_date instanceof Date && mine.invited_at instanceof Date);
	});

	test('the editor decides and publishes, and anyone can read the article', async () => {
		const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Accepted.', p_reviews_seen: [assignment], p_requests_seen: []});
		const feedback = await author.store.rpc('author_feedback', {p_submission: paper});
		assert.match(JSON.stringify(feedback), /Report drop-outs/);
		assert.doesNotMatch(JSON.stringify(feedback), /PRIVATE|Rui/);
		const published = await manager.store.rpc('add_file',
			{p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(published, pdf('the article'));
		await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(),
			p_details: JSON.stringify({volume: '1', doi: '10.1234/made.up',
			proof_reason: 'Made-up test paper; no proof was sent.'})});
		const anyone = visitor().store;
		const [article] = await anyone.select('articles', {journal_id: journal.id});
		assert.equal(article.volume, '1');
		assert.ok(article.published_at instanceof Date);
		assert.deepEqual(await anyone.download(article.file_path), pdf('the article'));
		await assert.rejects(anyone.download((await files()).manuscript), /not allowed/);
		assert.ok((await manager.store.select('audit_log', {submission_id: paper})).length > 0);
	});

	test('a manager imports an old article with its file', async () => {
		const place = await manager.store.rpc('import_prepare',
			{p_journal: journal.id, p_source_id: 'old1', p_extension: 'pdf'});
		await manager.store.upload(place, pdf('old article'));
		const id = await manager.store.rpc('import_article', {p_journal: journal.id, p_source_id: 'old1',
			p_details: JSON.stringify({title: 'Old article', published: '2020-01-02',
				authors: [{name: 'Old Author'}]})});
		const [article] = await visitor().store.select('articles', {submission_id: id});
		assert.equal(article.imported, true);
		assert.deepEqual(await visitor().store.download(article.file_path), pdf('old article'));
		const listed = await manager.store.rpc('imported_articles', {p_journal: journal.id});
		assert.deepEqual(listed, [{source_id: 'old1', title: 'Old article'}]);
	});

	test('lists longer than one answer arrive whole', async () => {
		sql(`insert into public.journals (slug, name)
			select 'many-${run}-' || n, 'Journal ' || n from generate_series(1, 1005) n`);
		const all = await visitor().store.select('journals');
		assert.equal(all.filter((j) => j.slug.startsWith(`many-${run}-`)).length, 1005);
	});
});

describe('automatic e-mail on the real service', () => {
	const received = [];
	let standIn;

	before(async () => {
		assert.ok(env.MAIL_CRON_SECRET, 'set MAIL_CRON_SECRET');
		// Takes the place of the e-mail service; the function runs in a container
		standIn = createServer((request, response) => {
			let body = '';
			request.on('data', (part) => (body += part));
			request.on('end', () => {
				received.push({path: request.url, headers: request.headers, body: JSON.parse(body)});
				response.writeHead(200, {'Content-Type': 'application/json'});
				response.end('{"id":"stand-in"}');
			});
		});
		await new Promise((resolve) => standIn.listen(8101, '0.0.0.0', resolve));
	});
	after(() => {
		sql("select cron.unschedule(jobid) from cron.job where jobname = 'plainjournal-mail'");
		standIn.close();
	});

	test('the function answers nobody without the secret', async () => {
		for (const headers of [{}, {apikey: secret, Authorization: `Bearer ${secret}`}, {'x-cron-secret': 'guess'}]) {
			const response = await fetch(`${url}/functions/v1/send-mail`, {method: 'POST', headers});
			assert.equal(response.status, 401, await response.text());
		}
	});

	test('the scheduled job sends a new invitation once', async () => {
		await manager.store.rpc('set_automatic_mail', {p_journal: journal.id, p_on: true});
		const paper = await author.store.rpc('create_submission', {p_journal: journal.id,
			p_title: 'A paper to be reviewed', p_abstract: '', p_author_name: 'Ada Author'});
		for (const [kind, words] of [['manuscript', 'second paper'], ['anonymised_manuscript', 'second, blind']]) {
			await author.store.upload(await author.store.rpc('add_file',
				{p_submission: paper, p_kind: kind, p_extension: 'pdf'}), pdf(words));
		}
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		await manager.store.rpc('invite_reviewer', {p_submission: paper, p_reviewer: reviewer.id, p_due: due});

		// The guide's own SQL, on a quicker timetable
		const script = (await readFile(new URL('../db/hosted/schedule-mail.sql', import.meta.url), 'utf8'))
			.replace("'SERVICE_ADDRESS'", "'http://kong:8000'")
			.replace("'CRON_SECRET'", `'${env.MAIL_CRON_SECRET}'`)
			.replace("'* * * * *'", "'5 seconds'");
		execFileSync('psql', [database, '-v', 'ON_ERROR_STOP=1', '-q'], {input: script, encoding: 'utf8'});

		for (let tries = 0; tries < 90 && !received.length; tries += 1) await wait(1000);
		assert.ok(received.length, `nothing was sent. Calls: ${sql(
			'select coalesce(json_agg(r), \'[]\') from (select status_code, error_msg, content from net._http_response order by id desc limit 3) r')}`);
		await wait(11000); // two more turns of the job
		assert.equal(received.length, 1);
		const [{path: at, headers, body}] = received;
		assert.equal(at, '/emails');
		assert.equal(headers.authorization, 'Bearer made-up-mail-key');
		assert.deepEqual(body.to, [reviewer.email]);
		assert.match(body.subject, /Invitation to review for Live Test Journal/);
		assert.match(body.text, /A paper to be reviewed[\s\S]*http:\/\/127\.0\.0\.1:8100\//);
		const messages = await manager.store.select('messages', {submission_id: paper});
		assert.ok(messages[0].sent_at instanceof Date, JSON.stringify(messages));
	});
});

describe('the built site in a browser', () => {
	let folder;
	let server;
	let browser;
	let page;
	const problems = [];

	before(async () => {
		const editor = await signIn('site-manager');
		makeJournal(`site-${run}`, 'Browser Test Journal', editor.email);
		folder = await mkdtemp(path.join(tmpdir(), 'pj-live-'));
		const out = path.join(folder, 'dist');
		await build({url: new URL(url).origin, key, journal: `site-${run}`, name: 'Browser Test Journal', out});
		const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css'};
		server = createServer(async (request, response) => {
			const wanted = new URL(request.url, SITE).pathname;
			const file = path.join(out, wanted === '/' ? 'index.html' : wanted);
			try {
				if (!file.startsWith(out + path.sep)) throw new Error('outside');
				const body = await readFile(file);
				response.writeHead(200, {'Content-Type': types[path.extname(file)] ?? 'application/octet-stream'});
				response.end(body);
			} catch {
				response.writeHead(404);
				response.end();
			}
		});
		await new Promise((resolve) => server.listen(SITE_PORT, '127.0.0.1', resolve));
		browser = await chromium.launch({channel: env.BROWSER_CHANNEL ?? 'chrome'});
		page = await browser.newPage({acceptDownloads: true});
		page.setDefaultTimeout(30000);
		page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
		page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
		page.on('request', (r) => {
			const ours = [SITE, `${new URL(url).origin}/`].some((o) => r.url().startsWith(o));
			if (!ours && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
		});
		await writeFile(path.join(folder, 'full.txt'), 'by Bea');
		await writeFile(path.join(folder, 'blind.txt'), 'names removed');
	});
	after(async () => {
		await browser?.close();
		server?.close();
		if (folder) await rm(folder, {recursive: true, force: true});
	});

	const heading = (name) => page.getByRole('heading', {level: 1, name});
	const message = (text) => page.locator('#message', {hasText: text}).waitFor();

	test('an author signs in by the link, submits, downloads and signs out', async () => {
		await page.goto(SITE);
		await heading('Browser Test Journal').waitFor();
		await page.getByRole('link', {name: 'Sign in'}).click();
		await page.getByLabel('Your e-mail address').fill(address('bea'));
		await page.getByRole('button', {name: 'E-mail me a sign-in link'}).click();
		await message('E-mail sent');
		await page.goto((await letter(address('bea'))).link);
		await message('Signed in.');
		await heading('To do').waitFor();
		assert.doesNotMatch(page.url(), /code=/);
		await page.getByRole('link', {name: 'Start a submission'}).click();
		await page.getByLabel('Title').fill('Hosted browser test');
		await page.getByLabel('Abstract').fill('Made up.');
		await page.getByLabel('Your name as it should appear').fill('Bea Author');
		await page.getByLabel('Competing interests').fill('None');
		await page.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'full.txt'));
		await page.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'blind.txt'));
		await fillStatements(page);
		await page.getByRole('button', {name: 'Check and submit'}).click();
		await page.locator('#yes').click();
		await message('Submitted.');
		const download = page.waitForEvent('download');
		await page.getByRole('button', {name: 'Download: Manuscript', exact: true}).click();
		assert.equal(await readFile(await (await download).path(), 'utf8'), 'by Bea');
		await page.getByRole('button', {name: 'Sign out'}).click();
		await heading('Browser Test Journal').waitFor();
		assert.equal(await page.getByRole('link', {name: 'Your manuscripts'}).count(), 0);
		await page.reload();
		await heading('Browser Test Journal').waitFor();
		assert.equal(await page.getByRole('button', {name: 'Sign out'}).count(), 0);
	});

	test('the author comes back with a code and finds the paper', async () => {
		await wait(1500); // the service allows one e-mail a second to an address
		await page.getByRole('link', {name: 'Sign in'}).click();
		await page.getByLabel('Your e-mail address').fill(address('bea'));
		await page.getByRole('button', {name: 'E-mail me a sign-in link'}).click();
		await message('E-mail sent');
		await page.getByLabel('Code from the e-mail').fill((await letter(address('bea'))).code);
		await page.getByRole('button', {name: 'Sign in with the code'}).click();
		await heading('To do').waitFor();
		await page.locator('#nav').getByRole('link', {name: 'Your manuscripts'}).click();
		await page.getByRole('link', {name: 'Hosted browser test'}).waitFor();
	});

	test('a manager switches automatic sending on and off', async () => {
		await page.getByRole('button', {name: 'Sign out'}).click();
		await page.getByRole('link', {name: 'Sign in'}).click();
		await wait(1500);
		await page.getByLabel('Your e-mail address').fill(address('site-manager'));
		await page.getByRole('button', {name: 'E-mail me a sign-in link'}).click();
		await message('E-mail sent');
		await page.getByLabel('Code from the e-mail').fill((await letter(address('site-manager'))).code);
		await page.getByRole('button', {name: 'Sign in with the code'}).click();
		await message('Signed in.');
		await page.getByRole('link', {name: 'Editorial desk'}).click();
		await page.getByRole('link', {name: 'Messages'}).click();
		await page.getByRole('button', {name: 'Send new messages automatically'}).click();
		await page.locator('#yes').click();
		await message('Automatic sending is on.');
		await page.getByRole('button', {name: 'Stop sending automatically'}).click();
		await message('Automatic sending is off.');
	});

	test('no script errors, warnings or requests to other places', () => {
		assert.deepEqual(problems, []);
	});
});
