// The self-contained journal in a real browser: set-up, inviting people, a
// submission and signing in again.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server/main.mjs';
import {fillStatements} from './ui-statements.mjs';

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
let reviewer;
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
	await heading(manager, 'To do');
	assert.match(await manager.locator('#brand').innerText(), /Journal of Local Trials/);
	await manager.getByText('Add your reviewers').waitFor();
	await shot(manager, '2-todo');
});

test('the manager makes a section', async () => {
	await manager.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'Sections and issues'}).click();
	await manager.getByLabel('Name of new section').fill('Research');
	await manager.getByLabel('What belongs in it (new section)').fill('Original studies.');
	await manager.getByRole('button', {name: 'Add section'}).click();
	await message(manager, 'Section saved.');
	await manager.getByRole('button', {name: 'Save section Research'}).waitFor();
	await shot(manager, '8-sections');
	await manager.locator('#nav').getByRole('link', {name: 'To do'}).click();
});

test('the manager adds an author, who is given a link', async () => {
	await manager.getByRole('link', {name: 'Go: Add your reviewers'}).click();
	await manager.getByLabel('Name', {exact: true}).fill('Ada Author');
	await manager.getByLabel('E-mail address of the person').fill('ada@example.org');
	await manager.getByRole('button', {name: 'Add this person'}).click();
	await message(manager, 'Done.');
	link = await manager.locator('#main .link').innerText();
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
	await heading(page, 'To do');
	await page.getByText('Nothing is waiting on you.').waitFor();
	await page.getByRole('link', {name: 'Start a submission'}).click();
	await page.getByLabel('Title').fill('A local trial');
	await page.getByLabel('Abstract').fill('Made up.');
	await page.getByLabel('Section').selectOption({label: 'Research'});
	await page.getByText('Original studies.').waitFor();
	await page.getByLabel('Keywords (optional)').fill('sleep, shift work');
	await page.getByLabel('Your name as it should appear').fill('Ada Author');
	await page.getByLabel('Competing interests').fill('None');
	await page.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'full.txt'));
	await page.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'blind.txt'));
	await fillStatements(page);
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await page.locator('#yes').click();
	await message(page, 'Submitted.');
	await shot(page, '4-submitted');
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download: Manuscript', exact: true}).click();
	assert.equal(await readFile(await (await download).path(), 'utf8'), 'by Ada');
	// Signing out, then in again with the password
	await page.getByRole('button', {name: 'Sign out'}).click();
	// Signing out leads to the public website, which has the way back in
	await heading(page, 'Journal of Local Trials');
	await page.getByRole('link', {name: 'Sign in'}).first().click();
	await shot(page, '5-sign-in');
	await page.getByLabel('E-mail address').fill('ada@example.org');
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', {name: 'Sign in', exact: true}).click();
	await heading(page, 'To do');
	await page.locator('#nav').getByRole('link', {name: 'Your manuscripts'}).click();
	await page.getByRole('link', {name: 'A local trial'}).waitFor();
	await page.getByRole('link', {name: 'ada@example.org'}).click();
	await heading(page, 'Your account');
});

test('the manager sees the manuscript', async () => {
	// The new manuscript is waiting on the manager's first page
	await manager.locator('#nav').getByRole('link', {name: 'To do'}).click();
	await shot(manager, '5b-todo-with-work');
	await manager.getByRole('link', {name: 'Open: A local trial'}).click();
	await heading(manager, 'A local trial');
	await manager.getByRole('button', {name: 'Choose a reviewer'}).click();
	assert.equal(await manager.evaluate(() => document.activeElement.name), 'reviewer');
	await shot(manager, '6-editor-paper');
});

test('a reviewer added in one step is on the list once they join', async () => {
	await manager.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'People'}).click();
	await manager.getByLabel('Name', {exact: true}).fill('Rui Reviewer');
	await manager.getByLabel('E-mail address of the person').fill('rui@example.org');
	await manager.getByLabel('What they will do').selectOption('reviewer');
	await manager.getByRole('button', {name: 'Add this person'}).click();
	await message(manager, 'Done.');
	const page = await person();
	await page.goto(await manager.locator('#main .link').innerText());
	await page.getByLabel('Password', {exact: true}).fill(PASSWORD);
	await page.getByLabel('The same password again').fill(PASSWORD);
	await page.getByRole('button', {name: 'Make my account'}).click();
	await heading(page, 'To do');
	reviewer = page;
	await manager.reload();
	await manager.getByRole('heading', {name: 'Reviewers: 1'}).waitFor();
	await shot(manager, '7-people');
});

