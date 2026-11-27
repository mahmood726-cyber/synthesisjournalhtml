// Clicks through one manuscript's whole journey in a real browser.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';

let server;
let browser;
let page;
let base;
const problems = [];
const work = path.join(tmpdir(), `plainjournal-ui-${process.pid}`);
const shots = process.env.SHOTS_DIR;

before(async () => {
	server = await serve(0);
	base = `http://127.0.0.1:${server.address().port}/`;
	// Uses a browser already on the computer; nothing is downloaded
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	page = await browser.newPage({viewport: {width: 1280, height: 900}, acceptDownloads: true});
	page.setDefaultTimeout(30000);
	page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	page.on('request', (r) => {
		if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
	await mkdir(work, {recursive: true});
	if (shots) await mkdir(shots, {recursive: true});
	await page.goto(base);
	await page.getByRole('heading', {level: 1}).waitFor({timeout: 90000});
});
after(async () => {
	await browser?.close();
	server?.close();
	await rm(work, {recursive: true, force: true});
});

const heading = (name) => page.getByRole('heading', {level: 1, name});
const message = (text) => page.locator('#message', {hasText: text}).waitFor();
const mainText = () => page.locator('#main').innerText();
const shot = (name) => shots && page.screenshot({path: path.join(shots, `${name}.png`), fullPage: true});
async function viewAs(name) {
	const option = page.locator('#person option', {hasText: name});
	const value = await option.getAttribute('value');
	if ((await page.locator('#person').inputValue()) === value) return;
	await page.locator('#person').selectOption(value);
	// Wait until the page has been redrawn for this person
	await page.waitForFunction(() => document.body.dataset.ready);
}
const confirmYes = () => page.getByRole('button', {name: 'Yes, continue'}).click();
const TITLE = 'Browser test: cycling and mood';

test('an author submits a manuscript', async () => {
	await shot('0-first-visit');
	await viewAs('Ada Author');
	await page.getByRole('link', {name: 'Your manuscripts'}).first().click();
	await heading('Your manuscripts').waitFor();
	await shot('1-author');
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await page.getByLabel('Title').fill(TITLE);
	await page.getByLabel('Abstract').fill('<img src=x onerror=alert(1)> is only text here.');
	const full = path.join(work, 'full.txt');
	const blind = path.join(work, 'blind.txt');
	await writeFile(full, 'by Ada');
	await writeFile(blind, 'names removed');
	await page.locator('input[name="manuscript"]').setInputFiles(full);
	await page.locator('input[name="anonymised"]').setInputFiles(blind);
	await page.getByRole('button', {name: 'Submit manuscript'}).click();
	await message('Submitted.');
	await heading(TITLE).waitFor();
	assert.match(await mainText(), /<img src=x onerror=alert\(1\)> is only text here\./);
	assert.equal(await page.locator('#main img').count(), 0);
});

test('an editor invites a reviewer from the desk', async () => {
	await viewAs('Omar Editor');
	await heading('Editorial desk').waitFor();
	await shot('2-editor-desk');
	await page.getByRole('link', {name: /review is late/}).click();
	await page.getByRole('link', {name: 'Show all manuscripts'}).waitFor();
	assert.equal(await page.locator('.rows > li').count(), 1);
	await page.getByRole('link', {name: 'Show all manuscripts'}).click();
	await page.getByRole('link', {name: TITLE}).click();
	const reviewer = page.getByLabel('Reviewer', {exact: true});
	await reviewer.selectOption({label: 'Rui Reviewer'});
	await page.getByRole('button', {name: 'Invite reviewer'}).click();
	await message('Invitation recorded.');
	assert.match(await mainText(), /Invited, no answer yet/);
});

test('a conflicted editor cannot find the paper they co-wrote', async () => {
	await viewAs('Eve Editor');
	await heading('Editorial desk').waitFor();
	await page.getByRole('link', {name: TITLE}).waitFor();
	assert.doesNotMatch(await mainText(), /Text reminders/);
});

test('the reviewer sees no author names and sends a review', async () => {
	await viewAs('Rui Reviewer');
	await heading('Your reviews').waitFor();
	await page.getByRole('link', {name: TITLE}).click();
	await heading(TITLE).waitFor();
	assert.doesNotMatch(await mainText(), /Ada/);
	await page.getByRole('button', {name: 'Accept'}).click();
	await message('Accepted.');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download: Manuscript with names removed'}).click();
	await download;
	assert.equal(await page.getByRole('button', {name: /^Download: Manuscript$/}).count(), 0);
	await page.getByLabel('Comments for the authors').fill('Report the drop-outs.');
	await page.getByLabel('Private note for the editor').fill('PRIVATE-NOTE');
	await page.getByLabel('Recommendation').selectOption('accept');
	await shot('3-reviewer');
	await page.getByRole('button', {name: 'Send review'}).click();
	await message('Review sent.');
});

test('the editor accepts and publishes', async () => {
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: TITLE}).click();
	await page.getByLabel('Decision', {exact: true}).selectOption('accept');
	await page.getByLabel('Letter to the authors').fill('Accepted with thanks.');
	await shot('4-editor-decide');
	await page.getByRole('button', {name: 'Record decision'}).click();
	await message('Decision recorded.');
	await page.getByRole('button', {name: 'Publish article'}).click();
	await confirmYes();
	await message('Published.');
});

test('the author reads comments without names or private notes', async () => {
	await viewAs('Ada Author');
	await page.getByRole('link', {name: TITLE}).click();
	await page.getByText('Report the drop-outs.').waitFor();
	const text = await mainText();
	assert.doesNotMatch(text, /Rui|PRIVATE-NOTE/);
	assert.match(text, /Reviewer 1/);
	await shot('5-author-feedback');
});

test('a visitor sees the published article, and data survives a reload', async () => {
	await viewAs('A visitor');
	await page.getByRole('heading', {name: TITLE}).waitFor();
	await page.reload();
	await page.getByRole('heading', {name: TITLE}).waitFor({timeout: 60000});
	await shot('6-public');
	await page.goto(`${base}#/editor`);
	await heading('Journal of Imagined Medicine').waitFor();
});

test('themes and right-to-left layout fit a phone screen', async () => {
	await page.setViewportSize({width: 375, height: 800});
	for (const [theme, rtl] of [['night', false], ['moss', true]]) {
		await page.locator('#theme').selectOption(theme);
		await page.locator('#direction').setChecked(rtl);
		await viewAs('Omar Editor');
		await heading('Editorial desk').waitFor();
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		assert.ok(overflow <= 0, `${theme}: ${overflow}px too wide`);
		await shot(`7-phone-${theme}`);
	}
});

test('every form control has a name', async () => {
	await page.setViewportSize({width: 1280, height: 900});
	await viewAs('Ada Author');
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await page.getByRole('button', {name: 'Add a co-author'}).click();
	const unnamed = await page.locator('input, select, textarea').evaluateAll((all) =>
		all.filter((e) => !e.labels?.length && !e.getAttribute('aria-label')).map((e) => e.outerHTML));
	assert.deepEqual(unnamed, []);
});

test('reset brings back the starting data', async () => {
	await page.getByRole('button', {name: 'Reset demo'}).click();
	await heading('Journal of Imagined Medicine').waitFor({timeout: 90000});
	await page.getByRole('heading', {name: 'Handwashing posters in primary schools'}).waitFor();
	assert.equal(await page.getByRole('heading', {name: TITLE}).count(), 0);
});

test('no script errors, warnings or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
