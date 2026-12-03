// Author-written plain-language summary: stated with the other statements, kept
// with the draft, hidden from reviewers, copied to the article at publication,
// given to imported articles, and carried by the website, the JATS file and the
// e-book.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, decide, publishPaper, denied, statements, people, tomorrow, JOURNAL} from './harness.mjs';
import {jatsArticle} from '../app/xml/jats.js';
import {readXml, pmcCheck} from '../app/xml/check.js';
import {statementsSummary, summaryProblem, summaryParagraphs} from '../app/statements.js';
import {buildSite} from '../app/site.js';
import {siteLabels} from '../app/site-labels.js';
import {epubFiles} from '../app/epub.js';
import {parityProblems} from '../app/xml/parity.js';
import {articleBody} from '../app/fulltext/html.js';

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const SUMMARY = 'This study asked whether walking helps people feel better.\n\nThe authors found that people who walked daily felt\nbetter after 8 weeks (a 10% change).\n\nThis means a short daily walk may help, but it is not a cure.';
const emails = (site) => [site.email('author'), 'sam@example.org'];
const state = (site, who, paper, body) => site.call(who, 'declare_statements', paper, JSON.stringify(body));
const complete = (site, changes = {}) => statements(emails(site), {contributions: {[site.email('author')]: ['software'],
	'sam@example.org': ['supervision']}, ...changes});

async function draft(site) {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'A made-up trial', 'Abstract', 'Ada Author',
		JSON.stringify([{name: 'Sam Second', email: 'sam@example.org'}]));
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	await site.call('author', 'describe_submission', paper, JSON.stringify([
		{email: site.email('author'), given_names: 'Ada', family_name: 'Author'},
		{email: 'sam@example.org', given_names: 'Sam', family_name: 'Second'}]), 'None.', '');
	return paper;
}
const publishedWith = async (site, changes) => {
	const paper = await draft(site);
	await state(site, 'author', paper, complete(site, changes));
	await site.call('author', 'submit_submission', paper);
	await decide(site, 'editor', paper, 'accept', 'Yes.');
	await publishPaper(site, 'editor', paper, {volume: '1', issue: '1', doi: '10.5555/pls.1'});
	return (await site.run(null, 'select * from public.articles where submission_id = $1', [paper]))[0];
};

describe('writing the summary', () => {
	test('a summary is saved with the draft, and it is optional', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {plain_language_summary: SUMMARY}));
		let [row] = await site.run('author', 'select body from public.declarations where submission_id = $1', [paper]);
		assert.equal(row.body.plain_language_summary, SUMMARY);
		await state(site, 'author', paper, complete(site));
		await state(site, 'author', paper, complete(site, {plain_language_summary: ''}));
		await state(site, 'author', paper, complete(site, {plain_language_summary: '  \n\n '}));
		await state(site, 'author', paper, complete(site, {plain_language_summary: null}));
		[row] = await site.run('author', 'select body from public.declarations where submission_id = $1', [paper]);
		assert.equal(row.body.plain_language_summary, null);
	}));

	test('too long, too many paragraphs, markup, hidden characters or the wrong type are refused', withSite(async (site) => {
		const paper = await draft(site);
		const refused = (plain_language_summary) => assert.rejects(
			state(site, 'author', paper, complete(site, {plain_language_summary})), /plain-language summary/,
			JSON.stringify(plain_language_summary).slice(0, 50));
		await refused('x'.repeat(2001));
		await refused(Array.from({length: 7}, (_, i) => `Paragraph ${i}.`).join('\n\n'));
		await refused('A <b>bold</b> claim.');
		await refused('A <script>x</script>');
		await refused('hidden‮order');
		await refused('line break');
		await refused('bell\u0007');
		await refused(['a']);
		await refused({a: 1});
		await refused(5);
		// The limits themselves, and a comparison that is not a tag
		await state(site, 'author', paper, complete(site, {plain_language_summary: 'x'.repeat(2000)}));
		await state(site, 'author', paper, complete(site, {plain_language_summary:
			Array.from({length: 6}, (_, i) => `Paragraph ${i} with p<0.05 and n>20.`).join('\n\n')}));
	}));

	test('the screens use the same limits', () => {
		assert.equal(summaryProblem(''), null);
		assert.equal(summaryProblem(SUMMARY), null);
		assert.match(summaryProblem('x'.repeat(2001)), /2000 characters/);
		assert.match(summaryProblem(Array.from({length: 7}, () => 'p').join('\n\n')), /at most 6 paragraphs/);
		assert.match(summaryProblem('<i>x</i>'), /markup/);
		assert.equal(summaryProblem('p<0.05'), null);
		assert.deepEqual(summaryParagraphs('a\r\n\r\n\r\nb\nc\n\n'), ['a', 'b\nc']);
	});

	test('the database refuses a bad article record too', withSite(async (site) => {
		const article = await publishedWith(site, {});
		assert.equal(article.plain_language_summary, null);
		for (const bad of ['x'.repeat(2001), '<i>x</i>', ' ', Array.from({length: 7}, () => 'p').join('\n\n')]) {
			await assert.rejects(site.db.query('update public.articles set plain_language_summary = $1', [bad]), /check|violat/i);
		}
	}));

	test('only the authors write it', withSite(async (site) => {
		const paper = await draft(site);
		await denied(state(site, 'stranger', paper, complete(site, {plain_language_summary: SUMMARY})));
		await denied(state(site, 'editor', paper, complete(site, {plain_language_summary: SUMMARY})));
		await denied(state(site, 'reviewer1', paper, complete(site, {plain_language_summary: SUMMARY})));
		await state(site, 'author', paper, complete(site, {plain_language_summary: SUMMARY}));
		await site.call('author', 'submit_submission', paper);
		await denied(state(site, 'author', paper, complete(site, {plain_language_summary: 'Changed after sending.'})));
	}));
});

