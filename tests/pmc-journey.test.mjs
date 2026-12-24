// What a PubMed Central evaluator and a production editor would find in an
// ordinary Word manuscript, and in the journal's own claims of readiness.
// Everything here is invented.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {readDocx} from '../app/fulltext/docx.js';
import {docx, p, h, r, tbl, tr, tc, drawing, png} from './fulltext-docs.mjs';
import {jatsArticle} from '../app/xml/jats.js';
import {pmcCheck, publishingGaps} from '../app/xml/check.js';
import {kindOf, issnValid, SAY} from '../app/xml/common.js';
import {abstractParts} from '../app/xml/common.js';
import {readiness} from '../app/readiness.js';

const SUP = '<w:vertAlign w:val="superscript"/>';
const titles = (fullText) => fullText.sections.map((s) => s.title);
const everything = (fullText) => JSON.stringify(fullText.sections);

describe('the title page of a Word manuscript', () => {
	test('is left out of the text, and said to be', async () => {
		const made = await readDocx(docx({body: [
			p(r('Effect of walking after lunch on blood glucose', '<w:b/>')),
			p(r('Jane Doe') + r('1,2*', SUP) + r(', John Smith') + r('2', SUP)),
			p('1 Department of Medicine, University of Nowhere'),
			p('*Corresponding author: jane@example.org'),
			p('Keywords: glucose; walking'),
			h(1, 'Introduction'), p('Some invented words.'), h(1, 'Methods'), p('More invented words.'),
		].join('')}));
		assert.deepEqual(titles(made.fullText), ['Introduction', 'Methods']);
		for (const gone of ['jane@example.org', 'Keywords', 'University of Nowhere', 'Jane Doe', 'Effect of walking']) {
			assert.ok(!everything(made.fullText).includes(gone), gone);
		}
		assert.ok(made.problems.some((say) => /The title page \(5 lines/.test(say)), made.problems.join('\n'));
	});

	test('is not confused with text that a heading follows', async () => {
		const made = await readDocx(docx({body: [p('A line of ordinary words that is not a title page.'),
			h(1, 'Introduction'), p('Some invented words.')].join('')}));
		assert.ok(everything(made.fullText).includes('A line of ordinary words'));
	});

	test('a title typed as the only top heading does not wrap the article in one section', async () => {
		const made = await readDocx(docx({body: [h(1, 'Effect of walking on blood glucose'), h(2, 'Introduction'), p('Words.'),
			h(2, 'Methods'), p('More words.')].join('')}));
		assert.deepEqual(titles(made.fullText), ['Introduction', 'Methods']);
		assert.deepEqual(made.fullText.sections.map((s) => s.level), [1, 1]);
		assert.ok(made.problems.some((say) => /looks like the title/.test(say)));
		// A real first heading is kept
		const kept = await readDocx(docx({body: [h(1, 'Introduction'), h(2, 'Aim'), p('Words.'), h(2, 'Scope'), p('More.')].join('')}));
		assert.equal(titles(kept.fullText)[0], 'Introduction');
	});
});

describe('mentions of tables and figures typed in the text', () => {
	test('lead to the table or figure they name', async () => {
		const made = await readDocx(docx({pictures: {rIdPicture: ['image1.png', png(100, 60)]}, body: [
			h(1, 'Results'),
			p('See Table 1 and Fig. 1 below, and Table 7, which is not here.'),
			p('Table 1. Invented results', {style: 'Caption'}),
			tbl([tr([tc('Group'), tc('Value')], {header: true}), tr([tc('A'), tc('1')])]),
			p(drawing('rIdPicture', 'An invented chart')),
			p('Figure 1. An invented chart.', {style: 'Caption'}),
		].join('')}));
		const first = made.fullText.sections[0].blocks.find((b) => b.type === 'paragraph');
		const mentions = first.content.filter((c) => c.ref);
		assert.equal(mentions.length, 2);
		const labels = new Map(made.fullText.sections.flatMap((s) => s.blocks).filter((b) => b.id).map((b) => [b.id, b.label]));
		assert.deepEqual(mentions.map((m) => labels.get(m.ref)), ['Table 1', 'Figure 1']);
		assert.ok(first.content.some((c) => c.text?.includes('Table 7')));
	});
});

describe('what PubMed Central requires of an article', () => {
	const journal = {slug: 'sample', name: 'Invented Journal', issn: '1234-5679', language: 'en', copyright_holder: 'Invented Society',
		about: {publisher: 'Invented Society'}};
	const article = (fullText) => ({submission_id: '00000000-0000-4000-8000-000000000888', title: 'An invented study',
		abstract: 'Background: Invented.', authors: ['Ada Author'], author_details: [{name: 'Ada Author', given_names: 'Ada', family_name: 'Author'}],
		section: 'Original research', keywords: ['invented'], volume: '1', issue: '1', first_page: '1', last_page: '4',
		licence: 'CC BY 4.0', received_on: new Date('2025-10-01'), accepted_on: new Date('2025-12-01'),
		competing_interests: 'None.', funding: 'None.', copyright_holder: 'Invented Society', published_at: new Date('2026-01-02'),
		full_text: {version: 1, acknowledgements: null, references: [], sections: [{id: 's1', title: 'Introduction', level: 1,
			blocks: fullText}]}});
	const words = (text) => [{type: 'paragraph', content: [{text}]}];
	const musts = (xml) => pmcCheck(xml, {pdf: true, imagesLater: true}).filter((x) => x.level === 'must').map((x) => x.message);

	test('text that Word could not give is a failure, however it came to be saved', () => {
		const fine = jatsArticle({journal, article: article(words('Plain words.'))}).xml;
		assert.ok(!musts(fine).some((m) => /not carried over/.test(m)));
		const lost = jatsArticle({journal, article: article(words('The rate is [equation not carried over] per day.'))}).xml;
		assert.ok(musts(lost).some((m) => /not carried over/.test(m)));
		assert.ok(publishingGaps({journal, article: article(words('The rate is [equation not carried over] per day.')), hasPdf: true})
			.some((m) => /not carried over/.test(m)));
	});

	test('every table and figure has a caption', () => {
		const table = {type: 'table', id: 't1', label: 'Table 1', caption: [], head: [[{content: [{text: 'A'}], colspan: 1, rowspan: 1}]],
			body: [[{content: [{text: '1'}], colspan: 1, rowspan: 1}]], notes: []};
		const bare = jatsArticle({journal, article: article([...words('Words.'), table])}).xml;
		assert.ok(musts(bare).includes('Table 1 has no caption.'), musts(bare).join('\n'));
		const captioned = jatsArticle({journal, article: article([...words('Words.'), {...table, caption: [{text: 'Results.'}]}])}).xml;
		assert.ok(!musts(captioned).some((m) => /no caption/.test(m)));
	});

	test('a reference with an identifier says what it is', () => {
		const out = jatsArticle({journal, article: {...article(words('Words.')), full_text: {version: 1, acknowledgements: null,
			references: [{id: 'r1', text: 'Author A. A study. 2020.', doi: '10.5555/made.up.1', pmid: null},
				{id: 'r2', text: 'Author B. Another. 2021.', doi: null, pmid: null}],
			sections: [{id: 's1', title: 'Introduction', level: 1, blocks: [{type: 'paragraph', content: [{text: 'Words ['}, {cite: ['r1']}, {text: ']'}]}]}]}}}).xml;
		assert.match(out, /<mixed-citation publication-type="journal">/);
		assert.match(out, /<mixed-citation publication-type="other">Author B/);
	});

	test('web addresses and identifiers written in a reference are marked up', () => {
		const out = jatsArticle({journal, article: {...article(words('Words.')), full_text: {version: 1, acknowledgements: null,
			references: [{id: 'r1', text: 'Agency. A page. Available from https://example.org/a?x=1&y=2. 2020.', doi: null, pmid: null},
				{id: 'r2', text: 'Author C. Paper. J Imag. 2019. PMID: 12345678. doi:10.5555/made.up.2', doi: null, pmid: null},
				{id: 'r3', text: 'Author D. Linked. https://doi.org/10.5555/made.up.3', doi: '10.5555/made.up.3', pmid: null}],
			sections: [{id: 's1', title: 'Introduction', level: 1, blocks: [{type: 'paragraph', content: [{text: 'Words '}, {cite: ['r1', 'r2', 'r3']}]}]}]}}}).xml;
		assert.match(out, /<mixed-citation publication-type="web">Agency\. A page\. Available from <ext-link ext-link-type="uri" xlink:href="https:\/\/example\.org\/a\?x=1&amp;y=2">https:\/\/example\.org\/a\?x=1&amp;y=2<\/ext-link>\. 2020\./);
		assert.match(out, /<pub-id pub-id-type="pmid">12345678<\/pub-id>/);
		assert.match(out, /<pub-id pub-id-type="doi">10\.5555\/made\.up\.2<\/pub-id>/);
		assert.match(out, /<mixed-citation publication-type="journal">Author D\. Linked\. https:\/\/doi\.org\/<pub-id pub-id-type="doi">10\.5555\/made\.up\.3<\/pub-id>/);
		assert.doesNotMatch(out, /<ext-link[^>]*>https:\/\/doi\.org\/<\/ext-link>/);
	});
});

describe('the kinds of article, the labels of an abstract and the ISSN', () => {
	test('common names for the kinds are understood', () => {
		const kind = (section) => kindOf({section}).jats;
		assert.equal(kind('Letter to the Editor'), 'letter');
		assert.equal(kind('Letters to the Editor'), 'letter');
		assert.equal(kind('Short Communication'), 'brief-report');
		assert.equal(kind('Research Letter'), 'brief-report');
		assert.equal(kind('Case Series'), 'case-report');
		assert.equal(kind('Systematic Review and Meta-analysis'), 'review-article');
		assert.equal(kind('Perspective'), 'article-commentary');
		assert.equal(kind('Study Protocol'), 'research-article');
		assert.equal(kind('Something else entirely'), 'other');
	});

	test('an abstract under labels of its own is still structured', () => {
		const parts = abstractParts('Background and objectives: A.\nDesign and methods: B.\nMain findings: C.');
		assert.deepEqual(parts.map((x) => x.label), ['Background and objectives', 'Design and methods', 'Main findings']);
		// Not taken for labels: one part, or a part without one
		assert.deepEqual(abstractParts('Methods: only one part').map((x) => x.label), [null]);
		assert.deepEqual(abstractParts('Results were good.\n\nSetting up took long.').map((x) => x.label), [null, null]);
		assert.deepEqual(abstractParts('A sentence: it goes on.\n\nAnother plain paragraph here.').map((x) => x.label), [null, null]);
	});

	test('an ISSN is valid only if its last character fits the others', () => {
		for (const good of ['1234-5679', '0378-5955', '2049-3630', '0028-0836', '1050-124X']) assert.ok(issnValid(good), good);
		for (const bad of ['1234-5678', '0378-5950', '12345679', '', null, '0028-083X']) assert.ok(!issnValid(bad), String(bad));
	});
});

describe('what the readiness list counts', () => {
	const make = (n, section = 'Original research', changes = {}) => Array.from({length: n}, (_, i) => ({submission_id: `a${section}${i}`,
		title: `Article ${i}`, section, full_text: {sections: [{id: 's1', title: 'Methods', level: 1, blocks: [{type: 'paragraph', content: [{text: 'Words.'}]}]}]}, file_extension: 'pdf', volume: '1', published_at: new Date('2025-01-01'),
		licence: 'CC BY 4.0', ...changes}));
	const find = (list, title) => list.find((x) => x.title === title);

	test('only primary articles with full text, a PDF and a volume count towards 25', () => {
		const journal = {issn: '1234-5679', about: {}};
		const enough = readiness({journal, articles: [...make(20), ...make(10, 'Editorial')]});
		assert.equal(find(enough, 'At least 25 candidate articles').met, false);
		assert.match(find(enough, 'At least 25 candidate articles').detail, /20 articles count/);
		const noPdf = readiness({journal, articles: make(25, 'Original research', {file_extension: null})});
		assert.equal(find(noPdf, 'At least 25 candidate articles').met, false);
		const yes = readiness({journal, articles: [...make(25), ...make(3, 'Editorial')]});
		assert.equal(find(yes, 'At least 25 candidate articles').met, true);
	});

	test('a mistyped ISSN is not met, and the owner is told what only they can do', () => {
		const wrong = readiness({journal: {issn: '1234-5678', about: {}}, articles: []});
		assert.equal(find(wrong, 'An ISSN (checksum only)').met, false);
		assert.match(find(wrong, 'An ISSN (checksum only)').detail, /not a valid ISSN/);
		assert.equal(find(readiness({journal: {issn: '1234-5679', about: {}}, articles: []}), 'An ISSN (checksum only)').met, true);
		const list = readiness({journal: {issn: '1234-5679', about: {}}, articles: []});
		assert.ok(find(list, 'Technical Evaluation Checklist'));
		assert.ok(find(list, 'Participation Agreement and banner'));
		assert.equal(find(list, 'A PDF').level, 'must');
	});
});
