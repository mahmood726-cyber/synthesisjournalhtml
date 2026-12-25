// The web page and the JATS file must say the same. Both are made from one full
// text; these tests make each differ in turn and ask whether the check notices.
// Everything here is invented.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {readDocx} from '../app/fulltext/docx.js';
import {sampleArticle} from './fulltext-docs.mjs';
import {articleBody} from '../app/fulltext/html.js';
import {jatsArticle} from '../app/xml/jats.js';
import {readXml, publishingGaps, pmcPackage} from '../app/xml/check.js';
import {parityProblems} from '../app/xml/parity.js';

const journal = {slug: 'sample', name: 'Invented Journal', issn: '1234-5679', language: 'en', copyright_holder: 'Invented Society',
	about: {publisher: 'Invented Society'}};

const setup = async () => {
	const {fullText} = await readDocx(sampleArticle());
	// A pooled estimate and an equation, so that digits and formulas are in play
	fullText.sections[0].blocks.unshift({type: 'paragraph', content: [{text: 'The pooled risk ratio was 0.57 (95% CI 0.41 to 0.79) with I'},
		{text: '2', sup: true}, {text: ' = 63%, from '}, {math: {t: 'mfrac', c: [{t: 'mi', s: 'a'}, {t: 'mn', s: '2'}]}}, {text: '.'}]});
	const article = {submission_id: '00000000-0000-4000-8000-000000000555', title: 'An invented review',
		abstract: 'Background: Invented. Results: pooled RR 0.57 (0.41 to 0.79).', authors: ['Ada Author'],
		author_details: [{name: 'Ada Author', given_names: 'Ada', family_name: 'Author', orcid: '0000-0002-1825-0097'}],
		section: 'Original research', keywords: ['invented'], volume: '1', issue: '1', first_page: '1', last_page: '4', licence: 'CC BY 4.0',
		received_on: new Date('2025-10-01'), accepted_on: new Date('2025-12-01'), competing_interests: 'None.', funding: 'None.',
		copyright_holder: 'Invented Society', published_at: new Date('2026-01-02'), full_text: fullText};
	const graphics = new Map(fullText.sections.flatMap((s) => s.blocks).filter((b) => b.type === 'figure').map((b) => [b.id, 'tif']));
	const {xml} = jatsArticle({journal, article, graphics});
	return {article, xml, html: articleBody(fullText)};
};
const check = ({article, xml, html}) => parityProblems({xml, html, article, readXml});

