// Found by an independent audit of 25 real articles against PubMed Central's published rules:
// things the NLM tools do not catch but a reviewer or the Article Previewer would.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jatsArticle} from '../app/xml/jats.js';
import {pmcCheck} from '../app/xml/check.js';
import {keywordsOf} from '../app/xml/common.js';
import {buildSite} from '../app/site.js';

const journal = {id: 'j', slug: 'j', name: 'J', issn: '2049-3630', about: {publisher: 'A Society, Town, Country', licence: 'CC BY 4.0'}};
const record = (extra = {}) => ({submission_id: '00000000-0000-4000-8000-000000000001', journal_id: 'j', title: 'T', abstract: 'Background: x.\nResults: y.',
	authors: ['A B'], author_details: [{name: 'A B', given_names: 'A', family_name: 'B', affiliation: 'Inst, London, United Kingdom'}],
	published_at: new Date('2026-01-01'), volume: '1', issue: '1', first_page: '', last_page: '', elocation_id: 'e0001', licence: 'CC BY 4.0',
	file_extension: 'pdf', file_path: 'p', doi: '10.5555/t.1', language: 'en', competing_interests: 'None.', funding: 'None.',
	received_on: new Date('2025-10-01'), accepted_on: new Date('2025-12-01'), keywords: ['a', 'b'], ...extra});
const text = (references, content, blocks = []) => ({version: 1, acknowledgements: null, references,
	sections: [{id: 's1', title: 'Introduction', level: 1, blocks: [{type: 'paragraph', content}, ...blocks]}]});
const ref = (id, t) => ({id, text: t, doi: null, pmid: null});
const messages = (article) => pmcCheck(jatsArticle({journal, article}).xml, {pdf: true}).map((p) => p.message);

test('a fragment of a reference, uncited references and run-together keywords are reported', () => {
	const out = messages(record({keywords: ['one two three four five six seven eight'],
		full_text: text([ref('r1', ':'), ref('r2', 'A real reference with enough words in it. 2020.')], [{text: 'No citations here.'}])}));
	assert.ok(out.some((m) => /too short to be a citation/.test(m)), 'short reference');
	assert.ok(out.some((m) => /more than six words/.test(m)), 'long keyword');
	assert.ok(out.some((m) => /references are not cited|No reference is cited/.test(m)), 'uncited');
});

test('a cited reference list and ordinary keywords raise none of them', () => {
	const out = messages(record({full_text: text([ref('r1', 'A real reference with enough words in it. 2020.')], [{text: 'Shown '}, {cite: ['r1']}])}));
	assert.ok(!out.some((m) => /too short|more than six words|not cited|No reference is cited/.test(m)), out.join(' | '));
});

test('a description that only repeats the caption is reported, a real one is not', () => {
	const figure = (alt) => ({type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'Mean glucose by group'}], alt, file: null, width: null, height: null});
	const same = messages(record({full_text: text([], [{text: 'x'}], [figure('Mean glucose by group')])}));
	const better = messages(record({full_text: text([], [{text: 'x'}], [figure('A bar chart with two bars, the second lower')])}));
	assert.ok(same.some((m) => /only repeats the caption/.test(m)));
	assert.ok(!better.some((m) => /only repeats the caption/.test(m)));
});

test('a keyword list written on one line is several keywords', () => {
	assert.deepEqual(keywordsOf({keywords: ['HIV; PrEP ;  Africa', 'HIV']}), ['HIV', 'PrEP', 'Africa']);
});

test('Google Scholar tags carry the language, and an article number for the first page', () => {
	const files = buildSite({journal, articles: [record()], notices: [], files: new Map([['00000000-0000-4000-8000-000000000001', new Uint8Array(1)]])}, 'https://example.org/');
	const page = String(files.get('articles/00000000-0000-4000-8000-000000000001/index.html'));
	assert.match(page, /<meta name="citation_language" content="en">/);
	assert.match(page, /<meta name="citation_firstpage" content="e0001">/);
});
