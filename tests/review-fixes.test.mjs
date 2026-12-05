// Faults found when the PMC/MEDLINE work was reviewed by someone else.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sample, BASE} from './looks-sample.mjs';
import {jatsArticle} from '../app/xml/jats.js';
import {pmcCheck, tiffResolution} from '../app/xml/check.js';
import {pubmedSet} from '../app/xml/pubmed.js';
import {dateParts} from '../app/xml/common.js';
import {encodeTiff, tiffFacts} from '../app/xml/tiff.js';
import {faviconOf} from '../app/site-details.js';
import {redirectOf} from '../server/public-site.mjs';
import {buildSite} from '../app/site.js';

const d = sample();
const full = d.articles.find((a) => a.full_text);
const named = {...full, author_details: [{name: 'Ada Sample', family_name: 'Sample', given_names: 'Ada', affiliation: 'Imagined University, Sample Town, Utopia'}]};

test('a date is a real day recorded in full', () => {
	for (const bad of ['2026', '2026-03', '2026-02-30', '2026-13-01', 2026, '12/31/2026', 'March 2026', NaN, {}]) assert.equal(dateParts(bad), null, String(bad));
	for (const good of ['2026-03-12', '2026-03-12T10:00:00Z', new Date('2026-03-12'), Date.UTC(2026, 2, 12)]) assert.equal(dateParts(good)?.iso, '2026-03-12', String(good));
});

test('an article with only key points or a plain-language abstract has no abstract', () => {
	const x = jatsArticle({journal: d.journal, article: {...full, abstract: '', key_points: ['A point.']}});
	assert.ok(x.problems.includes('There is no abstract.'));
	assert.ok(pmcCheck(x.xml, {}).some((p) => /no abstract/i.test(p.message)), 'the file check says so too');
	assert.ok(!pmcCheck(jatsArticle({journal: d.journal, article: full}).xml, {}).some((p) => /no abstract/i.test(p.message)));
});

test('the year of copyright is the one a supplied statement names', () => {
	const year = (a) => /<copyright-year>(\d{4})<\/copyright-year>/.exec(jatsArticle({journal: d.journal, article: a}).xml)?.[1];
	assert.equal(year({...full, copyright_statement: '(c) 2019 The authors'}), '2019');
	assert.equal(year({...full, copyright_statement: 'Held by the authors'}), String(new Date(full.published_at).getUTCFullYear()));
});

test('an article number is sent to PubMed as its locator', () => {
	const number = {...named, first_page: '', last_page: '', doi: null, elocation_id: 'e0123'};
	assert.match(pubmedSet({journal: d.journal, articles: [number], notices: []}).xml, /<ELocationID EIdType="pii">e0123<\/ELocationID>/);
	// With a page, the article number is not repeated
	assert.doesNotMatch(pubmedSet({journal: d.journal, articles: [{...named, elocation_id: 'e0123'}], notices: []}).xml, /EIdType="pii"/);
});

test('a TIFF that states no resolution, an absurd one, or a colour PubMed Central does not list is named', () => {
	const xml = '<?xml version="1.0"?><article article-type="research-article"><front><article-meta><fig id="f1"><graphic xlink:href="a.tif"/></fig></article-meta></front></article>';
	const says = (bytes, re) => pmcCheck(xml, {figures: new Map([['a.tif', bytes]])}).some((p) => re.test(p.message));
	const whole = encodeTiff({width: 8, height: 8, rgba: new Uint8Array(256).fill(255), dpi: 300});
	assert.equal(says(whole, /dots per inch|RGB or grey/), false);
	// Remove the resolution tags (282, 283, 296) by renaming them to tags nobody reads
	const bare = new Uint8Array(whole);
	const view = new DataView(bare.buffer);
	const directory = view.getUint32(4, true);
	for (let i = 0; i < view.getUint16(directory, true); i++) {
		const at = directory + 2 + i * 12;
		if ([282, 283, 296].includes(view.getUint16(at, true))) view.setUint16(at, 60000 + i, true);
	}
	assert.equal(says(bare, /does not state its dots per inch/), true);
	// A resolution of ten billion dots per inch is a damaged tag
	const absurd = new Uint8Array(whole);
	const v = new DataView(absurd.buffer);
	for (let i = 0; i < v.getUint16(directory, true); i++) {
		const at = directory + 2 + i * 12;
		if (v.getUint16(at, true) === 282) { const place = v.getUint32(at + 8, true); v.setUint32(place, 0xffffffff, true); v.setUint32(place + 4, 1, true); }
	}
	assert.equal(tiffResolution(absurd), null);
	assert.equal(tiffFacts(absurd).dpi, null);
	// Colour model 5 is CMYK
	const cmyk = new Uint8Array(whole);
	const c = new DataView(cmyk.buffer);
	for (let i = 0; i < c.getUint16(directory, true); i++) {
		const at = directory + 2 + i * 12;
		if (c.getUint16(at, true) === 262) c.setUint16(at + 8, 5, true);
	}
	assert.equal(says(cmyk, /RGB or grey/), true);
});