describe('parity of the web page and the JATS file', () => {
	test('an article made from one full text agrees with itself', async () => {
		const made = await setup();
		assert.deepEqual(check(made), []);
		assert.deepEqual(publishingGaps({journal, article: made.article, hasPdf: true}).filter((m) => /differ|web page/.test(m)), []);
	});

	test('a changed number in either form is found, with both counts', async () => {
		const made = await setup();
		// The first 0.57 is the abstract's; this one is the text's
		const first = check({...made, xml: made.xml.replace('ratio was 0.57', 'ratio was 0.75')});
		assert.ok(first.some((m) => /0\.57 \(0 in JATS file, 1 in web page\)/.test(m) && /0\.75/.test(m)), first.join('\n'));
		const second = check({...made, html: made.html.replace('0.79', '0.97')});
		assert.ok(second.some((m) => /numbers in the text differ/.test(m)), second.join('\n'));
	});

	test('detects a reversed sign and swapped confidence limits even when unsigned digits match', async () => {
		const made = await setup();
		assert.ok(check({...made, xml: made.xml.replace('ratio was 0.57', 'ratio was −0.57')}).some((m) => /numbers in the text differ/.test(m)));
		assert.ok(check({...made, xml: made.xml.replace('0.41 to 0.79) with', '0.79 to 0.41) with')}).some((m) => /numbers in the text differ/.test(m)));
		assert.ok(check({...made, article: {...made.article, abstract: made.article.abstract.replace('0.41 to 0.79', '0.79 to 0.41')}}).some((m) => /abstract/.test(m)));
	});

	test('detects lost negation and reversed inequality even when all numbers match', async () => {
		const made = await setup();
		const source = made.xml.replace('ratio was 0.57', 'ratio was not 0.57');
		assert.ok(check({...made, xml: source}).some((m) => /words or operators/.test(m)));
		const html = made.html.replace('ratio was 0.57', 'ratio was &gt;0.57');
		const xml = made.xml.replace('ratio was 0.57', 'ratio was &lt;0.57');
		assert.ok(check({...made, xml, html}).some((m) => /words or operators/.test(m)));
	});

	test('a lost table row, a lost cell, a lost figure or a lost formula is found', async () => {
		const made = await setup();
		const rows = [...made.xml.matchAll(/<tr>[\s\S]*?<\/tr>/g)];
		assert.ok(rows.length > 1, 'the sample has a table');
		assert.ok(check({...made, xml: made.xml.replace(rows.at(-1)[0], '')}).some((m) => /cells of table 1 differ/.test(m)));
		assert.ok(check({...made, html: made.html.replace(/<td\b/, '<td data-x="1"').replace(/(<td\b[^>]*>)[^<]+/, '$1changed')})
			.some((m) => /cells of table 1 differ/.test(m)));
		assert.ok(check({...made, html: made.html.replace(/<figure class="ft-figure"[\s\S]*?<\/figure>/, '')}).some((m) => /figure/.test(m)));
		assert.ok(check({...made, xml: made.xml.replace(/<inline-formula>[\s\S]*?<\/inline-formula>/, '')}).some((m) => /equation/.test(m)));
		assert.ok(check({...made, html: made.html.replace(/<math\b[\s\S]*?<\/math>/, '')}).some((m) => /equation/.test(m)));
	});

	test('a heading, the abstract’s numbers and the ORCID iDs are compared too', async () => {
		const made = await setup();
		assert.ok(check({...made, xml: made.xml.replace(/<title>Results<\/title>/, '<title>Findings</title>')}).some((m) => /headings/.test(m)));
		assert.ok(check({...made, article: {...made.article, abstract: 'Results: pooled RR 0.58 (0.41 to 0.79).'}})
			.some((m) => /abstract/.test(m)));
		assert.ok(check({...made, article: {...made.article, author_details: [{...made.article.author_details[0], orcid: '0000-0001-5109-3700'}]}})
			.some((m) => /ORCID/.test(m)));
	});

	test('citation numbers are not compared, since a page writes a range as one', async () => {
		const made = await setup();
		const cited = made.html.replace(/(<span class="[^"]*cite"[^>]*>)[\s\S]*?(<\/span>)/, '$1[7–9]$2');
		assert.deepEqual(check({...made, html: cited}), []);
	});

	test('nested range spans do not leak citation numbers into the article parity comparison', async () => {
		const made = await setup();
		const html = made.html.replace(/<span class="[^"]*cite"[^>]*>[\s\S]*?<\/span>/,
			'<span class="ft-cite">[<span class="ft-range"><a href="#ft-r1">1</a>–<a href="#ft-r3">3</a></span>,<a href="#ft-r5">5</a>]</span>');
		assert.notEqual(html, made.html);
		assert.deepEqual(check({...made, html}), []);
	});

	test('numbers in a picture’s description are not compared: the description is not the page’s text', async () => {
		// Found by the 25-article test copy: a description repeating "5 studies" made every article with figures fail
		const {fullText} = await readDocx(sampleArticle());
		fullText.sections[0].blocks.push({type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'Forest plot.'}],
			alt: 'A forest plot of 5 studies with 95% intervals', file: null, width: null, height: null});
		const graphics = new Map([['g001', 'tif']]);
		const {xml} = jatsArticle({journal, article: {submission_id: '00000000-0000-4000-8000-000000000556', title: 'T', abstract: 'Background: x.',
			authors: ['A B'], author_details: [{name: 'A B', given_names: 'A', family_name: 'B'}], volume: '1', issue: '1', first_page: '1', licence: 'CC BY 4.0',
			published_at: new Date('2026-01-02'), full_text: fullText}, graphics});
		// Without a picture address the page says "not available" and repeats the description; with one it is an <img alt>
		for (const html of [articleBody(fullText), articleBody(fullText, {fileAddress: (name) => name})]) {
			assert.deepEqual(parityProblems({xml, html, readXml}), []);
		}
	});

	test('a file that cannot be read, and an article without full text, say or do nothing as they should', async () => {
		const made = await setup();
		assert.match(check({...made, xml: '<article>'})[0], /could not be read/);
		assert.deepEqual(check({...made, html: ''}), []);
	});

	test('the package carries the differences as failures', async () => {
		const made = await setup();
		const done = pmcPackage({journal, article: made.article, xml: made.xml.replace('ratio was 0.57', 'ratio was 0.75'), pdf: null});
		assert.ok(done.problems.some((p) => p.level === 'must' && /numbers in the text differ/.test(p.message)));
		const fine = pmcPackage({journal, article: made.article, xml: made.xml, pdf: null});
		assert.ok(!fine.problems.some((p) => /differ between the/.test(p.message)));
	});
});
