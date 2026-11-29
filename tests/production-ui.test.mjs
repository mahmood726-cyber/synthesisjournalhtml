// In a real browser: an editor sends a proof, the author asks for a correction,
// then approves the new proof, and the editor publishes. Also the decision record,
// what a reviewer sees, and the EPUB taken from the article page.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {openZip} from '../app/fulltext/unzip.js';
import {sampleArticle} from './fulltext-docs.mjs';

let server;
let browser;
let page;
let base;
let work;
const problems = [];
const shots = process.env.SHOTS_DIR;
const PAPER = 'Sleep length among night-shift nurses';
const HOSTILE = '<img src=x onerror=alert(1)> in Table 1 should read "42".';
const FRENCH = 'La durée du sommeil des infirmières de nuit';

/** Notes every error, warning and request to another site */
function watch(target) {
	target.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	target.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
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
	work = await mkdtemp(path.join(tmpdir(), 'pj-production-ui-'));
	if (shots) await mkdir(shots, {recursive: true});
	await writeFile(path.join(work, 'article.docx'), sampleArticle());
	await writeFile(path.join(work, 'final.pdf'), '%PDF-1.4 first');
	await writeFile(path.join(work, 'corrected.pdf'), '%PDF-1.4 corrected');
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
const shot = (name) => shots && page.screenshot({path: path.join(shots, `production-${name}.png`), fullPage: true});
const yes = () => page.locator('#yes').click();
async function viewAs(name) {
	const option = page.locator('#person option', {hasText: name});
	const value = await option.getAttribute('value');
	if ((await page.locator('#person').inputValue()) === value) return;
	await page.locator('#person').selectOption(value);
	await page.waitForFunction(() => document.body.dataset.ready);
}
const fetched = async (button) => {
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: button}).click();
	const saved = await download;
	return {name: saved.suggestedFilename(), bytes: await readFile(await saved.path())};
};
const noOverflow = async (what) => {
	await page.setViewportSize({width: 375, height: 800});
	const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	await shot(`${what}-phone`);
	await page.setViewportSize({width: 1280, height: 900});
	assert.ok(over <= 0, `${what}: ${over}px too wide`);
};

let paper;

test('the editor accepts, adds the text and the file, and sends a proof', async () => {
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: PAPER}).click();
	await page.getByLabel('Decision', {exact: true}).selectOption('accept');
	await page.getByLabel('Letter to the authors').fill('Accepted.');
	await page.getByRole('button', {name: 'Record decision'}).click();
	await yes();
	await message('Decision recorded.');
	paper = /#\/editor\/([0-9a-f-]{36})/.exec(page.url())[1];
	await page.getByRole('link', {name: 'Full text and PDF layout'}).click();
	await page.getByLabel('Word file (.docx)').setInputFiles(path.join(work, 'article.docx'));
	await message('nothing is saved yet');
	await page.getByRole('button', {name: 'Save this full text'}).click();
	await message('Full text saved.');
	await page.getByRole('link', {name: 'Back to the manuscript'}).click();
	await page.getByLabel('File readers will download').setInputFiles(path.join(work, 'final.pdf'));
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('File saved.');
	await page.getByText('No proof has been sent.').waitFor();
	const languages = page.locator('details.languages');
	await languages.locator('summary').click();
	await languages.getByLabel('Main language').selectOption('en');
	await languages.getByRole('button', {name: 'Add a language'}).click();
	await languages.getByLabel('Language added').selectOption('fr');
	await languages.getByLabel('Title in that language (optional)').fill(FRENCH);
	await languages.getByRole('button', {name: 'Save language details'}).click();
	await message('Language details saved.');
	// Without an approval, publishing asks for a reason
	assert.equal(await page.getByLabel('Reason for publishing without the authors’ approval').evaluate((b) => b.required),
		true);
	await page.getByLabel('Note to the authors (optional)').fill('Please check Table 1 <b>closely</b>.');
	await page.getByRole('button', {name: 'Send proof to the authors'}).click();
	await yes();
	await message('Proof sent to the authors.');
	await page.getByText(/Waiting for the authors to answer proof 1/).waitFor();
	await page.getByText(/Waiting for Ada Author\./).waitFor();
	await shot('1-sent');
});

test('the author reads the proof as the article will appear, and asks for a correction', async () => {
	await viewAs('Ada Author');
	await page.locator('#nav').getByRole('link', {name: 'To do'}).click();
	await page.getByRole('link', {name: `Check: ${PAPER}`}).click();
	await heading('Proof 1').waitFor();
	const proof = page.getByRole('article', {name: 'The article as it will appear'});
	await proof.getByRole('heading', {name: PAPER}).waitFor();
	assert.equal(await proof.locator('table').count(), 1);
	await proof.locator('img').evaluate((image) => image.decode());
	assert.equal(await proof.locator('img').evaluate((image) => image.naturalWidth), 1200);
	for (const words of ['Ethics approval and consent', 'Data availability', 'Competing interests', 'Licence: CC BY 4.0']) {
		assert.ok((await proof.innerText()).includes(words), words);
	}
	// What is said in a further language is part of what is approved
	await proof.getByRole('heading', {name: 'Title and abstract in French'}).waitFor();
	assert.equal(await proof.locator('.translation [lang="fr"] h4').innerText(), FRENCH);
	// The editors' note is only words
	assert.match(await mainText(), /Please check Table 1 <b>closely<\/b>\./);
	const file = await fetched('Download the file readers will get (PDF)');
	assert.equal(file.name, 'proof-1.pdf');
	assert.equal(file.bytes.toString(), '%PDF-1.4 first');
	const opened = page.waitForEvent('popup');
	await page.getByRole('button', {name: 'Open the print layout'}).click();
	const view = await opened;
	watch(view);
	await view.locator('.pj-sheet').waitFor();
	const printed = await view.locator('.pj-sheet').innerText();
	assert.ok(printed.includes('Author contributions') && printed.includes('Data availability'));
	assert.equal(await view.locator('.pj-translated[lang="fr"] h3').innerText(), FRENCH);
	await view.close();
	await shot('2-proof');
	await noOverflow('proof');
	await page.getByLabel('Corrections').fill(HOSTILE);
	await page.getByRole('button', {name: 'Send corrections'}).click();
	await yes();
	await message('Corrections sent.');
	assert.ok((await mainText()).includes(HOSTILE));
	assert.equal(await page.locator('#main img[src="x"]').count(), 0);
	assert.equal(await page.getByRole('button', {name: 'Approve this proof'}).count(), 0);
});

