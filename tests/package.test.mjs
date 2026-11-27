// Builds the install, unzips it somewhere else and runs it with nothing of this
// computer's Node on the path, as a new user would. Windows only.
//   npm run test:package
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readdir, mkdir, writeFile, stat} from 'node:fs/promises';
import {spawn, execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {build, NODE} from '../scripts/package.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const skip = process.platform !== 'win32' && 'the install is for Windows';
const SystemRoot = process.env.SystemRoot ?? 'C:\\Windows';
let folder;
let installed;
let zip;
// Only Windows itself on the path
const env = {SystemRoot, PATH: path.join(SystemRoot, 'System32'), TEMP: tmpdir(), TMP: tmpdir()};

before(async () => {
	if (skip) return;
	folder = await mkdtemp(path.join(tmpdir(), 'pj package '));
	({file: zip} = await build({out: path.join(folder, 'built')}));
	const target = path.join(folder, 'some where else');
	await mkdir(target);
	execFileSync(path.join(SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', target]);
	installed = path.join(target, 'plainjournal');
	env.LOCALAPPDATA = path.join(folder, 'local app data');
});
after(async () => {
	if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
});

const command = (...args) => execFileSync(path.join(SystemRoot, 'System32', 'cmd.exe'),
	['/d', '/c', 'plainjournal.cmd', ...args], {cwd: installed, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});

function launch() {
	return new Promise((resolve, reject) => {
		const child = spawn(path.join(installed, 'node.exe'), [path.join(installed, 'server', 'main.mjs'), 'start'],
			{cwd: installed, env, stdio: ['ignore', 'pipe', 'pipe']});
		let said = '';
		const hear = (part) => {
			said += part;
			const found = /running at (\S+)/.exec(said);
			if (found) resolve({child, address: found[1], stop: () => new Promise((done) => {
				child.once('exit', done);
				child.kill();
			})});
		};
		child.stdout.on('data', hear);
		child.stderr.on('data', hear);
		child.once('exit', (code) => reject(new Error(`stopped early (${code}): ${said}`)));
	});
}
function visitor(address) {
	const kept = new Map();
	return createServerSite({base: address.replace(/\/$/, ''), storage: browserStorage(() => ({
		getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
}

test('holds only what is needed', {skip}, async () => {
	const top = (await readdir(installed)).sort();
	assert.deepEqual(top, ['NODE-LICENSE.txt', 'READ ME.txt', 'Start plainjournal.cmd', 'app', 'db',
		'node.exe', 'node_modules', 'package.json', 'plainjournal.cmd', 'server', 'supabase']);
	const all = (await readdir(installed, {recursive: true})).map((f) => f.replaceAll('\\', '/'));
	assert.deepEqual(all.filter((f) => /(^|\/)(\.git|\.env|tests|settings\.json|PROGRESS\.md)(\/|$)/.test(f)
		&& !f.startsWith('node_modules/')), []);
	assert.match(execFileSync(path.join(installed, 'node.exe'), ['--version'], {env, encoding: 'utf8'}),
		new RegExp(`v${NODE.version}`));
	console.log(`install file: ${((await stat(zip)).size / 1048576).toFixed(0)} MB`);
});

test('runs from a folder with spaces, sets up, keeps data and backs it up', {skip}, async () => {
	const data = path.join(env.LOCALAPPDATA, 'plainjournal');
	await mkdir(data, {recursive: true});
	await writeFile(path.join(data, 'settings.json'), '{"port": 0}');
	let running = await launch();
	const page = await fetch(running.address);
	assert.equal(page.status, 200);
	assert.match(await page.text(), /app\/local\.js/);
	const person = visitor(running.address);
	assert.equal((await person.site()).setup, true);
	const details = {journal: 'Packed Journal', slug: 'packed', review_model: 'open',
		email: 'me@example.org', password: 'a long made-up password'};
	await person.auth.setup(details);
	const [journal] = await person.store.select('journals');
	const paper = await person.store.rpc('create_submission', {p_journal: journal.id, p_title: 'Paper',
		p_abstract: '', p_author_name: 'Me'});
	const place = await person.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'txt'});
	await person.store.upload(place, new TextEncoder().encode('words'));
	assert.throws(() => command('backup'), /already running/);
	await running.stop();

	assert.match(command('backup'), /Backup made/);
	assert.match(command('reset-password', 'me@example.org'), /#\/link\//);
	assert.throws(() => command('nonsense'), /unknown command/);

	running = await launch();
	const again = visitor(running.address);
	await again.auth.signIn(details.email, details.password);
	assert.equal(new TextDecoder().decode(await again.store.download(place)), 'words');
	await running.stop();
});
