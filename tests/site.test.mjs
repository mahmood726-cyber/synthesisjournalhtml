// The public website: citation tags, escaping, addresses and the archive itself.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite, zip, missingForIndexing} from '../app/site.js';
import {licenceAddress} from '../app/discover.js';
import {csv} from '../app/report.js';
import {readExport} from '../app/ojs-import.js';
import {tarball} from '../scripts/tar.mjs';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {sample, BASE, LONG_ARTICLE} from './looks-sample.mjs';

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
		// The only script block allowed is the data for search engines, which does not run
		if (name.endsWith('.html')) assert.doesNotMatch(content, /<script(?! type="application\/ld\+json">)|<b>/, name);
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

test('the news feed survives control characters typed into an abstract', () => {
	const odd = {...article, abstract: 'Page\u000Cbreak', authors: ['A\u0002 One']};
	const files = build({articles: [odd]});
	assert.match(files.get('feed.xml'), /Pagebreak/);
	for (const [name, content] of files) {
		if (typeof content === 'string') assert.doesNotMatch(content, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/, name);
	}
});

test('no spreadsheet cell can start a formula, however the file is split', () => {
	const out = csv([['x;=cmd|calc', 'y\n=1+1', 'a\t+2', 'z; @b', '\uFF1D1', 'plain; words', '=1']]);
	for (const piece of out.trimEnd().split(/[;,\t\n"]/)) {
		assert.doesNotMatch(piece.trimStart(), /^[=+\-@\uFF1D]/, piece);
	}
	assert.match(out, /plain; words/);
});

test('an export that declares a document type is refused, however late', () => {
	const late = `<?xml version="1.0"?>\n<!--${'x'.repeat(10000)}-->\n<!DOCTYPE a [<!ENTITY b "c">]><a/>`;
	assert.throws(() => readExport(late, class {}), /not an OJS export/);
});

test('the Linux package lets nobody but root change its files', async () => {
	const holder = await mkdtemp(path.join(tmpdir(), 'pj-tar-'));
	try {
		const deep = `top/${'folder-name-'.repeat(12)}`;
		await mkdir(path.join(holder, deep), {recursive: true});
		await writeFile(path.join(holder, 'top', 'node'), 'program');
		await writeFile(path.join(holder, deep, 'a.txt'), 'words');
		await tarball(path.join(holder, 'out.tar.gz'), holder, 'top', ['top/node']);
		const tool = process.platform === 'win32'
			? path.join(process.env.SystemRoot ?? 'C:\Windows', 'System32', 'tar.exe') : 'tar';
		const listed = execFileSync(tool, ['-tvzf', path.join(holder, 'out.tar.gz')], {encoding: 'utf8'});
		const lines = listed.trim().split(/\r?\n/);
		assert.equal(lines.length, 4, listed);
		for (const line of lines) {
			const mode = line.split(/\s+/)[0];
			assert.equal(mode, mode[0] === 'd' || line.endsWith('top/node') ? `${mode[0] === 'd' ? 'd' : '-'}rwxr-xr-x` : '-rw-r--r--', line);
		}
		const out = path.join(holder, 'out');
		await mkdir(out);
		execFileSync(tool, ['-xzf', path.join(holder, 'out.tar.gz'), '-C', out]);
		assert.equal(await readFile(path.join(out, deep, 'a.txt'), 'utf8'), 'words');
	} finally {
		await rm(holder, {recursive: true, force: true});
	}
});

test('full text appears on the article page, with its pictures beside it', () => {
	const full = {version: 1, acknowledgements: 'Thanks <all>.', references: [{id: 'r1', text: 'A <ref>.', doi: null, pmid: null}],
		sections: [{id: 's1', title: 'Methods <1>', level: 1, blocks: [
			{type: 'paragraph', content: [{text: 'We counted '}, {cite: ['r1']}, {ref: 'g001'}]},
			{type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'A curve'}], alt: 'A curve', file: 'g001.png', width: 10, height: 10}]}]};
	const withText = {...article, full_text: full, figure_places: {'g001.png': 'abc/figure'}};
	const files = build({articles: [withText], figures: new Map([['abc', new Map([['g001.png', new Uint8Array([1, 2, 3])]])]])});
	const html = files.get('articles/abc/index.html');
	assert.match(html, /Methods &lt;1&gt;/);
	assert.match(html, /Thanks &lt;all&gt;/);
	assert.match(html, /href="#ft-s1"/);
	assert.match(html, /<img[^>]+src="g001\.png"/);
	assert.doesNotMatch(html, /<script(?! type="application\/ld\+json">)|<all>|<ref>|Methods <1>/);
	assert.ok(files.has('articles/abc/g001.png'));
	assert.throws(() => build({articles: [withText]}), /picture/);
	// A text that is not sound is left out rather than half shown
	const broken = build({articles: [{...article, full_text: {version: 1, sections: 'x'}}]}).get('articles/abc/index.html');
	assert.doesNotMatch(broken, /href="#ft-/);
});

test('search engines, Scholar and reference tools find what they read', () => {
	const hostile = {...article, title: 'A </script><script>alert(1)</script> title', doi: '10.5555/x', licence: 'CC BY 4.0',
		author_details: [{name: 'Ada Author', family_name: 'Author', given_names: 'Ada', orcid: '0000-0002-1825-0097'}, {name: 'B {Two} 50%'}]};
	const files = build({articles: [hostile]});
	const html = files.get('articles/abc/index.html');
	for (const tag of ['citation_abstract_html_url" content="https://j.example.org/articles/abc/"', 'citation_online_date" content="2026/03/04"',
		'rel="cite-as" href="https://doi.org/10.5555/x"', 'rel="type" href="https://schema.org/ScholarlyArticle"',
		'rel="item" href="https://j.example.org/articles/abc/article.pdf" type="application/pdf"',
		'rel="author" href="https://orcid.org/0000-0002-1825-0097"', 'rel="license" href="https://spdx.org/licenses/CC-BY-4.0"',
		'property="og:title"']) assert.ok(html.includes(tag), tag);
	// One data block, which the hostile title cannot break out of
	assert.equal(html.match(/<script/g).length, 1);
	assert.equal(html.match(/<\/script>/g).length, 1);
	const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
	assert.equal(data['@type'], 'ScholarlyArticle');
	assert.equal(data.headline, hostile.title);
	assert.equal(data.author[0].familyName, 'Author');
	assert.equal(data.author[1].familyName, undefined);
	// The abstract comes before the history, so that it is on the first screen
	assert.ok(html.indexOf('class="abstract"') < html.indexOf('class="route"'));
	const bib = files.get('articles/abc/citation.bib');
	assert.ok(bib.includes('author = {Author, Ada and {B  Two  50\\%}}'), bib);
	const [csl] = JSON.parse(files.get('articles/abc/citation.json'));
	assert.deepEqual([csl.type, csl.author[0].family, csl.author[1].literal], ['article-journal', 'Author', 'B {Two} 50%']);
	assert.match(files.get('all.html'), /href="articles\/abc\/index.html"/);
	assert.match(files.get('index.html'), /href="all.html"/);
	assert.match(files.get('sitemap.xml'), /articles\/abc\/<\/loc><lastmod>2026-03-04<\/lastmod>/);
});

test('a licence gets a standard address only when its words name one', () => {
	assert.equal(licenceAddress('CC BY-NC-ND 4.0'), 'https://spdx.org/licenses/CC-BY-NC-ND-4.0');
	assert.equal(licenceAddress('Free to read'), '');
	assert.equal(licenceAddress(null), '');
});

test('a notice with its own DOI shows it where the DOI leads', () => {
	const files = build({notices: [{submission_id: 'abc', kind: 'correction', body: 'A name was misspelt.', doi: '10.5555/x.c1', published_at: new Date()}]});
	assert.match(files.get('articles/abc/index.html'), /href="https:\/\/doi\.org\/10\.5555\/x\.c1"/);
});

test('every labelled part of a structured abstract stands by itself, and signed-in ways follow the look', () => {
	const data = sample();
	data.articles[0] = {...data.articles[0], abstract: ['Background: One.', 'Case presentation: Two.', 'Conclusions: Three.'].join(String.fromCharCode(10))};
	const out = buildSite({...data, app: '../'}, BASE);
	const page = out.get(LONG_ARTICLE);
	for (const label of ['Background:', 'Case presentation:', 'Conclusions:']) {
		assert.ok(page.includes(`<strong>${label}</strong>`), label);
	}
	assert.doesNotMatch(out.get('index.html'), /Case presentation: Two/);
	// Whatever the look, a visitor finds the way to sign in
	for (const look of ['', 'weekly', 'blocks', 'summary', 'magazine']) {
		const front = buildSite({...sample({look}), app: '../'}, BASE).get('index.html');
		assert.ok(front.includes('href="../#/sign-in"'), look || 'own design');
		assert.ok(!buildSite(sample({look}), BASE).get('index.html').includes('#/sign-in'), look || 'own design');
	}
});