test('the editor sees the corrections, changes the file and sends a new proof', async () => {
	await viewAs('Omar Editor');
	await page.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByText('Corrections to proof 1').first().waitFor();
	await page.getByRole('link', {name: PAPER}).click();
	await page.getByText('The authors listed corrections to proof 1.', {exact: false}).waitFor();
	assert.ok((await mainText()).includes(HOSTILE));
	await page.getByLabel('Replace the published file').setInputFiles(path.join(work, 'corrected.pdf'));
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('File saved.');
	await page.getByText('so that proof does not count', {exact: false}).waitFor();
	await shot('3-changed');
	await page.getByRole('button', {name: 'Send a new proof'}).click();
	await yes();
	await message('Proof sent to the authors.');
	await page.getByText(/Waiting for the authors to answer proof 2/).waitFor();
});

test('a reviewer of the paper sees nothing of the proofs', async () => {
	await viewAs('Noor Reviewer');
	for (const address of [`#/author/${paper}/proof`, `#/editor/${paper}/proof`]) {
		await page.goto(`${base}${address}`);
		await page.waitForFunction(() => document.body.dataset.ready);
		assert.doesNotMatch(await mainText(), /Proof [0-9]|Table 1|Corrections/);
	}
});

test('the author approves the new proof', async () => {
	await viewAs('Ada Author');
	await page.goto(`${base}#/author/${paper}`);
	await page.getByRole('link', {name: 'Open the proof'}).click();
	await heading('Proof 2').waitFor();
	await page.getByText('Earlier proofs: 1').click();
	assert.ok((await mainText()).includes(HOSTILE));
	await page.getByRole('button', {name: 'Approve this proof'}).click();
	await yes();
	await message('Proof approved.');
	assert.equal(await page.getByRole('button', {name: 'Approve this proof'}).count(), 0);
	assert.equal(await page.getByRole('button', {name: 'Send corrections'}).count(), 0);
	await shot('4-approved');
});

test('the editor publishes with the approval, and the record shows each step', async () => {
	await viewAs('Omar Editor');
	await page.goto(`${base}#/editor/${paper}`);
	await page.getByText('The authors approved proof 2. Publish.').waitFor();
	assert.equal(await page.getByLabel('Reason for publishing without the authors’ approval').evaluate((b) => b.required),
		false);
	await page.getByRole('button', {name: 'Publish article'}).click();
	assert.match(await page.locator('#question').innerText(), /The authors approved proof 2\./);
	await yes();
	await message('Published.');
	await viewAs('Maryam Manager');
	await page.goto(`${base}#/editor/trail`);
	await page.getByRole('heading', {level: 1, name: 'Decision record'}).waitFor();
	const record = await mainText();
	for (const words of ['proof 1 sent to the authors', 'corrections to proof 1 listed by the answering author',
		'proof 2 approved by the answering author', 'published with the authors’ approval of proof 2']) {
		assert.ok(record.includes(words), words);
	}
	const sheet = await fetched('Download as a spreadsheet');
	assert.match(sheet.bytes.toString(), /published with the authors’ approval of proof 2/);
	assert.match(sheet.bytes.toString(), /proof 1 sent to the authors/);
});

test('a visitor takes the EPUB from the article page, and a browser reads every part as XML', async () => {
	await viewAs('A visitor');
	await page.goto(`${base}#/article/${paper}`);
	await page.getByRole('button', {name: 'Download as EPUB'}).waitFor();
	const book = await fetched('Download as EPUB');
	assert.equal(book.name, 'article.epub');
	if (shots) await writeFile(path.join(shots, 'production-article.epub'), book.bytes);
	const archive = openZip(new Uint8Array(book.bytes));
	const parts = {};
	for (const name of ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/article.xhtml']) {
		parts[name] = new TextDecoder().decode(await archive.read(name));
	}
	const faults = await page.evaluate((all) => Object.entries(all).filter(([name, source]) => {
		const type = name.endsWith('.xhtml') ? 'application/xhtml+xml' : 'application/xml';
		return new DOMParser().parseFromString(source, type).getElementsByTagName('parsererror').length > 0;
	}).map(([name]) => name), parts);
	assert.deepEqual(faults, []);
	assert.ok(archive.has('OEBPS/images/g001.png'));
	for (const words of ['Data availability', 'Competing interests', 'Author contributions', FRENCH]) {
		assert.ok(parts['OEBPS/article.xhtml'].includes(words), words);
	}
});

test('no script errors, warnings or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
