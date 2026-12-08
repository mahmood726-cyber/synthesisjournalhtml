// What the public website says of an article and of an issue: the glance box, the line in a list,
// an abstract repeated in the body, issue dates, the pager and the list of all articles
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite} from '../app/site.js';
import {issueDate} from '../app/issues.js';

const ID = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const journal = {id: 'j', slug: 'j', name: 'Journal', issn: '2049-3630', review_model: 'double_anonymous', about: {}};
const people = (n) => Array.from({length: n}, (_, i) => `Author Number${i + 1}`);
const article = (extra = {}) => ({submission_id: ID, journal_id: 'j', title: 'A study of an invented remedy', section: 'Research article',
	abstract: 'Background: Little is known.\nResults: Nothing changed.', authors: people(2), author_details: [],
	published_at: new Date('2026-07-10'), volume: '2', issue: '4', licence: '', file_extension: 'pdf', file_path: 'p',
	keywords: [], doi: null, ...extra});
const site = (articles, more = {}) => buildSite({journal, articles, notices: [],
	files: new Map(articles.map((a) => [a.submission_id, new Uint8Array(1)])), ...more}, 'https://example.org/');
const page = (a) => String(site([a]).get(`articles/${a.submission_id}/index.html`));
const glance = (abstract) => /<aside class="glance"[\s\S]*?<\/aside>/.exec(page(article({abstract})))?.[0] ?? '';

test('the glance box appears only where a result carries a number with an effect or an interval', () => {
	assert.equal(glance('Aim: To look.\nResults: Many things were seen.\nConclusion: Care helps.'), '');
	assert.equal(glance('Aim: To look.\nResults: We screened 4000 records and kept 12 of them.\nConclusion: Care helps.'), '');
	assert.equal(glance('Aim: To look.\nResults: Trials of COVID-19 care were reduced.\nConclusion: Care helps.'), '');
	assert.equal(glance('Aim: To look.\nConclusion: A pooled 40% is cared for.'), '');
	const box = glance('AIM: To look.\nRESULTS: We found 12 trials. The risk ratio was 0.52 (95% CI 0.44 to 0.62).\nCONCLUSIONS: Care helps.');
	// The sentence with the figure, labels in one case, and no footnote about how the box was made
	assert.match(box, /<dt>Results<\/dt><dd[^>]*>The risk ratio was 0\.52 \(95% CI 0\.44 to 0\.62\)\.<\/dd>/);
	assert.deepEqual([...box.matchAll(/<dt>([^<]*)<\/dt>/g)].map((m) => m[1]), ['Aim', 'Results', 'Conclusions']);
	assert.doesNotMatch(box, /<p /);
});

const line = (abstract) => /<p class="summary"[^>]*>([^<]*)</.exec(String(site([article({abstract}),
	article({submission_id: OTHER, title: 'Another', published_at: new Date('2026-07-11')})]).get('all.html')
	+ site([article({abstract})]).get('index.html')))?.[1]
	?? /<p class="hero-text"[^>]*>([^<]*)</.exec(String(site([article({abstract})]).get('index.html')))?.[1];

test('a list says an article’s conclusion rather than its background or a note about an earlier version', () => {
	assert.equal(line('Background: Old risk is high.\nMethods: We looked.\nConclusions: Care lowers the risk.'), 'Care lowers the risk.');
	assert.equal(line('BACKGROUND:Old risk is high. CONCLUSION:Care lowers the risk.'), 'Care lowers the risk.');
	assert.equal(line('Old risk is high. We looked. In conclusion, care lowers the risk.'), 'In conclusion, care lowers the risk.');
	assert.equal(line('This corrected version repairs the references. Care lowers the risk in older people.'),
		'Care lowers the risk in older people.');
	assert.equal(line('Old risk is high. We looked.'), 'Old risk is high. We looked.');
	assert.equal(line('This version rebuilds the work. Two sources were wrong. Findings: care lowers the risk.'),
		'Care lowers the risk.');
	assert.equal(line('This corrected version repairs it. Three sources were wrong and are corrected. Care lowers the risk.'),
		'Care lowers the risk.');
});

