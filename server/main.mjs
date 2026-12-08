// Starts the self-contained journal, and looks after its data.
//   node server/main.mjs [start] [--open]
//   node server/main.mjs backup | restore <folder> | reset-password <address> | mail-test <address>
//   node server/main.mjs pmc-tools    fetches NLM's checking files for "Indexing files"
//   node server/main.mjs pdfa <file> [out.pdf]   makes a PDF/A-2b copy of a PDF or Word file
//   node server/main.mjs pmc-send <folder>   sends the packages in a folder to the journal's PMC SFTP account
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {homedir} from 'node:os';
import path from 'node:path';
import {openDatabase, restore, listBackups} from './database.mjs';
import {serve} from './http.mjs';
import {accounts, address as checkAddress} from './accounts.mjs';
import {mailer, mailSettings} from './mail.mjs';
import {crossrefSettings} from './crossref.mjs';
import {screeningSettings} from './screening-settings.mjs';
import {screeningEngine} from './screening.mjs';
import {automation} from './automation.mjs';
import {fetchTools, toolsFound} from './pmc-check.mjs';
import {send} from './pmc-send.mjs';
import {toPdfA} from './pdfa.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Kept apart from the program, so that replacing the program keeps the journal */
export function dataFolder(given, env = process.env, platform = process.platform) {
	if (given || env.PLAINJOURNAL_DATA) return path.resolve(given || env.PLAINJOURNAL_DATA);
	if (platform === 'win32') return path.join(env.LOCALAPPDATA ?? homedir(), 'plainjournal');
	return path.join(homedir(), '.plainjournal');
}

export async function readSettings(dataDir) {
	const file = path.join(dataDir, 'settings.json');
	let text;
	try {
		text = await readFile(file, 'utf8');
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
		await mkdir(dataDir, {recursive: true});
		text = `${JSON.stringify({port: 8321, address: null, mail: null}, null, '\t')}\n`;
		await writeFile(file, text, {mode: 0o600});
	}
	let settings;
	try {
		settings = JSON.parse(text.replace(/^﻿/, ''));
	} catch (error) {
		// Only the place is told: the parser's own words can repeat a password
		const place = /line \d+ column \d+|position \d+/.exec(error.message)?.[0];
		throw new Error(`${file} is not valid${place ? ` at ${place}` : ''}`);
	}
	const {port = 8321, address = null, mail = null, crossref = null, screening = null} = settings;
	if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`${file}: "port" must be a number`);
	if (address !== null) {
		const url = new URL(address);
		if (url.protocol !== 'https:' || url.pathname !== '/') {
			throw new Error(`${file}: "address" must be an https:// address ending /, or null`);
		}
	}
	const registry = crossrefSettings(crossref);
	const checks = screeningSettings(screening, dataDir);
	return {port, address, mail: mailSettings(mail), ...(registry && {crossref: registry}),
		...(checks && {screening: checks})};
}

/**
 * A link to someone an author named as a possible reviewer. Making an account and
 * joining are theirs to do: nothing here adds anybody to the journal.
 */
export async function inviteNamed(data, post, home, {email, full_name: name, journal, reminder, has_account: known}) {
	const link = known ? `${home}#/todo`
		: `${home}#/link/${await accounts(data).link(email, 'join', {name, keep: true})}`;
	await post.send({to: email,
		subject: `${reminder ? 'Reminder: would' : 'Would'} you review for ${journal}?`,
		text: [`Dear ${name},`,
			`An author named you as someone who could review manuscripts for ${journal}. Nothing happens unless you `
				+ `choose to join. ${known ? 'Sign in to answer' : 'To make an account and answer, open'}:`,
			link,
			`${known ? '' : 'The link works for seven days. '}${reminder ? 'This is the only reminder. ' : ''}`
				+ 'If you do nothing, your name is deleted after 30 days.',
			''].join(String.fromCharCode(10, 10))});
}

export async function start({dataDir, log = console.log, port, fetch, wait, automationEvery, converting}) {
	const settings = await readSettings(dataDir);
	const data = await openDatabase(dataDir, {log});
	let screening = null;
	let automatic = null;
	try {
		// The engine runs the rules with or without a model; without one nothing
		// passes by itself. It does nothing until a journal switches automation on
		screening = await screeningEngine({data, settings: settings.screening ?? null, log,
			changed: () => automatic?.kick()});
		// Takes up screening left unfinished
		screening.open();
		const post = settings.mail ? mailer(settings.mail) : undefined;
		let home = settings.address;
		automatic = automation({data, engine: screening, log, ...(automationEvery && {every: automationEvery}),
			nominate: post && ((named) => inviteNamed(data, post, home, named)),
			// {convert, found}: tests stand in for LibreOffice and Ghostscript
			...converting});
		const site = await serve({data, port: port ?? settings.port, publicAddress: settings.address ?? undefined,
			post, changed: () => automatic.kick(),
			registry: {settings: settings.crossref ?? null, log, ...(fetch && {fetch}), ...(wait && {wait})}});
		home ??= site.address;
		automatic.start();
		// A backup a day, if the journal has anything in it
		const daily = async () => {
			if (!await accounts(data).any()) return;
			const today = new Date().toISOString().slice(0, 10);
			if (!(await listBackups(dataDir)).some((n) => n.startsWith(today))) await data.backup('daily');
		};
		// A backup that cannot be made is reported, and does not stop the journal
		const attempt = () => daily().catch((error) => log(`Backup failed: ${error.message}`));
		await attempt();
		const timer = setInterval(attempt, DAY_MS / 24);
		timer.unref();
		return {address: site.address, data, site, screening, automation: automatic,
			async close() {
				clearInterval(timer);
				await site.close();
				await automatic.close();
				await screening.close();
				await data.close();
			}};
	} catch (error) {
		await automatic?.close();
		await screening?.close();
		await data.close();
		throw error;
	}
}

