// Makes the folder to put on any static web host: the screens, pointed at one
// hosted service and one journal. Only public values are written into it.
import {readFile, writeFile, mkdir, rm, readdir, copyFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const app = fileURLToPath(new URL('../app/', import.meta.url));
// Parts of the demo, which a real journal must not carry
const DEMO_ONLY = new Set(['main.js', 'store.js', 'demo-data.js', 'look.js', 'index.html', 'hosted.html',
	// and of the self-contained server
	'sql-verbs.js', 'local.js', 'local.html', 'local-pages.js', 'server-store.js', 'api.html', 'api.js']);
const MARK = '.plainjournal-build';
const THEMES = ['harbour', 'moss', 'plum', 'night'];

const escape = (value) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Refuses anything that would hand every visitor the keys to the database */
export function checkPublicKey(key) {
	if (typeof key !== 'string' || !key) throw new Error('give the public key with --key');
	if (key.startsWith('sb_publishable_')) return key;
	let role;
	try {
		role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role;
	} catch { /* not a token */ }
	if (role === 'anon') return key;
	throw new Error('that is not a public key. Use the "publishable" or "anon" key, '
		+ 'never the secret or service_role key');
}

export function checkAddress(value) {
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new Error('give the service address with --url, such as https://abc.supabase.co');
	}
	const local = ['127.0.0.1', 'localhost'].includes(url.hostname);
	if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
		throw new Error('the service address must start https://');
	}
	if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
		throw new Error('give only the service address, with nothing after the name');
	}
	return url.origin;
}

/** Empties a folder this script made earlier; refuses to touch any other */
async function prepare(out) {
	let found = [];
	try {
		found = await readdir(out);
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
	}
	if (found.length && !found.includes(MARK)) {
		throw new Error(`${out} holds other files; choose an empty folder`);
	}
	for (const name of found) await rm(path.join(out, name), {recursive: true, force: true});
	await mkdir(out, {recursive: true});
	await writeFile(path.join(out, MARK), '');
}

async function copy(from, to) {
	await mkdir(to, {recursive: true});
	for (const entry of await readdir(from, {withFileTypes: true})) {
		if (from === app && DEMO_ONLY.has(entry.name)) continue;
		const source = path.join(from, entry.name);
		if (entry.isDirectory()) await copy(source, path.join(to, entry.name));
		else await copyFile(source, path.join(to, entry.name));
	}
}

export async function build({url, key, journal, name, theme = 'harbour', out}) {
	const service = checkAddress(url);
	checkPublicKey(key);
	if (!/^[a-z0-9-]{2,40}$/.test(journal ?? '')) {
		throw new Error('give the journal’s short name with --journal (small letters, figures, hyphens)');
	}
	if (!name?.trim()) throw new Error('give the journal’s name with --name');
	if (!THEMES.includes(theme)) throw new Error(`--theme is one of ${THEMES.join(', ')}`);
	await prepare(out);
	await copy(app, path.join(out, 'app'));
	const config = {url: service, key, journal, name: name.trim(), theme};
	await writeFile(path.join(out, 'app', 'config.js'),
		`// Written by scripts/build-site.mjs. Public values only.\nexport default ${JSON.stringify(config, null, '\t')};\n`);
	const page = (await readFile(path.join(app, 'hosted.html'), 'utf8'))
		.replace('__SERVICE__', service)
		.replaceAll('__NAME__', () => escape(config.name));
	await writeFile(path.join(out, 'index.html'), page);
	// Read by Netlify and Cloudflare Pages; set the same headers on other hosts
	await writeFile(path.join(out, '_headers'), ['/*', "  Content-Security-Policy: frame-ancestors 'none'",
		'  X-Content-Type-Options: nosniff', '  Referrer-Policy: no-referrer', ''].join('\n'));
	return config;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const options = {};
	const args = process.argv.slice(2);
	for (let i = 0; i < args.length; i += 2) {
		const option = args[i].replace(/^--/, '');
		if (!['url', 'key', 'journal', 'name', 'theme', 'out'].includes(option) || args[i + 1] === undefined) {
			console.error(`Not understood: ${args[i]}\nSee docs/hosting.md`);
			process.exit(1);
		}
		options[option] = args[i + 1];
	}
	options.out = path.resolve(options.out ?? 'dist');
	build(options).then(
		() => console.log(`Site written to ${options.out}. Put the contents of that folder on your web host.`),
		(error) => {
			console.error(error.message);
			process.exit(1);
		});
}
