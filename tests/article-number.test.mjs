// A journal that numbers its articles instead of paging them: the number goes wherever pages would
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite} from '../app/site.js';
import {doajXml} from '../app/deposit.js';

const ID = '00000000-0000-4000-8000-000000000001';
const journal = {id: 'j', slug: 'j', name: 'Journal', issn: '2049-3630', about: {publisher: 'A Society'}};
const article = {submission_id: ID, journal_id: 'j', title: 'A finding', abstract: 'It was found.', authors: ['Ada One'], author_details: [],
	published_at: new Date('2026-03-01'), volume: '1', issue: '1', elocation_id: 'e0042', licence: 'https://creativecommons.org/licenses/by/4.0',
	file_extension: 'pdf', file_path: 'p', keywords: [], doi: null};
const site = buildSite({journal, articles: [article], notices: [], files: new Map([[ID, new Uint8Array(1)]])}, 'https://example.org/');

test('the line to cite and the citation files carry the article number', () => {
	assert.match(String(site.get(`articles/${ID}/index.html`)), /1\(1\):e0042/);
	const files = [...site].filter(([name]) => name.startsWith(`articles/${ID}/`) && /\.(ris|bib|json)$/.test(name));
	assert.equal(files.length, 3, files.map(([name]) => name).join());
	for (const [name, words] of files) assert.match(String(words), /e0042/, name);
});

test('DOAJ is given the article number as the first page', () => {
	assert.match(doajXml({journal, articles: [article], notices: []}, 'https://example.org/').xml, /<startPage>e0042<\/startPage>/);
});
