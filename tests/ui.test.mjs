// Clicks through one manuscript's whole journey in a real browser.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {fillStatements} from './ui-statements.mjs';
import {tiffResolution} from '../app/xml/check.js';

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
const confirmYes = () => page.locator('#yes').click();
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
	await page.getByLabel('Competing interests').fill('None');
	await page.getByLabel('Your affiliation (optional)').fill('Invented Institute');
	const full = path.join(work, 'full.txt');
	const blind = path.join(work, 'blind.txt');
	await writeFile(full, 'by Ada');
	await writeFile(blind, 'names removed');
	await page.locator('input[name="manuscript"]').setInputFiles(full);
	await page.locator('input[name="anonymised"]').setInputFiles(blind);
	await fillStatements(page);
	// Key points: one to a line, five at most, each at most 200 characters; the form says what is wrong
	const keyPoints = page.getByLabel('Key points (optional)');
	// The long optional boxes are folded away until asked for
	assert.equal(await keyPoints.isVisible(), false);
	await page.getByText('Acknowledgements, key points and plain-language summary (optional)').click();
	await keyPoints.fill(['1', '2', '3', '4', '5', '6'].map((n) => `KEYPOINT point ${n}`).join('\n'));
	assert.match(await keyPoints.evaluate((box) => box.validationMessage), /at most 5 key points/);
	await keyPoints.fill(`KEYPOINT ${'x'.repeat(200)}`);
	assert.match(await keyPoints.evaluate((box) => box.validationMessage), /Key point 1 is longer than 200/);
	await keyPoints.fill('KEYPOINT cycling lifted mood in all trials.\n\n  KEYPOINT the effect was small but steady. \nKEYPOINT p<0.05 & n>20.');
	assert.equal(await keyPoints.evaluate((box) => box.validationMessage), '');
	// Plain-language summary: paragraphs by blank lines, at most 6, at most 2000 characters, plain text
	const summary = page.getByLabel('Plain-language summary (optional)');
	await summary.fill(Array.from({length: 7}, (_, n) => `PLSUMMARY paragraph ${n}.`).join('\n\n'));
	assert.match(await summary.evaluate((box) => box.validationMessage), /at most 6 paragraphs/);
	await summary.fill('PLSUMMARY <b>bold</b>');
	assert.match(await summary.evaluate((box) => box.validationMessage), /plain text/);
	await summary.fill('PLSUMMARY this is about cycling and mood.\n\n\nPLSUMMARY people who cycled felt better.');
	assert.equal(await summary.evaluate((box) => box.validationMessage), '');
	await page.getByText('Cover letter, and reviewers to suggest or oppose').click();
	await page.getByLabel('Cover letter to the editor (optional)').fill('COVER-LETTER for the editor only.');
	await page.getByRole('button', {name: 'Add an opposed reviewer'}).click();
	await page.getByLabel('Opposed reviewer’s name').fill('Li Reviewer');
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await page.locator('#confirm[open]').waitFor();
	// The safe choice has the focus, so a stray Enter does nothing
	assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Go back');
	await confirmYes();
	await message('Submitted.');
	await heading(TITLE).waitFor();
	assert.match(await mainText(), /<img src=x onerror=alert\(1\)> is only text here\./);
	assert.equal(await page.locator('#main img').count(), 0);
	// The authors read their key points among the statements they sent, blank lines gone
	await page.getByText('The statements you sent').click();
	assert.match(await mainText(), /Key points\s+KEYPOINT cycling lifted mood in all trials\. KEYPOINT the effect was small but steady\. KEYPOINT p<0\.05 & n>20\./);
});

