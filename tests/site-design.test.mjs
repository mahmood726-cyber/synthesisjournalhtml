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
	// Six before the fold on a wide screen, three on a phone
	assert.match(html, /<li class="more"><details><summary><span class="wide">and 6 more<\/span><span class="phone">and 9 more<\/span><\/summary>/);
	for (const name of people(12)) assert.ok(html.includes(name), name);
	// A middling list folds on a phone only, and a short one nowhere
	assert.match(page(article({authors: people(6)})), /<li class="more phone"><details><summary><span class="phone">and 3 more<\/span><\/summary>/);
	assert.doesNotMatch(page(article({authors: people(4)})), /<details><summary>/);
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
	assert.match(html, /<h1>Corrections, retractions and concerns<\/h1>/);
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

test('received and accepted are said once, in the history below the abstract, and the head keeps one line of publication', () => {
	const html = page(article({received_on: new Date('2025-11-03'), accepted_on: new Date('2026-01-20'), doi: '10.5555/x'}));
	assert.equal(html.split('datetime="2025-11-03"').length - 1, 1);
	assert.equal(html.split('datetime="2026-01-20"').length - 1, 1);
	assert.ok(html.indexOf('class="abstract"') < html.indexOf('datetime="2025-11-03"'));
	assert.match(html, /<p class="meta where"><span class="published">Published <time[^>]*>1 March 2026<\/time>\.<\/span> <span>Volume 1, issue 1, article e0001\.<\/span> <a href="https:\/\/doi\.org\/10\.5555\/x">/);
});

test('the other ways to take an article stand a second time after the abstract, for a phone', () => {
	const html = page(article());
	assert.match(html, /<p class="actions take"><a class="button" href="article\.pdf">/);
	const after = html.indexOf('class="actions take-more"');
	assert.ok(after > html.indexOf('class="abstract"'));
	assert.match(html.slice(after, after + 300), /href="citation\.ris"/);
	assert.doesNotMatch(html.slice(after, after + 300), /article\.pdf/);
});

const withFullText = (blocks) => article({full_text: {version: 1, sections: [{id: 's1', title: 'Methods', level: 1, blocks}], references: [], acknowledgements: 'Thanks.'}});
const para = {type: 'paragraph', content: [{text: 'Words.'}]};

