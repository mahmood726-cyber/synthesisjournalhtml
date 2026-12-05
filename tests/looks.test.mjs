// The looks a journal can choose for its public website: every look builds, keeps
// everything the standard website says and links to, names no real journal,
// stays readable in every colour and lets nothing typed become part of the page.
// The invented journal is in looks-sample.mjs. How the pages appear in a browser
// is checked in looks-ui.test.mjs.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSite} from '../app/site.js';
import {STYLE} from '../app/site-style.js';
import {ARTICLE_CSS} from '../app/fulltext/html.js';
import {PRESENCE_CSS} from '../app/site-presence.js';
import {PREPRINT_CSS} from '../app/site-preprints.js';
import {DETAIL_CSS} from '../app/site-details.js';
import {COLOURS, COVERS, colourOf, coverOf, colourRules, cover} from '../app/site-theme.js';
import {LOOKS, lookOf} from '../app/looks.js';
import {lookCss} from '../app/look-styles.js';
import {digest} from '../app/site-looks.js';
import {issuesOf} from '../app/issues.js';
import {readXml} from '../app/xml/check.js';
import {siteLabels} from '../app/site-labels.js';
import {sample, BASE, LONG_ARTICLE, ISSUE} from './looks-sample.mjs';
import {FRONT_STYLE} from '../app/site-front-style.js';

const IDS = Object.keys(LOOKS);
const figure = new Uint8Array([137, 80, 78, 71]);
const build = (about = {}, change = (data) => data) => buildSite(change(sample(about, {figure})), BASE);
const standard = build();
const looked = Object.fromEntries(IDS.map((id) => [id, build({look: id})]));
const pages = (files) => [...files].filter(([name, content]) => name.endsWith('.html') && typeof content === 'string');
const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
	(c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
/** Without the drawn covers and pictures, the innermost first */
function undrawn(page) {
	let out = page;
	for (let before; before !== out;) {
		before = out;
		out = out.replace(/<svg\b(?:(?!<svg\b)[\s\S])*?<\/svg>/g, '');
	}
	return out;
}
/**
 * A page of the usual website without what only its own design adds: its opening
 * panel, what it publishes, the route and standards, and its foot. A look keeps
 * everything else.
 */
const shared = (page) => page.replace(/<section class="(?:hero|part|standards)">[\s\S]*?<\/section>\n?/g, '')
	.replace(/<footer class="footer">[\s\S]*?<\/footer>/, '');
const found = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[0]);
/** The outermost drawings of a page */
function drawings(page) {
	const out = [];
	let depth = 0;
	let from = 0;
	for (const tag of page.matchAll(/<svg[ >]|<\/svg>/g)) {
		if (tag[0] !== '</svg>') {
			if (!depth) from = tag.index;
			depth += 1;
		} else {
			depth -= 1;
			if (!depth) out.push(page.slice(from, tag.index + 6));
		}
	}
	assert.equal(depth, 0);
	return out;
}

describe('a journal that has chosen no look', () => {
	test('gets the website as it was, whatever else is written there', () => {
		for (const look of ['', 'standard', 'nothing', '__proto__', 'constructor', 'toString']) {
			const files = build({look});
			assert.deepEqual([...files.keys()], [...standard.keys()], look);
			for (const [name, content] of files) assert.deepEqual(content, standard.get(name), `${look}: ${name}`);
		}
		const {journal} = sample();
		assert.equal(standard.get('style.css'), STYLE + ARTICLE_CSS + PRESENCE_CSS + PREPRINT_CSS + DETAIL_CSS + colourRules(journal)
			+ FRONT_STYLE);
		for (const [name, content] of pages(standard)) assert.doesNotMatch(content, /class="look|more-issues|class="folio/, name);
	});

	test('keeps its colour and its two kinds of cover', () => {
		assert.equal(colourOf({about: {}}), 'teal');
		assert.equal(coverOf({about: {}}), 'art');
		assert.equal(coverOf({about: {cover: 'classic'}}), 'classic');
		// A cover "made for the look" means nothing without one
		assert.equal(coverOf({about: {cover: 'look'}}), 'art');
	});
});

