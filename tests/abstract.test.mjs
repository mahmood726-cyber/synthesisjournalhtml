// What a section asks of an abstract: set headings and a most number of words.
// The screens (app/abstract.js) and the database must agree, and the database has
// the last word. Everyone and every manuscript is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, decide, denied, JOURNAL} from './harness.mjs';
import {ABSTRACT_FORMS, headingsOf, splitAbstract, composeAbstract, abstractWords, abstractFault}
	from '../app/abstract.js';
import {abstractParts} from '../app/xml/common.js';

const words = (n) => Array.from({length: n}, (_, i) => `word${i}`).join(' ');
const filled = (form, text = 'Something was found.') => composeAbstract(headingsOf(form), headingsOf(form).map(() => text));

function withSite(use) {
	return async () => {
		const site = await freshSite();
		try {
			await use(site);
		} finally {
			await site.close();
		}
	};
}

const sectionNamed = (site, name = 'Research') => site.call('manager', 'save_section', JOURNAL, null, name, '', 1, true);
/** A draft in a section, with its files, ready to send but for its abstract */
async function draft(site, section, abstract) {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'A made-up study', abstract, 'Ada Author');
	await site.call('author', 'classify', paper, section, []);
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	return paper;
}

describe('the words of an abstract', () => {
	test('each set of headings is read back as a structured abstract by the XML files', () => {
		for (const [form, headings] of ABSTRACT_FORMS) {
			const parts = abstractParts(filled(form));
			assert.deepEqual(parts.map((p) => p.label), headings, form);
			assert.ok(parts.every((p) => p.text === 'Something was found.'), form);
		}
	});

	test('text is split under its headings and put together again without losing any', () => {
		const headings = headingsOf('imrad');
		assert.deepEqual(splitAbstract('Background: a\nmethods:  b c\nand d\nConclusions: e', headings),
			['a', 'b c and d', '', 'e']);
		assert.deepEqual(splitAbstract('Written before there were headings.\nTwo lines.', headings),
			['Written before there were headings. Two lines.', '', '', '']);
		assert.equal(composeAbstract(headings, ['a', ' b\n c ', '', 'e']), 'Background: a\nMethods: b c\nConclusions: e');
		assert.deepEqual(splitAbstract('anything', []), []);
	});

	test('headings are not counted as words', () => {
		assert.equal(abstractWords(filled('case', 'one two'), headingsOf('case')), 6);
		assert.equal(abstractWords('one  two\n\nthree', []), 3);
		assert.equal(abstractWords('', []), 0);
	});

	test('the screens and the database refuse the same abstracts, in the same words', withSite(async (site) => {
		const sql = async (text, form, most) => (await site.db.query('select app.abstract_fault($1, $2, $3) as f',
			[text, form, most])).rows[0].f;
		for (const [form, headings] of ABSTRACT_FORMS) {
			const kept = (await site.db.query('select app.abstract_headings($1) as h', [form])).rows[0].h;
			assert.deepEqual(kept, headings, form);
		}
		const cases = [
			['', null, null], ['Anything at all.', null, null], [words(60), null, 50], [words(50), null, 50],
			['', 'imrad', null], ['Anything at all.', 'imrad', null], [filled('imrad'), 'imrad', null],
			[filled('imrad').toUpperCase(), 'imrad', null], [`\r\n  ${filled('imrad').replace(/\n/g, '\r\n\r\n  ')}  \n`, 'imrad', null],
			[filled('imrad').replace('Methods: Something was found.', 'Methods:'), 'imrad', null],
			[filled('imrad').replace('Methods:', 'Method:'), 'imrad', null],
			[`${filled('imrad')}\nOne line more.`, 'imrad', null],
			[filled('imrad').split('\n').reverse().join('\n'), 'imrad', null],
			[filled('imrad'), 'objective', null], [filled('objective'), 'objective', null], [filled('case'), 'case', null],
			[filled('imrad', words(20)), 'imrad', 79], [filled('imrad', words(20)), 'imrad', 80],
			[words(51), 'imrad', 50],
		];
		for (const [text, form, most] of cases) {
			const here = abstractFault(text, {abstract_form: form, abstract_words: most});
			assert.equal(await sql(text, form, most), here, JSON.stringify({text: text.slice(0, 80), form, most}));
		}
		assert.equal(abstractFault('anything', undefined), null);
		assert.match(abstractFault(words(51), {abstract_words: 50}), /has 51 words; this section allows at most|allows 50/);
	}));
});

