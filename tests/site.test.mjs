// The public website: citation tags, escaping, addresses and the archive itself.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite, zip, missingForIndexing} from '../app/site.js';

const journal = {name: 'J <script>', issn: '1234-5678', contact_email: 'a@example.org', about: {fees: 'None & "free"'}};
const article = {submission_id: 'abc', title: 'A "quoted" <b>title</b>', abstract: 'Text', authors: ['A One', 'B Two'],
	author_details: [{name: 'A One', affiliation: 'Uni', orcid: null}, {name: 'B Two'}], volume: '2', issue: '1',
	first_page: '5', last_page: '9', doi: '10.5555/x', licence: 'CC BY 4.0', file_extension: 'pdf',
	published_at: new Date('2026-03-04T10:00:00Z'), competing_interests: 'None', funding: ''};
const build = (extra = {}) => buildSite({journal, articles: [article], notices: [],
	files: new Map([['abc', new TextEncoder().encode('%PDF-1.4')]]), ...extra}, 'https://j.example.org/');

test('article pages carry the tags Google Scholar reads, escaped', () => {
	const files = build();
	const html = files.get('articles/abc/index.html');
	for (const tag of ['citation_title" content="A &quot;quoted&quot; &lt;b&gt;title&lt;/b&gt;"',
		'citation_author" content="B Two"', 'citation_publication_date" content="2026/03/04"',
		'citation_journal_title', 'citation_issn" content="1234-5678"', 'citation_volume" content="2"',
		'citation_firstpage" content="5"', 'citation_lastpage" content="9"',
		'citation_pdf_url" content="https://j.example.org/articles/abc/article.pdf"']) {
		assert.ok(html.includes(tag), tag);
	}
	assert.ok(files.has('articles/abc/article.pdf'));
	for (const [name, content] of files) {
		if (name.endsWith('.html')) assert.doesNotMatch(content, /<script|<b>/, name);
	}
	assert.match(files.get('sitemap.xml'), /https:\/\/j\.example\.org\/articles\/abc\//);
	assert.match(files.get('index.html'), /href="articles\/abc\/index.html"/);
});

test('retraction shows, and bad addresses or missing files are refused', () => {
	const files = build({notices: [{submission_id: 'abc', kind: 'retraction', body: 'Withdrawn data.', published_at: new Date()}]});
	assert.match(files.get('articles/abc/index.html'), /<h1>Retracted: /);
	assert.throws(() => buildSite({journal, articles: [], notices: [], files: new Map()}, 'javascript:alert(1)'), /address/);
	assert.throws(() => build({files: new Map()}), /missing/);
});

test('an imported article without a file, and old addresses that lead to it', () => {
	const old = {...article, imported: true, licence: null, file_extension: null,
		old_addresses: ['index.php/jim/article/view/12', 'article/view/my-slug']};
	const files = buildSite({journal, articles: [old], notices: [], files: new Map()}, 'https://j.example.org/');
	const html = files.get('articles/abc/index.html');
	assert.doesNotMatch(html, /Download the article|citation_pdf_url|undefined|null/);
	assert.match(html, /Licence: not stated/);
	assert.match(html, /Imported from the journal/);
	for (const name of old.old_addresses) {
		assert.match(files.get(`${name}/index.html`), /url=https:\/\/j\.example\.org\/articles\/abc\/"/, name);
	}
	for (const bad of ['../x', 'about', 'article/view/..', 'a/b/article/view/1', '/article/view/1']) {
		assert.throws(() => buildSite({journal, notices: [], files: new Map(),
			articles: [{...old, old_addresses: [bad]}]}, 'https://j.example.org/'), /old article address/, bad);
	}
});

test('missing statements are listed', () => {
	assert.ok(missingForIndexing(journal).includes('Publisher name and address'));
	assert.ok(!missingForIndexing(journal).some((m) => m.startsWith('Author charges')));
});

test('the archive has one entry per file with correct sizes', () => {
	const bytes = zip(new Map([['a.txt', 'hello'], ['d/b.bin', new Uint8Array([1, 2, 3])]]));
	const view = new DataView(bytes.buffer);
	assert.equal(view.getUint32(0, true), 0x04034b50);
	assert.equal(view.getUint16(bytes.length - 12, true), 2);
	// CRC-32 of "hello"
	assert.equal(view.getUint32(14, true), 0x3610a686);
});
