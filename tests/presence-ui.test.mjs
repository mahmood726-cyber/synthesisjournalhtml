// Issues, covers, announcements and collections in the browser demo.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, mkdir, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {png, SVG} from './pictures.mjs';

let server;
let browser;
let page;
let base;
let work;
const problems = [];
const shots = process.env.SHOTS_DIR;

before(async () => {
	server = await serve(0);
	base = `http://127.0.0.1:${server.address().port}/`;
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	page = await browser.newPage({viewport: {width: 1280, height: 900}, acceptDownloads: true});
	page.setDefaultTimeout(30000);
	page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	page.on('request', (r) => {
		if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
	work = await mkdtemp(path.join(tmpdir(), 'pj-presence-ui-'));
	if (shots) await mkdir(shots, {recursive: true});
	await page.goto(base);
	await page.getByRole('heading', {level: 1}).waitFor({timeout: 90000});
});
after(async () => {
	await browser?.close();
	server?.close();
	if (work) await rm(work, {recursive: true, force: true, maxRetries: 5});
});

const heading = (name) => page.getByRole('heading', {level: 1, name});
const message = (text) => page.locator('#message', {hasText: text}).waitFor();
const shot = (name) => shots && page.screenshot({path: path.join(shots, `${name}.png`), fullPage: true});
const tooWide = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function viewAs(name) {
	const value = await page.locator('#person option', {hasText: name}).getAttribute('value');
	if ((await page.locator('#person').inputValue()) === value) return;
	await page.evaluate(() => (document.body.dataset.ready = ''));
	await page.locator('#person').selectOption(value);
	await page.waitForFunction(() => document.body.dataset.ready);
}

test('a visitor sees the shelf of sample issues and moves between them', async () => {
	await viewAs('A visitor');
	await page.locator('.shelf').waitFor();
	assert.equal(await page.locator('.shelf li').count(), 4);
	assert.equal(await page.locator('.current svg.cover').count(), 1);
	// The cover is drawn: its parts take up room, and the page keeps its own rules
	assert.ok((await page.locator('.shelf svg.cover').first().boundingBox()).height > 150);
	await page.getByText('Sample call: sleep and working hours').waitFor();
	assert.equal(await page.getByText('Sample draft').count(), 0);
	await shot('app-home');
	await page.getByRole('link', {name: 'Read this issue'}).click();
	await heading('Volume 1, issue 4: Small changes at school and work (sample)').waitFor();
	await page.locator('.pager a.prev').first().click();
	await heading(/^Volume 1, issue 3:/).waitFor();
	await page.locator('.pager a.next').first().click();
	await heading(/^Volume 1, issue 4:/).waitFor();
	await shot('app-issue');
	await page.getByRole('link', {name: 'All issues'}).click();
	await heading('Issues').waitFor();
	await shot('app-archive');
	await page.locator('.shelf a', {hasText: 'issue 1:'}).click();
	await heading(/^Volume 1, issue 1:/).waitFor();
	await page.getByRole('link', {name: 'Sample: naps during long night shifts'}).click();
	await page.getByRole('link', {name: 'Sample collection: sleep and work'}).click();
	await heading('Sample collection: sleep and work').waitFor();
	await page.goto(`${base}#/announcements`);
	await heading('Announcements').waitFor();
	await page.getByText('Closed', {exact: true}).waitFor();
	await shot('app-announcements');
});

test('a manager gives an issue a picture of their own, and takes it back', async () => {
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/contents`);
	await heading('Sections and issues').waitFor();
	const name = 'Volume 1, issue 4';
	const pick = page.getByLabel(`Picture for ${name}`, {exact: true});
	const use = page.getByRole('button', {name: `Use this picture for ${name}`});
	await writeFile(path.join(work, 'cover.png'), SVG);
	await pick.setInputFiles(path.join(work, 'cover.png'));
	await page.getByLabel(`What the picture for ${name} shows`).fill('Blue stripes');
	await use.click();
	await message('not a whole PNG, JPEG or WebP');
	await writeFile(path.join(work, 'small.png'), png(100, 100));
	await pick.setInputFiles(path.join(work, 'small.png'));
	await use.click();
	await message('at least 400 by 500');
	// A name ending .jpg does not matter: the bytes say it is a PNG
	await writeFile(path.join(work, 'stripes.jpg'), png(600, 800, {paint: (x, y) => ((y / 40) % 2 < 1 ? [20, 60, 110] : [230, 225, 205])}));
	await pick.setInputFiles(path.join(work, 'stripes.jpg'));
	await page.getByLabel(`Credit for the picture for ${name} (optional)`).fill('Test studio');
	await use.click();
	await message('Cover saved.');
	await page.getByText('This issue shows your picture.').waitFor();
	await shot('app-covers-desk');
	await viewAs('A visitor');
	await page.goto(`${base}#/issue/v1-n4`);
	const own = page.locator('.issue-head').getByRole('img', {name: 'Blue stripes'});
	await own.waitFor();
	assert.equal(await own.evaluate((img) => img.naturalWidth), 600);
	await page.locator('.issue-head').getByText('Cover: Test studio').waitFor();
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/contents`);
	await page.getByRole('button', {name: `Remove the picture for ${name}`}).click();
	await page.locator('#yes').click();
	await message('Picture removed.');
	await viewAs('A visitor');
	await page.goto(`${base}#/issue/v1-n4`);
	await page.locator('.issue-head svg.cover').waitFor();
});

test('an editor writes a call for papers, which visitors see only once published', async () => {
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/announcements`);
	await heading('Announcements').waitFor();
	const box = (label) => page.getByLabel(`${label} (the new announcement)`, {exact: true});
	await box('Kind').selectOption('call');
	await box('Title').fill('A call <b>made</b> in the browser');
	await box('Text').fill('Plain <script>words</script>.');
	await page.getByRole('button', {name: 'Save announcement'}).click();
	await message('Saved as a draft.');
	await shot('app-announcements-desk');
	await viewAs('A visitor');
	await page.goto(`${base}#/announcements`);
	await heading('Announcements').waitFor();
	assert.equal(await page.getByText('made</b> in the browser').count(), 0);
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/announcements`);
	const title = 'A call <b>made</b> in the browser';
	await page.locator('summary', {hasText: title}).click();
	await page.getByLabel(`Published, for everyone to read (“${title}”)`).check();
	await page.getByRole('button', {name: `Save “${title}”`}).click();
	await message('Everyone can read it.');
	await viewAs('A visitor');
	await page.goto(`${base}#/announcements`);
	await page.getByRole('heading', {name: title}).waitFor();
	assert.equal(await page.locator('#main b, #main script').count(), 0);
});

test('the website a manager downloads holds the cover, and the pages fit a phone', async () => {
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/contents`);
	const name = 'Volume 1, issue 4';
	await writeFile(path.join(work, 'plain.png'), png(600, 800));
	await page.getByLabel(`Picture for ${name}`, {exact: true}).setInputFiles(path.join(work, 'plain.png'));
	await page.getByLabel(`What the picture for ${name} shows`).fill('One colour');
	await page.getByRole('button', {name: `Use this picture for ${name}`}).click();
	await message('Cover saved.');
	await page.goto(`${base}#/editor/journal`);
	await page.getByLabel('Web address the site will have').fill('journal.test-site.net');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download public website (.zip)'}).click();
	const zip = await readFile(await (await download).path());
	assert.ok(zip.includes('announcements.html'));
	assert.ok(zip.includes('covers/'));
	assert.ok(zip.includes('alt="One colour"'));
	assert.ok(!zip.includes('Sample draft'));
	await page.setViewportSize({width: 375, height: 800});
	await viewAs('A visitor');
	for (const [address, title] of [['#/', 'Journal of Imagined Medicine'], ['#/issues', 'Issues'],
		['#/issue/v1-n4', /^Volume 1, issue 4/], ['#/announcements', 'Announcements']]) {
		await page.goto(base + address);
		await heading(title).waitFor();
		await page.locator('#main .cover, #main .announced').first().waitFor();
		assert.ok(await tooWide() <= 0, `${address}: ${await tooWide()}px too wide`);
		await shot(`app-phone-${address.replace(/[^a-z0-9]+/g, '-') || 'home'}`);
	}
	await viewAs('Maryam Manager');
	for (const address of ['#/editor/contents', '#/editor/announcements']) {
		await page.goto(base + address);
		await page.locator('#main h1').waitFor();
		await page.locator('#main form').first().waitFor();
		assert.ok(await tooWide() <= 0, `${address}: ${await tooWide()}px too wide`);
	}
});

test('no script errors, warnings or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
