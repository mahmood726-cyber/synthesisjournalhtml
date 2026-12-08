// The website's looks in a real browser. The invented journal of looks-sample.mjs
// is served from memory under the same content rules as the self-contained server:
// no sideways scrolling on a phone, readable words in light and dark, a keyboard
// focus that shows, still pages for those who ask, black on white when printed,
// and covers whose words stay on them. Then a manager chooses a look, previews it
// inside the app and saves it, in the browser demo and on the self-contained one.
import {test, before, after, describe} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {serve} from '../scripts/serve.mjs';
import {start} from '../server/main.mjs';
import {buildSite} from '../app/site.js';
import {LOOKS} from '../app/looks.js';
import {COLOURS, cover, COVER_CSS} from '../app/site-theme.js';
import {LOOK_COVER_CSS} from '../app/cover-looks.js';
import {openZip} from '../app/fulltext/unzip.js';
import {sample, BASE, LONG_ARTICLE, ISSUE} from './looks-sample.mjs';

const IDS = Object.keys(LOOKS);
const POLICY = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";
const TYPES = {html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png'};
const shots = process.env.SHOTS_DIR;
const problems = [];
let browser;
let server;
let running;
let folder;
/** The sample website being looked at */
let site = new Map();

/** Notes every error, warning and request to another site */
function watch(target, own) {
	target.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	// The browser asks every site for a tab icon; the public pages name none
	target.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.location().url.endsWith('/favicon.ico')
		&& problems.push(`${m.type()}: ${m.text()} ${m.location().url}`));
	target.on('dialog', (d) => problems.push(`dialog: ${d.message()}`));
	target.on('request', (r) => {
		if (!r.url().startsWith(own()) && !/^(data|blob|about):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
}

before(async () => {
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	if (shots) await mkdir(shots, {recursive: true});
});
after(async () => {
	await browser?.close();
	server?.close();
	await running?.close();
	if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
});

/** A reader without scripts, who is served the sample website */
async function reader(options = {}) {
	const context = await browser.newContext({viewport: {width: 1280, height: 900}, javaScriptEnabled: false, ...options});
	await context.route(`${BASE}**`, (route) => {
		const name = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)) || 'index.html';
		const content = site.get(name);
		if (content === undefined) return route.fulfill({status: 204, body: ''});
		return route.fulfill({body: typeof content === 'string' ? content : Buffer.from(content),
			contentType: TYPES[name.split('.').at(-1)] ?? 'application/octet-stream',
			headers: {'Content-Security-Policy': POLICY}});
	});
	const page = await context.newPage();
	watch(page, () => BASE);
	return {context, page};
}
const built = (about) => buildSite(sample(about), BASE);
const htmlPages = () => [...site.keys()].filter((name) => name.endsWith('.html'));
const open = (page, name) => page.goto(`${BASE}${name}`);

/** One page of each kind */
const kinds = () => ['index.html', ISSUE, LONG_ARTICLE, 'archive.html', 'announcements.html', 'about.html',
	'editorial.html', 'policies.html', 'all.html', 'preprints/index.html',
	htmlPages().find((n) => n.startsWith('collections/')),
	htmlPages().find((n) => /^preprints\/[^/]+\/v1\//.test(n)),
	// The retracted article
	htmlPages().find((n) => n.startsWith('articles/') && String(site.get(n)).includes('notice retracted'))];

/** Words on the page whose colour is too close to what is behind them */
const faint = () => {
	const parse = (colour) => (colour.match(/[\d.]+/g) ?? [0, 0, 0, 0]).map(Number);
	const over = ([r, g, b, a = 1], under) => [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
	const behind = (node) => {
		const layers = [];
		for (let at = node; at; at = at.parentElement) {
			const colour = parse(getComputedStyle(at).backgroundColor);
			if ((colour[3] ?? 1) > 0) layers.push(colour);
			if ((colour[3] ?? 1) === 1) break;
		}
		const dark = matchMedia('(prefers-color-scheme:dark)').matches && !matchMedia('print').matches;
		return layers.reverse().reduce((under, layer) => over(layer, under), dark ? [18, 18, 18] : [255, 255, 255]);
	};
	const light = (rgb) => {
		const [r, g, b] = rgb.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const out = [];
	let looked = 0;
	for (const node of document.querySelectorAll('body *')) {
		if (node.closest('svg, .skip') || ![...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
		const style = getComputedStyle(node);
		const box = node.getBoundingClientRect();
		if (!box.width || !box.height || style.visibility === 'hidden') continue;
		const ground = behind(node);
		const ink = over(parse(style.color), ground);
		const [high, low] = [light(ink), light(ground)].sort((a, b) => b - a);
		const ratio = (high + 0.05) / (low + 0.05);
		const size = Number.parseFloat(style.fontSize);
		const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
		looked += 1;
		if (ratio < (large ? 3 : 4.5)) {
			out.push(`${node.tagName.toLowerCase()}.${node.className} "${node.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`);
		}
	}
	return {looked, out};
};

describe('the public website in each look', () => {
	// The website's own design, used where no look is chosen, is held to the same
	for (const id of ['standard', ...IDS]) {
		const own = LOOKS[id] ?? {name: 'The own design', colour: 'teal'};
		test(`${own.name}: no sideways scrolling on a phone or a wide screen, left to right or right to left`, async () => {
			const {context, page} = await reader();
			const wide = [];
			for (const code of ['en', 'ar']) {
				site = built({look: id, site_language: code});
				for (const width of [360, 1280]) {
					await page.setViewportSize({width, height: 800});
					for (const name of code === 'en' ? htmlPages() : kinds()) {
						await open(page, name);
						const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
						if (over > 0) wide.push(`${code} ${width} ${name}: ${over}px`);
					}
				}
			}
			assert.deepEqual(wide, []);
			await context.close();
		});

		test(`${own.name}: words stand out from what is behind them, light and dark, in every colour`, async () => {
			const {context, page} = await reader();
			const low = [];
			for (const colour of Object.keys(COLOURS)) {
				site = built({look: id, colour});
				const suggested = colour === own.colour;
				for (const scheme of ['light', 'dark']) {
					await page.emulateMedia({colorScheme: scheme});
					for (const name of suggested ? kinds() : ['index.html', ISSUE, LONG_ARTICLE]) {
						await open(page, name);
						const {looked, out} = await page.evaluate(faint);
						assert.ok(looked > 10, name);
						low.push(...out.map((what) => `${colour} ${scheme} ${name}: ${what}`));
					}
				}
			}
			assert.deepEqual([...new Set(low)], []);
			await context.close();
		});

		test(`${own.name}: the keyboard’s place is always shown`, async () => {
			const {context, page} = await reader();
			site = built({look: id});
			const unseen = [];
			for (const scheme of ['light', 'dark']) {
				await page.emulateMedia({colorScheme: scheme});
				for (const name of ['index.html', ISSUE, LONG_ARTICLE]) {
					await open(page, name);
					let reached = 0;
					for (let i = 0; i < 60; i += 1) {
						await page.keyboard.press('Tab');
						const seen = await page.evaluate(() => {
							const node = document.activeElement;
							if (!node || node === document.body) return null;
							const style = getComputedStyle(node);
							const parse = (colour) => (colour.match(/[\d.]+/g) ?? []).map(Number);
							let ground = null;
							// The ring lies just outside, over whatever surrounds the control
							for (let at = node.parentElement; at && !ground; at = at.parentElement) {
								const colour = parse(getComputedStyle(at).backgroundColor);
								if ((colour[3] ?? 1) === 1) ground = colour;
							}
							ground ??= matchMedia('(prefers-color-scheme:dark)').matches ? [18, 18, 18] : [255, 255, 255];
							const light = (rgb) => {
								const [r, g, b] = rgb.slice(0, 3).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
								return 0.2126 * r + 0.7152 * g + 0.0722 * b;
							};
							const [high, low] = [light(parse(style.outlineColor)), light(ground)].sort((a, b) => b - a);
							return {what: `${node.tagName} ${node.className} ${node.textContent.trim().slice(0, 30)}`,
								style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth), ratio: (high + 0.05) / (low + 0.05)};
						});
						if (!seen) continue;
						reached += 1;
						if (seen.style === 'none' || seen.width < 2 || seen.ratio < 3) {
							unseen.push(`${scheme} ${name}: ${seen.what} ${seen.style} ${seen.width} ${seen.ratio.toFixed(2)}`);
						}
					}
					assert.ok(reached > 15, `${name}: ${reached}`);
				}
			}
			assert.deepEqual([...new Set(unseen)], []);
			await context.close();
		});

		test(`${own.name}: still for those who ask, and black on white on paper`, async () => {
			const {context, page} = await reader({reducedMotion: 'reduce'});
			site = built({look: id});
			await open(page, 'index.html');
			const moving = await page.evaluate(() => [getComputedStyle(document.documentElement).scrollBehavior,
				...[...document.querySelectorAll('*')].map((node) => getComputedStyle(node))
					.filter((s) => s.animationName !== 'none' || /[1-9]/.test(s.transitionDuration)).map((s) => s.transitionDuration)]);
			assert.deepEqual(moving, ['auto']);
			for (const scheme of ['light', 'dark']) {
				await page.emulateMedia({media: 'print', colorScheme: scheme});
				for (const name of ['index.html', ISSUE, LONG_ARTICLE]) {
					await open(page, name);
					const paper = await page.evaluate(() => ({
						body: getComputedStyle(document.body).backgroundColor,
						blocks: [...document.querySelectorAll('.band,.head,.current,.issue-head,.abstract,.news,.list li,.facts,thead th,.hero,.footer,.standards,.utility')]
							.map((node) => getComputedStyle(node)).filter((s) => !['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'].includes(s.backgroundColor)).length,
						nav: [...document.querySelectorAll('.top nav,.contents,.actions,.more-issues,.opener,.utility,.navbar,.footer nav,.hero-actions')]
							.filter((node) => node.getClientRects().length).map((node) => node.className)}));
					assert.deepEqual(paper, {body: 'rgb(255, 255, 255)', blocks: 0, nav: []}, `${scheme} ${name}`);
					const {out} = await page.evaluate(faint);
					assert.deepEqual(out, [], `${scheme} ${name}`);
				}
			}
			await context.close();
		});

		if (id !== 'standard') test(`${own.name}: covers keep their words on them`, async () => {
			const {context, page} = await reader();
			const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
				(c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
			const articles = Array.from({length: 9}, (_, i) => ({title: i % 2 ? 'WIDE WORDS: MMMM WWWW '.repeat(5) : 'An invented article with a title of ordinary length and words',
				authors: ['Maximiliana Wolfeschlegelsteinhausen', 'Another'], section: i < 4 ? 'Original research' : 'A very long name for a kind of article indeed',
				first_page: String(1000 + i), published_at: new Date('2026-09-30')}));
			const names = ['Annals', 'Sample Journal of Imagined Medicine', 'The Quarterly Journal of Imagined Community Health and Everyday Practice in Many Places',
				'MMMMMMMMMMMMMMMMMMMM Medicine', 'المجلة المتخيلة للطب وصحة المجتمع'];
			const covers = names.flatMap((name) => [1, 2, 3, 4].map((number) => cover({name, issn: '1234-5679',
				about: {look: id, publisher: 'A Publisher With A Long Name For An Imagined Society Of Many Members'}},
			{volume: '128', number: String(number), title: number % 2 ? 'A special issue on walking, sleeping, eating and other everyday things' : '',
				articles: number > 2 ? articles.slice(0, 2) : articles}, escape)));
			site = new Map([['index.html', `<!doctype html><html lang="en"><meta charset="utf-8"><link rel="stylesheet" href="style.css">${covers.join('')}`],
				['style.css', `body{display:grid;grid-template-columns:repeat(4,300px)}${COVER_CSS}${LOOK_COVER_CSS}`]]);
			await open(page, 'index.html');
			const outside = await page.evaluate(() => [...document.querySelectorAll('svg.cover')].flatMap((svg, i) =>
				// Where each line really lies on the cover (which is 300 wide here): a turned line's own box says where it
				// would lie unturned
				[...svg.querySelectorAll('text')].map((text) => {
					const at = text.getBoundingClientRect();
					const from = svg.getBoundingClientRect();
					return {text, box: {x: at.x - from.x, y: at.y - from.y, width: at.width, height: at.height}};
				})
					.filter(({box}) => box.x < -1 || box.x + box.width > 301.5 || box.y < -2 || box.y + box.height > 402)
					.map(({text, box}) => `cover ${i}: "${text.textContent.slice(0, 30)}" ${Math.round(box.x)}..${Math.round(box.x + box.width)}, ${Math.round(box.y + box.height)}`)));
			if (shots) await page.screenshot({path: path.join(shots, `looks-covers-${id}.png`), fullPage: true});
			assert.deepEqual(outside, []);
			await context.close();
		});
	}
});

/** Choosing and previewing on the settings screen, already open in `page` */
const frameOf = (page) => page.locator('.preview-screen iframe');
const drawnAs = (page, look, address) => page.waitForFunction(([wanted, at]) => {
	const frame = document.querySelector('.preview-screen iframe');
	return frame?.dataset.look === wanted && (!at || new RegExp(at).test(frame.dataset.page));
}, [look, address], {timeout: 30000});
/** What the frame shows: the style sheet's effect proves it was applied */
const shownIn = (page) => frameOf(page).evaluate((frame) => {
	const inside = frame.contentDocument;
	const band = inside.querySelector('.band');
	return {body: inside.body.className, band: frame.contentWindow.getComputedStyle(band).backgroundColor,
		sheets: inside.adoptedStyleSheets.length, loose: inside.querySelectorAll('script, link, style').length,
		heading: inside.querySelector('h1')?.textContent ?? '', width: frame.style.width};
});

describe('a manager chooses a look in the browser demo', () => {
	let page;
	let base;
	before(async () => {
		server = await serve(0);
		base = `http://127.0.0.1:${server.address().port}/`;
		const context = await browser.newContext({viewport: {width: 1280, height: 900}, acceptDownloads: true});
		page = await context.newPage();
		page.setDefaultTimeout(30000);
		watch(page, () => base);
		await page.goto(base);
		await page.getByRole('heading', {level: 1}).waitFor({timeout: 90000});
		await page.locator('#person').selectOption(await page.locator('#person option', {hasText: 'Maryam Manager'}).getAttribute('value'));
		await page.waitForFunction(() => document.body.dataset.ready);
		await page.goto(`${base}#/editor/journal`);
		await page.getByRole('heading', {level: 1, name: 'Journal and website'}).waitFor();
	});
	const colour = () => page.getByLabel('Colour of the public website').inputValue();
	const covers = () => page.getByLabel('Issue covers').inputValue();
	const radio = (name) => page.getByRole('radio', {name, exact: true});

	test('the standard website is chosen until another is, and each choice shows a cover', async () => {
		assert.equal(await page.getByRole('radio').count(), IDS.length + 1);
		assert.ok(await radio('Standard').isChecked());
		await page.locator('.look-cover svg').nth(IDS.length).waitFor();
		assert.equal(await colour(), 'teal');
		assert.equal(await covers(), 'art');
		assert.equal(await page.locator('select[name="cover"] option[value="look"]').isDisabled(), true);
		if (shots) await page.locator('fieldset.looks').screenshot({path: path.join(shots, 'looks-app-choices.png')});
	});

	test('the keyboard moves between the choices, and each suggests its colour', async () => {
		await radio('Standard').focus();
		await page.keyboard.press('ArrowDown');
		assert.ok(await radio(LOOKS[IDS[0]].name).isChecked());
		assert.equal(await colour(), LOOKS[IDS[0]].colour);
		assert.equal(await covers(), 'look');
		for (const id of IDS) {
			await radio(LOOKS[id].name).check();
			assert.equal(await colour(), LOOKS[id].colour);
		}
		await radio('Standard').check();
		assert.equal(await colour(), 'teal');
		assert.equal(await covers(), 'art');
	});

	test('the preview shows the front page, the issue and an article as they would be built', async () => {
		await radio('Colour blocks').check();
		await page.getByRole('button', {name: 'Preview the website'}).click();
		await drawnAs(page, 'blocks', '^index');
		let shown = await shownIn(page);
		assert.match(shown.body, /look-blocks front/);
		// Navy, from the style sheet handed to the frame
		assert.deepEqual([shown.band, shown.sheets, shown.loose], ['rgb(20, 49, 92)', 1, 0]);
		assert.equal(shown.heading, 'Journal of Imagined Medicine');
		assert.equal(shown.width, '1280px');
		assert.ok(await frameOf(page).evaluate((f) => f.contentDocument.querySelector('svg.cover.lc-blocks')));
		if (shots) await page.locator('.preview').screenshot({path: path.join(shots, 'looks-app-preview-home.png')});
		await page.getByRole('button', {name: 'Current issue', exact: true}).click();
		await drawnAs(page, 'blocks', '^issues/');
		assert.match((await shownIn(page)).heading, /Volume 1, issue 4/);
		await page.getByRole('button', {name: 'An article', exact: true}).click();
		await drawnAs(page, 'blocks', '^articles/');
		await page.getByRole('button', {name: 'Phone', exact: true}).click();
		assert.equal((await shownIn(page)).width, '390px');
		assert.ok(await frameOf(page).evaluate((f) => f.contentDocument.documentElement.scrollWidth <= 390));
		if (shots) await page.locator('.preview').screenshot({path: path.join(shots, 'looks-app-preview-article-phone.png')});
		await page.getByRole('button', {name: 'Wide screen', exact: true}).click();
	});

	test('links inside the preview lead to other previewed pages, and nowhere else', async () => {
		const frame = page.frameLocator('.preview-screen iframe');
		await page.getByRole('button', {name: 'Front page', exact: true}).click();
		await drawnAs(page, 'blocks', '^index');
		await frame.getByRole('link', {name: 'About the journal'}).click();
		await drawnAs(page, 'blocks', '^about');
		await frame.getByRole('link', {name: 'Feed'}).click();
		await page.getByText('That link works on the published website only.').waitFor();
		assert.equal(await frameOf(page).getAttribute('data-page'), 'about.html');
		assert.match(page.url(), /#\/editor\/journal$/);
	});

	test('a change shows at once, a colour chosen by hand is kept, and nothing is saved yet', async () => {
		await page.getByRole('button', {name: 'Front page', exact: true}).click();
		await radio('Picture magazine').check();
		await drawnAs(page, 'magazine', '^index');
		assert.equal((await shownIn(page)).band, 'rgb(0, 0, 0)');
		await page.getByLabel('Colour of the public website').selectOption('rust');
		await radio('Summary list').check();
		await drawnAs(page, 'summary', '^index');
		assert.equal(await colour(), 'rust');
		await page.waitForFunction(() => {
			const f = document.querySelector('.preview-screen iframe');
			return f.contentWindow.getComputedStyle(f.contentDocument.querySelector('.band')).backgroundColor === 'rgb(138, 61, 18)';
		});
		await page.getByLabel('Journal name').fill('A name not yet saved');
		await page.getByLabel('Journal name').blur();
		await page.waitForFunction(() => document.querySelector('.preview-screen iframe').contentDocument.querySelector('h1')?.textContent === 'A name not yet saved');
		await page.getByLabel('Journal name').fill('Journal of Imagined Medicine');
		// Still the saved website for everyone: the app's own pages hold the saved settings
		await page.reload();
		await page.getByRole('heading', {level: 1, name: 'Journal and website'}).waitFor({timeout: 90000});
		assert.equal(await page.locator('.preview').isVisible(), false);
	});

	test('on a phone the screen with its preview does not scroll sideways', async () => {
		await page.setViewportSize({width: 375, height: 800});
		await radio('Serif weekly').check();
		await page.getByRole('button', {name: 'Preview the website'}).click();
		await drawnAs(page, 'weekly');
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0);
		await page.setViewportSize({width: 1280, height: 900});
	});

	test('saved, the downloaded website has the look, and it can be put back', async () => {
		await radio('Serif weekly').check();
		await page.getByLabel('Colour of the public website').selectOption('crimson');
		await page.getByRole('button', {name: 'Save journal details'}).click();
		await page.locator('#message', {hasText: 'Journal details saved.'}).waitFor();
		assert.ok(await radio('Serif weekly').isChecked());
		assert.deepEqual([await colour(), await covers()], ['crimson', 'look']);
		const download = async () => {
			await page.getByLabel('Web address the site will have').fill('https://journal.test.invalid/');
			const waiting = page.waitForEvent('download');
			await page.getByRole('button', {name: 'Download public website (.zip)'}).click();
			const archive = openZip(new Uint8Array(await readFile(await (await waiting).path())));
			return Buffer.from(await archive.read('index.html')).toString('utf8');
		};
		assert.match(await download(), /<body class="look look-weekly front">[\s\S]*lc-weekly/);
		// The app's own public pages show the look's covers
		await page.goto(`${base}#/issues`);
		await page.locator('.shelf svg.cover.lc-weekly').first().waitFor();
		assert.ok((await page.locator('.shelf svg.cover').first().boundingBox()).height > 150);
		await page.goto(`${base}#/editor/journal`);
		await radio('Standard').check();
		await page.getByRole('button', {name: 'Save journal details'}).click();
		await page.locator('#message', {hasText: 'Journal details saved.'}).waitFor();
		assert.doesNotMatch(await download(), /class="look|lc-weekly/);
	});
});

describe('on the self-contained journal, under its own content rules', () => {
	test('a new manager previews a look with sample articles, saves it and readers get it', async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-looks-ui-'));
		await mkdir(path.join(folder, 'data'));
		await writeFile(path.join(folder, 'data', 'settings.json'), '{"port": 0}');
		running = await start({dataDir: path.join(folder, 'data'), log: () => {}});
		const context = await browser.newContext({viewport: {width: 1280, height: 900}});
		const page = await context.newPage();
		page.setDefaultTimeout(30000);
		watch(page, () => running.address);
		await page.goto(running.address);
		await page.getByLabel('Name of the journal').fill('Journal of Local Looks');
		await page.getByLabel('Your e-mail address').fill('manager@example.org');
		await page.getByLabel('Choose a password').fill('a long made-up password');
		await page.getByRole('button', {name: 'Create the journal'}).click();
		await page.getByRole('heading', {level: 1, name: 'To do'}).waitFor();
		await page.goto(`${running.address}#/editor/journal`);
		await page.getByRole('radio', {name: 'Summary list', exact: true}).check();
		await page.getByRole('button', {name: 'Preview the website'}).click();
		await drawnAs(page, 'summary', '^index');
		await page.getByText('Nothing is published yet, so sample articles stand in.').waitFor();
		const shown = await shownIn(page);
		assert.deepEqual([shown.band, shown.sheets, shown.loose], ['rgb(77, 31, 107)', 1, 0]);
		await page.getByRole('button', {name: 'An article', exact: true}).click();
		await drawnAs(page, 'summary', '^articles/');
		assert.match((await shownIn(page)).heading, /Sample article, shown in the preview only/);
		await page.getByRole('button', {name: 'Save journal details'}).click();
		await page.locator('#message', {hasText: 'Journal details saved.'}).waitFor();
		const reading = await context.newPage();
		watch(reading, () => running.address);
		await reading.goto(`${running.address}journal/`);
		await reading.locator('body.look-summary').waitFor();
		assert.equal(await reading.evaluate(() => getComputedStyle(document.querySelector('.band')).backgroundColor), 'rgb(77, 31, 107)');
		// Samples were never saved
		assert.equal(await reading.getByText('Sample article, shown in the preview only').count(), 0);
		await context.close();
	});
});

test('no script errors, warnings, dialogs, refusals by the content rules or requests to other sites', () => {
	assert.deepEqual(problems, []);
});
