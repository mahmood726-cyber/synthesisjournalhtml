// A journal installed on a real Linux server by scripts/install.sh, used over
// HTTPS. Run by .github/workflows/server.yml on a throwaway machine: it changes
// system files, so never run it on a computer you care about.
//   INSTALL_DIR=/path/to/unpacked NODE_EXTRA_CA_CERTS=root.crt npm run test:server
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import http from 'node:http';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {statementsVia} from './harness.mjs';

const folder = process.env.INSTALL_DIR;
assert.ok(folder && process.platform === 'linux' && process.env.CI,
	'runs only on the build server, with INSTALL_DIR set');
const HOME = 'https://journal.test/';
const PASSWORD = 'a long made-up password';
const sudo = (...args) => execFileSync('sudo', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function visitor() {
	const kept = new Map();
	return createServerSite({base: HOME.replace(/\/$/, ''), storage: browserStorage(() => ({
		getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
}
async function up() {
	for (let i = 0; i < 90; i += 1) {
		const ok = await fetch(`${HOME}api/site`).then((r) => r.ok, () => false);
		if (ok) return;
		await wait(1000);
	}
	throw new Error(`the journal did not answer:\n${sudo('plainjournal', 'logs')}`);
}
const pdf = (words) => new TextEncoder().encode(`%PDF-1.7\n${words}\n`);

let manager;
let published;

test('answers over HTTPS only, and the program itself only on this machine', async () => {
	await up();
	const page = await fetch(HOME);
	assert.equal(page.status, 200);
	assert.match(page.headers.get('strict-transport-security'), /max-age/);
	assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
	const plain = await new Promise((resolve) => http.get('http://journal.test/', resolve));
	assert.equal(plain.statusCode, 308);
	assert.equal(plain.headers.location, HOME);
	const listening = sudo('ss', '-Hltn', 'sport = :8321').trim().split('\n');
	assert.equal(listening.length, 1);
	assert.match(listening[0], /127\.0\.0\.1:8321/);
	for (const service of ['plainjournal', 'plainjournal-https']) {
		assert.equal(sudo('systemctl', 'show', '-p', 'User', '--value', service).trim(), service);
	}
	assert.equal(sudo('stat', '-c', '%a %U', '/var/lib/plainjournal').trim(), '700 plainjournal');
	assert.equal(sudo('stat', '-c', '%a %U', '/var/lib/plainjournal/settings.json').trim(), '600 plainjournal');
});

test('is set up only with the code from the server', async () => {
	manager = visitor();
	const about = await manager.site();
	assert.deepEqual([about.setup, about.code], [true, true]);
	const details = {journal: 'Server Journal', slug: 'server', review_model: 'open',
		email: 'manager@example.org', password: PASSWORD};
	await assert.rejects(manager.auth.setup(details), /set-up code/);
	const code = sudo('plainjournal', 'setup-code').trim();
	await manager.auth.setup({...details, code});
	assert.match(sudo('plainjournal', 'setup-code'), /already set up/);
});

test('carries a manuscript to a public web page', async () => {
	const {link} = await manager.auth.invite('author@example.org');
	assert.ok(link.startsWith(`${HOME}#/link/`));
	const author = visitor();
	await author.auth.accept(link.split('#/link/')[1], PASSWORD);
	const [journal] = await manager.store.select('journals');
	const paper = await author.store.rpc('create_submission', {p_journal: journal.id, p_title: 'A server trial',
		p_abstract: 'Made up.', p_author_name: 'Ada Author'});
	const file = await author.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'});
	await author.store.upload(file, pdf('manuscript'));
	await statementsVia(author.store, paper);
	await author.store.rpc('submit_submission', {p_submission: paper});
	const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
	await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
		p_decision: 'accept', p_letter: 'Yes.', p_reviews_seen: [], p_requests_seen: []});
	const final = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
	await manager.store.upload(final, pdf('the article'));
	await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(),
		p_details: JSON.stringify({proof_reason: 'Made-up test paper; no proof was sent.'})});

	assert.match(await (await fetch(`${HOME}journal/`)).text(), /A server trial/);
	const page = await (await fetch(`${HOME}journal/articles/${paper}/`)).text();
	assert.match(page, new RegExp(`citation_pdf_url" content="${HOME}journal/articles/${paper}/article\\.pdf`));
	const download = await fetch(`${HOME}journal/articles/${paper}/article.pdf`);
	assert.equal(download.headers.get('content-type'), 'application/pdf');
	assert.deepEqual(new Uint8Array(await download.arrayBuffer()), pdf('the article'));
	published = {paper, file};
});

const intact = async () => {
	await up();
	await manager.auth.signIn('manager@example.org', PASSWORD);
	assert.equal((await manager.store.select('articles'))[0].title, 'A server trial');
	assert.deepEqual(await manager.store.download(published.file), pdf('manuscript'));
};

test('a second program cannot open the data while the service runs', () => {
	assert.throws(() => sudo('runuser', '-u', 'plainjournal', '--', '/opt/plainjournal/node',
		'/opt/plainjournal/server/main.mjs', 'backup', '--data', '/var/lib/plainjournal'),
	(error) => /already running/.test(error.stderr));
});

test('comes back after being killed', async () => {
	sudo('systemctl', 'kill', '--signal=SIGKILL', 'plainjournal');
	await wait(8000);
	await intact();
});

const backups = () => sudo('ls', '/var/lib/plainjournal/backups').split('\n').filter(Boolean);

test('backs up and restores with one command', async () => {
	assert.match(sudo('plainjournal', 'backup'), /Backup made/);
	await intact();
	const latest = backups().filter((n) => n.endsWith('by-hand')).at(-1);
	assert.match(sudo('plainjournal', 'restore', `/var/lib/plainjournal/backups/${latest}`), /Restored/);
	await intact();
});

test('updates by running the installer again, keeping the address and the data', async () => {
	await wait(1100); // backups are named to the second
	const before = backups().length;
	const said = sudo('bash', `${folder}/install.sh`, '--local-certificate');
	assert.match(said, /updated and running at https:\/\/journal\.test\//);
	assert.doesNotMatch(said, /set-up code/);
	assert.ok(backups().length > before);
	await intact();
});

const installer = () => sudo('bash', `${folder}/install.sh`, '--local-certificate');
const SETTINGS = '/var/lib/plainjournal/settings.json';
const asJournal = (script) => sudo('runuser', '-u', 'plainjournal', '--', 'sh', '-c', script);

test('never writes through a link the journal’s user left in its folder', async () => {
	const target = '/etc/profile.d/pj-must-not-appear.sh';
	asJournal(`cp ${SETTINGS} /var/lib/plainjournal/kept.json && ln -sf ${target} ${SETTINGS}`);
	assert.throws(installer, (error) => /not an ordinary file/.test(error.stderr));
	assert.throws(() => sudo('test', '-e', target));
	asJournal(`rm ${SETTINGS} && mv /var/lib/plainjournal/kept.json ${SETTINGS}`);
	await intact();
});

test('refuses a port that would add lines to the web server’s settings', async () => {
	const before = sudo('cat', '/etc/plainjournal/Caddyfile');
	asJournal(`cp ${SETTINGS} /var/lib/plainjournal/kept.json && printf '%s' '{"port":"8321\n}\nevil.test {"}' > ${SETTINGS}`);
	assert.throws(installer, (error) => /port/.test(error.stderr));
	assert.equal(sudo('cat', '/etc/plainjournal/Caddyfile'), before);
	asJournal(`mv /var/lib/plainjournal/kept.json ${SETTINGS}`);
	await intact();
});

test('keeps the last version that worked when an update is run twice', async () => {
	installer();
	sudo('test', '!', '-e', '/opt/plainjournal/.unproven');
	sudo('test', '-d', '/opt/plainjournal.old');
	await intact();
});
