// In a real browser: a manager switches the preprint stream on; an author
// consents to a preprint; an editor declines it, another answers the appeal and
// the first releases it; a visitor reads it in the app and on the downloaded
// website; the editor withdraws it; reviewers of the double-anonymous journal
// give their undertaking. Screens are checked at phone width.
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
/** The words that describe a box to a screen reader */
const describedBy = (box) => box.evaluate((e) =>
	[...document.getElementById(e.getAttribute('aria-describedby')).children].map((li) => li.textContent));
/** Waits for the question the page puts before it acts */
const asked = (words) => page.locator('#question', {hasText: words}).waitFor();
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
	await page.getByText('Preprint (optional)', {exact: true}).click();
	const address = page.getByLabel('Print the corresponding author’s e-mail address', {exact: false});
	assert.equal(await address.isChecked(), false);
	await want.check();
	assert.match(await mainText(), /shows your names\. Reviewers are asked to undertake not to look for it/);
	const submit = page.getByRole('button', {name: 'Check and submit'});
	await submit.click();
	await message('Choose a licence for the preprint');
	await page.getByLabel('Licence of the preprint').selectOption('CC BY 4.0');
	await submit.click();
	await message('Tick “I agree to all of these”');
	// One box agrees to the listed statements, by keyboard too
	assert.equal(await page.locator('.preprint-consent input[type="checkbox"]').count(), 1);
	const agree = page.getByRole('checkbox', {name: 'I agree to all of these'});
	const statements = await describedBy(agree);
	assert.equal(statements.length, 4);
	assert.match(statements.join(' '), /Every author has agreed[\s\S]*stays public and citable[\s\S]*identifies a patient[\s\S]*shows our names/);
	await agree.focus();
	await page.keyboard.press('Space');
	assert.equal(await agree.isChecked(), true);
	if (shots) await page.locator('.preprint-choice').screenshot({path: path.join(shots, 'preprints-consent-box.png')});
	await page.setViewportSize({width: 375, height: 800});
	if (shots) await page.locator('.preprint-choice').screenshot({path: path.join(shots, 'preprints-consent-box-phone.png')});
	await page.setViewportSize({width: 1280, height: 900});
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
	await page.getByText('Preprint (optional)', {exact: true}).click();
	await page.getByLabel('Also post this version as a preprint').check();
	await page.getByLabel('Licence of the preprint').selectOption('CC BY 4.0');
	await page.getByRole('checkbox', {name: 'I agree to all of these'}).check();
	await shot('1-consent');
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await asked(/public preprint, licence CC BY 4\.0; an editor decides/);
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
	assert.match(words, /Posting a preprint names the authors while review is meant to be anonymous\. Reviewers are asked to undertake/);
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

test('the editor who declined may not answer the appeal; another editor does', async () => {
	await viewAs('Omar Editor');
	await todo();
	assert.equal(await page.getByRole('link', {name: `Answer appeal: ${TITLE}`}).count(), 0);
	await page.goto(`${base}#/editor/${paper}`);
	await panel().getByText('You declined this version, so another editor must answer this appeal.').waitFor();
	assert.equal(await panel().getByLabel('Outcome of the appeal').count(), 0);
	assert.equal(await panel().getByRole('button', {name: 'Send answer'}).count(), 0);
	// It names nobody
	assert.doesNotMatch(await panel().locator('p.alert', {hasText: 'You declined'}).innerText(), /Maryam|Eve|Manager/);
	await shot('2-own-refusal');
	await viewAs('Maryam Manager');
	await todo();
	await page.getByRole('link', {name: `Answer appeal: ${TITLE}`}).click();
	await panel().getByLabel('Outcome of the appeal').selectOption('reconsider');
	await panel().getByLabel('Answer to the authors').fill('We will decide it again.');
	await panel().getByRole('button', {name: 'Send answer'}).click();
	await yes();
	await message('Appeal answered.');
});