describe('who can read it before publication', () => {
	test('authors and editors can; reviewers and strangers cannot', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {plain_language_summary: 'SECRET-PLS this is about rivers.'}));
		const seen = async (who) => JSON.stringify(await site.run(who, 'select * from public.declarations'));
		assert.match(await seen('author'), /SECRET-PLS/);
		await site.call('author', 'submit_submission', paper);
		assert.match(await seen('editor'), /SECRET-PLS/);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.equal(await seen('reviewer1'), '[]');
		assert.equal(await seen('stranger'), '[]');
		for (const table of ['submissions', 'submission_authors', 'files', 'messages', 'statements']) {
			assert.doesNotMatch(JSON.stringify(await site.run('reviewer1', `select * from public.${table}`)), /SECRET-PLS/, table);
		}
	}));
});

describe('at publication', () => {
	test('it is copied to the article, with the paragraphs tidied', withSite(async (site) => {
		const article = await publishedWith(site, {plain_language_summary: `  First paragraph.\r\n\r\n\r\n  Second\nparagraph.  \n\n`});
		assert.equal(article.plain_language_summary, 'First paragraph.\n\nSecond\nparagraph.');
	}));

	test('an article whose authors wrote none has none', withSite(async (site) => {
		assert.equal((await publishedWith(site, {})).plain_language_summary, null);
		const empty = await freshSite();
		try {
			const article = await publishedWith(empty, {plain_language_summary: '   '});
			assert.equal(article.plain_language_summary, null);
		} finally {
			await empty.close();
		}
	}));

	test('the summary sent with a revision is the one published', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {plain_language_summary: 'Old summary.'}));
		await site.call('author', 'submit_submission', paper);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await state(site, 'author', paper, complete(site, {plain_language_summary: 'New summary.'}));
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done');
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await publishPaper(site, 'editor', paper, {doi: '10.5555/pls.2'});
		const [article] = await site.run(null, 'select * from public.articles where submission_id = $1', [paper]);
		assert.equal(article.plain_language_summary, 'New summary.');
	}));

	test('a proof and a preprint request hold it, and a technical correction cannot change it', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {plain_language_summary: SUMMARY}));
		await site.call('author', 'submit_submission', paper);
		const [{made}] = (await site.db.query('select to_jsonb(app.preview_article($1)) as made', [paper])).rows;
		assert.equal(made.plain_language_summary, SUMMARY);
		const [{content}] = (await site.db.query('select app.preprint_content($1) as content', [paper])).rows;
		assert.equal(content.plain_language_summary, SUMMARY);
		const second = await freshSite();
		try {
			const article = await publishedWith(second, {plain_language_summary: SUMMARY});
			await assert.rejects(second.call('editor', 'correct_published', article.submission_id, 'Fix a typo',
				JSON.stringify({plain_language_summary: 'Changed.'})), /cannot change plain_language_summary/);
		} finally {
			await second.close();
		}
	}));

	test('the authors read it among the statements they sent', () => {
		const rows = statementsSummary(statements(['a@example.org'], {plain_language_summary: SUMMARY}), []);
		assert.equal(rows.find((r) => r.title === 'Plain-language summary').text, SUMMARY.replace('felt\nbetter', 'felt\nbetter'));
		assert.equal(statementsSummary(statements(['a@example.org']), []).find((r) => r.title === 'Plain-language summary').text, 'None');
	});
});