test('an editor invites a reviewer from the desk', async () => {
	await viewAs('Omar Editor');
	await heading('Editorial desk').waitFor();
	await shot('2-editor-desk');
	await page.getByRole('link', {name: /review is late/}).click();
	await page.getByRole('link', {name: 'Show open manuscripts'}).waitFor();
	assert.equal(await page.locator('.rows > li').count(), 1);
	await page.getByRole('link', {name: 'Show open manuscripts'}).click();
	await page.getByRole('link', {name: TITLE}).click();
	const reviewer = page.getByLabel('Reviewer', {exact: true});
	// The desk check, with what the authors stated beside it
	await page.getByText('The authors state: Not applicable', {exact: false}).first().waitFor();
	await page.getByLabel('Is it within the journal’s scope?').selectOption('yes');
	await page.getByLabel('Is a fitting ethics statement present?').selectOption('yes');
	await page.getByLabel('Is the copy for reviewers free of names?').selectOption('yes');
	await page.getByLabel('If it is a trial, is it registered?').selectOption('not_applicable');
	await page.getByRole('button', {name: 'Record desk check'}).click();
	await message('Desk check recorded.');
	await page.getByText(/^Desk check, recorded/).waitFor();
	// The editor reads the cover letter and is told whom the authors oppose
	await page.getByText('COVER-LETTER for the editor only.').waitFor();
	await reviewer.selectOption({label: 'Li Reviewer (the authors ask that they do not review)'});
	await page.getByRole('button', {name: 'Invite reviewer'}).click();
	await page.locator('#confirm[open]', {hasText: 'Invite anyway?'}).waitFor();
	await page.getByRole('button', {name: 'Go back'}).click();
	// Reviewers are suggested with their reasons; the opposed one is set apart
	await page.getByText('Look twice before asking: 1').waitFor();
	await page.getByRole('button', {name: 'Choose Rui Reviewer'}).click();
	assert.equal(await reviewer.locator('option:checked').innerText(), 'Rui Reviewer');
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
	assert.doesNotMatch(await mainText(), /Ada|COVER-LETTER|Li Reviewer|KEYPOINT|PLSUMMARY/);
	await page.getByRole('button', {name: `Accept: ${TITLE}`}).click();
	await message('Accepted.');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download: Manuscript with names removed'}).click();
	assert.equal((await download).suggestedFilename(), 'manuscript-names-removed.txt');
	assert.equal(await page.getByRole('button', {name: /^Download: Manuscript$/}).count(), 0);
	await page.getByLabel('Comments for the authors').fill('Report the drop-outs.');
	await page.getByLabel('Private note for the editor').fill('PRIVATE-NOTE');
	await page.getByLabel('Recommendation').selectOption('accept');
	await shot('3-reviewer');
	// Typed text survives leaving the page and reloading it
	await page.reload();
	await page.getByLabel('Comments for the authors').waitFor({timeout: 60000});
	assert.equal(await page.getByLabel('Comments for the authors').inputValue(), 'Report the drop-outs.');
	await page.getByRole('button', {name: 'Send review'}).click();
	await confirmYes();
	await message('Review sent.');
	assert.equal(await page.evaluate(() => document.activeElement.id), 'message');
});

test('the editor accepts and publishes', async () => {
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: TITLE}).click();
	await page.getByText(/^Manuscript DEMO-\d{4}-\d{4}$/).waitFor();
	// The journal's letter is offered, filled in, and gaps must be closed
	await page.getByLabel('Decision', {exact: true}).selectOption('reject');
	const offered = await page.getByLabel('Letter to the authors').inputValue();
	assert.match(offered, /your manuscript DEMO-\d{4}-\d{4} to Journal of Imagined Medicine/);
	assert.ok(!offered.includes(TITLE));
	await page.getByRole('button', {name: 'Record decision'}).click();
	await message('still says [Main reasons]');
	await page.getByLabel('Decision', {exact: true}).selectOption('accept');
	assert.match(await page.getByLabel('Letter to the authors').inputValue(), /pleased to accept/);
	await page.getByLabel('Letter to the authors').fill('Accepted with thanks.');
	// The editor's own words are never replaced
	await page.getByLabel('Decision', {exact: true}).selectOption('revisions');
	assert.equal(await page.getByLabel('Letter to the authors').inputValue(), 'Accepted with thanks.');
	await page.getByLabel('Decision', {exact: true}).selectOption('accept');
	await shot('4-editor-decide');
	await page.getByRole('button', {name: 'Record decision'}).click();
	await confirmYes();
	await message('Decision recorded.');
	await writeFile(path.join(work, 'fake.pdf'), 'not really a pdf');
	await page.getByLabel('File readers will download').setInputFiles(path.join(work, 'fake.pdf'));
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('does not look like a real PDF');
	await writeFile(path.join(work, 'final.pdf'), '%PDF-1.4 final');
	await page.getByLabel('File readers will download').setInputFiles(path.join(work, 'final.pdf'));
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('File saved.');
	await page.getByLabel('Volume (optional)').fill('2');
	// No proof was sent here, so a reason is asked; tests/production-ui.test.mjs sends one
	await page.getByLabel('Reason for publishing without the authors’ approval').fill('A made-up urgent article.');
	// Typed details survive another upload
	await page.getByLabel('Replace the published file').setInputFiles(path.join(work, 'final.pdf'));
	await page.getByRole('button', {name: 'Publish article'}).click();
	await message('did not upload it');
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('File saved.');
	assert.equal(await page.getByLabel('Volume (optional)').inputValue(), '2');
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
	await page.getByRole('link', {name: TITLE}).click();
	await heading(TITLE).waitFor();
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download article (PDF)'}).click();
	assert.equal((await download).suggestedFilename(), 'article.pdf');
	// The authors' key points were copied to the article when it was published
	await page.getByRole('heading', {name: 'Plain-language summary'}).waitFor();
	assert.deepEqual(await page.locator('section.summary p').allInnerTexts(),
		['PLSUMMARY this is about cycling and mood.', 'PLSUMMARY people who cycled felt better.']);
	await page.getByRole('heading', {name: 'Key points'}).waitFor();
	const points = await page.locator('section.key-points li').allInnerTexts();
	assert.deepEqual(points, ['KEYPOINT cycling lifted mood in all trials.', 'KEYPOINT the effect was small but steady.', 'KEYPOINT p<0.05 & n>20.']);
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

