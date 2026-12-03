// The second edition of the standard design: what the pages say and how they fold, not how they look
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite, licenceName} from '../app/site.js';

const ID = '00000000-0000-4000-8000-000000000001';
const journal = {id: 'j', slug: 'j', name: 'Journal', issn: '2049-3630', review_model: 'double_anonymous',
	about: {publisher: 'A Society, Town, Country'}};
const people = (n) => Array.from({length: n}, (_, i) => `Author Number${i + 1}`);
const article = (extra = {}) => ({submission_id: ID, journal_id: 'j', title: 'Evidence for a thing in a place: a review',
	abstract: 'Background: x is true.\nResults: y followed.', authors: people(3), author_details: [], published_at: new Date('2026-03-01'),
	volume: '1', issue: '1', elocation_id: 'e0001', licence: 'https://creativecommons.org/licenses/by/4.0', file_extension: 'pdf',
	file_path: 'p', keywords: [], doi: null, ...extra});
const site = (a) => buildSite({journal, articles: [a], notices: [], files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/');
const page = (a) => String(site(a).get(`articles/${ID}/index.html`));
const front = (a) => String(site(a).get('index.html'));

test('a Creative Commons address is shown as its name, anything else as written', () => {
	assert.equal(licenceName('https://creativecommons.org/licenses/by/4.0'), 'CC BY 4.0');
	assert.equal(licenceName('https://creativecommons.org/licenses/by-nc-sa/4.0/'), 'CC BY-NC-SA 4.0');
	assert.equal(licenceName('https://creativecommons.org/publicdomain/zero/1.0/'), 'CC0 1.0');
	assert.equal(licenceName('CC BY 4.0'), 'CC BY 4.0');
	assert.equal(licenceName('All rights reserved'), 'All rights reserved');
});

test('the head of an article states its licence and how it was reviewed', () => {
	const html = page(article());
	assert.match(html, /<p class="strip"><span><a href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0">CC BY 4\.0<\/a><\/span><span>Double-anonymous peer review<\/span><\/p>/);
});

test('a long list of authors folds, with every name still in the page', () => {
	const html = page(article({authors: people(12)}));
	assert.match(html, /<details><summary>and 6 more<\/summary>/);
	for (const name of people(12)) assert.ok(html.includes(name), name);
	const short = page(article({authors: people(5)}));
	assert.doesNotMatch(short, /<details><summary>and \d+ more/);
});

test('a list shows three authors and how many more, and no copy of the title or label glued on', () => {
	const html = front(article({authors: people(9),
		abstract: 'Evidence for a thing in a place: a review BACKGROUND:Old risk is high. METHODS:We looked. RESULTS: It fell.'}));
	assert.match(html, /Author Number1, Author Number2, Author Number3 and 6 more/);
	const summary = /<p class="summary"[^>]*>([^<]*)</.exec(html)?.[1] ?? '';
	assert.match(summary, /^Old risk is high\. We looked\. It fell\.$/);
});

test('an abstract that begins with its own title, and labels in capitals mid-line, is shown as parts', () => {
	const html = page(article({abstract: 'Evidence for a thing in a place: a review\nBACKGROUND:Old risk is high. METHODS:We looked. RESULTS:It fell.'}));
	const abstract = /<section class="abstract">[\s\S]*?<\/section>/.exec(html)[0];
	assert.doesNotMatch(abstract, /Evidence for a thing/);
	assert.match(abstract, /<strong>BACKGROUND:<\/strong>/);
	assert.match(abstract, /<strong>METHODS:<\/strong>/);
	assert.equal((abstract.match(/<p /g) ?? []).length, 3);
});

test('an abstract that only resembles the title is left alone', () => {
	const html = page(article({abstract: 'A different opening sentence that is entirely about something else.'}));
	assert.match(html, /A different opening sentence/);
});

const withNotices = (a, notices) => buildSite({journal, articles: [a], notices, files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/');

test('a journal with notices has a corrections page, linked, listed in the sitemap, and nothing is made without notices', () => {
	const none = site(article());
	assert.ok(!none.has('corrections.html'));
	assert.doesNotMatch(String(none.get('index.html')), /corrections\.html/);
	const out = withNotices(article(), [{submission_id: ID, kind: 'retraction', published_at: new Date('2026-04-01'), body: 'The data were wrong.', doi: null},
		{submission_id: ID, kind: 'correction', published_at: new Date('2026-03-15'), body: 'A figure label.', doi: '10.5555/x.1'}]);
	const html = String(out.get('corrections.html'));
	assert.match(html, /<h1>Corrections and retractions<\/h1>/);
	assert.match(html, /The data were wrong\./);
	assert.match(html, /A figure label\./);
	assert.ok(html.indexOf('The data were wrong.') < html.indexOf('A figure label.'), 'newest first');
	assert.match(html, /<li class="notice retracted">/);
	assert.match(html, /href="articles\/00000000-0000-4000-8000-000000000001\/index\.html"/);
	assert.match(String(out.get('index.html')), /href="corrections\.html"/);
	assert.match(String(out.get('sitemap.xml')), /corrections\.html/);
});

test('the About page lists its sections beside one column, each with an anchor', () => {
	const j = {...journal, contact_email: 'desk@example.org', about: {publisher: 'A Society, Town, Country', scope: 'Evidence synthesis.', licence: 'CC BY 4.0'}};
	const html = String(buildSite({journal: j, articles: [article()], notices: [], files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/').get('about.html'));
	assert.match(html, /<main id="content" class="article about">/);
	assert.match(html, /<nav class="contents" aria-label="[^"]+"><ol>[\s\S]*?href="#about-scope"[\s\S]*?href="#contact"/);
	assert.match(html, /<h2 id="about-scope">/);
	assert.match(html, /<h2 id="contact">/);
	const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(new Set(ids).size, ids.length, 'no id used twice');
});

test('an article with a labelled abstract shows its first sentences set apart, and one without does not', () => {
	const labelled = page(article({abstract: 'Objective: To test x in y. We did more.\nResults: x fell by 10%. Other things.\nConclusions: x works. Caveats follow.'}));
	assert.match(labelled, /<aside class="glance" aria-labelledby="glance"><h2 id="glance">At a glance<\/h2>/);
	assert.match(labelled, /<dt>Objective<\/dt><dd[^>]*>To test x in y\.<\/dd>/);
	assert.match(labelled, /<dt>Conclusions<\/dt><dd[^>]*>x works\.<\/dd>/);
	assert.doesNotMatch(page(article({abstract: 'One plain paragraph without any labels in it at all.'})), /class="glance"/);
});

test('Arabic pages get the Arabic face after the design sets its own, and the font is only called for Arabic letters', () => {
	const css = String(site(article()).get('style.css'));
	assert.match(css, /@font-face\{font-family:"Noto Naskh Arabic";src:url\(fonts\/NotoNaskhArabic\.woff2\)[^}]*unicode-range:U\+0600-06FF/);
	assert.ok(css.lastIndexOf(':lang(ar)') > css.lastIndexOf(':root{--serif'), 'the Arabic stack comes after the design root');
	assert.ok(site(article()).has('fonts/NotoNaskhArabic.woff2'));
});
