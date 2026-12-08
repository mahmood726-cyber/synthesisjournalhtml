// In a real browser, against the self-contained server: a manager has a section
// require a checklist; an author attaches it with another file and sends the
// paper; a reviewer sees nothing until the editor releases a file; the editor
// publishes, and a visitor downloads. Everyone and every file is invented.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {fillStatements} from './ui-statements.mjs';

const PASSWORD = 'a long made-up password';
const TITLE = 'A made-up review with appendices';
const TABLE = 'drug,events\ninvented,3\n';
let folder;
let running;
let browser;
let manager;
let author;
let reviewer;
let paper;
/** The manager's own sign-in, through the interface the screens use */
let owner;
const problems = [];
const shots = process.env.SHOTS_DIR;

async function newPage() {
	const context = await browser.newContext({viewport: {width: 1280, height: 900}, acceptDownloads: true});
	const page = await context.newPage();
	page.setDefaultTimeout(30000);
	page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	return page;
}
async function signIn(email) {
	const page = await newPage();
	await page.goto(`${running.address}#/sign-in`);
	await page.getByLabel('E-mail address').fill(email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', {name: 'Sign in', exact: true}).click();
	await page.getByRole('heading', {level: 1, name: 'To do'}).waitFor();
	return page;
}
const go = async (page, route) => {
	await page.goto(`${running.address}${route}`);
	await page.reload();
	await page.getByRole('heading', {level: 1}).waitFor();
};
const message = (page, text) => page.locator('#message', {hasText: text}).waitFor();
const shot = (page, name) => shots && page.screenshot({path: path.join(shots, `appendices-${name}.png`), fullPage: true});
async function fitsPhone(page, name) {
	await page.setViewportSize({width: 360, height: 800});
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name);
	await page.setViewportSize({width: 1280, height: 900});
}
const file = (name) => path.join(folder, name);
async function downloaded(page, button) {
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	return {name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8')};
}

before(async () => {
	folder = await mkdtemp(path.join(tmpdir(), 'pj-appendices-ui-'));
	running = await start({dataDir: path.join(folder, 'data'), port: 0, log: () => {}});
	await writeFile(file('full.pdf'), '%PDF-1.7 invented, with names');
	await writeFile(file('blind.pdf'), '%PDF-1.7 invented, without names');
	await writeFile(file('checklist.pdf'), '%PDF-1.7 an invented filled checklist');
	await writeFile(file('results.csv'), TABLE);
	await writeFile(file('program.exe'), 'MZ');
	const site = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};
	owner = site();
	await owner.auth.setup({journal: 'Journal of Attached Files', slug: 'attached', review_model: 'double_anonymous',
		email: 'manager@example.org', password: PASSWORD});
	for (const [name, email, role] of [['Ada', 'ada@ada.example', 'author'], ['Rui Reviewer', 'rui@rui.example', 'reviewer']]) {
		const {link} = await owner.auth.invite(email, {role, name});
		await site().auth.accept(link.split('#/link/')[1], PASSWORD);
	}
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	if (shots) await mkdir(shots, {recursive: true});
});
after(async () => {
	await browser?.close();
	await running?.close();
	if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
});

test('a manager has a section require a completed checklist', async () => {
	manager = await signIn('manager@example.org');
	await go(manager, '#/editor/contents');
	await manager.getByLabel('Name of new section').fill('Reviews');
	await manager.getByLabel('Completed reporting checklist authors must attach (new section)').selectOption('prisma');
	await manager.getByRole('button', {name: 'Add section'}).click();
	await message(manager, 'Section saved.');
	assert.deepEqual(await running.data.own('select checklist from public.sections'), [{checklist: 'prisma'}]);
	await fitsPhone(manager, 'sections');
});

test('an author is asked for it, is refused an unfit file, and sends both', async () => {
	author = await signIn('ada@ada.example');
	await go(author, '#/author/new');
	assert.equal(await author.getByLabel('Completed reporting checklist').isVisible(), false);
	await author.getByLabel('Section').selectOption({label: 'Reviews'});
	assert.equal(await author.getByRole('link', {name: 'Get the checklist from PRISMA'}).getAttribute('href'),
		'https://www.prisma-statement.org/prisma-2020-checklist');
	await author.getByLabel('Title', {exact: true}).fill(TITLE);
	await author.getByLabel('Abstract', {exact: true}).fill('Made up.');
	await author.getByLabel('Your name as it should appear').fill('Ada Author');
	await author.getByLabel('Competing interests').fill('None');
	await fillStatements(author);
	await author.locator('input[name="manuscript"]').setInputFiles(file('full.pdf'));
	await author.locator('input[name="anonymised"]').setInputFiles(file('blind.pdf'));
	await author.getByLabel('Completed reporting checklist').setInputFiles(file('checklist.pdf'));
	await author.getByText('Appendices (optional)', {exact: true}).click();
	await author.getByRole('button', {name: 'Add an appendix'}).click();
	await author.getByLabel('Title of appendix 1').fill('All invented results');
	await author.getByLabel('File of appendix 1').setInputFiles(file('program.exe'));
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await message(author, 'program.exe');
	assert.equal((await running.data.own('select id from public.submissions')).length, 0);
	await author.getByLabel('File of appendix 1').setInputFiles(file('results.csv'));
	await shot(author, '1-new');
	await fitsPhone(author, 'new submission');
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await author.locator('#yes').click();
	await message(author, 'Submitted.');
	[paper] = await running.data.own('select id, status from public.submissions');
	assert.equal(paper.status, 'submitted');
	await author.getByRole('button', {name: 'Download checklist 1'}).waitFor();
	const got = await downloaded(author, author.getByRole('button', {name: 'Download appendix 1'}));
	assert.deepEqual(got, {name: 'appendix-1.csv', text: TABLE});
});

