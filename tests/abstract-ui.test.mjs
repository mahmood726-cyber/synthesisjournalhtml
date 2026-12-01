// In a real browser, against the self-contained server: a manager asks a section
// for a structured abstract; an author is given a box for each heading, is stopped
// at too many words, and sends it; the XML-ready text is what is kept. Everyone
// and every manuscript is invented.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {fillStatements} from './ui-statements.mjs';

const PASSWORD = 'a long made-up password';
const HEADINGS = ['Background', 'Methods', 'Results', 'Conclusions'];
let folder;
let running;
let browser;
let manager;
let author;
const problems = [];
const shots = process.env.SHOTS_DIR;

async function signIn(email) {
	const context = await browser.newContext({viewport: {width: 1280, height: 900}});
	const page = await context.newPage();
	page.setDefaultTimeout(30000);
	page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	await page.goto(`${running.address}#/sign-in`);
	await page.getByLabel('E-mail address').fill(email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', {name: 'Sign in', exact: true}).click();
	await page.getByRole('heading', {level: 1, name: 'To do'}).waitFor();
	return page;
}
const go = async (page, route) => {
	await page.goto(`${running.address}${route}`);
	await page.getByRole('heading', {level: 1}).waitFor();
};
const message = (page, text) => page.locator('#message', {hasText: text}).waitFor();
const shot = (page, name) => shots && page.screenshot({path: path.join(shots, `abstract-${name}.png`), fullPage: true});
async function fitsPhone(page, name) {
	await page.setViewportSize({width: 360, height: 800});
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name);
	await page.setViewportSize({width: 1280, height: 900});
}
const box = (page, heading) => page.getByLabel(`Abstract: ${heading}`);

before(async () => {
	folder = await mkdtemp(path.join(tmpdir(), 'pj-abstract-ui-'));
	running = await start({dataDir: path.join(folder, 'data'), port: 0, log: () => {}});
	await writeFile(path.join(folder, 'full.pdf'), '%PDF-1.7 invented, with names');
	await writeFile(path.join(folder, 'blind.pdf'), '%PDF-1.7 invented, without names');
	const site = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};
	const owner = site();
	await owner.auth.setup({journal: 'Journal of Headed Abstracts', slug: 'headed', review_model: 'double_anonymous',
		email: 'manager@example.org', password: PASSWORD});
	const {link} = await owner.auth.invite('ada@ada.example', {role: 'author', name: 'Ada'});
	await site().auth.accept(link.split('#/link/')[1], PASSWORD);
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	if (shots) await mkdir(shots, {recursive: true});
});
after(async () => {
	await browser?.close();
	await running?.close();
	if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
});

test('a manager asks a section for headings and a most number of words', async () => {
	manager = await signIn('manager@example.org');
	await go(manager, '#/editor/contents');
	await manager.getByLabel('Name of new section').fill('Research');
	await manager.getByLabel('Abstract headings (new section)').selectOption('imrad');
	await manager.getByLabel('Most words in the abstract, optional (new section)').fill('50');
	await manager.getByRole('button', {name: 'Add section'}).click();
	await message(manager, 'Section saved.');
	assert.equal(await manager.getByLabel('Abstract headings (section Research)').inputValue(), 'imrad');
	assert.deepEqual(await running.data.own('select abstract_form, abstract_words from public.sections'),
		[{abstract_form: 'imrad', abstract_words: 50}]);
	await shot(manager, '1-section');
	await fitsPhone(manager, 'sections');
});

test('the author gets a box for each heading, keeps what was typed, and is told of too many words', async () => {
	author = await signIn('ada@ada.example');
	await go(author, '#/author/new');
	// One box until a section that asks for headings is chosen
	await author.getByLabel('Abstract', {exact: true}).fill('Written before choosing.');
	await author.getByLabel('Section').selectOption({label: 'Research'});
	assert.equal(await author.getByLabel('Abstract', {exact: true}).isVisible(), false);
	assert.equal(await box(author, 'Background').inputValue(), 'Written before choosing.');
	for (const heading of HEADINGS) await box(author, heading).fill(`Invented words under ${heading}.`);
	await author.getByText('16 of 50 words in the abstract.').waitFor();
	await author.reload();
	await author.getByRole('heading', {level: 1, name: 'New submission'}).waitFor();
	assert.equal(await box(author, 'Results').inputValue(), 'Invented words under Results.');
	await box(author, 'Results').fill(Array.from({length: 60}, () => 'word').join(' '));
	await author.getByLabel('Title').fill('A made-up headed study');
	await author.getByLabel('Your name as it should appear').fill('Ada Author');
	await author.getByLabel('Competing interests').fill('None');
	await fillStatements(author);
	await author.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'full.pdf'));
	await author.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'blind.pdf'));
	// The boxes take the width of the others
	const width = async (label) => (await author.getByLabel(label, {exact: true}).boundingBox()).width;
	assert.ok(Math.abs(await width('Abstract: Methods') - await width('Title')) < 2);
	await shot(author, '2-boxes');
	await fitsPhone(author, 'new submission');
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await message(author, 'this section allows 50');
	assert.equal((await running.data.own('select id from public.submissions')).length, 0);
	await box(author, 'Results').fill('Invented words under Results.');
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await author.locator('#yes').click();
	await message(author, 'Submitted.');
	const [kept] = await running.data.own('select abstract, status from public.submissions');
	assert.equal(kept.status, 'submitted');
	assert.equal(kept.abstract, HEADINGS.map((h) => `${h}: Invented words under ${h}.`).join('\n'));
});

test('a revision shows what was sent under the same headings', async () => {
	await go(manager, '#/editor');
	await manager.getByRole('link', {name: 'A made-up headed study'}).click();
	await manager.getByLabel('Decision', {exact: true}).selectOption('revisions');
	await manager.getByLabel('Letter to the authors').fill('Please revise.');
	await manager.getByRole('button', {name: 'Record decision'}).click();
	await manager.locator('#yes').click();
	await message(manager, 'Decision recorded.');
	await go(author, '#/author');
	await author.reload();
	await author.getByRole('link', {name: 'A made-up headed study'}).click();
	await box(author, 'Methods').waitFor();
	assert.equal(await box(author, 'Methods').inputValue(), 'Invented words under Methods.');
	await fitsPhone(author, 'revision');
});

test('no script errors or warnings', () => {
	assert.deepEqual(problems, []);
});