test('each author’s roles are chosen from one box, in words, and nothing is chosen for anyone', async () => {
	await page.setViewportSize({width: 1280, height: 900});
	await viewAs('Ben Author');
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await heading('New submission').waitFor();
	await page.getByLabel('Title').fill('Roles');
	await page.getByRole('button', {name: 'Add a co-author'}).click();
	await page.getByLabel('Name', {exact: true}).waitFor();
	const me = page.getByRole('group', {name: 'What you did'});
	const other = page.getByRole('group', {name: 'What this co-author did'});
	const set = (who) => who.getByRole('combobox');
	const words = (who) => who.locator('.role-words').innerText();
	const ticked = (who) => who.locator('input[name="role"]:checked').evaluateAll((all) => all.map((c) => c.value));
	for (const who of [me, other]) {
		assert.equal(await set(who).inputValue(), '');
		assert.deepEqual(await ticked(who), []);
		assert.equal(await words(who), 'No role chosen yet.');
		assert.equal(await who.getByLabel('Software').isVisible(), false);
	}
	// The first author has nobody above
	assert.equal(await set(me).locator('option[value="same"]').count(), 0);
	await set(me).selectOption({label: 'Led the work'});
	assert.equal(await words(me), 'Will be published: Conceptualization, Methodology, Writing – original draft, Writing – review & editing.');
	assert.equal(await set(me).evaluate((e) => document.getElementById(e.getAttribute('aria-describedby')).textContent),
		await words(me));
	await set(other).selectOption({label: 'Same as the author above'});
	assert.deepEqual(await ticked(other), await ticked(me));
	// Adjusted by hand, it is each role, and no longer the set
	await other.getByText('Adjust the roles of this co-author').click();
	await other.getByLabel('Software').check();
	await other.getByLabel('Conceptualization').uncheck();
	assert.equal(await set(other).inputValue(), 'each');
	const adjusted = await ticked(other);
	// The author above changing does not change this one
	await set(me).selectOption({label: 'Supervised the work'});
	assert.deepEqual(await ticked(me), ['supervision']);
	assert.deepEqual(await ticked(other), adjusted);
	// By keyboard: passing through the sets and back loses nothing ticked by hand
	await set(other).focus();
	for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowUp');
	assert.equal(await set(other).inputValue(), 'research');
	assert.deepEqual(await ticked(other), ['investigation', 'writing-review-editing']);
	for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Tab');
	assert.equal(await set(other).inputValue(), 'each');
	assert.deepEqual(await ticked(other), adjusted);
	// Saved choices come back, as a set where they are one and role by role where not
	await page.reload();
	await page.getByLabel('Abstract').waitFor({timeout: 60000});
	assert.equal(await set(me).inputValue(), 'supervised');
	assert.equal(await set(other).inputValue(), 'each');
	assert.deepEqual(await ticked(other), adjusted);
	assert.match(await words(other), /^Will be published: .*Software/);
	// The address is not printed unless the box is ticked
	assert.equal(await page.getByLabel('Print the corresponding author’s e-mail address', {exact: false}).isChecked(), false);
	// One box confirms the listed items, and is described by them
	const confirm = page.getByRole('checkbox', {name: 'I confirm all of these'});
	assert.equal(await page.locator('.checklist input').count(), 1);
	assert.equal(await confirm.isChecked(), false);
	const described = await confirm.evaluate((e) =>
		[...document.getElementById(e.getAttribute('aria-describedby')).children].map((li) => li.textContent));
	assert.equal(described.length, 3);
	assert.match(described.join(' '), /has not been published[\s\S]*Every author has read[\s\S]*second file has no names/);
	await confirm.focus();
	await page.keyboard.press('Space');
	assert.equal(await confirm.isChecked(), true);
	await set(me).scrollIntoViewIfNeeded();
	for (const [width, name] of [[1280, 'desktop'], [375, 'phone']]) {
		await page.setViewportSize({width, height: 900});
		await other.locator('details').evaluate((d) => (d.open = false));
		await shot(`roles-${name}`);
		await page.locator('.checklist').screenshot(shots ? {path: path.join(shots, `checklist-${name}.png`)} : {});
		if (shots) await page.locator('div.me').screenshot({path: path.join(shots, `roles-me-${name}.png`)});
		await other.locator('details').evaluate((d) => (d.open = true));
		if (shots) await other.screenshot({path: path.join(shots, `roles-open-${name}.png`)});
		const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		assert.ok(over <= 0, `${name}: ${over}px too wide`);
	}
	await page.setViewportSize({width: 1280, height: 900});
	// Leave nothing behind for the tests that follow
	await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('pj.draft.'))
		.forEach((k) => localStorage.removeItem(k)));
	await page.goto(`${base}#/author`);
});

