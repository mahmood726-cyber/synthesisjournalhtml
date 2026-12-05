// The generated website held against Google Scholar's inclusion guidelines for webmasters
// (scholar.google.com/intl/en/scholar/inclusion.html, read 4 December 2026).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite} from '../app/site.js';
import {sample, BASE} from './looks-sample.mjs';

const files = buildSite(sample(), BASE);
const text = (name) => files.get(name);
const articlePages = [...files.keys()].filter((n) => /^articles\/[^/]+\/index\.html$/.test(n));
const tags = (html, name) => [...html.matchAll(new RegExp(`<meta name="${name}" content="([^"]*)"`, 'g'))].map((m) => m[1]);

test('there are article pages to hold the rules against', () => {
	assert.ok(articlePages.length >= 8);
});

test('every article has the three tags Scholar cannot do without, and the journal tags that identify a reference', () => {
	for (const page of articlePages) {
		const html = text(page);
		assert.equal(tags(html, 'citation_title').length, 1, page);
		assert.ok(tags(html, 'citation_author').length >= 1, page);
		assert.match(tags(html, 'citation_publication_date')[0] ?? '', /^\d{4}\/\d{2}\/\d{2}$/, `${page}: a full date`);
		for (const name of ['citation_journal_title', 'citation_issn', 'citation_volume', 'citation_issue', 'citation_firstpage', 'citation_lastpage']) {
			assert.equal(tags(html, name).length, 1, `${page}: ${name}`);
		}
	}
});

test('the title tag is the paper, never the journal, and authors carry no affiliation or degree', () => {
	for (const page of articlePages) {
		const html = text(page);
		assert.notEqual(tags(html, 'citation_title')[0], tags(html, 'citation_journal_title')[0], page);
		for (const who of tags(html, 'citation_author')) assert.doesNotMatch(who, /Institute|University|MD\b|PhD\b|,.*,/, `${page}: ${who}`);
		assert.match(html, /<h1[ >]/, `${page}: the title is the largest text`);
	}
});

test('the PDF link is absolute, in the same folder as the abstract page, and the file is there', () => {
	for (const page of articlePages) {
		const html = text(page);
		const pdf = tags(html, 'citation_pdf_url')[0];
		assert.ok(pdf, page);
		const folder = BASE + page.replace(/index\.html$/, '');
		assert.ok(pdf.startsWith(folder), `${page}: ${pdf}`);
		assert.ok(files.has(pdf.slice(BASE.length)), `${page}: the file is missing`);
	}
});

test('the abstract is on the page itself, with no script, popup or click needed to read it', () => {
	for (const page of articlePages) {
		const html = text(page);
		assert.match(html, /class="abstract"|id="abstract"/, page);
		assert.doesNotMatch(html, /<script(?! type="application\/ld\+json")|display:\s*none/i, page);
		assert.ok(tags(html, 'citation_language').length <= 1, `${page}: one language tag`);
	}
});

test('every article is reachable from the front page in a few plain links, and robots.txt lets Google in', () => {
	const front = text('index.html');
	assert.ok(articlePages.every((p) => text('all.html').includes(p.replace(/^/, '')) || text('all.html').includes(p)), 'the full list links every article');
	assert.match(front, /href="all\.html"|href="issues\//);
	const robots = text('robots.txt');
	assert.doesNotMatch(robots, /Disallow:\s*\/\s*$/m);
	assert.doesNotMatch(robots, /Disallow:.*(articles|issues|all\.html)/);
});

test('no page carries more than one paper, and preprints carry no journal tags', () => {
	for (const page of articlePages) assert.equal(tags(text(page), 'citation_title').length, 1, page);
	for (const name of files.keys()) {
		if (name.startsWith('preprints/') && name.endsWith('index.html')) assert.equal(tags(text(name), 'citation_journal_title').length, 0, name);
	}
});

test('the sitemap lists every article’s PDF with its own date, and the pages say their full text is free', () => {
	const sitemap = text('sitemap.xml');
	for (const page of articlePages) {
		const pdf = `${BASE}${page.replace(/index\.html$/, '')}article.pdf`;
		assert.ok(sitemap.includes(`<loc>${pdf}</loc>`), `${pdf} is in the sitemap`);
		const at = sitemap.indexOf(`<loc>${pdf}</loc>`);
		assert.match(sitemap.slice(at, at + 220), /^<loc>[^<]+<\/loc><lastmod>\d{4}-\d\d-\d\d<\/lastmod>/, `${pdf} has a date`);
		assert.match(text(page), /<meta name="citation_fulltext_world_readable" content="">/);
	}
});