test('the contents list jumps to the first figure and the first table, with counts, only where there are some', () => {
	const none = page(withFullText([para]));
	assert.doesNotMatch(none, /Figures \(|Tables \(/);
	const html = page(withFullText([para,
		{id: 'f1', type: 'figure', label: 'Figure 1', caption: [], alt: 'a', file: null, width: 10, height: 10},
		{id: 't1', type: 'table', label: 'Table 1', caption: [], head: [], body: [[{content: [{text: 'x'}], colspan: 1, rowspan: 1}]], notes: []},
		{id: 'f2', type: 'figure', label: 'Figure 2', caption: [], alt: 'b', file: null, width: 10, height: 10}]));
	const nav = /<nav class="contents"[\s\S]*?<\/nav>/.exec(html)[0];
	assert.match(nav, /<a href="#ft-f1">Figures \(2\)<\/a>/);
	assert.match(nav, /<a href="#ft-t1">Tables \(1\)<\/a>/);
	assert.ok(html.includes('id="ft-f1"') && html.includes('id="ft-t1"'));
});

test('the About page keeps the facts for authors in a rail of its own, linking to the sections', () => {
	const j = {...journal, about: {publisher: 'A Society', review: 'Double blind.', fees: 'No fees.', guidelines: 'Be clear.'}};
	const html = String(buildSite({journal: j, articles: [article()], notices: [], files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/').get('about.html'));
	const rail = /<aside class="rail"[\s\S]*?<\/aside>/.exec(html)[0];
	assert.match(rail, /href="#about-review"[^>]*>Peer review<\/a><\/dt><dd[^>]*>Double blind\./);
	assert.match(rail, /href="#about-fees"/);
	assert.match(rail, /href="guidelines\.html"/);
	const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(new Set(ids).size, ids.length);
});

test('an issue page sets the list beside its cover and index, and a look keeps its own head', () => {
	const issueNote = [{volume: '1', number: '1', title: 'First'}];
	const standard = String(buildSite({journal, articles: [article()], notices: [], issues: issueNote, files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/').get('issues/v1-n1.html'));
	assert.match(standard, /<div class="issue-grid"><div class="issue-title">[\s\S]*<aside class="issue-side"[\s\S]*<h2>In this issue<\/h2>[\s\S]*<div class="issue-body">/);
	assert.equal((standard.match(/<h1/g) ?? []).length, 1);
	const look = String(buildSite({journal: {...journal, about: {look: 'weekly'}}, articles: [article()], notices: [], issues: issueNote, files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/').get('issues/v1-n1.html'));
	assert.match(look, /<div class="issue-head">/);
	assert.match(look, /<h2>In this issue<\/h2>/);
});

test('the footer and the header name their navigations apart, and without the app the masthead has no second For authors', () => {
	const html = front(article());
	const names = [...html.matchAll(/<nav[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(new Set(names).size, names.length, names.join(' | '));
	const j = {...journal, about: {guidelines: 'Be clear.'}};
	const without = String(buildSite({journal: j, articles: [article()], notices: [], files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/').get('index.html'));
	assert.doesNotMatch(/<header class="mast[\s\S]*?<\/header>/.exec(without)[0], /<a class="button/);
	const served = String(buildSite({journal: j, articles: [article()], notices: [], files: new Map([[ID, new Uint8Array(1)]]), app: 'app/'}, 'https://example.org/').get('index.html'));
	assert.match(/<header class="mast[\s\S]*?<\/header>/.exec(served)[0], /href="app\/#\/author\/new">Submit a manuscript/);
});

test('an article carries its journal, DOI and address in a line only the printed page shows', () => {
	const html = page(article({doi: '10.5555/x.1'}));
	assert.match(html, /<p class="print-id" dir="auto">Journal\. https:\/\/doi\.org\/10\.5555\/x\.1\. https:\/\/example\.org\/articles\/[^<]+\/<\/p>/);
});

test('an abstract whose first sentence begins with the words of the title keeps every word', () => {
	for (const [title, abstract] of [
		['Heart failure', 'Heart failure is a major cause of death in older people.'],
		['Statin use and mortality in older adults: a cohort study', 'Statin use and mortality in older adults remain debated, and we looked again.'],
	]) {
		const a = article({title, abstract});
		assert.ok(page(a).includes(`>${abstract}</p>`), title);
		assert.ok(front(a).includes(abstract), title);
	}
});

test('a cell of figures is kept on one line, and a wide picture can be swiped on a phone', () => {
	const cell = (text) => ({content: [{text}], colspan: 1, rowspan: 1});
	const html = page(withFullText([
		{type: 'table', id: 't1', label: 'Table 1', caption: [{text: 'Numbers.'}], head: [[cell('Arm'), cell('Estimate')]],
			body: [[cell('Usual care'), cell('0.82 (95% CI 0.71 to 0.95)')], [cell('12 weeks of care'), cell('325/500')]], notes: []},
		{type: 'figure', id: 'f1', label: 'Figure 1', caption: [{text: 'A plot.'}], alt: 'A plot', file: 'g001.png', width: 1600, height: 900},
	]));
	assert.match(html, /<td class="ft-num" dir="auto">0\.82 \(95% CI 0\.71 to 0\.95\)<\/td>/);
	assert.match(html, /<td class="ft-num" dir="auto">325\/500<\/td>/);
	assert.match(html, /<td dir="auto">12 weeks of care<\/td>/);
	const pictured = String(buildSite({journal, articles: [{...withFullText([{type: 'figure', id: 'f1', label: 'Figure 1', caption: [{text: 'A plot.'}],
		alt: 'A plot', file: 'g001.png', width: 1600, height: 900}]), figure_places: {'g001.png': 'p'}}], notices: [],
	files: new Map([[ID, new Uint8Array(1)]]), figures: new Map([[ID, new Map([['g001.png', new Uint8Array(1)]])]])}, 'https://example.org/')
		.get(`articles/${ID}/index.html`));
	assert.match(pictured, /<div class="ft-picture" role="region" aria-label="Figure 1" tabindex="0"><img src="g001\.png"/);
});