test('a review question is asked and answered, and both sides can write', async () => {
	await manager.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'Review form and e-mails'}).click();
	await manager.getByLabel('Wording of new question').fill('Are the methods sound?');
	await manager.getByLabel('Kind of answer (new question)').selectOption('yesno');
	await manager.getByRole('button', {name: 'Add question'}).click();
	await message(manager, 'Question saved.');
	await shot(manager, '10-wording');
	await manager.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'A local trial'}).click();
	await manager.getByLabel('Reviewer', {exact: true}).selectOption({label: 'Rui Reviewer'});
	await manager.getByRole('button', {name: 'Invite reviewer'}).click();
	await message(manager, 'Invitation recorded.');
	await manager.getByLabel('Write to the authors').fill('One reviewer is on the way.');
	await manager.getByRole('button', {name: 'Send message'}).click();
	await message(manager, 'Message sent.');

	await reviewer.locator('#nav').getByRole('link', {name: 'To do'}).click();
	await reviewer.getByRole('link', {name: 'Answer: A local trial'}).click();
	await reviewer.getByRole('button', {name: 'Accept: A local trial'}).click();
	await message(reviewer, 'Accepted.');
	await reviewer.getByLabel('Comments for the authors').fill('Clear.');
	await reviewer.getByLabel('Are the methods sound?').selectOption('yes');
	await reviewer.getByLabel('Recommendation').selectOption('accept');
	await reviewer.getByRole('button', {name: 'Send review'}).click();
	await reviewer.locator('#yes').click();
	await message(reviewer, 'Review sent.');
	await manager.reload();
	await manager.getByText('Are the methods sound?').waitFor();
});

test('the editor changes the keywords and reads the reports', async () => {
	await manager.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'A local trial'}).click();
	assert.equal(await manager.getByLabel('Keywords (optional)').inputValue(), 'sleep, shift work');
	await manager.getByLabel('Keywords (optional)').fill('sleep');
	await manager.getByRole('button', {name: 'Save section and keywords'}).click();
	await message(manager, 'Saved.');
	await manager.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await manager.getByRole('link', {name: 'Reports'}).click();
	await heading(manager, 'Reports');
	await manager.getByText('Reviews: 1 asked, 1 received').waitFor();
	const download = manager.waitForEvent('download');
	await manager.getByRole('button', {name: /spreadsheet/}).click();
	const sheet = (await readFile(await (await download).path(), 'utf8')).split('\r\n');
	assert.match(sheet[0], /^Title,Submitted,/);
	assert.match(sheet[1], /^A local trial,/);
	await manager.getByRole('heading', {name: 'Readers'}).waitFor();
	await shot(manager, '9-reports');
});

test('an API key is made, used on its own page and revoked', async () => {
	await manager.getByRole('link', {name: 'manager@example.org'}).click();
	await manager.getByRole('heading', {name: 'API keys'}).waitFor();
	await manager.getByText('You have no keys.').waitFor();
	await manager.getByLabel('What it is for').fill('Backup script');
	await manager.getByLabel('Your password').fill(PASSWORD);
	await manager.getByRole('button', {name: 'Make a key'}).click();
	await message(manager, 'Key made.');
	const key = await manager.getByLabel('Your new key').inputValue();
	assert.match(key, /^pjk_/);
	// The careful choice is the one already made
	await manager.getByRole('cell', {name: 'Only read'}).waitFor();
	assert.equal(await manager.getByLabel('Your password').inputValue(), '');
	await shot(manager, '11-api-key');

	// Somebody with nothing but the key
	const page = await person();
	await page.goto(`${running.address}app/api.html`);
	await page.getByLabel('API key').fill('my password');
	await page.getByRole('button', {name: 'Send'}).click();
	await message(page, 'starts with pjk_');
	await page.getByLabel('API key').fill(key);
	await page.getByLabel('Ask for').selectOption('select');
	await page.getByLabel('Name of the table or action').fill('journals');
	await page.getByRole('button', {name: 'Send'}).click();
	await message(page, 'Done.');
	assert.match(await page.locator('#answer').innerText(), /Journal of Local Trials/);
	assert.ok(!page.url().includes(key));
	assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]),
		[0, 0, '']);
	await shot(page, '12-api-page');
	await page.setViewportSize({width: 360, height: 800});
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});

test('every published article can be checked from "Indexing files", or the server says what it lacks', async () => {
	await manager.evaluate(async () => {
		const {createServerSite} = await import('/app/server-store.js');
		const {store} = createServerSite({base: location.origin});
		const [journal] = await store.select('journals');
		await store.rpc('import_prepare', {p_journal: journal.id, p_source_id: 'old-1', p_extension: null});
		await store.rpc('import_article', {p_journal: journal.id, p_source_id: 'old-1', p_details: JSON.stringify(
			{title: 'A made-up older article', published: '2025-03-01', authors: [{name: 'Ada Author'}]})});
	});
	await manager.goto(`${running.address}#/editor/indexing`);
	await manager.getByRole('heading', {name: 'Indexing files'}).waitFor();
	await manager.getByRole('button', {name: 'Check all published articles'}).click();
	// NLM's files have not been fetched on this machine
	await manager.locator('#pmc-result').getByText('pmc-tools').waitFor();
});

test('it fits a phone screen', async () => {
	await manager.setViewportSize({width: 360, height: 800});
	for (const route of ['#/', '#/todo', '#/editor', '#/editor/people', '#/editor/contents', '#/editor/reports',
		'#/editor/wording', '#/editor/journal', '#/editor/indexing', '#/account', '#/author/new']) {
		await manager.goto(`${running.address}${route}`);
		await manager.getByRole('heading', {level: 1}).waitFor();
		assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, route);
	}
	await manager.goto(`${running.address}#/account`);
	await manager.getByRole('button', {name: 'Revoke the key Backup script'}).click();
	await message(manager, 'no longer works');
	await manager.getByText('You have no keys.').waitFor();
});

test('no script errors, warnings or requests to other places', () => {
	assert.deepEqual(problems, []);
});