const details = () => ({title: 'An old article', abstract: 'Text', published: '2021-03-04', volume: '2', issue: '1',
	first_page: '', doi: '10.5555/old.1', licence: 'CC BY 4.0', old_addresses: [],
	authors: [{name: 'Old Author', email: 'old@example.org', affiliation: 'A University, United Kingdom'}]});
const fullText = () => ({version: 1, references: [], acknowledgements: null, sections: [{id: 's1', title: 'Introduction', level: 1,
	blocks: [{type: 'paragraph', content: [{text: 'Words'}]}]}]});

describe('imported articles', () => {
	async function bring(site, id) {
		await site.upload('manager', await site.call('manager', 'import_prepare', JOURNAL, id, 'pdf'), `file ${id}`);
		return site.call('manager', 'import_article', JOURNAL, id, JSON.stringify(details()));
	}

	test('can be given a summary with their text, and refuse a bad one', withSite(async (site) => {
		const id = await bring(site, '41');
		for (const bad of ['x'.repeat(2001), '<b>x</b>', 7]) {
			await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: fullText(),
				plain_language_summary: bad})), /plain-language summary/);
		}
		await denied(site.call('editor', 'add_imported_text', id, JSON.stringify({full_text: fullText(), plain_language_summary: SUMMARY})));
		await site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: fullText(), plain_language_summary: ` ${SUMMARY} `}));
		const [article] = await site.run(null, 'select plain_language_summary from public.articles where submission_id = $1', [id]);
		assert.equal(article.plain_language_summary, SUMMARY);
	}));

	test('have none unless given', withSite(async (site) => {
		const id = await bring(site, '42');
		const [article] = await site.run(null, 'select plain_language_summary from public.articles where submission_id = $1', [id]);
		assert.equal(article.plain_language_summary, null);
	}));
});

const record = (more = {}) => ({submission_id: '00000000-0000-4000-8000-000000000043', journal_id: 'j',
	title: 'A sample article', abstract: 'Objective: To test x in y. We did more.\nResults: x fell by 10%. Other things.\nConclusions: x works. Caveats follow.',
	authors: ['Ada B'], author_details: [{name: 'Ada B', given_names: 'Ada', family_name: 'B', affiliation: 'Simulated Institute, London, United Kingdom'}],
	published_at: new Date('2026-03-01'), volume: '1', issue: '1', elocation_id: 'e0001', licence: 'CC BY 4.0', file_extension: 'pdf',
	file_path: 'p', doi: '10.5555/t.1', language: 'en', competing_interests: 'None declared.', funding: 'No funding.',
	keywords: ['one'], key_points: ['A key point.'], plain_language_summary: SUMMARY, funders: [], section: 'Original research', ...more});
const journal = {id: 'j', slug: 'medicine-test', name: 'Test Journal', issn: '2999-0017', review_model: 'double_anonymous', about: {}};

