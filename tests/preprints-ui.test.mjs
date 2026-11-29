// In a real browser: a manager switches the preprint stream on; an author
// consents to a preprint; an editor declines it, answers the appeal and releases
// it; a visitor reads it in the app and on the downloaded website; the editor
// withdraws it. Screens are checked at phone width.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {openZip} from '../app/fulltext/unzip.js';
import {fillStatements} from './ui-statements.mjs';

let server;
let browser;
let page;
let base;
let work;
const problems = [];
const shots = process.env.SHOTS_DIR;
const TITLE = 'Browser test: an early report on stair use';
const REASON = 'State the limits first. <img src=x onerror=alert(1)>';
const WITHDRAWN = 'The authors found an error in the counts. <script>alert(2)</script>';
const TEXT = `Introduction
Invented text for a browser test.
Methods
An invented count of people using stairs.
Results
In all, 12 of 40 (30%) took the stairs.
Discussion
A single invented site.`;

/** Notes every error, warning and request to another site */
function watch(target) {
	target.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	target.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	target.on('dialog', (d) => problems.push(`dialog: ${d.message()}`));
}

before(async () => {
	server = await serve(0);
	base = `http://127.0.0.1:${server.address().port}/`;
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	const context = await browser.newContext({viewport: {width: 1280, height: 900}, acceptDownloads: true});
	context.on('request', (r) => {
		if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
	page = await context.newPage();
	page.setDefaultTimeout(30000);
	watch(page);
	work = await mkdtemp(path.join(tmpdir(), 'pj-preprints-ui-'));
	if (shots) await mkdir(shots, {recursive: true});
	await writeFile(path.join(work, 'full.pdf'), '%PDF-1.4 with names');
	await writeFile(path.join(work, 'blind.pdf'), '%PDF-1.4 names removed');
	await writeFile(path.join(work, 'full.txt'), 'with names');
	await page.goto(base);
	await page.getByRole('heading', {level: 1}).waitFor({timeout: 90000});
});
after(async () => {
	await browser?.close();
	server?.close();
	if (work) await rm(work, {recursive: true, force: true, maxRetries: 5});
});

const heading = (name) => page.getByRole('heading', {level: 1, name});
const message = (words) => page.locator('#message', {hasText: words}).waitFor();
const mainText = () => page.locator('#main').innerText();
const shot = (name) => shots && page.screenshot({path: path.join(shots, `preprints-${name}.png`), fullPage: true});
const yes = () => page.locator('#yes').click();
const panel = () => page.locator('#preprint');
async function viewAs(name) {
	const option = page.locator('#person option', {hasText: name});
	const value = await option.getAttribute('value');
	if ((await page.locator('#person').inputValue()) === value) return;
	await page.locator('#person').selectOption(value);
	await page.waitForFunction(() => document.body.dataset.ready);
}
const noOverflow = async (what) => {
	await page.setViewportSize({width: 375, height: 800});
	const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	await shot(`${what}-phone`);
	await page.setViewportSize({width: 1280, height: 900});
	assert.ok(over <= 0, `${what}: ${over}px too wide`);
};
const todo = async () => {
	await page.locator('#nav').getByRole('link', {name: 'To do'}).click();
	await heading('To do').waitFor();
};

let paper;
let preprint;

test('the stream is off until a manager switches it on', async () => {
	await viewAs('Ada Author');
	await page.goto(`${base}#/author/new`);
	await heading('New submission').waitFor();
	assert.equal(await page.getByLabel('Also post this version as a preprint').count(), 0);
	assert.equal(await page.locator('#nav').getByRole('link', {name: 'Preprints'}).count(), 0);
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/policies`);
	await page.getByRole('button', {name: 'Adopt the preprint policy'}).waitFor();
	await page.goto(`${base}#/editor/journal`);
	await page.getByRole('button', {name: 'Switch the preprint stream on'}).click();
	await yes();
	await message('The preprint stream is on.');
	await page.locator('#nav').getByRole('link', {name: 'Preprints'}).waitFor();
});

test('an author consents on the submission form, off until chosen', async () => {
	await viewAs('Ada Author');
	await page.goto(`${base}#/author/new`);
	await heading('New submission').waitFor();
	const want = page.getByLabel('Also post this version as a preprint');
	assert.equal(await want.isChecked(), false);
	assert.equal(await page.getByLabel('Licence of the preprint').isVisible(), false);
	await page.getByLabel('Title').fill(TITLE);
	await page.getByLabel('Abstract').fill('An invented early report.');
	await page.getByLabel('Competing interests').fill('None');
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(work, 'full.txt'));
	await page.locator('input[name="anonymised"]').setInputFiles(path.join(work, 'blind.pdf'));
	await fillStatements(page);
	await want.check();
	assert.match(await mainText(), /shows your names, so a reviewer may find it/);
	const submit = page.getByRole('button', {name: 'Check and submit'});
	await submit.click();
	await message('Choose a licence for the preprint');
	await page.getByLabel('Licence of the preprint').selectOption('CC BY 4.0');
	await submit.click();
	await message('Tick every box of the preprint consent');
	for (const box of await page.locator('.preprint-consent input[type="checkbox"]').all()) await box.check();
	assert.equal(await page.locator('.preprint-consent input[type="checkbox"]').count(), 4);
	await submit.click();
	await message('A preprint is posted as a PDF');
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(work, 'full.pdf'));
	await noOverflow('1-consent');
	// A consent is never kept with the draft
	await page.reload();
	await heading('New submission').waitFor({timeout: 90000});
	assert.equal(await page.getByLabel('Also post this version as a preprint').isChecked(), false);
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(work, 'full.pdf'));
	await page.locator('input[name="anonymised"]').setInputFiles(path.join(work, 'blind.pdf'));
	await fillStatements(page);
	await page.getByLabel('Also post this version as a preprint').check();
	await page.getByLabel('Licence of the preprint').selectOption('CC BY 4.0');
	for (const box of await page.locator('.preprint-consent input[type="checkbox"]').all()) await box.check();
	await shot('1-consent');
	await page.getByRole('button', {name: 'Check and submit'}).click();
	assert.match(await page.locator('#question').innerText(), /public preprint, licence CC BY 4\.0; an editor decides/);
	await yes();
	await message('Submitted.');
	await heading(TITLE).waitFor();
	paper = /#\/author\/([0-9a-f-]{36})/.exec(page.url())[1];
	await panel().getByText('Waiting for an editor to decide whether to post it.').waitFor();
});