test('an editor keeps a report, confirms with one box and releases', async () => {
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/${paper}`);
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
	await message('Tick “I confirm all of these” before releasing');
	assert.equal(await panel().locator('fieldset.screening input').count(), 1);
	const confirm = panel().getByRole('checkbox', {name: 'I confirm all of these'});
	const items = await describedBy(confirm);
	assert.equal(items.length, 8);
	assert.match(items.join(' '), /read the latest kept report[\s\S]*complete manuscript[\s\S]*looked through the file[\s\S]*opened the file[\s\S]*names the authors/);
	// What the page will say is listed before anything is ticked
	const preview = panel().locator('.preview');
	const shown = await preview.innerText();
	for (const line of [/Program: Contribution roles are recorded/, /Program: The authors recorded a funding statement/,
		/Editor: The posted file was opened[^\n]*\s*\(repeats what you confirm above/,
		/Editor: The posted file was looked through[^\n]*\s*\(repeats what you confirm above/]) {
		assert.match(shown, line);
	}
	assert.doesNotMatch(shown, /list of authors and affiliations|statement was read|registry record|address given/);
	const more = panel().locator('details.more-statements');
	assert.equal(await more.getAttribute('open'), null);
	// A line can be taken off, or another added, in the part kept closed
	await more.locator('summary').click();
	for (const label of ['The list of authors', 'The ethics and consent statement was read', 'The registry record',
		'The data address', 'The code address']) {
		assert.equal(await more.getByLabel(label, {exact: false}).isChecked(), false, label);
	}
	const funding = more.getByLabel('The authors recorded a funding statement.', {exact: false});
	assert.equal(await funding.isChecked(), true);
	await funding.uncheck();
	assert.doesNotMatch(await preview.innerText(), /funding statement/);
	// A group left with nothing says so
	const open = more.getByLabel('The authors recorded a data availability statement.', {exact: false});
	assert.doesNotMatch(await preview.innerText(), /Not checked/);
	await open.uncheck();
	assert.match(await preview.innerText(), /Open research\s+Not checked/);
	await open.check();
	await more.getByLabel('The list of authors', {exact: false}).check();
	assert.match(await preview.innerText(), /Editor: The list of authors[^\n]*\s*\(added by you/);
	await more.getByLabel('The list of authors', {exact: false}).uncheck();
	await funding.check();
	// No program's word on numbers or citations is offered
	assert.doesNotMatch(await panel().locator('.release').innerText(),
		/ratio intervals|Numbered citations|Similar|Retraction Watch matches/);
	await shot('3-release-open');
	await noOverflow('3-release-open');
	await more.locator('summary').click();
	await confirm.focus();
	await page.keyboard.press('Space');
	if (shots) await panel().locator('.release').screenshot({path: path.join(shots, 'preprints-release-box.png')});
	await page.setViewportSize({width: 375, height: 800});
	if (shots) await panel().locator('.release').screenshot({path: path.join(shots, 'preprints-release-box-phone.png')});
	await page.setViewportSize({width: 1280, height: 900});
	await shot('3-release');
	await noOverflow('3-release');
	await release.click();
	await asked(/public preprint\? It will name its authors/);
	await yes();
	await message('Preprint released.');
	await panel().getByRole('link', {name: 'The public preprint page'}).waitFor();
});

test('the e-mails are prepared, and their wording can be changed', async () => {
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/messages`);
	await heading('Messages').waitFor();
	const words = await mainText();
	for (const subject of ['Preprint not posted by', 'Answer to a preprint appeal from', 'Preprint posted by']) {
		assert.ok(words.includes(`${subject} Journal of Imagined Medicine`), subject);
	}
	// Notices that have nothing left to ask are gone
	assert.ok(!words.includes('Preprint to decide for') && !words.includes('Preprint appeal to answer'));
	await page.goto(`${base}#/editor/wording`);
	await heading('Review form and e-mails').waitFor();
	for (const label of ['Preprint asked for (to the editor)', 'Preprint refusal appealed (to the editor)',
		'Preprint posted (to authors)', 'Preprint declined (to authors)', 'Preprint appeal answered (to authors)',
		'Preprint withdrawn (to authors)']) {
		await page.locator('summary', {hasText: label}).waitFor();
	}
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
	assert.match(words, /Program\s+The authors recorded a funding statement/);
	assert.match(words, /Looked at: the submission record/);
	assert.doesNotMatch(words, /ratio intervals|Numbered citations/);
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
		'policies.html', 'fonts/SourceSerif4-Roman.woff', 'fonts/SourceSerif4-Italic.woff', 'fonts/Inter.woff'];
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

const UNDERTAKING = /^I will not search for or open any preprint or other public version of this manuscript, and I will tell the editor/;

test('a reviewer accepts with one tick, and one who accepted earlier is asked before sending', async () => {
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/journal`);
	await page.getByText('reviewers must undertake not to look for public versions', {exact: false}).waitFor();
	await viewAs('Rui Reviewer');
	await page.goto(`${base}#/reviews`);
	await heading('Your reviews').waitFor();
	const accept = page.getByRole('button', {name: 'Accept: Sleep length among night-shift nurses'});
	await accept.waitFor();
	const box = page.locator('.invitation input[type="checkbox"]');
	assert.equal(await box.count(), 1);
	assert.equal(await page.getByRole('checkbox', {name: UNDERTAKING}).count(), 1);
	// Nothing says whether this manuscript has a preprint
	assert.ok(!(await mainText()).includes(TITLE));
	assert.doesNotMatch((await mainText()).replace(/I will not search[^.]*\./, ''), /preprint/i);
	await accept.click();
	await message('Tick the undertaking to accept, or decline');
	await box.focus();
	await page.keyboard.press('Space');
	await shot('6-invitation');
	await noOverflow('6-invitation');
	// Redrawing for the phone keeps the tick or not; tick again if need be
	await box.check();
	await accept.click();
	await message('Accepted.');
	assert.equal(await page.locator('.invitation').count(), 0);

	// A request accepted before the stream was switched on
	await page.getByRole('link', {name: 'Text reminders and clinic attendance'}).click();
	const panelLate = page.locator('#undertaking');
	await panelLate.waitFor();
	await panelLate.getByText('tell the editor in the private note', {exact: false}).waitFor();
	await page.getByLabel('Comments for the authors').fill('An invented comment.');
	await page.getByLabel('Recommendation', {exact: true}).selectOption('accept');
	await page.getByRole('button', {name: 'Send review'}).click();
	await yes();
	await message('Agree to the undertaking about preprints before sending your review');
	assert.equal(await page.getByLabel('Comments for the authors').inputValue(), 'An invented comment.');
	await panelLate.getByRole('button', {name: 'Record my agreement'}).click();
	await message('Tick the undertaking first');
	await shot('7-late-undertaking');
	await noOverflow('7-late-undertaking');
	await panelLate.getByRole('checkbox', {name: UNDERTAKING}).check();
	await panelLate.getByRole('button', {name: 'Record my agreement'}).click();
	await message('Undertaking recorded.');
	assert.equal(await page.locator('#undertaking').count(), 0);
	await page.getByRole('button', {name: 'Send review'}).click();
	await yes();
	await message('Review sent.');

	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor`);
	await page.getByRole('link', {name: 'Sleep length among night-shift nurses'}).first().click();
	await page.getByText(/^Agreed on .*I will not search for or open any preprint/).waitFor();
});

test('no script errors, warnings, dialogs or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