test('a second submission starts with the name and affiliation given before', async () => {
	await viewAs('Ada Author');
	await page.getByRole('link', {name: 'Your manuscripts'}).first().click();
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await heading('New submission').waitFor();
	assert.equal(await page.getByLabel('Your name as it should appear').inputValue(), 'Ada Author');
	assert.equal(await page.getByLabel('Given names of yours').inputValue(), 'Made');
	assert.equal(await page.getByLabel('Family name of yours').inputValue(), 'Up');
	assert.equal(await page.getByLabel('Your affiliation (optional)').inputValue(), 'Invented Institute');
});

test('a refused form keeps everything that was typed', async () => {
	await viewAs('Ben Author');
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await page.getByLabel('Title').fill('Kept title');
	await page.getByLabel('Abstract').fill('Kept abstract');
	await page.getByRole('button', {name: 'Add a co-author'}).click();
	await page.getByLabel('Name', {exact: true}).fill('Me again');
	await page.getByLabel('E-mail', {exact: true}).fill('ben@example.org');
	await page.getByLabel('Competing interests').fill('None');
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(work, 'full.txt'));
	await page.locator('input[name="anonymised"]').setInputFiles(path.join(work, 'blind.txt'));
	await fillStatements(page);
	await page.getByLabel('Funding', {exact: true}).selectOption('funded');
	await page.getByLabel('Funder name').fill('Kept Funder');
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await message('listed twice');
	// The box at fault is marked and has the focus
	assert.equal(await page.evaluate(() => document.activeElement.name), 'coEmail');
	assert.equal(await page.getByLabel('Abstract').inputValue(), 'Kept abstract');
	await page.reload();
	await page.getByLabel('Abstract').waitFor({timeout: 60000});
	assert.equal(await page.getByLabel('Abstract').inputValue(), 'Kept abstract');
	assert.equal(await page.getByLabel('Name', {exact: true}).inputValue(), 'Me again');
	// Choices and ticks are kept too, and a funder's row
	assert.equal(await page.getByLabel('Ethics approval and consent', {exact: true}).inputValue(), 'not_required');
	assert.equal(await page.getByLabel('Funder name').inputValue(), 'Kept Funder');
	assert.equal(await page.getByLabel('Writing – original draft').first().isChecked(), true);
	assert.equal(await page.getByLabel('Software').first().isChecked(), false);
	assert.equal(await page.getByLabel('Corresponding author: you').isChecked(), true);
	await page.getByRole('button', {name: 'Remove co-author'}).click();
	assert.equal(await page.getByLabel('Name', {exact: true}).count(), 0);
});

test('a draft can be corrected and then sent', async () => {
	await viewAs('Ada Author');
	await page.getByRole('link', {name: 'Notes towards a study of stair use'}).click();
	await page.getByLabel('Co-author name').fill('Typo Person');
	await page.getByLabel('Co-author e-mail').fill('typo@example.org');
	await page.getByRole('button', {name: 'Add co-author'}).click();
	await message('Co-author added.');
	await page.getByRole('button', {name: 'Remove Typo Person'}).click();
	await message('Co-author removed.');
	for (const [label, button, file] of [['Add: Manuscript', 'Upload manuscript', 'full.txt'],
		['Add: Manuscript with names removed', 'Upload copy without names', 'blind.txt']]) {
		await page.getByLabel(label, {exact: true}).setInputFiles(path.join(work, file));
		await page.getByRole('button', {name: button}).click();
		await message('File saved.');
		await page.getByLabel(label.replace('Add', 'Replace'), {exact: true}).waitFor();
	}
	// Sending saves whatever is in the boxes, without a separate "save" step
	await fillStatements(page);
	await page.getByLabel('Competing interests').fill('None, said at the last moment.');
	await page.getByRole('button', {name: 'Submit manuscript'}).click();
	await confirmYes();
	await message('Submitted.');
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: 'Notes towards a study of stair use'}).click();
	await page.getByText('Author details and statements').click();
	await page.getByText('Competing interests: None, said at the last moment.').waitFor();
	await page.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByLabel('Find by title or author').waitFor();
});