const SAID = 'Older people who walk each day fall less often than those who do not walk at all.';
const AGAIN = 'We counted falls over a year in two towns and compared the walkers with the rest of them.';
const para = (text) => ({type: 'paragraph', content: [{text}]});
const full = (...sections) => ({version: 1, references: [], acknowledgements: 'Invented thanks.',
	sections: sections.map(([title, ...blocks], i) => ({id: `s${i + 1}`, title, level: 1, blocks}))});

test('a body that is only the abstract once more is shown once, with no converter heading', () => {
	const html = page(article({abstract: `${SAID} ${AGAIN}`, full_text: full(['Text', para(SAID), para(AGAIN)])}));
	assert.equal(html.split(`>${SAID}`).length - 1, 1);
	assert.doesNotMatch(html, /<section class="abstract">|href="#abstract"/);
	assert.doesNotMatch(html, />Text</);
});

test('a copy of the abstract inside a longer body is left out of the body', () => {
	const html = page(article({abstract: `Background: ${SAID}\nMethods: ${AGAIN}`,
		full_text: full(['Background', para(`BACKGROUND:${SAID} METHODS:${AGAIN}`)], ['Results', para('Walkers fell half as often.')])}));
	assert.match(html, /<section class="abstract">/);
	// Once on the page itself (the same words are also in the page's description for machines)
	assert.equal(html.slice(html.indexOf('<main')).split(AGAIN).length - 1, 1);
	assert.doesNotMatch(html, /id="ft-s1"/);
	assert.match(html, /id="ft-s2"[^>]*>Results</);
});

test('a body that only shares some words with the abstract is left whole', () => {
	const html = page(article({abstract: `${SAID} ${AGAIN}`, full_text: full(['Introduction', para(SAID)])}));
	assert.match(html, /<section class="abstract">/);
	assert.match(html, /id="ft-s1"[^>]*>Introduction</);
	assert.equal(html.split(`>${SAID}</p>`).length - 1, 1);
});

test('no month is set beside an issue whose name says when it is', () => {
	const of = (title) => {
		const built = site([article()], {issues: [{volume: '2', number: '4', title}]});
		return String(built.get('issues/v2-n4.html'));
	};
	assert.doesNotMatch(of('June 2026'), /July 2026,|Cover: [^"]*July/);
	assert.match(of('June 2026'), /aria-label="Cover: Volume 2, issue 4, June 2026"/);
	// The article's own date of publication stays; no month is put on the issue
	assert.doesNotMatch(of('Winter 2025'), /(?<!\d )July 2026/);
	assert.match(of('On walking'), /July 2026, 1 article/);
	assert.equal(issueDate({title: 'Spring', articles: []}), null);
});

test('an issue has one pager, and the list of all articles is short, typed and offers the file', () => {
	const built = site([article({authors: people(9)}), article({submission_id: OTHER, issue: '5', title: 'Another'})]);
	assert.equal(String(built.get('issues/v2-n4.html')).split('<nav class="pager"').length - 1, 1);
	const all = String(built.get('all.html'));
	assert.match(all, /<span>Author Number1, Author Number2, Author Number3 and 6 more<\/span><span>Research article\. <time/);
	assert.match(all, new RegExp(`<a class="file" href="articles/${ID}/article\\.pdf"`));
});

test('what we publish is not shown where no kind of article is described', () => {
	const sections = (policy) => [{id: 's', name: 'Research article', policy, open: true, position: 1}];
	const front = (policy) => String(site([article()], {sections: sections(policy)}).get('index.html'));
	assert.doesNotMatch(front(''), /class="types"/);
	assert.match(front('Original work.'), /class="types"/);
});