describe('the choice of a look', () => {
	test('offers at least four, each with a name, words and a colour that exists', () => {
		assert.ok(IDS.length >= 4);
		for (const id of IDS) {
			const {name, words, colour} = LOOKS[id];
			assert.ok(name && words, id);
			assert.ok(Object.hasOwn(COLOURS, colour), colour);
		}
		// The colour is a setting of its own and a look only suggests one: the suggestions are spread, not unique
		const used = IDS.map((id) => LOOKS[id].colour);
		assert.ok(new Set(used).size >= 9, 'the suggestions use at least nine colours');
		for (const colour of new Set(used)) assert.ok(used.filter((c) => c === colour).length <= 5, colour);
		assert.ok(COVERS.look);
	});

	test('suggests a colour, which the manager may replace', () => {
		for (const id of IDS) {
			assert.equal(lookOf({about: {look: id}}), id);
			assert.equal(colourOf({about: {look: id}}), LOOKS[id].colour);
			assert.equal(colourOf({about: {look: id, colour: 'rust'}}), 'rust');
			assert.equal(colourOf({about: {look: id, colour: 'unknown'}}), LOOKS[id].colour);
			assert.equal(coverOf({about: {look: id}}), 'look');
			assert.equal(coverOf({about: {look: id, cover: 'classic'}}), 'classic');
			assert.equal(coverOf({about: {look: id, cover: 'art'}}), 'art');
			assert.ok(build({look: id, colour: 'rust'}).get('style.css').includes(`--deep:${COLOURS.rust.light[0]}`));
		}
	});
});