describe('in the JATS file', () => {
	const xmlOf = (article) => jatsArticle({journal, article});

	test('is an abstract of its own after the key points, with a paragraph for each paragraph', () => {
		const {xml: written} = xmlOf(record());
		const xml = written.replace(/>\s+</g, '><');
		assert.match(xml, /<abstract abstract-type="plain-language-summary"><title>Plain-language Summary<\/title>(<p>[^<]+<\/p>){3}<\/abstract>/);
		assert.deepEqual([...xml.matchAll(/<abstract\b[^>]*>/g)].map((m) => m[0]),
			['<abstract>', '<abstract abstract-type="key-points">', '<abstract abstract-type="plain-language-summary">']);
		assert.ok(readXml(written));
		assert.ok(xml.includes('<p>This study asked whether walking helps people feel better.</p>'));
	});

	test('is written out as text, and left out when there is none', () => {
		const {xml} = xmlOf(record({plain_language_summary: 'A & B < C.'}));
		assert.ok(xml.includes('<p>A &amp; B &lt; C.</p>'));
		assert.doesNotMatch(xmlOf(record({plain_language_summary: null})).xml, /plain-language-summary/);
		assert.deepEqual(pmcCheck(readXml(xmlOf(record()).xml), {}).filter((p) => /abstract|summary/i.test(p)), []);
	});

	test('the parity check compares it with the record', () => {
		const article = record({full_text: {version: 1, references: [], acknowledgements: null, sections: [{id: 's1', title: 'Introduction',
			level: 1, blocks: [{type: 'paragraph', content: [{text: 'Words'}]}]}]}});
		const {xml} = jatsArticle({journal, article});
		const html = articleBody(article.full_text);
		const mine = (p) => /plain-language summary/.test(p);
		assert.deepEqual(parityProblems({xml, html, article, readXml}).filter(mine), []);
		assert.equal(parityProblems({xml, html, article: {...article, plain_language_summary: 'Another text.'}, readXml}).filter(mine).length, 1);
	});
});

describe('on the website and in the e-book', () => {
	const site = (article) => buildSite({journal: {...journal, about: {}}, articles: [article], notices: [],
		files: new Map([[article.submission_id, new Uint8Array(1)]])}, 'https://example.org/');
	const page = (article) => String(site(article).get(`articles/${article.submission_id}/index.html`));

	test('it stands under the abstract, in its paragraphs, with a place in the contents', () => {
		const html = page(record());
		assert.match(html, /<section class="summary"><h2 id="plain-language-summary">Plain-language summary<\/h2>\s*(<p[^>]*class="text">[^<]+<\/p>\s*){3}<\/section>/);
		assert.ok(html.indexOf('class="abstract"') < html.indexOf('id="plain-language-summary"'));
		assert.match(html, /<li><a href="#plain-language-summary">Plain-language summary<\/a><\/li>/);
		assert.equal(page(record({plain_language_summary: null})).includes('plain-language-summary'), false);
	});

	test('it is escaped, and the heading is worded in every language', () => {
		assert.match(page(record({plain_language_summary: 'x <img src=1 onerror=alert(1)> & "y"'})),
			/x &lt;img src=1 onerror=alert\(1\)&gt; &amp; &quot;y&quot;/);
		for (const code of ['fr', 'pt', 'ar']) {
			assert.notEqual(siteLabels(code).t('plainLanguageSummary'), siteLabels('en').t('plainLanguageSummary'), code);
		}
	});

	test('the e-book shows it and lists it in its contents', () => {
		const text = {version: 1, references: [], acknowledgements: null, sections: [{id: 's1', title: 'Introduction', level: 1,
			blocks: [{type: 'paragraph', content: [{text: 'Words'}]}]}]};
		const files = epubFiles({journal, article: record({full_text: text})});
		const book = String([...files].find(([name]) => /article\.xhtml$/.test(name))[1]);
		assert.match(book, /<h2 id="plain-language-summary">Plain-language summary<\/h2>\s*(<p class="text" dir="auto">[^<]+<\/p>\s*){3}/);
		assert.match([...files.values()].filter((c) => typeof c === 'string').join('\n'), /href="article\.xhtml#plain-language-summary"/);
	});
});