test('the desk finds a paper, and a declined reviewer can be asked again', async () => {
	await viewAs('Omar Editor');
	await page.getByLabel('Find by title or author').fill('stair');
	assert.equal(await page.locator('.rows > li:visible').count(), 1);
	await page.getByRole('link', {name: 'Notes towards a study of stair use'}).click();
	const invite = async () => {
		await page.getByLabel('Reviewer', {exact: true}).selectOption({label: 'Noor Reviewer'});
		await page.getByRole('button', {name: 'Invite reviewer'}).click();
		await message('Invitation recorded.');
	};
	await invite();
	await viewAs('Noor Reviewer');
	await page.getByRole('button', {name: 'Decline: Notes towards a study of stair use'}).click();
	await confirmYes();
	await message('Declined.');
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: 'Notes towards a study of stair use'}).click();
	await invite();
	await page.locator('li', {hasText: 'Noor Reviewer'}).getByText('Change the date or cancel').click();
	await page.getByLabel('New due date for Noor Reviewer').fill('2099-01-01');
	await page.getByRole('button', {name: 'Change due date for Noor Reviewer'}).click();
	await message('Due date changed.');
});

test('a manager adds people, prepares reminders and downloads the website', async () => {
	await viewAs('Maryam Manager');
	await page.getByRole('link', {name: 'People'}).click();
	await page.getByLabel('Reviewer name').fill('Ben as reviewer');
	await page.getByLabel('Reviewer e-mail').fill('nobody@example.org');
	await page.getByRole('button', {name: 'Add reviewer'}).click();
	await message('sign up first');
	assert.equal(await page.getByLabel('Reviewer name').inputValue(), 'Ben as reviewer');
	await page.getByLabel('Reviewer e-mail').fill('ben@example.org');
	await page.getByRole('button', {name: 'Add reviewer'}).click();
	await message('Reviewer added.');
	await page.getByRole('link', {name: 'Messages'}).click();
	await page.getByRole('button', {name: 'Prepare reminders for late reviews'}).click();
	await message('Reminders prepared.');
	await shot('10-messages');
	await page.getByRole('button', {name: /^Mark sent: Reminder/}).first().click();
	await message('Marked as sent.');
	await page.getByRole('link', {name: 'Journal and website'}).click();
	await page.getByText('Still missing from the website').waitFor();
	await page.getByLabel('ISSN (electronic)').fill('12');
	await page.getByRole('button', {name: 'Save journal details'}).click();
	await message('An ISSN looks like');
	await page.getByLabel('ISSN (electronic)').fill('1234-5678');
	await page.getByRole('button', {name: 'Save journal details'}).click();
	await message('Journal details saved.');
	await shot('11-journal');
	await page.getByRole('button', {name: 'Download public website (.zip)'}).click();
	await message('Type the web address');
	await page.getByLabel('Web address the site will have').fill('journal.test-site.net');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download public website (.zip)'}).click();
	const saved = await download;
	assert.equal(saved.suggestedFilename(), 'journal-website.zip');
	if (shots) await saved.saveAs(path.join(shots, 'journal-website.zip'));
});

/** A made-up export in the shape OJS 3.4 writes */
function ojsExport() {
	const pdf = Buffer.from('%PDF-1.4 invented article').toString('base64');
	const article = (id, title, {status = '3', file = false} = {}) => `<article locale="en">
<id type="internal">${id}</id>
${file ? `<submission_file id="7${id}" file_id="9${id}"><name locale="en">a.pdf</name><file id="9${id}" extension="pdf"><embed encoding="base64">${pdf}</embed></file></submission_file>` : ''}
<publication version="1" status="${status}" date_published="2020-05-0${id % 9}" url_path="">
<id type="doi">10.5555/old.${id}</id>
<title locale="en">${title}</title><abstract locale="en">&lt;p&gt;An invented abstract.&lt;/p&gt;</abstract>
<authors><author seq="0"><givenname locale="en">Nadia</givenname><familyname locale="en">Example</familyname><email>nadia@example.org</email></author></authors>
${file ? `<article_galley locale="en"><submission_file_ref id="7${id}"/></article_galley>` : ''}
<issue_identification><volume>4</volume><number>2</number></issue_identification><pages>10-14</pages>
</publication></article>`;
	return `<?xml version="1.0" encoding="utf-8"?>
<articles xmlns="http://pkp.sfu.ca">${article(12, 'Rainfall and clinic visits', {file: true})}
${article(13, 'A short letter on queues')}${article(14, 'Still being edited', {status: '1'})}</articles>`;
}