for (const id of IDS) {
	describe(`the look "${LOOKS[id].name}"`, () => {
		const files = looked[id];

		test('builds the same files, and changes the style sheet and the pages', () => {
			assert.deepEqual([...files.keys()], [...standard.keys()]);
			assert.ok(files.get('style.css').startsWith(STYLE + ARTICLE_CSS + PRESENCE_CSS + PREPRINT_CSS));
			assert.ok(files.get('style.css').includes(lookCss(id)));
			for (const [name, content] of pages(files)) assert.match(content, new RegExp(`<body class="look look-${id}`), name);
			// Feed, sitemap, citation files and books are no part of how it looks
			for (const [name, content] of files) {
				if (!name.endsWith('.html') && name !== 'style.css') assert.deepEqual(content, standard.get(name), name);
			}
		});

		test('keeps every page’s head: citation tags and data for search engines', () => {
			const head = (page) => page.slice(0, page.indexOf('</head>'));
			for (const [name, content] of pages(standard)) assert.equal(head(files.get(name)), head(content), name);
			assert.match(files.get(LONG_ARTICLE), /citation_title[\s\S]*application\/ld\+json/);
		});

		test('keeps every link, picture and anchor of every page', () => {
			for (const [name, content] of pages(standard)) {
				const next = files.get(name);
				for (const attribute of found(content, / (?:href|id)="[^"]*"/g)) {
					assert.ok(next.includes(attribute), `${name}: ${attribute}`);
				}
				for (const picture of found(content, /<img\b[^>]*src="(?!covers)[^"]*"/g)) {
					assert.ok(next.includes(/src="[^"]*"/.exec(picture)[0]), `${name}: ${picture}`);
				}
			}
		});

		test('keeps every line of what the pages say', () => {
			// What a list says of each article, and the headings, notes and statements around it
			const said = /<h3[^>]*><a [^>]*>.*?<\/a><\/h3>|<p class="(?:by|meta[^"]*|issue-name|kind|text|cite|news-kind)"[^>]*>[\s\S]*?<\/p>|<h[12][^>]*>.*?<\/h[12]>|<time [^>]*>[^<]*<\/time>/g;
			// The summary list shows labelled results in place of the opening of an abstract
			const summaries = id === 'summary' ? null : /<p class="summary"[^>]*>.*?<\/p>/g;
			for (const [name, content] of pages(standard)) {
				const next = undrawn(files.get(name));
				const old = shared(undrawn(content));
				for (const part of [...found(old, said), ...(summaries ? found(old, summaries) : [])]) {
					assert.ok(next.includes(part), `${name}: ${part}`);
				}
				// Pages that are not lists keep every line as it was
				if (/^(articles\/|preprints\/[^i]|about|policies|editorial|guidelines|all)/.test(name)) {
					const body = old.slice(old.indexOf('<main'));
					for (const line of body.split('\n')) assert.ok(next.includes(line), `${name}: ${line}`);
				}
			}
		});

		test('keeps notices, declarations, downloads, announcements, collections and preprints', () => {
			const article = files.get(LONG_ARTICLE);
			for (const part of ['href="article.pdf"', 'href="article.epub"', 'href="citation.ris"', 'href="citation.bib"',
				'class="declarations"', 'id="cite"', 'class="ft-tablefig', 'src="g001.png"', 'class="route"']) {
				assert.ok(article.includes(part), part);
			}
			const retracted = pages(files).find(([name, content]) => name.startsWith('articles/') && content.includes('class="notice retracted"'));
			assert.ok(retracted, 'a retraction notice is on the page');
			assert.match(retracted[1], /<h1[^>]*>(?:<span[^>]*>)?Retracted: /);
			// A retracted article gets no decorative picture over its notice
			assert.doesNotMatch(retracted[1], /class="opener"/);
			assert.ok(pages(files).some(([, content]) => content.includes('Invented correction:')));
			for (const name of ['announcements.html', 'preprints/index.html', 'archive.html', 'policies.html', 'editorial.html']) {
				assert.ok(files.has(name), name);
			}
			assert.ok([...files.keys()].some((name) => name.startsWith('collections/')));
			assert.match(files.get('preprints/00000000-0000-4000-8000-000000000900/v1/index.html'), /class="preprint-warning"[\s\S]*class="badges"/);
			assert.match(files.get('index.html'), /class="news"[\s\S]*Browse the issues/);
		});

		test('holds up neither the figure nor the results of a retracted article', () => {
			const withdrawn = build({look: id}, (data) => ({...data, notices: [...data.notices,
				{submission_id: data.articles[0].submission_id, kind: 'retraction', body: 'Invented.', published_at: new Date('2026-04-01')}]}));
			for (const name of ['index.html', ISSUE]) {
				assert.doesNotMatch(withdrawn.get(name), /src="[^"]*g001\.png"/, name);
				// The first article's labelled results are shown in a list only while it stands
				const results = /<div class="digest"[^>]*>(?:(?!<\/div>).)*glucose area at week 4/;
				assert.doesNotMatch(withdrawn.get(name), results, name);
				if (id === 'summary') assert.match(files.get(name), results, name);
				if (id === 'magazine') assert.match(files.get(name), /<img src="[^"]*g001\.png" alt=""/, name);
			}
		});

		test('moves easily between issues', () => {
			const issue = files.get(ISSUE);
			assert.match(issue, /<nav class="pager"[\s\S]*rel="prev" href="\.\.\/issues\/v1-n4\.html"/);
			const shelf = issue.slice(issue.indexOf('class="more-issues"'));
			assert.equal(shelf.match(/<li>/g).length, 4);
			assert.match(shelf, /href="\.\.\/issues\/v2-n1\.html" aria-current="page"/);
			assert.equal(shelf.match(/aria-current="page"/g).length, 1);
			assert.match(files.get('index.html'), /class="folio"><a href="issues\/v2-n1\.html">/);
		});

		test('draws a cover of its own for each issue, the same each time', () => {
			const data = sample({look: id});
			const issues = issuesOf(data.articles, data.issues);
			const drawn = issues.map((issue) => cover(data.journal, issue, escape));
			assert.equal(new Set(drawn).size, issues.length);
			for (const [i, svg] of drawn.entries()) {
				assert.match(svg, new RegExp(`^<svg class="cover art lc-${id}" viewBox="0 0 300 400" role="img" aria-label="Cover: Volume`));
				assert.equal(cover(data.journal, issues[i], escape), svg);
				readXml(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
				assert.doesNotMatch(svg, /<image|<script|<style| style=|href=|url\(|NaN|undefined|Infinity/);
			}
			// The manager may still choose either of the other kinds
			assert.match(cover({...data.journal, about: {...data.journal.about, cover: 'classic'}}, issues[0], escape), /^<svg class="cover" /);
		});

		test('draws a cover whatever it is given', () => {
			const odd = [
				{volume: '', number: '', title: 'Supplement', articles: [{title: 'One', authors: [], published_at: new Date()}]},
				{volume: '12', number: '3-4', title: '', articles: [{title: 'x'.repeat(400), authors: ['y'.repeat(300)], section: 'z'.repeat(200), first_page: '123456', published_at: new Date()}]},
				{volume: '1', number: '1', title: 'T '.repeat(200), articles: Array.from({length: 60}, (_, i) => ({title: `Article ${i} ${'word '.repeat(20)}`, authors: ['A', 'B'], section: `Kind ${i % 9}`, published_at: new Date()}))},
			];
			for (const name of ['J', 'Q'.repeat(180), 'A Very Long Journal Name '.repeat(8), 'المجلة المتخيلة للطب']) {
				for (const issue of odd) {
					for (const about of [{look: id}, {look: id, publisher: 'P '.repeat(100)}]) {
						const svg = cover({name, issn: null, about}, issue, escape);
						readXml(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
						assert.doesNotMatch(svg, /NaN|undefined|Infinity|height="-|width="-/);
						assert.ok(svg.length < 200_000);
					}
				}
			}
		});

		test('runs no scripts, uses no style attributes and loads nothing from elsewhere', () => {
			for (const [name, content] of pages(files)) {
				assert.doesNotMatch(content, /<script(?! type="application\/ld\+json">)|<style|\sstyle="|\son[a-z]+="/, name);
				assert.doesNotMatch(content, /<(?:img|source|iframe|video|audio|object|embed)\b[^>]*\s(?:src|data)="https?:/, name);
			}
			const css = files.get('style.css');
			assert.doesNotMatch(css, /@import|https?:|<|expression\(/);
			// The only address a style sheet may name is one of the site's own font files
			for (const found of css.matchAll(/url\([^)]*\)/g)) assert.match(found[0], /^url\(fonts\/[A-Za-z0-9-]+\.woff2?\)$/);
			for (const found of css.matchAll(/<link[^>]*>/g)) assert.fail(found[0]);
		});

		test('lets nothing typed become part of a page', () => {
			const HOSTILE = '"\'></svg></h1></div><script>alert(1)</script><img src=x onerror=alert(2)> & ]]> {n}';
			const labelled = `Objective: ${HOSTILE}.\n\nResults: ${HOSTILE}.\n\nConclusions: ${HOSTILE}`;
			const bad = build({look: id}, (data) => {
				data.journal.name = HOSTILE;
				data.journal.issn = HOSTILE;
				data.journal.about = {...data.journal.about, publisher: HOSTILE, news: HOSTILE, review: HOSTILE, colour: HOSTILE, cover: HOSTILE};
				for (const [i, a] of data.articles.entries()) {
					Object.assign(a, {title: `${i} ${HOSTILE}`, abstract: labelled, section: HOSTILE, authors: [HOSTILE],
						author_details: [{name: HOSTILE, affiliation: HOSTILE}], first_page: HOSTILE, last_page: HOSTILE, keywords: [HOSTILE]});
				}
				// A picture's name that is not a plain file name is never made into an address by the list
				data.articles[1].figure_places = {'x" onerror="alert(3).png': 'p'};
				data.figures.set(data.articles[1].submission_id, new Map([['x" onerror="alert(3).png', figure]]));
				data.issues = data.issues.map((issue) => ({...issue, title: HOSTILE, description: HOSTILE}));
				data.announcements = data.announcements.map((a) => ({...a, title: HOSTILE, body: HOSTILE}));
				return data;
			});
			for (const [name, content] of pages(bad)) {
				assert.doesNotMatch(content, /<script(?! type="application\/ld\+json">)|<img src=x|<img[^>]*onerror|<svg[^>]*onerror|\sonerror="alert/, name);
				// Every drawing on the page is still one well-made drawing
				for (const svg of drawings(content)) {
					readXml(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
					assert.doesNotMatch(svg, /<script|<img|onerror=[^&]*"/, name);
				}
			}
			assert.ok(bad.get('index.html').includes('&lt;script&gt;'));
			assert.equal(bad.get('style.css').includes('alert'), false);
		});

		test('speaks the journal’s language, with no English of its own left', () => {
			for (const code of ['fr', 'ar']) {
				const t = siteLabels(code).t;
				const spoken = build({look: id, site_language: code});
				assert.deepEqual([...spoken.keys()], [...standard.keys()]);
				const front = spoken.get('index.html');
				assert.ok(front.includes(code === 'ar' ? '<html lang="ar" dir="rtl">' : '<html lang="fr">'));
				for (const key of ['currentIssue', 'latestArticles', 'browseIssues']) assert.ok(front.includes(t(key)), `${code} ${key}`);
				assert.ok(spoken.get(ISSUE).includes(t('browseIssues')));
				for (const english of ['>Current issue<', '>Latest articles<', '>Browse the issues<', '>Read this issue<']) {
					for (const [name, content] of pages(spoken)) {
						if (name !== 'policies.html') assert.ok(!content.includes(english), `${code} ${name}: ${english}`);
					}
				}
			}
		});

		test('builds for a journal that has published nothing, or nothing in issues', () => {
			for (const change of [(d) => ({...d, articles: [], notices: [], memberships: [], issues: []}),
				(d) => ({...d, articles: d.articles.map((a) => ({...a, volume: null, issue: null})), issues: []}),
				(d) => ({...d, articles: [d.articles[0]], notices: [], issues: []})]) {
				const small = build({look: id}, change);
				for (const [name, content] of pages(small)) assert.doesNotMatch(content, />undefined<|>null<|NaN|\[object /, name);
				assert.match(small.get('index.html'), /<h1 class="name"/);
			}
		});

		test('works with the journal’s own cover pictures', () => {
			const place = '00000000-0000-4000-8000-000000000100/00000000-0000-4000-8000-0000000000aa';
			const own = build({look: id}, (d) => ({...d, covers: [{storage_path: place, volume: '2', number: '1', extension: 'png',
				description: 'A drawn wave', credit: 'An invented painter', stored: true}], coverFiles: new Map([[place, figure]])}));
			for (const name of ['index.html', ISSUE, 'archive.html']) {
				assert.match(own.get(name), /<img class="cover own" src="[./]*covers\/[0-9a-f-]{36}\.png" alt="A drawn wave"/, name);
				assert.ok(own.get(name).includes('An invented painter'), name);
			}
		});
	});
}

describe('no real journal', () => {
	const NAMES = /\b(?:NEJM|N Engl J|New England|Lancet|JAMA|BMJ|British Medical Journal|Annals of Internal|Cell Press|PLOS|eLife)\b/i;
	// A name only when written as one; "nature" is an ordinary word
	const TITLES = /\b(?:Nature|Science) (?:Medicine|Reviews|Portfolio|Publishing|Communications|Translational)\b|<h1[^>]*>(?:Nature|Science)<|\bNature\b/;

	test('is named on any page, cover or style sheet of any look', () => {
		for (const id of IDS) {
			for (const [name, content] of looked[id]) {
				if (typeof content !== 'string') continue;
				assert.doesNotMatch(content, NAMES, `${id}: ${name}`);
				assert.doesNotMatch(content, TITLES, `${id}: ${name}`);
			}
		}
		for (const look of Object.values(LOOKS)) {
			assert.doesNotMatch(`${look.name} ${look.words}`, NAMES);
			assert.doesNotMatch(`${look.name} ${look.words}`, TITLES);
		}
	});

	test('is named in the files a browser is sent', async () => {
		for (const file of ['looks.js', 'cover-looks.js', 'site-looks.js', 'look-styles.js', 'views/looks.js', 'styles.css']) {
			const words = await readFile(new URL(`../app/${file}`, import.meta.url), 'utf8');
			assert.doesNotMatch(words, NAMES, file);
			assert.doesNotMatch(words, TITLES, file);
		}
	});

	test('the check notices a name', () => {
		assert.match('in the manner of The Lancet', NAMES);
		assert.match('like Nature does', TITLES);
		assert.doesNotMatch('the nature of the work', TITLES);
	});
});

describe('every look in every colour stays readable', () => {
	const luminance = (colour) => {
		const hex = colour.length === 4 ? [...colour.slice(1)].map((c) => c + c).join('') : colour.slice(1);
		const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
			.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const contrast = (a, b) => {
		const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
		return (high + 0.05) / (low + 0.05);
	};

	test('the sum is right', () => {
		assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
		assert.equal(contrast('#777', '#777777'), 1);
	});

	for (const id of IDS) {
		test(`${LOOKS[id].name}: words on paper, on tints and on deep colour reach 4.5 to 1`, () => {
			const own = [...lookCss(id).matchAll(/:root\{--paper:(#[0-9a-f]+);--ink:(#[0-9a-f]+);--soft:(#[0-9a-f]+);--rule:(#[0-9a-f]+)/g)];
			// The look's own tokens come first; the last set is for print
			assert.equal(own.length, 3);
			const dark = /prefers-color-scheme:dark\)\{:root\{--paper:(#[0-9a-f]+);--ink:(#[0-9a-f]+);--soft:(#[0-9a-f]+)/.exec(lookCss(id));
			// The standard sheet's warning colours, for light and dark screens
			const warns = [...STYLE.matchAll(/--warn:(#[0-9a-f]+);--warn-mist:(#[0-9a-f]+)/g)];
			assert.equal(warns.length, 2);
			const low = [];
			for (const [name, colour] of Object.entries(COLOURS)) {
				for (const [mode, [, paper, ink, soft], [deep, , mist], band, onDeep, warn] of [
					['light', own[0], colour.light, colour.light[0], '#ffffff', warns[0]],
					['dark', dark, colour.dark, colour.dark[3], '#06282d', warns[1]]]) {
					for (const [what, words, ground] of [
						['ink on paper', ink, paper], ['soft on paper', soft, paper], ['colour on paper', deep, paper],
						['ink on tint', ink, mist], ['soft on tint', soft, mist], ['colour on tint', deep, mist],
						['white on the band', '#ffffff', band], ['button words', onDeep, deep], ['band colour on white', colour.light[0], '#ffffff'],
						['band on a white button', band, '#ffffff'], ['warning on paper', warn[1], paper], ['warning on its tint', warn[1], warn[2]],
						['ink on warning tint', ink, warn[2]]]) {
						const ratio = contrast(words, ground);
						if (ratio < 4.5) low.push(`${name}, ${mode}: ${what} ${ratio.toFixed(2)}`);
					}
				}
			}
			assert.deepEqual(low, []);
		});
	}
});

describe('the lines a summary list shows from an abstract', () => {
	test('are the first sentence of the aim, results and conclusions, in the authors’ words', () => {
		assert.deepEqual(digest('Background: Little is known.\n\nObjective: To count steps. We also timed them.\n\nMethods: A count.\n\nResults: Walkers took 3.5 steps vs. 2 with signs. More followed.\n\nConclusions: Signs may help'), [
			{label: 'Objective:', text: 'To count steps.'},
			{label: 'Results:', text: 'Walkers took 3.5 steps vs. 2 with signs.'},
			{label: 'Conclusions:', text: 'Signs may help'}]);
		assert.deepEqual(digest('Findings. Fewer visits (e.g. Mondays) were missed. Nothing else changed.'),
			[{label: 'Findings.', text: 'Fewer visits (e.g. Mondays) were missed.'}]);
	});

	test('are none where an abstract has no such labels', () => {
		for (const abstract of ['', null, undefined, 'We looked at results. Conclusions were drawn.', 'Background: Only this.', 'Results of a survey are given.']) {
			assert.deepEqual(digest(abstract), []);
		}
	});

	test('are cut between words, and say that they were', () => {
		const [line] = digest(`Results: ${'word '.repeat(100)}.`);
		assert.ok(line.text.length <= 241);
		assert.match(line.text, /word…$/);
	});
});