test('the reviewer sees a file only once the editor releases it', async () => {
	await go(manager, `#/editor/${paper.id}`);
	const rui = await manager.locator('select option', {hasText: 'Rui Reviewer'}).first().getAttribute('value');
	await manager.getByLabel('Reviewer', {exact: true}).selectOption(rui);
	await manager.getByRole('button', {name: 'Invite reviewer'}).click();
	await message(manager, /Invit/);
	reviewer = await signIn('rui@rui.example');
	await reviewer.getByRole('link', {name: `Answer: ${TITLE}`}).click();
	await reviewer.getByRole('button', {name: `Accept: ${TITLE}`}).click();
	await message(reviewer, 'Accepted.');
	await reviewer.getByRole('heading', {name: 'Files'}).waitFor();
	assert.equal(await reviewer.getByRole('button', {name: /^Download (appendix|checklist)/}).count(), 0);
	await go(manager, `#/editor/${paper.id}`);
	await manager.getByRole('button', {name: 'Show to reviewers: All invented results'}).click();
	await manager.locator('#yes').click();
	await message(manager, 'Reviewers can now open it.');
	await shot(manager, '2-editor');
	await fitsPhone(manager, 'editor');
	await reviewer.reload();
	const got = await downloaded(reviewer, reviewer.getByRole('button', {name: 'Download appendix 1'}));
	assert.equal(got.text, TABLE);
	assert.equal(await reviewer.getByRole('button', {name: /^Download checklist/}).count(), 0);
	await fitsPhone(reviewer, 'review');
});

test('once published, anyone downloads them from the article page and the plain website', async () => {
	await go(manager, `#/editor/${paper.id}`);
	await manager.getByLabel('Decision', {exact: true}).selectOption('accept');
	await manager.getByLabel('Letter to the authors').fill('Accepted.');
	await manager.getByRole('button', {name: 'Record decision'}).click();
	await manager.locator('#yes').click();
	await message(manager, 'Decision recorded.');
	await manager.getByRole('heading', {name: 'Appendices (optional)'}).waitFor();
	// Before publishing for good, the editor is told what PubMed Central would still need
	await manager.getByText(/Not ready for PubMed Central: \d+ required items? (is|are) missing/).waitFor();
	await manager.getByLabel('Volume (optional)').fill('1');
	await shot(manager, '4-publish');
	// The file readers download, and publication, as the publishing form does them
	const place = await owner.store.rpc('add_file', {p_submission: paper.id, p_kind: 'published', p_extension: 'pdf'});
	await owner.store.upload(place, new TextEncoder().encode('%PDF-1.7 invented article'));
	const [{version}] = await owner.store.select('submissions', {id: paper.id});
	await owner.store.rpc('publish', {p_submission: paper.id, p_expected_version: version,
		p_details: JSON.stringify({proof_reason: 'Made up.', first_page: '1'})});
	const visitor = await newPage();
	await visitor.goto(`${running.address}#/article/${paper.id}`);
	await visitor.getByRole('heading', {name: 'Appendices', exact: true}).waitFor();
	const got = await downloaded(visitor, visitor.getByRole('button', {name: 'Download appendix 1'}));
	assert.equal(got.text, TABLE);
	// The plain pages are asked for directly, as a reader without scripts gets them
	const page = await visitor.request.get(`${running.address}journal/articles/${paper.id}/index.html`);
	assert.match(await page.text(), /<a href="checklist-1\.pdf">Checklist 1<\/a>/);
	const plain = await visitor.request.get(`${running.address}journal/articles/${paper.id}/appendix-1.csv`);
	assert.equal(plain.status(), 200);
	assert.match(plain.headers()['content-type'], /^text\/csv/);
	assert.equal(plain.headers()['content-disposition'], 'attachment');
	assert.equal(await plain.text(), TABLE);
	await shot(visitor, '3-public');
	await fitsPhone(visitor, 'public article');
});

test('no script errors or warnings', () => {
	assert.deepEqual(problems, []);
});
