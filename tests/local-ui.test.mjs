// The self-contained journal in a real browser: set-up, inviting people, a
// submission and signing in again.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server/main.mjs';

const PASSWORD = 'a long made-up password';
let folder;
let running;
let browser;
const problems = [];
const shots = process.env.SHOTS_DIR;

/** A separate browser profile, as a separate person's computer */
async function person() {
	const context = await browser.newContext({viewport: {width: 1280, height: 900}, acceptDownloads: true});
	const page = await context.newPage();
	page.setDefaultTimeout(30000);
	page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	page.on('request', (r) => {
		if (!r.url().startsWith(running.address) && !/^(data|blob):/.test(r.url())) {
			problems.push(`outside request: ${r.url()}`);
		}
	});
	return page;
}
const heading = (page, name) => page.getByRole('heading', {level: 1, name}).waitFor();
const message = (page, text) => page.locator('#message', {hasText: text}).waitFor();
const shot = (page, name) => shots && page.screenshot({path: path.join(shots, `local-${name}.png`), fullPage: true});

let manager;
let link;

before(async () => {
	folder = await mkdtemp(path.join(tmpdir(), 'pj-local-ui-'));
	await mkdir(path.join(folder, 'data'));
	await writeFile(path.join(folder, 'data', 'settings.json'), '{"port": 0}');
	running = await start({dataDir: path.join(folder, 'data'), log: () => {}});
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	if (shots) await mkdir(shots, {recursive: true});
	await writeFile(path.join(folder, 'full.txt'), 'by Ada');
	await writeFile(path.join(folder, 'blind.txt'), 'names removed');
});
after(async () => {
	await browser?.close();
	await running?.close();
	if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
});

test('the first visit sets up the journal', async () => {
	manager = await person();
	await manager.goto(running.address);
	await heading(manager, 'Set up your journal');
	await shot(manager, '1-setup');
	await manager.getByRole('button', {name: 'Create the journal'}).click();
	await message(manager, 'check');
	await manager.getByLabel('Name of the journal').fill('Journal of Local Trials');
	await manager.getByLabel('Your e-mail address').fill('manager@example.org');
	await manager.getByLabel('Choose a password').fill(PASSWORD);
	await manager.getByRole('button', {name: 'Create the journal'}).click();
	await heading(manager, 'Editorial desk');
	assert.match(await manager.locator('#brand').innerText(), /Journal of Local Trials/);
	await shot(manager, '2-desk');
});

test('the manager invites an author, who makes an account', async () => {
	await manager.getByRole('link', {name: 'People'}).click();
	await manager.getByLabel('E-mail address of the new person').fill('ada@example.org');
	await manager.getByRole('button', {name: 'Make an invitation'}).click();
	await message(manager, 'Invitation made.');
	link = await manager.locator('#main .note').innerText();
	await shot(manager, '3-invite');
	assert.ok(link.startsWith(`${running.address}#/link/`));
});

test('the author submits a manuscript', async () => {
	const page = await person();
	await page.goto(link);
	await heading(page, 'Make your account');
	await page.getByLabel('Password', {exact: true}).fill(PASSWORD);
	await page.getByLabel('The same password again').fill(`${PASSWORD}x`);
	await page.getByRole('button', {name: 'Make my account'}).click();
	await message(page, 'different');
	await page.getByLabel('The same password again').fill(PASSWORD);
	await page.getByRole('button', {name: 'Make my account'}).click();
	await heading(page, 'Your manuscripts');
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await page.getByLabel('Title').fill('A local trial');
	await page.getByLabel('Abstract').fill('Made up.');
	await page.getByLabel('Your name as it should appear').fill('Ada Author');
	await page.getByLabel('Competing interests').fill('None');
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'full.txt'));
	await page.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'blind.txt'));
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await page.locator('#yes').click();
	await message(page, 'Submitted.');
	await shot(page, '4-submitted');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download: Manuscript', exact: true}).click();
	assert.equal(await readFile(await (await download).path(), 'utf8'), 'by Ada');
	// Signing out, then in again with the password
	await page.getByRole('button', {name: 'Sign out'}).click();
	await heading(page, 'Journal of Local Trials');
	await page.getByRole('link', {name: 'Sign in'}).click();
	await shot(page, '5-sign-in');
	await page.getByLabel('E-mail address').fill('ada@example.org');
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', {name: 'Sign in', exact: true}).click();
	await heading(page, 'Your manuscripts');
	await page.getByRole('link', {name: 'A local trial'}).waitFor();
	await page.getByRole('link', {name: 'ada@example.org'}).click();
	await heading(page, 'Your account');
});

test('the manager sees the manuscript', async () => {
	await manager.getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'A local trial'}).click();
	await heading(manager, 'A local trial');
	await shot(manager, '6-editor-paper');
});

test('it fits a phone screen', async () => {
	await manager.setViewportSize({width: 360, height: 800});
	for (const route of ['#/', '#/editor', '#/editor/people', '#/account']) {
		await manager.goto(`${running.address}${route}`);
		await manager.getByRole('heading', {level: 1}).waitFor();
		assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, route);
	}
});

test('no script errors, warnings or requests to other places', () => {
	assert.deepEqual(problems, []);
});
