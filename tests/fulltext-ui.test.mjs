// In a real browser: an editor reads a Word file, saves the full text, opens the
// print view, saves it as a PDF and publishes. Also the web page's body and its
// style rules, under the public site's rules.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {STYLE} from '../app/site-style.js';
import {articleBody, ARTICLE_CSS} from '../app/fulltext/html.js';
import {dataAddress} from '../app/fulltext/print.js';
import {readDocx} from '../app/fulltext/docx.js';
import {sampleArticle} from './fulltext-docs.mjs';
import {fontFiles} from '../app/fonts-data.js';

let server;
let browser;
let page;
let base;
let work;
const problems = [];
const shots = process.env.SHOTS_DIR;
const PAPER = 'Sleep length among night-shift nurses';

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
		if (!r.url().startsWith(base) && !/^(data|blob|file):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
	page = await context.newPage();
	page.setDefaultTimeout(30000);
	watch(page);
	work = await mkdtemp(path.join(tmpdir(), 'pj-fulltext-ui-'));
	if (shots) await mkdir(shots, {recursive: true});
	await writeFile(path.join(work, 'article.docx'), sampleArticle());
	await writeFile(path.join(work, 'not-word.docx'), 'just words');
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
const shot = (name) => shots && page.screenshot({path: path.join(shots, `fulltext-${name}.png`), fullPage: true});
async function viewAs(name) {
	const option = page.locator('#person option', {hasText: name});
	await page.locator('#person').selectOption(await option.getAttribute('value'));
	await page.waitForFunction(() => document.body.dataset.ready);
}
const loaded = (images) => images.evaluateAll(async (all) => {
	await Promise.all(all.map((image) => image.decode()));
	return all.map((image) => image.naturalWidth);
});

let address;
let pdf;

test('the editor reads a Word file and sees what was and was not carried over', async () => {
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: PAPER}).click();
	await page.getByLabel('Decision', {exact: true}).selectOption('accept');
	await page.getByLabel('Letter to the authors').fill('Accepted.');
	await page.getByRole('button', {name: 'Record decision'}).click();
	await page.locator('#yes').click();
	await message('Decision recorded.');
	await page.getByRole('link', {name: 'Full text and PDF layout'}).click();
	await heading('Full text').waitFor();
	address = page.url();
	await page.getByLabel('Word file (.docx)').setInputFiles(path.join(work, 'not-word.docx'));
	await message('not a Word');
	await page.getByLabel('Word file (.docx)').setInputFiles(path.join(work, 'article.docx'));
	await message('nothing is saved yet');
	await page.locator('#problems li', {hasText: 'title in the Word file was left out'}).waitFor();
	const preview = page.locator('.fulltext-preview');
	assert.equal(await preview.locator('table').count(), 1);
	assert.deepEqual(await loaded(preview.locator('img')), [1200]);
	// The article's own style rules took effect
	assert.equal(await preview.locator('table').evaluate((t) => getComputedStyle(t).borderCollapse), 'collapse');
	await preview.locator('.ft-cite a').first().click();
	assert.equal(page.url(), address, 'a citation does not leave the screen');
	await shot('1-read');
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	assert.ok(overflow <= 0, `${overflow}px too wide`);
});

test('the editor saves it; it is still there after a reload', async () => {
	await page.getByRole('button', {name: 'Save this full text'}).click();
	await message('Full text saved.');
	await page.getByRole('heading', {name: '2. The saved full text'}).waitFor();
	await page.reload();
	await page.getByRole('heading', {name: '2. The saved full text'}).waitFor({timeout: 60000});
	assert.deepEqual(await loaded(page.locator('.fulltext-preview img')), [1200]);
	await shot('2-saved');
});

test('the print view opens with its layout and pictures, and prints to a PDF', async () => {
	await page.getByLabel('Volume (optional)').fill('3');
	await page.getByLabel('Publication date to print (optional)').fill('2026-06-11');
	const opened = page.waitForEvent('popup');
	await page.getByRole('button', {name: 'Open the print view'}).click();
	const view = await opened;
	watch(view);
	await view.locator('.pj-sheet').waitFor();
	await view.getByRole('button', {name: 'Print or save as PDF'}).waitFor();
	assert.deepEqual(await loaded(view.locator('img')), [1200]);
	assert.equal(await view.locator('.pj-body').evaluate((b) => getComputedStyle(b).columnCount), '2');
	assert.equal(await view.evaluate(() => document.compatMode), 'CSS1Compat');
	// Nothing opened from it can steer the editor's own window
	assert.equal(await view.evaluate(() => window.opener), null);
	const words = await view.locator('.pj-sheet').innerText();
	assert.match(words, /Volume 3/);
	assert.match(words, /Published 11 June 2026/);
	assert.match(words, new RegExp(PAPER));
	// The authors' statements are in the layout before publication, as the web page will show them
	for (const statement of ['Ethics approval and consent', 'Data availability', 'Competing interests', 'Author contributions']) {
		assert.ok(words.includes(statement), statement);
	}
	pdf = await view.pdf({preferCSSPageSize: true, printBackground: true});
	const raw = pdf.toString('latin1');
	assert.ok(raw.startsWith('%PDF-'));
	// Citations lead within the PDF, never back to the editor's own screens
	assert.ok(!raw.includes('127.0.0.1'), 'the PDF links to the journal’s screens');
	assert.match(raw, /\/Dest/);
	if (shots) await writeFile(path.join(shots, 'fulltext-print.pdf'), pdf);
	await view.close();
});