test('a manager imports published articles from OJS, and old links keep working', async () => {
	await writeFile(path.join(work, 'export.xml'), ojsExport());
	await writeFile(path.join(work, 'broken.xml'), '<articles');
	await viewAs('Maryam Manager');
	await page.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByRole('link', {name: 'Import', exact: true}).click();
	await page.getByLabel('OJS export files (.xml)')
		.setInputFiles([path.join(work, 'export.xml'), path.join(work, 'broken.xml')]);
	await page.getByLabel(/Short name of the journal/).fill('oldjournal');
	await page.getByRole('button', {name: 'Read the files'}).click();
	await message('Nothing has been imported yet');
	await page.getByText('3 articles read; 2 ready to import.').waitFor();
	await page.getByText('broken.xml: this file is damaged').waitFor();
	await page.getByText('Will not be imported: not published in OJS.').waitFor();
	await shot('12-import');
	await page.getByRole('button', {name: 'Import 2 articles'}).click();
	await confirmYes();
	await message('Import finished');
	await page.getByText('Imported 2 of 2.').waitFor();
	await page.getByRole('button', {name: 'Read the files'}).click();
	await page.getByText('3 articles read; 0 ready to import.').waitFor();

	await page.locator('#nav').getByRole('link', {name: 'Journal', exact: true}).click();
	await page.getByRole('link', {name: 'Rainfall and clinic visits'}).click();
	await page.getByText('Imported from the journal').waitFor();
	await page.getByText('Licence: not stated').waitFor();
	const pdf = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download article (PDF)'}).click();
	assert.equal((await pdf).suggestedFilename(), 'article.pdf');

	await page.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByRole('link', {name: 'Journal and website'}).click();
	const fetched = async (button) => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', {name: button}).click();
		const saved = await download;
		return {name: saved.suggestedFilename(), bytes: await readFile(await saved.path())};
	};
	const site = await fetched('Download public website (.zip)');
	assert.ok(site.bytes.includes('index.php/oldjournal/article/view/12/index.html'));
	const doaj = await fetched('Download DOAJ file');
	assert.equal(doaj.name, 'doaj-articles.xml');
	assert.match(doaj.bytes.toString(), /<doi>10\.5555\/old\.12<\/doi>/);
	await page.getByRole('button', {name: 'Download Crossref file'}).click();
	await message('Give the depositor name');
	await page.getByLabel('Crossref depositor name').fill('Imagined Press');
	await page.getByLabel('Crossref contact e-mail').fill('doi@example.org');
	await page.getByLabel('Crossref registrant').fill('Imagined Press');
	const crossref = await fetched('Download Crossref file');
	assert.match(crossref.bytes.toString(), /<doi>10\.5555\/old\.13<\/doi>/);
	await page.getByText('Left out:').waitFor();
	await shot('13-deposit');
});

test('a manager downloads the files indexes take, and sees what is missing', async () => {
	await viewAs('Maryam Manager');
	await page.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByRole('link', {name: 'Indexing files'}).click();
	await heading('Indexing files').waitFor();
	const fetched = async (button) => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', {name: button, exact: true}).click();
		const saved = await download;
		return {name: saved.suggestedFilename(), bytes: await readFile(await saved.path())};
	};
	// The journal has named no publisher yet, so nothing can go to PubMed
	await page.getByRole('button', {name: 'Download PubMed file'}).click();
	await page.getByText('No file was made: no article can be sent.').waitFor();
	const article = 'Rainfall and clinic visits';
	const row = page.locator('ul.rows.indexing > li', {hasText: article});
	// The imported article records no copyright holder; the manager gives it its own
	await row.getByLabel(`Copyright holder of ${article}`).fill('The Authors');
	await row.getByRole('button', {name: 'Record holder'}).click();
	await page.locator('#yes').click();
	await message('Copyright holder recorded.');
	assert.equal(await row.getByLabel(`Copyright holder of ${article}`).count(), 0);
	await page.getByRole('button', {name: 'Download PubMed file'}).click();
	await page.getByText('No file was made: no article can be sent.').waitFor();
	await row.locator('summary').first().click();
	await row.getByText('There is no full text').waitFor();
	const xml = await fetched(`Download XML: ${article}`);
	assert.match(xml.name, /^demo-4-2-[0-9a-f]{32}\.xml$/);
	// The two parts of the name came across from the OJS export
	assert.match(xml.bytes.toString(), /<surname>Example<\/surname><given-names>Nadia<\/given-names>/);
	assert.match(xml.bytes.toString(), /<copyright-statement>© 2020 The Authors<\/copyright-statement>/);
	const pack = await fetched(`Download package: ${article}`);
	assert.equal(pack.name, xml.name.replace('.xml', '.zip'));
	assert.ok(pack.bytes.includes(xml.name.replace('.xml', '.pdf')));
	await row.getByText(`In the package: ${xml.name}`).waitFor();
	// Every article chosen, each as its own package, in one download
	const all = await fetched('Download all packages (.zip)');
	assert.match(all.name, /-packages.zip$/);
	assert.ok(all.bytes.includes(pack.name), 'the article package is inside');
	assert.ok(all.bytes.includes('README.txt'));
	await page.setViewportSize({width: 375, height: 800});
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	await shot('14-indexing-phone');
	assert.ok(overflow <= 0, `${overflow}px too wide`);
	await page.setViewportSize({width: 1280, height: 900});
	await shot('14-indexing');
	await page.getByRole('link', {name: 'Journal and website'}).click();
	await page.getByLabel('Publisher name and address').fill('Imagined Press\n1 Made-up Street');
	await page.getByRole('button', {name: 'Save website statements'}).click();
	await message('Website statements saved.');
	await page.getByRole('link', {name: 'Indexing files'}).click();
	await heading('Indexing files').waitFor();
	const pubmed = await fetched('Download PubMed file');
	assert.equal(pubmed.name, 'pubmed.xml');
	assert.match(pubmed.bytes.toString(), /<LastName>Example<\/LastName>/);
	await page.getByText('in the PubMed file.').waitFor();
	// An article reviewed here has its authors' names in parts, so it goes too
	assert.match(pubmed.bytes.toString(), /<FirstName>Mina<\/FirstName><LastName>Teacher<\/LastName>/);
});

