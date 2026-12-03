// Languages in a real browser: an author adds them, a reviewer reads them, an
// editor corrects them, the public pages show them, and the website's pages fit a
// phone and a desktop in French and in right-to-left Arabic.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, rm, writeFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {fillStatements} from './ui-statements.mjs';
import {buildSite} from '../app/site.js';

let server;
let browser;
let page;
let base;
let work;
const problems = [];
const shots = process.env.SHOTS_DIR;
const TITLE = 'Browser test: gardens and sleep';
const FRENCH = 'Les jardins et le sommeil';
const ARABIC = 'الحدائق والنوم';

function watch(target) {
	target.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	target.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
}

before(async () => {
	server = await serve(0);
	base = `http://127.0.0.1:${server.address().port}/`;
	// Uses a browser already on the computer; nothing is downloaded
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	const context = await browser.newContext({viewport: {width: 1280, height: 900}});
	context.on('request', (r) => {
		if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
	page = await context.newPage();
	page.setDefaultTimeout(30000);
	watch(page);
	work = await mkdtemp(path.join(tmpdir(), 'pj-languages-ui-'));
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
const message = (words) => page.locator('#message', {hasText: words}).waitFor();
const mainText = () => page.locator('#main').innerText();
const shot = (name) => shots && page.screenshot({path: path.join(shots, `languages-${name}.png`), fullPage: true});
async function viewAs(name) {
	const option = page.locator('#person option', {hasText: name});
	const value = await option.getAttribute('value');
	if ((await page.locator('#person').inputValue()) === value) return;
	await page.locator('#person').selectOption(value);
	await page.waitForFunction(() => document.body.dataset.ready);
}
const fold = (scope = page) => scope.locator('details.languages');
async function add(language, {title, abstract, keywords}) {
	const before_ = await fold().locator('fieldset').count();
	await page.getByRole('button', {name: 'Add a language'}).click();
	const row = fold().locator('fieldset').nth(before_);
	await row.getByLabel('Language added').selectOption(language);
	if (title) await row.getByLabel('Title in that language (optional)').fill(title);
	if (abstract) await row.getByLabel('Abstract in that language (optional)').fill(abstract);
	if (keywords) await row.getByLabel('Keywords in that language (optional)').fill(keywords);
	return row;
}

test('an author adds languages, folded away until wanted, and is told of a mistake first', async () => {
	await viewAs('Ada Author');
	await page.getByRole('link', {name: 'Your manuscripts'}).first().click();
	await page.getByRole('link', {name: 'Start a submission'}).click();
	assert.equal(await fold().getAttribute('open'), null);
	assert.equal(await page.getByLabel('Main language', {exact: true}).isVisible(), false);
	await page.getByLabel('Title', {exact: true}).fill(TITLE);
	await page.getByLabel('Abstract', {exact: true}).fill('An invented study of gardens and sleep.');
	await page.getByLabel('Competing interests').fill('None');
	const full = path.join(work, 'full.txt');
	const blind = path.join(work, 'blind.txt');
	await writeFile(full, 'by Ada');
	await writeFile(blind, 'names removed');
	await page.locator('input[name="manuscript"]').setInputFiles(full);
	await page.locator('input[name="anonymised"]').setInputFiles(blind);
	await fillStatements(page);
	await fold().locator('summary').click();
	const french = await add('fr', {title: FRENCH, abstract: 'Une étude imaginée.', keywords: 'jardins, sommeil'});
	const arabic = await add('ar', {title: ARABIC, abstract: 'دراسة مُتخيَّلة.', keywords: 'الحدائق، النوم'});
	assert.equal(await arabic.getByLabel('Title in that language (optional)').getAttribute('dir'), 'rtl');
	assert.equal(await french.getByLabel('Title in that language (optional)').getAttribute('lang'), 'fr');
	await shot('1-form');
	// Folded away without a main language, the box is opened and asked for
	await fold().locator('summary').click();
	await page.getByRole('button', {name: 'Check and submit'}).click();
	assert.notEqual(await fold().getAttribute('open'), null);
	assert.equal(await page.locator('#confirm[open]').count(), 0);
	await page.getByLabel('Main language', {exact: true}).selectOption('fr');
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await message('An added language is the same as the main language');
	// What was typed survives a reload
	await page.reload();
	await page.waitForFunction(() => document.body.dataset.ready);
	assert.equal(await page.getByLabel('Main language', {exact: true}).inputValue(), 'fr');
	assert.equal(await fold().locator('fieldset').count(), 2);
	assert.equal(await fold().locator('input[name="transTitle"]').first().inputValue(), FRENCH);
	await fold().locator('summary').click();
	await page.getByLabel('Main language', {exact: true}).selectOption('en');
	await page.locator('input[name="manuscript"]').setInputFiles(full);
	await page.locator('input[name="anonymised"]').setInputFiles(blind);
	await page.getByRole('button', {name: 'Check and submit'}).click();
	await page.locator('#yes').click();
	await message('Submitted.');
	await heading(TITLE).waitFor();
	assert.match(await mainText(), /Main language: English\./);
	assert.match(await mainText(), new RegExp(ARABIC));
});

test('a reviewer reads them with the abstract, and no names; an editor corrects them', async () => {
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: TITLE}).click();
	await page.getByRole('button', {name: 'Choose Rui Reviewer'}).click();
	await page.getByRole('button', {name: 'Invite reviewer'}).click();
	await message('Invitation recorded.');
	await fold().locator('summary').click();
	await fold().locator('input[name="transTitle"]').first().fill(`${FRENCH} (corrigé)`);
	await page.getByRole('button', {name: 'Save language details'}).click();
	await message('Language details saved.');
	await shot('2-editor');
	await viewAs('Rui Reviewer');
	await page.getByRole('link', {name: TITLE}).click();
	await heading(TITLE).waitFor();
	assert.match(await mainText(), /\(corrigé\)/);
	assert.doesNotMatch(await mainText(), /Ada/);
	assert.equal(await fold().count(), 0);
	assert.equal(await page.locator('.translation div[lang="ar"]').evaluate((e) => getComputedStyle(e).direction), 'rtl');
	await shot('3-reviewer');
});

test('after publication the article page shows each, and the editor can no longer change them', async () => {
	await viewAs('Omar Editor');
	await page.getByRole('link', {name: TITLE}).click();
	await page.getByLabel('Decision', {exact: true}).selectOption('accept');
	await page.getByLabel('Letter to the authors').fill('Accepted.');
	await page.getByRole('button', {name: 'Record decision'}).click();
	await page.locator('#yes').click();
	await message('Decision recorded.');
	assert.equal(await fold().count(), 1);
	await writeFile(path.join(work, 'final.pdf'), '%PDF-1.4 final');
	await page.getByLabel('File readers will download').setInputFiles(path.join(work, 'final.pdf'));
	await page.getByRole('button', {name: 'Upload published file'}).click();
	await message('File saved.');
	await page.getByLabel('Reason for publishing without the authors’ approval').fill('Made-up test paper; no proof was sent.');
	await page.getByRole('button', {name: 'Publish article'}).click();
	await page.locator('#yes').click();
	await message('Published.');
	assert.equal(await fold().count(), 0);
	await page.getByRole('link', {name: 'See the public article page'}).click();
	await page.getByRole('heading', {name: 'العربية'}).waitFor();
	await page.getByRole('heading', {name: 'Français'}).waitFor();
	assert.match(await mainText(), /\(corrigé\)/);
});

test('a manager chooses the language of the website’s labels', async () => {
	await viewAs('Maryam Manager');
	await page.locator('#nav').getByRole('link', {name: 'Editorial desk'}).click();
	await page.getByRole('link', {name: 'Journal and website'}).click();
	const choice = page.getByLabel('Language of the public website’s own labels');
	// The caveat is said beside this choice and again beside the extra languages
	await page.getByText('no speaker has checked it', {exact: false}).first().waitFor();
	await choice.selectOption('ar');
	await page.getByRole('button', {name: 'Save journal details'}).click();
	await message('Journal details saved.');
	assert.equal(await choice.inputValue(), 'ar');
});

test('an OJS export’s languages are read, and what does not fit is left out and said', async () => {
	const found = await page.evaluate(async () => {
		const {readExport} = await import('/app/ojs-import.js');
		const publication = (more) => `<publication version="1" status="3" date_published="2020-05-01">
			<title locale="fr_CA">Un titre</title><abstract locale="fr_CA">&lt;p&gt;Un résumé.&lt;/p&gt;</abstract>${more}
			<authors><author seq="0"><givenname locale="fr_CA">Nadia</givenname></author></authors></publication>`;
		const article = (locale, more) => `<article locale="${locale}"><id type="internal">1</id>${publication(more)}</article>`;
		const read = (locale, more) => readExport(`<articles xmlns="http://pkp.sfu.ca">${article(locale, more)}</articles>`)[0];
		return [
			read('fr_CA', `<title locale="en">A title</title><subtitle locale="en">More</subtitle>
				<abstract locale="en">&lt;p&gt;A summary.&lt;/p&gt;</abstract><title locale="ar_IQ">عنوان\u202E</title>
				<keywords locale="en"><keyword><name>one</name></keyword><keyword><name>one</name></keyword></keywords>
				<keywords locale="ar_IQ"><keyword>كلمة</keyword></keywords><title locale="ckb">x</title>`),
			read('de', '<title locale="en">A title</title>'),
			read('', ''),
		].map(({language, translations, notes}) => ({language, translations, notes}));
	});
	assert.deepEqual(found[0].language, 'fr');
	assert.deepEqual(found[0].translations, [
		{language: 'en', title: 'A title: More', abstract: 'A summary.', keywords: ['one']},
		{language: 'ar', title: 'عنوان', abstract: '', keywords: ['كلمة']}]);
	assert.ok(found[0].notes.some((n) => /“ckb” is left out/.test(n)));
	// The title is not in the language the export states: nothing is recorded
	assert.equal(found[1].language, '');
	assert.ok(found[1].notes.some((n) => /only in another language/.test(n)));
	assert.deepEqual([found[2].language, found[2].translations], ['', []]);
});

// A made-up journal, long unbroken words included, to look at the public pages
const sample = (code) => {
	const written = {
		fr: {name: 'Revue de médecine imaginée', title: 'La marche après le déjeuner et la glycémie de l’après-midi',
			abstract: 'Contexte : on sait peu de choses.\n\nMéthodes : cent vingt personnes imaginées ont marché dix minutes.\n\nRésultats : la glycémie a baissé.',
			about: 'Évaluation en double anonymat. Cette revue est inventée.', words: ['marche', 'glycémie']},
		ar: {name: 'مجلة الطب المُتخيَّل', title: 'المشي بعد الغداء وسكر الدم بعد الظهر',
			abstract: 'الخلفية: المعروف قليل.\n\nالطريقة: مشى ١٢٠ موظفًا مُتخيَّلين عشر دقائق (من 15–24 يومًا).\n\nالنتائج: انخفض سكر الدم.',
			about: 'تحكيم مزدوج التعمية. هذه المجلة مُتخيَّلة.', words: ['المشي', 'سكر الدم']},
	}[code];
	const other = code === 'fr' ? 'ar' : 'fr';
	const journal = {name: written.name, issn: '1234-5679', contact_email: 'desk@example.org', review_model: 'double_anonymous',
		about: {site_language: code, review: written.about, licence: 'CC BY 4.0', news: written.about,
			publisher: 'An Invented Society', board: 'Ann Editor | Editor-in-chief | Example University'}};
	const article = (n) => ({submission_id: `a${n}`, title: written.title, abstract: written.abstract,
		authors: ['Ada Author', 'Ben Author'], author_details: [{name: 'Ada Author', affiliation: 'Example University',
			orcid: '0000-0002-1825-0097'}, {name: 'Ben Author', affiliation: 'Another University'}],
		keywords: written.words, section: 'Research', volume: '1', issue: '1', first_page: '15', last_page: '24',
		doi: `10.5555/demo.2026.${n}.averylongidentifierthatdoesnotbreak`, licence: 'CC BY 4.0', file_extension: 'pdf',
		language: code, translations: [
			{language: 'en', title: 'Walking after lunch and afternoon blood sugar', abstract: 'Little is known (pages 15–24).',
				keywords: ['walking', 'blood sugar']},
			{language: other, title: other === 'ar' ? ARABIC : FRENCH,
				abstract: other === 'ar' ? 'دراسة مُتخيَّلة.' : 'Une étude imaginée.', keywords: ['a', 'b']}],
		received_on: new Date('2026-01-10'), accepted_on: new Date('2026-02-20'), published_at: new Date(`2026-03-0${n}T10:00:00Z`),
		competing_interests: code === 'ar' ? 'لا يوجد.' : 'Aucun.', data_availability: 'The data are available on request.',
		corresponding: {name: 'Ada Author', email: 'ada@example.org'}, copyright_holder: 'The Authors',
		full_text: {version: 1, sections: [{id: 's1', title: written.words[0], level: 1,
			blocks: [{type: 'paragraph', content: [{text: written.abstract}, {cite: ['r1']}]},
				{type: 'table', id: 't1', label: 'Table 1', caption: [{text: written.words[1]}],
					head: [[{content: [{text: written.words[0]}], colspan: 1, rowspan: 1}]],
					body: [[{content: [{text: '15–24'}], colspan: 1, rowspan: 1}]], notes: []}]}],
		references: [{id: 'r1', text: 'Writer A. A first paper. J Inv. 2020.', doi: '10.5555/ref.1', pmid: null}],
		acknowledgements: written.about}});
	return buildSite({journal, articles: [article(1), article(2)], notices: [], issues: [],
		files: new Map([['a1', new Uint8Array([37])], ['a2', new Uint8Array([37])]])}, 'https://j.example.org/');
};

for (const code of ['fr', 'ar']) {
	test(`the public pages in ${code}, under their rules, fit a phone and a desktop`, async () => {
		const files = sample(code);
		const own = await page.context().newPage();
		watch(own);
		await own.route(`${base}site-${code}/**`, (route) => {
			const name = new URL(route.request().url()).pathname.slice(`/site-${code}/`.length);
			const body = files.get(name);
			if (body === undefined) return route.fulfill({status: 404, body: 'not found'});
			// Font files are bytes; everything else is text
			return route.fulfill({body: body instanceof Uint8Array ? Buffer.from(body) : String(body),
				contentType: name.endsWith('.css') ? 'text/css; charset=utf-8' : name.endsWith('.woff') ? 'font/woff' : 'text/html; charset=utf-8',
				headers: {'Content-Security-Policy': 'default-src \'none\'; style-src \'self\'; font-src \'self\'; img-src \'self\' data:'}});
		});
		const rtl = code === 'ar';
		for (const [device, width, height] of [['desktop', 1280, 900], ['phone', 360, 780]]) {
			await own.setViewportSize({width, height});
			for (const [what, name] of [['article', 'articles/a1/index.html'], ['front', 'index.html'], ['policies', 'policies.html'],
				['issue', 'issues/v1-n1.html'], ['all', 'all.html'], ['about', 'about.html'], ['board', 'editorial.html']]) {
				await own.goto(`${base}site-${code}/${name}`);
				const seen = await own.evaluate(() => ({
					wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
					direction: getComputedStyle(document.body).direction, language: document.documentElement.lang}));
				assert.ok(seen.wide <= 0, `${code} ${device} ${what}: ${seen.wide}px too wide`);
				assert.deepEqual([seen.direction, seen.language], [rtl ? 'rtl' : 'ltr', code]);
				if (shots && ['article', 'front', 'policies'].includes(what)) {
					await own.screenshot({path: path.join(shots, `site-${code}-${what}-${device}.png`), fullPage: true});
				}
				if (what !== 'article') continue;
				// Each language keeps its own direction, whatever the page around it
				const directions = await own.locator('.translated').evaluateAll((all) =>
					all.map((e) => [e.lang, getComputedStyle(e).direction]));
				assert.deepEqual(directions, [['en', 'ltr'], rtl ? ['fr', 'ltr'] : ['ar', 'rtl']]);
				// The page range reads from the first page to the last
				const range = await own.locator('.where').evaluate((e) => {
					const text = [...e.querySelectorAll('bdi'), e].find((n) => n.textContent.includes('15–24'));
					const node = [...text.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes('15–24'));
					const at = node.textContent.indexOf('15–24');
					const left = (from) => {
						const mark = document.createRange();
						mark.setStart(node, from);
						mark.setEnd(node, from + 2);
						return mark.getBoundingClientRect().left;
					};
					return left(at) < left(at + 3);
				});
				assert.ok(range, `${code} ${device}: the page range is turned round`);
				// So does the one in the line to copy into a reference list
				if (rtl) assert.equal(await own.locator('.cite bdi[dir="ltr"]').innerText(), '2026;1(1):15–24.');
				else assert.equal(await own.locator('.cite bdi').count(), 0);
				await own.locator('.contents a[href="#lang-en"]').click();
				assert.match(own.url(), /#lang-en$/);
			}
		}
		await own.close();
	});
}

test('no script errors, warnings or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
