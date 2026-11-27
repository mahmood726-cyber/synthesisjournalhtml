// Makes the install: one folder holding everything, including Node, in one file.
// The person installing needs nothing else.
//   npm run package                 Windows: unzip, then double-click
//   npm run package -- linux        a server: unpack, then run install.sh
import {readFile, writeFile, mkdir, rm, cp, rename, access, chmod} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
// What goes inside, from the official releases. To change a version, take the new
// number and checksum from the publisher:
//   https://nodejs.org/dist/vVERSION/SHASUMS256.txt
//   https://github.com/caddyserver/caddy/releases (checksums file)
export const NODE = {version: '24.22.3'};
export const CADDY = {version: '2.11.9'};
const DOWNLOADS = {
	windows: {node: {file: `node-v${NODE.version}-win-x64.zip`,
		sha256: 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'}},
	linux: {
		node: {file: `node-v${NODE.version}-linux-x64.tar.xz`,
			sha256: '4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb'},
		// The web server that obtains and renews the HTTPS certificate
		caddy: {file: `caddy_${CADDY.version}_linux_amd64.tar.gz`,
			sha256: '5b8cb7faf8726a2028ad96a66e54e6e81e8f361bc6175e5d22bbd997cc5177fb'},
	},
};
const ADDRESS = {
	node: (file) => `https://nodejs.org/dist/v${NODE.version}/${file}`,
	caddy: (file) => `https://github.com/caddyserver/caddy/releases/download/v${CADDY.version}/${file}`,
};

// Everything the program needs, and nothing else
const PARTS = [
	'app', 'db', 'server',
	'supabase/functions/send-mail/handler.js',
	'node_modules/@electric-sql/pglite/package.json',
	'node_modules/@electric-sql/pglite/LICENSE',
	'node_modules/@electric-sql/pglite/dist',
	'node_modules/nodemailer',
];

const START = ['@echo off', 'title plainjournal', '"%~dp0node.exe" "%~dp0server\\main.mjs" start --open',
	'if errorlevel 1 pause', ''].join('\r\n');
const COMMAND = ['@echo off', '"%~dp0node.exe" "%~dp0server\\main.mjs" %*', ''].join('\r\n');

const exists = (file) => access(file).then(() => true, () => false);
const sha256 = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
// On Windows, the archive tool that comes with it, which also writes zip files
const tar = process.platform === 'win32'
	? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** A checked download, fetched once */
async function download(cache, kind, {file, sha256: wanted}) {
	const kept = path.join(cache, file);
	if (await exists(kept) && await sha256(kept) === wanted) return kept;
	await mkdir(cache, {recursive: true});
	console.log(`Downloading ${file}…`);
	const response = await fetch(ADDRESS[kind](file));
	if (!response.ok) throw new Error(`the download answered ${response.status}`);
	await writeFile(`${kept}.part`, Buffer.from(await response.arrayBuffer()));
	const found = await sha256(`${kept}.part`);
	if (found !== wanted) {
		await rm(`${kept}.part`);
		throw new Error(`${file} is not the expected file (${found}); nothing was built`);
	}
	await rename(`${kept}.part`, kept);
	return kept;
}

/** Takes just the named files out of an archive into the folder being built */
async function take(out, archive, wanted) {
	const opened = path.join(out, 'opened');
	await rm(opened, {recursive: true, force: true});
	await mkdir(opened, {recursive: true});
	execFileSync(tar, ['-xf', archive, '-C', opened, ...wanted.map(([from]) => from)]);
	for (const [from, to] of wanted) await cp(path.join(opened, from), to);
	await rm(opened, {recursive: true, force: true});
}

export async function build({target = 'windows', out = path.join(root, 'dist-local'),
	cache = path.join(root, 'dist-local', 'cache')} = {}) {
	const needed = DOWNLOADS[target];
	if (!needed) throw new Error('the target is "windows" or "linux"');
	const archives = {};
	for (const [kind, file] of Object.entries(needed)) archives[kind] = await download(cache, kind, file);

	const holder = path.join(out, target);
	const folder = path.join(holder, 'plainjournal');
	await rm(holder, {recursive: true, force: true});
	await mkdir(folder, {recursive: true});
	for (const part of PARTS) {
		await mkdir(path.dirname(path.join(folder, part)), {recursive: true});
		await cp(path.join(root, part), path.join(folder, part), {recursive: true});
	}
	const {version} = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
	await writeFile(path.join(folder, 'package.json'),
		`${JSON.stringify({name: 'plainjournal', private: true, type: 'module', version}, null, '\t')}\n`);
	/** A text file with the line endings its system expects */
	const text = async (from, to, ending) => writeFile(path.join(folder, to),
		(await readFile(path.join(root, from), 'utf8')).replace(/\r?\n/g, ending));
	const inside = needed.node.file.replace(/\.(zip|tar\.xz)$/, '');

	let file;
	if (target === 'windows') {
		await take(out, archives.node, [[`${inside}/node.exe`, path.join(folder, 'node.exe')],
			[`${inside}/LICENSE`, path.join(folder, 'NODE-LICENSE.txt')]]);
		await writeFile(path.join(folder, 'Start plainjournal.cmd'), START);
		await writeFile(path.join(folder, 'plainjournal.cmd'), COMMAND);
		await text('docs/install.txt', 'READ ME.txt', '\r\n');
		file = path.join(out, 'plainjournal-windows.zip');
		await rm(file, {force: true});
		execFileSync(tar, ['-a', '-cf', file, '-C', holder, 'plainjournal']);
	} else {
		await take(out, archives.node, [[`${inside}/bin/node`, path.join(folder, 'node')],
			[`${inside}/LICENSE`, path.join(folder, 'NODE-LICENSE.txt')]]);
		await take(out, archives.caddy, [['caddy', path.join(folder, 'caddy')],
			['LICENSE', path.join(folder, 'CADDY-LICENSE.txt')]]);
		for (const program of ['node', 'caddy']) await chmod(path.join(folder, program), 0o755);
		await text('scripts/install.sh', 'install.sh', '\n');
		await text('docs/server.md', 'READ ME.txt', '\n');
		file = path.join(out, 'plainjournal-linux.tar.gz');
		await rm(file, {force: true});
		execFileSync(tar, ['-czf', file, '-C', holder, 'plainjournal']);
	}
	return {folder, file};
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	build({target: process.argv[2] ?? 'windows'}).then(
		({file}) => console.log(`Install file: ${file}`),
		(error) => {
			console.error(error.message);
			process.exit(1);
		});
}
