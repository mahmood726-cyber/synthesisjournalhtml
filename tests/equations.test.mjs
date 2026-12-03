// Equations: read from Word into a tree of known parts, checked wherever they are
// kept, and drawn from the tree alone in the web page and in the JATS file.
// Everything here is invented.
import {test, describe} from 'node:test';
import {mkdir, writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {readDocx} from '../app/fulltext/docx.js';
import {docx, p, h} from './fulltext-docs.mjs';
import {validateFullText, plainText} from '../app/fulltext/model.js';
import {mathProblems, mathMarkup, mathText, MATH_LIMITS} from '../app/fulltext/math.js';
import {articleBody} from '../app/fulltext/html.js';
import {jatsArticle} from '../app/xml/jats.js';
import {pmcCheck} from '../app/xml/check.js';
import {freshSite, submitted, decide, versionOf} from './harness.mjs';

const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};

const mr = (text, props = '') => `<m:r>${props}<m:t>${text}</m:t></m:r>`;
const e = (inner) => `<m:e>${inner}</m:e>`;
const frac = (a, b) => `<m:f><m:num>${a}</m:num><m:den>${b}</m:den></m:f>`;
const sup = (base, power) => `<m:sSup>${e(base)}<m:sup>${power}</m:sup></m:sSup>`;
const sub = (base, low) => `<m:sSub>${e(base)}<m:sub>${low}</m:sub></m:sSub>`;
const sqrt = (inner) => `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${e(inner)}</m:rad>`;
const sum = (low, high, inner) => `<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${low}</m:sub><m:sup>${high}</m:sup>${e(inner)}</m:nary>`;
const bracket = (inner) => `<m:d>${e(inner)}</m:d>`;
const inline = (omml) => `<m:oMath>${omml}</m:oMath>`;
const para = (...parts) => `<w:p>${parts.join('')}</w:p>`;
const said = (words) => `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`;

const read = (...body) => readDocx(docx({body: body.join('')}));
const blocks = (made) => made.fullText.sections.flatMap((s) => s.blocks);
const maths = (made) => blocks(made).flatMap((b) => b.content ?? []).filter((c) => c.math);

describe('equations read from Word', () => {
	test('fractions, powers, roots, sums and brackets become a tree, and nothing is said to be lost', async () => {
		const made = await read(h(1, 'Methods'),
			para(said('The pooled weight is '), inline(`${mr('w')}${sub(mr('i'), mr(''))}${mr('=')}${frac(mr('1'), sup(mr('σ'), mr('2')))}`), said(' for each study.')),
			para(`<m:oMathPara>${inline(`${mr('Q=')}${sum(mr('i=1'), mr('k'), `${mr('w')}${bracket(`${mr('y')}${mr('−')}${mr('μ')}`)}`)}${mr('+')}${sqrt(mr('τ'))}`)}</m:oMathPara>`));
		const found = maths(made);
		assert.equal(found.length, 2);
		assert.ok(!found[0].display);
		assert.equal(found[1].display, true);
		assert.deepEqual(validateFullText(made.fullText), []);
		assert.deepEqual(made.problems.filter((say) => /equation/i.test(say)), []);
		assert.match(mathText(found[0].math), /^w.*=1σ2$/);
		const kinds = new Set(JSON.stringify(found).match(/"t":"[a-z]+"/g));
		for (const kind of ['mfrac', 'msup', 'msqrt', 'munderover', 'mi', 'mn', 'mo']) assert.ok(kinds.has(`"t":"${kind}"`), kind);
		// The words around it stay where they were
		const first = blocks(made)[0].content;
		assert.equal(first[0].text, 'The pooled weight is ');
		assert.equal(first.at(-1).text, ' for each study.');
	});

	test('a citation beside an equation still links, and the equation is not cut', async () => {
		const made = await read(h(1, 'Text'), para(said('Seen [1] and '), inline(mr('x[1]')), said(' too.')), h(1, 'References'), p('1. A. Study. 2020.'));
		const content = blocks(made)[0].content;
		assert.ok(content.some((c) => c.cite), JSON.stringify(content));
		assert.equal(maths(made).length, 1);
		assert.equal(mathText(maths(made)[0].math), 'x[1]');
	});

	test('a matrix is reduced to its words, and the file says so', async () => {
		const matrix = '<m:m><m:mr><m:e>' + mr('a') + '</m:e><m:e>' + mr('b') + '</m:e></m:mr></m:m>';
		const made = await read(h(1, 'Text'), para(inline(matrix)));
		assert.equal(mathText(maths(made)[0].math), 'ab');
		assert.ok(made.problems.some((say) => /reduced to its words/.test(say)), made.problems.join('\n'));
	});

	test('an equation with no words at all is marked as not carried over', async () => {
		const made = await read(h(1, 'Text'), para(said('Before '), inline(''), said(' after.')));
		assert.ok(made.problems.some((say) => /not carried over/.test(say)));
	});

	test('a huge or deeply nested equation is not stored as one', async () => {
		let deep = mr('x');
		for (let i = 0; i < 30; i += 1) deep = sup(deep, mr('2'));
		const made = await read(h(1, 'Text'), para(inline(deep)));
		assert.equal(maths(made).length, 0);
		assert.ok(made.problems.some((say) => /not carried over/.test(say)));
	});
});