test('the editor declines it with a reason', async () => {
	await viewAs('Omar Editor');
	await todo();
	await page.getByRole('link', {name: `Decide preprint: ${TITLE}`}).click();
	await panel().getByText('Version 1 waits for your decision').waitFor();
	const words = await panel().innerText();
	assert.match(words, /Posting a preprint names the authors while review is meant to be anonymous/);
	assert.match(words, /Run the automated checks on this version and keep the report/);
	assert.equal(await panel().getByRole('button', {name: 'Release the preprint'}).count(), 0);
	await panel().getByLabel('Reason for declining the preprint').fill(REASON);
	await panel().getByRole('button', {name: 'Decline the preprint'}).click();
	await yes();
	await message('Preprint declined.');
});

test('the author reads the reason and appeals once', async () => {
	await viewAs('Ada Author');
	await todo();
	await page.getByRole('link', {name: `Read: ${TITLE}`}).click();
	await panel().getByText('Not posted: declined.').waitFor();
	assert.ok((await panel().innerText()).includes(REASON));
	assert.equal(await page.locator('#main img[src="x"]').count(), 0);
	assert.doesNotMatch(await panel().innerText(), /Omar/);
	await panel().getByLabel('Appeal: why should this be looked at again?').fill('The limits are in the last section.');
	await panel().getByRole('button', {name: 'Send appeal'}).click();
	await yes();
	await message('Appeal sent.');
	await panel().getByText('Declined; your appeal waits for an answer.').waitFor();
	assert.equal(await panel().getByRole('button', {name: 'Send appeal'}).count(), 0);
	await shot('2-appeal');
	await noOverflow('2-appeal');
});