test('a notice has its own package and delivery date, and is listed as not in the PubMed file', async () => {
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/stage/published`);
	await page.getByRole('link', {name: TITLE}).click();
	await page.getByLabel('What readers should know').fill('A made-up correction of a made-up number.');
	await page.getByRole('button', {name: 'Publish notice'}).click();
	await confirmYes();
	await message('Notice published.');
	await page.goto(`${base}#/editor/indexing`);
	await heading('Indexing files').waitFor();
	await page.locator('#pubmed-apart').getByText('1 notice is not in the PubMed file and needs to be reported to PubMed separately:').waitFor();
	await page.locator('#pubmed-apart li', {hasText: `Correction of`}).filter({hasText: TITLE}).waitFor();
	await page.getByLabel(new RegExp(`^Day the files of Correction of .*, ${TITLE} were delivered$`)).waitFor();
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download all packages (.zip)'}).click();
	await download;
	await page.getByText(/packages in the download, 1 of them for corrections/).waitFor();
	await page.goto(base);
});

test('an author sends a revision and the reviewer sees the new version', async () => {
	const SALT = 'Salt substitutes in village kitchens';
	await viewAs('Ben Author');
	await page.getByRole('link', {name: SALT}).click();
	await page.getByLabel('Your reply to the editor and reviewers').fill('The main outcome now comes first.');
	await page.getByLabel('Competing interests').fill('None declared in revision.');
	await page.getByLabel('Keywords (optional)').fill('salt, villages');
	await writeFile(path.join(work, 'v2-full.txt'), 'revised with names');
	await writeFile(path.join(work, 'v2-blind.txt'), 'revised, names removed');
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(work, 'v2-full.txt'));
	await page.locator('input[name="anonymised"]').setInputFiles(path.join(work, 'v2-blind.txt'));
	await page.getByRole('button', {name: 'Check and send revision'}).click();
	await confirmYes();
	await message('Revised version sent.');
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: SALT}).click();
	await page.getByText('The main outcome now comes first.').waitFor();
	assert.equal(await page.getByLabel('Keywords (optional)').inputValue(), 'salt, villages');
	await page.getByText('Author details and statements').click();
	await page.getByText('Competing interests: None declared in revision.').waitFor();
	// Those who reported on the last version are asked again in one step
	await page.getByRole('button', {name: /^Invite the reviewer of version 1 again$/}).click();
	assert.match(await page.locator('#confirm[open]').innerText(), /Ask Li Reviewer to review version 2/);
	await confirmYes();
	await message('Invitations recorded.');
	await viewAs('Li Reviewer');
	await page.getByRole('button', {name: `Accept: ${SALT} (version 2)`}).click();
	await message('Accepted.');
	await page.getByRole('link', {name: `${SALT} (version 2)`}).click();
	await page.getByText('The main outcome now comes first.').waitFor();
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download: Manuscript with names removed (version 2)'}).click();
	assert.equal((await download).suggestedFilename(), 'manuscript-names-removed-v2.txt');
	assert.doesNotMatch(await mainText(), /Ben Author/);
	await shot('9-revision-review');
});

test('the skip link, page titles and narrow screens work', async () => {
	await page.locator('.skip').focus();
	const before = page.url();
	await page.keyboard.press('Enter');
	assert.equal(page.url(), before);
	assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
	assert.equal(await page.title(), `${await page.locator('#main h1').innerText()} | plainjournal demo`);
	await page.setViewportSize({width: 320, height: 640});
	await viewAs('Ben Author');
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await heading('New submission').waitFor();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	assert.ok(overflow <= 0, `${overflow}px too wide`);
	await shot('8-narrow-new');
	await page.setViewportSize({width: 1280, height: 900});
});