function openBrowser(url) {
	const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
		: process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
	spawn(command, args, {stdio: 'ignore', detached: true}).on('error', () => {}).unref();
}

async function command(args) {
	const options = {rest: []};
	for (let i = 0; i < args.length; i += 1) {
		if (args[i] === '--open') options.open = true;
		else if (args[i] === '--data') options.data = args[++i];
		else if (args[i].startsWith('--')) throw new Error(`not understood: ${args[i]}`);
		else options.rest.push(args[i]);
	}
	const [action = 'start', value, ...rest] = options.rest;
	const dataDir = dataFolder(options.data);

	if (action === 'start') {
		console.log('Starting the journal. The first start takes a little longer.');
		let running;
		try {
			running = await start({dataDir});
		} catch (error) {
			// Double-clicked a second time: show the journal that is already running
			if (options.open && /already running/.test(error.message)) {
				const settings = await readSettings(dataDir);
				openBrowser(settings.address ?? `http://127.0.0.1:${settings.port}/`);
				console.log('The journal is already running. It has been opened in your browser.');
				return;
			}
			if (error.code === 'EADDRINUSE') {
				throw new Error(`the port is already in use; change "port" in ${path.join(dataDir, 'settings.json')}`);
			}
			throw error;
		}
		console.log(`\nThe journal is running at ${running.address}`);
		console.log(`Your data is in ${dataDir}`);
		console.log('Keep this window open. Press Ctrl+C to stop.\n');
		if (options.open) openBrowser(running.address);
		let stopping = false;
		const stop = async () => {
			if (stopping) return;
			stopping = true;
			console.log('Stopping…');
			await running.close();
			process.exit(0);
		};
		// SIGHUP and SIGBREAK: the window being closed on Windows
		for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, stop);
		return;
	}

	if (action === 'restore') {
		if (!value) throw new Error('give the backup folder: restore <folder>');
		const aside = await restore(dataDir, path.resolve(value));
		console.log(`Restored.${aside ? ` What was there before is in ${aside}` : ''}`);
		return;
	}

	// Needs no database, so the journal may be running
	if (action === 'pmc-tools') {
		await fetchTools(dataDir);
		const {ready, why} = await toolsFound(dataDir);
		console.log(ready ? 'Ready: open "Indexing files" in the journal and check all published articles.' : why.join('\n'));
		return;
	}

	if (action === 'pdfa') {
		if (!value) throw new Error('give the file: pdfa <file> [out.pdf]');
		const input = path.resolve(value);
		const made = await toPdfA(new Uint8Array(await readFile(input)), input);
		const output = path.resolve(rest[0] ?? `${input.replace(/\.[^.\\/]+$/, '')}-pdfa.pdf`);
		if (output === input) throw new Error('the converted file would replace the original; give another name');
		await writeFile(output, made.bytes);
		console.log(`Written: ${output}\n${made.notes.join('\n')}`.trim());
		return;
	}

	if (action === 'pmc-send') {
		if (!value) throw new Error('give the folder of packages: pmc-send <folder>');
		await send(await readSettings(dataDir), path.resolve(value));
		return;
	}

	if (!['backup', 'reset-password', 'mail-test'].includes(action)) {
		throw new Error(`unknown command: ${action}`);
	}
	const settings = await readSettings(dataDir);
	if (action === 'mail-test') {
		if (!settings.mail) throw new Error('"mail" is not filled in in settings.json');
		await mailer(settings.mail).send({to: checkAddress(value), subject: 'Test message',
			text: 'Your journal can send e-mail.\n'});
		console.log('The mail server accepted the test message.');
		return;
	}
	const data = await openDatabase(dataDir);
	try {
		if (action === 'backup') {
			console.log(`Backup made: ${await data.backup('by-hand')}`);
		} else {
			// Only someone at this computer can do this; they can already read everything
			const email = checkAddress(value);
			const people = accounts(data);
			if (!await people.byAddress(email)) throw new Error('no account has that address');
			const token = await people.link(email, 'reset');
			const home = settings.address ?? `http://127.0.0.1:${settings.port}/`;
			console.log(`Start the journal, then open this within an hour:\n${home}#/link/${token}`);
		}
	} finally {
		await data.close();
	}
}

const run = process.argv[1] && import.meta.filename === path.resolve(process.argv[1]);
if (run) {
	command(process.argv.slice(2)).catch((error) => {
		console.error(`\nThe journal could not do that: ${error.message}`);
		process.exit(1);
	});
}