describe('what an equation may be', () => {
	const ok = {t: 'mfrac', c: [{t: 'mi', s: 'a'}, {t: 'mn', s: '2'}]};

	test('a sound tree has no problems; anything else is named', () => {
		assert.deepEqual(mathProblems(ok), []);
		const bad = [
			null, 'x', [], {}, {t: 'script', c: [{t: 'mi', s: 'a'}]}, {t: 'mi'}, {t: 'mi', s: ''}, {t: 'mi', s: 'a', onclick: 'x'},
			{t: 'mi', s: 'a'.repeat(MATH_LIMITS.text + 1)}, {t: 'mfrac', c: [{t: 'mi', s: 'a'}]}, {t: 'mrow', c: []},
			{t: 'mrow', c: 'x'}, {t: 'mi', s: 'a‮b'}, {t: 'mi', s: 'a\u0007'}, {t: 'mrow', c: [{t: 'mi', s: 'a'}], extra: 1},
		];
		for (const tree of bad) assert.ok(mathProblems(tree).length > 0, JSON.stringify(tree));
		let deep = {t: 'mi', s: 'a'};
		for (let i = 0; i < MATH_LIMITS.depth + 2; i += 1) deep = {t: 'mrow', c: [deep]};
		assert.ok(mathProblems(deep).length > 0);
		assert.ok(mathProblems({t: 'mrow', c: Array.from({length: MATH_LIMITS.nodes + 1}, () => ({t: 'mi', s: 'a'}))}).length > 0);
	});

	test('markup is made from the tree alone, and an unsound tree gives none', () => {
		const hostile = {t: 'mrow', c: [{t: 'mtext', s: '<script>alert(1)</script> "&" \''}, {t: 'mi', s: '</math><img src=x onerror=alert(2)>'}]};
		for (const prefix of ['', 'mml:']) {
			const out = mathMarkup(hostile, {prefix});
			assert.ok(out.startsWith(`<${prefix}math`), out);
			assert.doesNotMatch(out, /<script|<img|onerror=alert\(2\)>/);
			assert.match(out, /&lt;script&gt;/);
		}
		assert.equal(mathMarkup({t: 'mi'}), '');
		assert.equal(mathText({t: 'x'}), '');
		assert.match(mathMarkup(ok, {display: true}), /^<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML" display="block">/);
		assert.match(mathMarkup(ok, {prefix: 'mml:'}), /^<mml:math xmlns:mml="http:\/\/www\.w3\.org\/1998\/Math\/MathML">/);
	});

	test('the full text check refuses an unsound equation and a stray key', () => {
		const text = (item) => ({version: 1, acknowledgements: null, references: [], sections: [{id: 's1', title: 'A', level: 1,
			blocks: [{type: 'paragraph', content: [item]}]}]});
		assert.deepEqual(validateFullText(text({math: ok})), []);
		assert.deepEqual(validateFullText(text({math: ok, display: true})), []);
		assert.ok(validateFullText(text({math: {t: 'mi'}})).length > 0);
		assert.ok(validateFullText(text({math: ok, display: 'yes'})).length > 0);
		assert.ok(validateFullText(text({math: ok, text: 'x'})).length > 0);
		assert.equal(plainText(text({math: ok}).sections[0].blocks[0].content), 'a2');
	});
});

describe('equations in the web page and the JATS file', () => {
	const journal = {slug: 'sample', name: 'Invented Journal', issn: '1234-5679', language: 'en', copyright_holder: 'Invented Society',
		about: {publisher: 'Invented Society'}};
	const tree = {t: 'mfrac', c: [{t: 'mi', s: 'a'}, {t: 'msup', c: [{t: 'mi', s: 'σ'}, {t: 'mn', s: '2'}]}]};
	const fullText = {version: 1, acknowledgements: null, references: [], sections: [{id: 's1', title: 'Methods', level: 1, blocks: [
		{type: 'paragraph', content: [{text: 'The weight is '}, {math: tree}, {text: ', and'}]},
		{type: 'paragraph', content: [{math: tree, display: true}]}]}]};
	const article = {submission_id: '00000000-0000-4000-8000-000000000999', title: 'An invented study', abstract: 'Background: Invented.',
		authors: ['Ada Author'], author_details: [{name: 'Ada Author', given_names: 'Ada', family_name: 'Author'}],
		section: 'Original research', keywords: ['invented'], volume: '1', issue: '1', first_page: '1', last_page: '4',
		licence: 'CC BY 4.0', received_on: new Date('2025-10-01'), accepted_on: new Date('2025-12-01'), competing_interests: 'None.',
		funding: 'None.', copyright_holder: 'Invented Society', published_at: new Date('2026-01-02'), full_text: fullText};

	test('the page draws MathML, the block one set apart', () => {
		const html = articleBody(fullText, {});
		assert.equal((html.match(/<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/g) ?? []).length, 2);
		assert.match(html, /display="block"/);
		assert.match(html, /<mfrac><mi>a<\/mi><msup><mi>σ<\/mi><mn>2<\/mn><\/msup><\/mfrac>/);
	});

	test('the JATS file holds formulas in the MathML namespace and passes the checks', async () => {
		const {xml, problems} = jatsArticle({journal, article});
		await save('jats-full-equations', xml);
		assert.deepEqual(problems.filter((say) => /equation/.test(say)), []);
		assert.match(xml, /<inline-formula><mml:math xmlns:mml="http:\/\/www\.w3\.org\/1998\/Math\/MathML" id="m1"><mml:mfrac>/);
		// PubMed Central's Style Checker refuses MathML without an id (found by running it)
		assert.match(xml, /<disp-formula id="eq2"><mml:math xmlns:mml="http:\/\/www\.w3\.org\/1998\/Math\/MathML" id="m2" display="block">/);
		assert.deepEqual(pmcCheck(xml, {pdf: true, imagesLater: true}).filter((x) => x.level === 'must').map((x) => x.message), []);
	});

	test('an unsound equation that got past the checks is left out of the JATS file, and said so', () => {
		const sick = {...article, full_text: {...fullText, sections: [{...fullText.sections[0], blocks: [
			{type: 'paragraph', content: [{text: 'Before '}, {math: {t: 'mi'}}, {text: ' after.'}]}]}]}};
		const {xml, problems} = jatsArticle({journal, article: sick});
		assert.ok(problems.some((say) => /equation in the text was left out/.test(say)));
		assert.doesNotMatch(xml, /mml:/);
	});
});

describe('the database', () => {
	test('refuses an equation that is not a tree of known parts', async () => {
		const site = await freshSite();
		try {
			const paper = await submitted(site);
			await decide(site, 'editor', paper, 'accept', 'Yes.');
			const save = async (content) => site.call('editor', 'save_full_text', paper, await versionOf(site, paper),
				JSON.stringify({version: 1, acknowledgements: null, references: [], sections: [{id: 's1', title: 'A', level: 1,
					blocks: [{type: 'paragraph', content}]}]}));
			await save([{text: 'Fine '}, {math: {t: 'mfrac', c: [{t: 'mi', s: 'a'}, {t: 'mn', s: '2'}]}, display: true}]);
			for (const bad of [{math: 'x'}, {math: {t: 'script', c: [{t: 'mi', s: 'a'}]}}, {math: {t: 'mi'}},
				{math: {t: 'mi', s: 7}}, {math: {t: 'mi', s: 'a'.repeat(81)}}, {math: {t: 'mrow', c: 'x'}},
				{math: {t: 'mi', s: 'a'}, display: 'yes'}, {math: {t: 'mi', s: 'a‮b'}},
				{math: {t: 'mrow', c: [{t: 'mi', s: 'a'}, {x: 1}]}}]) {
				await assert.rejects(save([bad]), /equation that is not understood|hidden control/, JSON.stringify(bad));
			}
		} finally {
			await site.close();
		}
	});
});