test('a manager adopts the policies, sees what PubMed Central asks, and reads the record', async () => {
	await viewAs('Maryam Manager');
	await page.getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByRole('link', {name: 'Policies', exact: true}).click();
	await heading('Policies').waitFor();
	await page.getByRole('button', {name: 'Adopt the policies'}).click();
	await confirmYes();
	await message('Policies adopted.');
	await page.getByText('Competing interests', {exact: true}).click();
	await page.getByLabel('Wording: Competing interests').fill('Our own wording of this policy.');
	await page.getByRole('button', {name: 'Save Competing interests'}).click();
	await message('Policy saved.');
	await shot('14-policies');
	// Saving the journal's details keeps what was adopted and rewritten
	await page.getByRole('link', {name: 'Journal and website'}).click();
	await heading('Journal and website').waitFor();
	await page.getByLabel('Aims and scope', {exact: true}).fill('Invented medicine.');
	// Each part has its own Save: another part's unsent text is neither saved nor lost
	await page.getByLabel('Contact e-mail', {exact: true}).fill('desk@journal.test-site.net');
	await page.getByRole('button', {name: 'Save website statements'}).click();
	await message('Website statements saved.');
	assert.equal(await page.getByLabel('Contact e-mail', {exact: true}).inputValue(), 'desk@journal.test-site.net');
	await page.getByRole('button', {name: 'Save journal details'}).click();
	await message('Journal details saved.');
	assert.equal(await page.getByLabel('Aims and scope', {exact: true}).inputValue(), 'Invented medicine.');
	await page.getByRole('link', {name: 'Policies', exact: true}).click();
	await page.getByText(/^Adopted on/).waitFor();
	await page.getByText('Your wording').waitFor();
	await page.getByRole('link', {name: 'PMC readiness'}).click();
	await heading('PMC readiness').waitFor();
	assert.match(await mainText(), /At least 25 peer-reviewed articles/);
	assert.match(await mainText(), /MEDLINE[\s\S]*At least 40 primary[\s\S]*Web of Science[\s\S]*Publisher with a physical address/);
	await shot('15-readiness');
	await page.getByRole('link', {name: 'Decision record'}).click();
	await heading('Decision record').waitFor();
	await page.getByLabel('Find in the record').fill('journal details');
	assert.ok(await page.locator('tbody tr').count() >= 1);
	await shot('16-record');
	await page.getByRole('link', {name: 'Check statistics'}).click();
	await heading('Check statistics').waitFor();
	await page.getByLabel('Paste an abstract or results section').fill('Seen in 12/48 (35%) of people.');
	await page.getByRole('button', {name: 'Check the figures'}).click();
	await page.getByText('12 of 48 is 25.0%, not 35%.').waitFor();
	await page.getByLabel('Studies, one on each line').fill('A; 20; 100; 40; 100\nB; 20; 100; 40; 100');
	await page.getByRole('button', {name: 'Recalculate'}).click();
	await page.getByText(/Recalculated from 2 studies: OR 0\.375/).waitFor();
	await shot('17-statistics');
});

test('an author makes a forest plot, with the files PubMed Central asks for and a script that checks it', async () => {
	await viewAs('Ada Author');
	await page.locator('#nav').getByRole('link', {name: 'Forest plot'}).click();
	await heading('Forest plot and pooled result').waitFor();
	await page.getByRole('button', {name: 'Fill in an example'}).click();
	await page.getByRole('button', {name: 'Make the plot'}).click();
	await page.locator('svg.forest').waitFor();
	assert.match(await page.locator('.forest-words').innerText(), /^The pooled risk ratio was 0\.\d\d \(95% CI 0\.\d\d to \d\.\d\d; 4 studies; I² = \d+%, τ² = 0\.\d{3}\), with a 95% prediction interval of \d\.\d\d to \d\.\d\d\.$/);
	assert.equal(await page.locator('svg.forest rect').count(), 5);
	const fetched = async (button) => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', {name: button}).click();
		const saved = await download;
		return {name: saved.suggestedFilename(), bytes: await readFile(await saved.path())};
	};
	const tiff = await fetched('Download TIFF (900 dpi)');
	assert.equal(tiff.name, 'forest-plot.tif');
	assert.deepEqual([...tiff.bytes.slice(0, 4)], [0x49, 0x49, 42, 0]);
	assert.equal(tiffResolution(new Uint8Array(tiff.bytes)), 900);
	const picture = await fetched('Download PNG (900 dpi)');
	assert.deepEqual([...picture.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
	const script = await fetched('Download R script');
	assert.equal(script.name, 'replicate-pooling.R');
	assert.match(script.bytes.toString(), /rma\(yi = yi, sei = sei/);
	// A table that cannot be read says where
	await page.locator('textarea[name="studies"]').fill(['study,estimate,lower,upper', 'A,1,0.5,x'].join(String.fromCharCode(10)));
	await page.getByRole('button', {name: 'Make the plot'}).click();
	await message('line 2: “x” is not a number');
	await shot('15-forest');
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
