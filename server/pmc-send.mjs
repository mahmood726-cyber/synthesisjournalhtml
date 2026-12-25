// Sends finished PubMed Central packages (one zip per article) to the SFTP account that PMC gives a
// journal after approval. It uses the ssh program already on the computer, so no key or password is
// stored by the journal: "pmcDelivery" in settings.json names only the host, user and key file.
//   node server/main.mjs pmc-send <folder>        sends the newest revision of each package in the folder, one at a time
import {readdir, lstat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';

// PMC: .zip files only, no spaces or special characters, nothing nested
const PACKAGE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/;

/** Reads and checks the delivery settings; says what is missing rather than guessing */
export function deliverySettings(settings) {
	const given = settings?.pmcDelivery;
	if (!given || typeof given !== 'object') {
		throw new Error('"pmcDelivery" is not filled in in settings.json. PubMed Central gives a journal an SFTP account '
			+ 'only after it accepts the journal; then add {"host": "...", "user": "...", "keyFile": "...", "directory": "..."}.');
	}
	for (const field of ['host', 'user', 'keyFile']) {
		if (typeof given[field] !== 'string' || !given[field].trim()) throw new Error(`"pmcDelivery.${field}" is not filled in`);
	}
	// A host or user starting with "-" would be read by ssh as an option
	for (const field of ['host', 'user']) {
		if (!/^[A-Za-z0-9][A-Za-z0-9._@-]*$/.test(given[field])) throw new Error(`"pmcDelivery.${field}" is not a plain name`);
	}
	const directory = typeof given.directory === 'string' ? given.directory.trim() : '';
	if (/[\x00-\x1f\x7f"\\]/.test(directory) || directory.startsWith('-')) throw new Error('"pmcDelivery.directory" has a character that is not allowed');
	const port = given.port === undefined || given.port === null || given.port === '' ? 22 : Number(given.port);
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('\"pmcDelivery.port\" must be an integer from 1 to 65535');
	return {host: given.host, user: given.user, keyFile: given.keyFile, directory, port};
}

// The "download all" file holds one zip per article inside it, which PMC does not accept
const BUNDLE = /-packages( \(\d+\))?\.zip$/;
const REVISION = /^(.*?)(?:\.r(\d+))?\.zip$/;

/** Of each article's files only the newest revision, so an old one never follows its correction */
function newest(names) {
	const latest = new Map();
	for (const name of names) {
		const [, base, number] = REVISION.exec(name);
		const revision = Number(number ?? 0);
		if (!latest.has(base) || latest.get(base).revision < revision) latest.set(base, {name, revision});
	}
	return [...latest.values()].map((one) => one.name).sort();
}

/** Only well-named zips, in a stable order; anything else in the folder is left alone */
export async function packagesIn(folder) {
	const names = (await readdir(folder)).filter((n) => PACKAGE.test(n) && !BUNDLE.test(n));
	const files = new Map();
	for (const name of names) {
		const file = path.join(folder, name);
		// Do not follow a symbolic link out of the selected package directory.
		const info = await lstat(file);
		if (info.isFile() && info.size > 0) files.set(name, {name, path: file, size: info.size});
	}
	return newest([...files.keys()]).map((name) => files.get(name));
}

/** The sftp command line and the batch of commands for one package. Pure, so it can be tested. */
export function sftpPlan(config, file) {
	if (!PACKAGE.test(file.name)) throw new Error('a package name has a character that is not allowed');
	const source = path.sep === '\\' ? file.path.replaceAll('\\', '/') : file.path;
	if (/[\x00-\x1f\x7f"\\*?\[\]]/.test(source) || source.startsWith('-')) throw new Error('a package path has a character that is not allowed');
	const args = ['-i', config.keyFile, '-P', String(config.port), '-o', 'BatchMode=yes',
		'-o', 'StrictHostKeyChecking=yes', '-b', '-', `${config.user}@${config.host}`];
	const batch = `${config.directory ? `cd "${config.directory}"\n` : ''}put "${source}" "${file.name}"\n`;
	return {command: 'sftp', args, batch};
}

function run({command, args, batch}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {stdio: ['pipe', 'inherit', 'inherit']});
		child.on('error', (error) => reject(error.code === 'ENOENT' ? new Error('the sftp program is not installed on this computer') : error));
		child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`sftp stopped with code ${code}`))));
		child.stdin.end(batch);
	});
}

/** Sends each package; stops at the first failure so that nothing is half-reported as sent */
export async function send(settings, folder, {runner = run, log = console.log} = {}) {
	const config = deliverySettings(settings);
	const files = await packagesIn(folder);
	if (!files.length) throw new Error('no package (.zip) with a PubMed Central name was found in that folder');
	const sent = [];
	for (const file of files) {
		await runner(sftpPlan(config, file));
		sent.push(file.name);
		log(`Sent ${file.name}`);
	}
	return sent;
}