test('a lone surrogate or a control character first in the journal name no longer stops the site being built', () => {
	for (const name of ['\ud800 lone', '\u0001 odd', '😀 emoji', '']) {
		assert.doesNotThrow(() => faviconOf({name}), JSON.stringify(name));
		const data = sample();
		data.journal.name = name || 'Journal';
		assert.doesNotThrow(() => buildSite(data, BASE), JSON.stringify(name));
	}
	assert.match(decodeURIComponent(faviconOf({name: '\ud800 lone'})), />J<\/text>/);
});

test('the place a moved article went to has every escape undone and is written in plain characters', () => {
	const page = (to) => Buffer.from(`<!doctype html><html><head><meta charset="utf-8"><title>Moved</title>\n<meta http-equiv="refresh" content="0; url=${to}"></head></html>`);
	assert.equal(redirectOf(page('https://ex.com/j&#39;x/articles/1/')), 'https://ex.com/j\'x/articles/1/');
	assert.equal(redirectOf(page('https://ex.com/a&amp;b/')), 'https://ex.com/a&b/');
	assert.match(redirectOf(page('https://ex.com/€/x/')), /^https:\/\/ex\.com\/%E2%82%AC\/x\/$/);
	assert.equal(redirectOf(page('javascript:alert(1)')), null);
	assert.equal(redirectOf(page('not a url')), null);
});

test('a collection date alone is not the date of publication', () => {
	const xml = (type) => `<?xml version="1.0"?><article article-type="research-article"><front><article-meta><pub-date date-type="${type}" publication-format="electronic"><day>1</day><month>2</month><year>2026</year></pub-date></article-meta></front></article>`;
	const says = (type) => pmcCheck(xml(type), {}).some((p) => /No publication date/.test(p.message));
	assert.equal(says('pub'), false);
	assert.equal(says('collection'), true);
});

test('the NLM title abbreviation is tagged when the journal has one, and not before', () => {
	const x = (about) => jatsArticle({journal: {...d.journal, about: {...d.journal.about, ...about}}, article: full}).xml;
	assert.match(x({nlm_ta: 'J Imag Med'}), /<journal-id journal-id-type="nlm-ta">J Imag Med<\/journal-id>/);
	assert.match(x({nlm_ta: 'J Imag Med'}), /<abbrev-journal-title abbrev-type="pubmed">J Imag Med<\/abbrev-journal-title>/);
	assert.doesNotMatch(x({}), /nlm-ta|abbrev-journal-title/);
});

test('a licence that is only a web address is an address, but is not named as a Creative Commons licence', () => {
	return import('../app/readiness.js').then(({readiness: ready}) => {
		const item = (licence) => ready({journal: d.journal, articles: [{...full, licence}]}, {address: 'https://real-journal.org/'})
			.find((i) => i.title === 'A Creative Commons licence');
		assert.equal(item('https://publisher.example.com/terms').met, false);
		assert.equal(item('CC BY 4.0').met, true);
		const addressed = ready({journal: d.journal, articles: [{...full, licence: 'https://publisher.example.com/terms'}]}, {address: 'https://real-journal.org/'})
			.find((i) => i.title === 'A licence with a version and an address');
		assert.equal(addressed.met, true);
	});
});

test('a family name that is not in the name is not written as a surname, and the file check blocks it; accents do not matter', () => {
	const xml = (who) => jatsArticle({journal: d.journal, article: {...full, author_details: [who]}}).xml;
	const wrong = xml({name: 'Ada Sample', family_name: 'Fam0', given_names: 'Giv0'});
	assert.doesNotMatch(wrong, /<surname>Fam0/);
	assert.ok(pmcCheck(wrong, {}).some((p) => p.level === 'must' && /family name/i.test(p.message)));
	assert.match(xml({name: 'José Álvarez', family_name: 'Alvarez', given_names: 'José'}), /<surname>Alvarez<\/surname>/);
	assert.match(xml({name: 'Ada Sample', family_name: 'Sample', given_names: 'Ada'}), /<surname>Sample<\/surname>/);
});

test('PubMed leaves out an article whose recorded family name is not in the name, and keeps one with accents', () => {
	const set = (who) => pubmedSet({journal: d.journal, articles: [{...full, author_details: [who]}], notices: []});
	assert.match(set({name: 'Ada Sample', family_name: 'Fam0', given_names: 'Giv0'}).left[0].reason, /does not appear in the name/);
	assert.equal(set({name: 'José Álvarez', family_name: 'Alvarez', given_names: 'José'}).left.length, 0);
});