test('the downloaded print view works on its own', async () => {
	const download = page.waitForEvent('download');
	await page.getByRole('button', {name: 'Download the print view'}).click();
	const file = path.join(work, 'view.html');
	await (await download).saveAs(file);
	const html = await readFile(file, 'utf8');
	assert.doesNotMatch(html, /<script|127\.0\.0\.1/);
	const own = await page.context().newPage();
	watch(own);
	await own.goto(pathToFileURL(file).href);
	assert.deepEqual(await loaded(own.locator('img')), [1200]);
	assert.equal(await own.locator('.pj-body').evaluate((b) => getComputedStyle(b).columnCount), '2');
	await own.close();
});

test('the details carry to publishing, and the PDF is uploaded with the usual control', async () => {
	await page.getByRole('link', {name: 'Back to the manuscript'}).click();
	await page.getByText('Full text saved.').last().waitFor();
	assert.equal(await page.getByLabel('Volume (optional)').inputValue(), '3');
	await writeFile(path.join(work, 'final.pdf'), pdf);
	await page.getByLabel('File readers will download').setInputFiles(path.join(work, 'final.pdf'));
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('File saved.');
	await page.getByLabel('Reason for publishing without the authors’ approval').fill('A made-up urgent article.');
	await page.getByRole('button', {name: 'Publish article'}).click();
	assert.match(await page.locator('#question').innerText(), /The saved full text is published with it/);
	await page.locator('#yes').click();
	await message('Published.');
	await page.getByRole('link', {name: 'See the full text and its PDF layout'}).click();
	await page.getByRole('heading', {name: 'The published full text'}).waitFor();
	assert.deepEqual(await loaded(page.locator('.fulltext-preview img')), [1200]);
	// An editor may still correct the text, with a reason, and is told what that means
	await page.getByRole('heading', {name: '1. Choose the corrected Word file'}).waitFor();
	await page.getByText('A correction replaces its text for readers').waitFor();
	await shot('3-published');
});

test('an author cannot open the screen', async () => {
	await viewAs('Ada Author');
	await page.goto(address);
	await page.waitForFunction(() => document.body.dataset.ready);
	assert.equal(await page.getByRole('heading', {name: 'Full text'}).count(), 0);
});

test('on a public page, under its rules, the article’s body fits a phone and a desktop', async () => {
	const {fullText, files} = await readDocx(sampleArticle());
	const body = articleBody(fullText, {fileAddress: (name) => dataAddress(name, files.get(name))});
	const own = await page.context().newPage();
	watch(own);
	const fonts = fontFiles();
	await own.route(`${base}public-test/**`, (route) => route.fulfill(route.request().url().endsWith('.css')
		? {contentType: 'text/css', body: STYLE + ARTICLE_CSS}
		: route.request().url().endsWith('.woff')
			? {contentType: 'font/woff', body: Buffer.from(fonts.get(route.request().url().split('/').pop()) ?? [])}
			: {contentType: 'text/html; charset=utf-8',
			headers: {'Content-Security-Policy': 'default-src \'none\'; style-src \'self\'; font-src \'self\'; img-src \'self\' data:'},
			body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title><link rel="icon" href="data:,"><link rel="stylesheet" href="style.css"></head><body><main id="content" class="article"><nav class="contents" aria-label="In this article"><ol><li><a href="#ft-references">References</a></li></ol></nav><article><h1>Title</h1>${body}</article></main></body></html>`}));
	for (const [name, width] of [['desktop', 1280], ['phone', 360]]) {
		await own.setViewportSize({width, height: 800});
		await own.goto(`${base}public-test/index.html`);
		assert.deepEqual(await loaded(own.locator('img')), [1200]);
		const overflow = await own.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		assert.ok(overflow <= 0, `${name}: ${overflow}px too wide`);
		await own.locator('.ft-cite a').first().click();
		assert.match(own.url(), /#ft-r1$/);
		if (shots) await own.screenshot({path: path.join(shots, `fulltext-public-${name}.png`), fullPage: true});
	}
	await own.close();
});

test('no script errors, warnings or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