describe('what a section asks', () => {
	test('only a manager sets it, and only sensible values', withSite(async (site) => {
		const section = await sectionNamed(site);
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'set_abstract_rules', section, 'imrad', 250));
		}
		await assert.rejects(site.call('manager', 'set_abstract_rules', section, 'sonnet', null), /not known/);
		for (const most of [0, 49, 1001, -1]) {
			await assert.rejects(site.call('manager', 'set_abstract_rules', section, null, most), /50 to 1000/);
		}
		await site.call('manager', 'set_abstract_rules', section, 'imrad', 250);
		const read = async () => (await site.run(null, 'select abstract_form, abstract_words from public.sections'))[0];
		assert.deepEqual(await read(), {abstract_form: 'imrad', abstract_words: 250});
		await site.call('manager', 'set_abstract_rules', section, '', null);
		assert.deepEqual(await read(), {abstract_form: null, abstract_words: null});
	}));

	test('a section that asks nothing takes any abstract', withSite(async (site) => {
		const paper = await draft(site, await sectionNamed(site), 'One line.');
		await site.send('author', paper);
	}));

	test('a draft is sent only when its abstract fits, and its authors may still change it', withSite(async (site) => {
		const section = await sectionNamed(site);
		await site.call('manager', 'set_abstract_rules', section, 'imrad', 50);
		const paper = await draft(site, section, 'One line.');
		await assert.rejects(site.send('author', paper), /under each heading: Background, Methods, Results, Conclusions/);
		for (const who of ['editor', 'manager', 'reviewer1', 'stranger', null]) {
			await denied(site.call(who, 'save_abstract', paper, filled('imrad')));
		}
		await site.call('author', 'save_abstract', paper, filled('imrad', words(20)));
		await assert.rejects(site.send('author', paper), /has 80 words; this section allows 50/);
		await site.call('author', 'save_abstract', paper, filled('imrad'));
		await site.send('author', paper);
		await denied(site.call('author', 'save_abstract', paper, 'Changed after sending.'));
	}));

	test('the title of a draft can be corrected by its authors, and only while a draft', withSite(async (site) => {
		const paper = await draft(site, await sectionNamed(site), 'One line.');
		for (const who of ['editor', 'manager', 'reviewer1', 'stranger', null]) {
			await denied(site.call(who, 'save_title', paper, 'Not theirs'));
		}
		await site.call('author', 'save_title', paper, 'A corrected title');
		await assert.rejects(site.call('author', 'save_title', paper, ''), /check/);
		await site.send('author', paper);
		await denied(site.call('author', 'save_title', paper, 'After sending'));
		assert.equal((await site.run('author', 'select title from public.submissions'))[0].title, 'A corrected title');
	}));

	test('a revision is asked again, and what was sent before is left as it was', withSite(async (site) => {
		const section = await sectionNamed(site);
		const paper = await draft(site, section, 'Sent before there were rules.');
		await site.send('author', paper);
		await site.call('manager', 'set_abstract_rules', section, 'case', null);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await site.addFile('author', paper, 'manuscript', 'a new manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript', 'a new copy');
		const revise = (abstract) => site.call('author', 'submit_revision', paper, 'A made-up study', abstract, 'Done.',
			'None.', '', '[]');
		await assert.rejects(revise('Still one line.'), /under each heading: Background, Case presentation, Conclusions/);
		const [first] = await site.run('author', 'select abstract from public.rounds where submission_id = $1', [paper]);
		assert.equal(first.abstract, 'Sent before there were rules.');
		await revise(filled('case'));
	}));
});
