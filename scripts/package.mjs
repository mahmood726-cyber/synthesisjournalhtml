// Makes the install: one folder holding everything, including Node, zipped.
// The person installing needs nothing else: unzip, then double-click.
//   npm run package
import {readFile, writeFile, mkdir, rm, cp, rename, access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
// The official Node release that goes inside. To change it, take the new number
// and checksum from https://nodejs.org/dist/vVERSION/SHASUMS256.txt
export const NODE = {version: '24.22.3', file: 'node-v24.22.3-win-x64.zip',
	sha256: 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'};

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
// The archive tool that comes with Windows, which reads and writes zip files
const tar = process.platform === 'win32'
	? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar';

/** The checked Node archive, downloaded once */
async function nodeArchive(cache) {
	const kept = path.join(cache, NODE.file);
	if (await exists(kept) && await sha256(kept) === NODE.sha256) return kept;
	await mkdir(cache, {recursive: true});
	console.log(`Downloading Node ${NODE.version}…`);
	const response = await fetch(`https://nodejs.org/dist/v${NODE.version}/${NODE.file}`);
	if (!response.ok) throw new Error(`the download answered ${response.status}`);
	await writeFile(`${kept}.part`, Buffer.from(await response.arrayBuffer()));
	const found = await sha256(`${kept}.part`);
	if (found !== NODE.sha256) {
		await rm(`${kept}.part`);
		throw new Error(`the downloaded file is not the expected one (${found}); nothing was built`);
	}
	await rename(`${kept}.part`, kept);
	return kept;
}

export async function build({out = path.join(root, 'dist-local'), cache = path.join(root, 'dist-local', 'cache')} = {}) {
	const archive = await nodeArchive(cache);
	const folder = path.join(out, 'plainjournal');
	await rm(folder, {recursive: true, force: true});
	await mkdir(folder, {recursive: true});
	for (const part of PARTS) {
		await mkdir(path.dirname(path.join(folder, part)), {recursive: true});
		await cp(path.join(root, part), path.join(folder, part), {recursive: true});
	}

	// Only the program and its licence are taken from the Node archive
	const opened = path.join(out, 'node-opened');
	await rm(opened, {recursive: true, force: true});
	await mkdir(opened, {recursive: true});
	const inside = NODE.file.replace(/\.zip$/, '');
	execFileSync(tar, ['-xf', archive, '-C', opened, `${inside}/node.exe`, `${inside}/LICENSE`]);
	await cp(path.join(opened, inside, 'node.exe'), path.join(folder, 'node.exe'));
	await cp(path.join(opened, inside, 'LICENSE'), path.join(folder, 'NODE-LICENSE.txt'));
	await rm(opened, {recursive: true, force: true});

	const {version} = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
	await writeFile(path.join(folder, 'package.json'),
		`${JSON.stringify({name: 'plainjournal', private: true, type: 'module', version}, null, '\t')}\n`);
	await writeFile(path.join(folder, 'Start plainjournal.cmd'), START);
	await writeFile(path.join(folder, 'plainjournal.cmd'), COMMAND);
	const readme = (await readFile(path.join(root, 'docs', 'install.txt'), 'utf8')).replace(/\r?\n/g, '\r\n');
	await writeFile(path.join(folder, 'READ ME.txt'), readme);

	const zip = path.join(out, 'plainjournal-windows.zip');
	await rm(zip, {force: true});
	execFileSync(tar, ['-a', '-cf', zip, '-C', out, 'plainjournal']);
	return {folder, zip};
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	build().then(
		({zip}) => console.log(`Install file: ${zip}`),
		(error) => {
			console.error(error.message);
			process.exit(1);
		});
}