test('an editor answers the appeal, keeps a report and releases', async () => {
	await viewAs('Omar Editor');
	await todo();
	await page.getByRole('link', {name: `Answer appeal: ${TITLE}`}).click();
	await panel().getByText('You made the decision under appeal.', {exact: false}).waitFor();
	await panel().getByLabel('Outcome of the appeal').selectOption('reconsider');
	await panel().getByLabel('Answer to the authors').fill('We will decide it again.');
	await panel().getByRole('button', {name: 'Send answer'}).click();
	await yes();
	await message('Appeal answered.');
	const checks = page.locator('#checks');
	await panel().getByRole('button', {name: 'Go to the checks'}).click();
	await checks.getByText('Paste the text instead (for a PDF)').click();
	await checks.getByLabel('The manuscript’s text, headings on their own lines').fill(TEXT);
	await checks.getByRole('button', {name: 'Run the checks'}).click();
	await checks.getByRole('button', {name: 'Keep this report'}).click();
	await message('Report kept');
	await page.reload();
	await heading('Editorial desk').or(heading(TITLE)).first().waitFor({timeout: 90000});
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/${paper}`);
	await panel().locator('summary', {hasText: 'Latest kept report'}).waitFor();
	const release = panel().getByRole('button', {name: 'Release the preprint'});
	await release.click();
	await message('Confirm every screening item before releasing');
	const screening = panel().locator('fieldset.screening input');
	assert.equal(await screening.count(), 8);
	for (const box of await screening.all()) await box.check();
	// A program's line is offered only where the report shows it
	assert.equal(await panel().getByLabel('Numbered citations', {exact: false}).isDisabled(), true);
	await panel().getByLabel('The posted file was opened and held a complete manuscript.', {exact: false}).check();
	await panel().getByLabel('The percentages and ratio intervals', {exact: false}).check();
	assert.doesNotMatch(await panel().locator('.release').innerText(), /Similar|Retraction Watch matches/);
	await shot('3-release');
	await noOverflow('3-release');
	await release.click();
	assert.match(await page.locator('#question').innerText(), /public preprint\? It will name its authors/);
	await yes();
	await message('Preprint released.');
	await panel().getByRole('link', {name: 'The public preprint page'}).waitFor();
});

test('a visitor reads the preprint, with its badges and warning', async () => {
	await viewAs('A visitor');
	await page.locator('#nav').getByRole('link', {name: 'Preprints'}).click();
	await heading('Preprints').waitFor();
	await page.getByRole('link', {name: TITLE}).click();
	await heading(TITLE).waitFor();
	preprint = /#\/preprint\/([0-9a-f-]{36})/.exec(page.url())[1];
	const words = await mainText();
	assert.match(words, /Preprint: not peer reviewed/);
	assert.match(words, /should not guide clinical practice/);
	assert.match(words, /Not checked/);
	assert.match(words, /Program\s+The percentages and ratio intervals/);
	assert.match(words, /text that an editor pasted in/);
	assert.match(words, /Editor\s+The posted file was opened/);
	assert.match(words, /This version has not been peer reviewed\./);
	// Nothing private
	assert.doesNotMatch(words, /State the limits first|the limits are in the last|decide it again|Suggested:|HOLD/i);
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download the preprint (PDF)'}).click();
	const saved = await download;
	assert.equal(saved.suggestedFilename(), 'preprint.pdf');
	assert.equal((await readFile(await saved.path())).toString(), '%PDF-1.4 with names');
	await shot('4-public');
	await noOverflow('4-public');
	// The journal's own lists do not hold it
	await page.locator('#nav').getByRole('link', {name: 'Journal'}).click();
	await page.getByRole('heading', {level: 1, name: 'Journal of Imagined Medicine'}).waitFor();
	assert.ok(!(await mainText()).includes(TITLE));
});

test('the downloaded website has the preprint page, readable on a phone, with no scripts', async () => {
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/journal`);
	await page.getByLabel('Web address the site will have').fill('https://journal.test.invalid/');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download public website (.zip)'}).click();
	const archive = openZip(new Uint8Array(await readFile(await (await download).path())));
	const names = ['style.css', 'preprints/index.html', `preprints/${preprint}/index.html`,
		`preprints/${preprint}/v1/index.html`, `preprints/${preprint}/v1/preprint.pdf`, 'preprints/feed.xml',
		'policies.html'];
	for (const name of names) {
		assert.ok(archive.has(name), name);
		const target = path.join(work, 'site', ...name.split('/'));
		await mkdir(path.dirname(target), {recursive: true});
		await writeFile(target, await archive.read(name));
	}
	const context = await browser.newContext({viewport: {width: 1280, height: 900}, javaScriptEnabled: false});
	const reader = await context.newPage();
	watch(reader);
	const outside = [];
	reader.on('request', (r) => !r.url().startsWith('file:') && outside.push(r.url()));
	for (const [name, file] of [['page', `preprints/${preprint}/v1/index.html`], ['list', 'preprints/index.html']]) {
		await reader.setViewportSize({width: 1280, height: 900});
		await reader.goto(pathToFileURL(path.join(work, 'site', ...file.split('/'))).href);
		await reader.getByText('Preprint: not peer reviewed').first().waitFor();
		if (shots) await reader.screenshot({path: path.join(shots, `preprints-site-${name}-desktop.png`), fullPage: true});
		await reader.setViewportSize({width: 375, height: 800});
		const over = await reader.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		if (shots) {
			await reader.screenshot({path: path.join(shots, `preprints-site-${name}-phone.png`), fullPage: true});
			await reader.screenshot({path: path.join(shots, `preprints-site-${name}-phone-first.png`)});
		}
		assert.ok(over <= 0, `${name}: ${over}px too wide`);
	}
	// Dark colours too
	await reader.emulateMedia({colorScheme: 'dark'});
	await reader.setViewportSize({width: 1280, height: 900});
	await reader.goto(pathToFileURL(path.join(work, 'site', 'preprints', preprint, 'v1', 'index.html')).href);
	if (shots) await reader.screenshot({path: path.join(shots, 'preprints-site-page-dark.png')});
	assert.deepEqual(outside, []);
	await context.close();
});

test('the editor withdraws it, and a notice stays', async () => {
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/${paper}`);
	await panel().getByText('Withdraw the preprint', {exact: true}).first().click();
	await panel().getByLabel('Public reason for the withdrawal').fill(WITHDRAWN);
	await panel().getByRole('button', {name: 'Withdraw the preprint'}).click();
	await yes();
	await message('Preprint withdrawn.');
	await viewAs('A visitor');
	await page.goto(`${base}#/preprint/${preprint}`);
	await heading(TITLE).waitFor();
	const words = await mainText();
	assert.ok(words.includes(WITHDRAWN));
	assert.match(words, /Withdrawn preprint/);
	assert.doesNotMatch(words, /An invented early report|What was looked at/);
	assert.equal(await page.getByRole('button', {name: 'Download the preprint (PDF)'}).count(), 0);
	await shot('5-withdrawn');
});

test('no script errors, warnings, dialogs or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
