// Author-written key points: stated with the other statements, kept with the
// draft, hidden from reviewers, copied to the article at publication, and given to
// imported articles. How they are written into JATS and shown on the website is
// at the end.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, decide, publishPaper, denied, statements, people, tomorrow, JOURNAL} from './harness.mjs';
import {jatsArticle} from '../app/xml/jats.js';
import {readXml, pmcCheck} from '../app/xml/check.js';
import {statementsSummary} from '../app/statements.js';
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

const POINTS = ['Rivers fell by 10% in a year.', 'The effect held in every region.', 'Costs were not changed.'];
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
	await publishPaper(site, 'editor', paper, {volume: '1', issue: '1', doi: '10.5555/kp.1'});
	return (await site.run(null, 'select * from public.articles where submission_id = $1', [paper]))[0];
};

describe('writing key points', () => {
	test('one to five points are saved with the draft, and nothing changes without them', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {key_points: POINTS}));
		let [row] = await site.run('author', 'select body from public.declarations where submission_id = $1', [paper]);
		assert.deepEqual(row.body.key_points, POINTS);
		await state(site, 'author', paper, complete(site, {key_points: ['One only.']}));
		await state(site, 'author', paper, complete(site, {key_points: ['1', '2', '3', '4', '5']}));
		// Optional: left out, or an empty list
		await state(site, 'author', paper, complete(site));
		await state(site, 'author', paper, complete(site, {key_points: []}));
		[row] = await site.run('author', 'select body from public.declarations where submission_id = $1', [paper]);
		assert.deepEqual(row.body.key_points, []);
	}));

	test('too many, too long, empty, several lines, markup or hidden characters are refused', withSite(async (site) => {
		const paper = await draft(site);
		const refused = async (key_points) => assert.rejects(state(site, 'author', paper, complete(site, {key_points})),
			/key points/, JSON.stringify(key_points).slice(0, 60));
		await refused(['1', '2', '3', '4', '5', '6']);
		await refused(['x'.repeat(201)]);
		await refused(['']);
		await refused(['   ']);
		await refused(['one\ntwo']);
		await refused(['one\rtwo']);
		await refused(['<b>bold</b>']);
		await refused(['a <script>x</script>']);
		await refused(['hidden‮order']);
		await refused(['line break']);
		await refused('one point as text');
		await refused({a: 1});
		await refused([7]);
		await refused([null]);
		// Exactly 200 characters, and a comparison sign that is not a tag, are fine
		await state(site, 'author', paper, complete(site, {key_points: ['x'.repeat(200), 'The rate was p<0.05 and n>20.', 'Ça va très bien: 日本語']}));
		assert.equal((await site.run('author', 'select 1 from public.declarations where submission_id = $1', [paper])).length, 1);
	}));

	test('the database refuses a bad article record too', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site));
		await site.call('author', 'submit_submission', paper);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await publishPaper(site, 'editor', paper, {doi: '10.5555/kp.9'});
		for (const bad of [`{${Array.from({length: 6}, (_, i) => `"p${i}"`).join(',')}}`, '{"a\nb"}', '{"<i>x</i>"}', `{"${'y'.repeat(201)}"}`, '{" "}', '{NULL}']) {
			await assert.rejects(site.db.query('update public.articles set key_points = $1', [bad]), /check|violat/i, bad);
		}
	}));

	test('only the authors write them, and only for a draft or a revision', withSite(async (site) => {
		const paper = await draft(site);
		await denied(state(site, 'stranger', paper, complete(site, {key_points: POINTS})));
		await denied(state(site, 'editor', paper, complete(site, {key_points: POINTS})));
		await denied(state(site, 'reviewer1', paper, complete(site, {key_points: POINTS})));
		await state(site, 'author', paper, complete(site, {key_points: POINTS}));
		await site.call('author', 'submit_submission', paper);
		// A version that has been sent can no longer be changed
		await denied(state(site, 'author', paper, complete(site, {key_points: ['Changed after sending.']})));
	}));
});

describe('who can read them before publication', () => {
	test('the authors and the editors can, reviewers and strangers cannot', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {key_points: POINTS.map((p) => `SECRET-KP ${p}`)}));
		const seen = async (who) => JSON.stringify(await site.run(who, 'select * from public.declarations'));
		assert.match(await seen('author'), /SECRET-KP/);
		await site.call('author', 'submit_submission', paper);
		assert.match(await seen('editor'), /SECRET-KP/);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.equal(await seen('reviewer1'), '[]');
		assert.equal(await seen('stranger'), '[]');
		assert.deepEqual(await site.run('reviewer1', 'select 1 from public.articles'), []);
		// Nothing a reviewer may read holds them: the manuscript record, the files, the messages
		for (const table of ['submissions', 'submission_authors', 'files', 'messages', 'statements']) {
			const rows = JSON.stringify(await site.run('reviewer1', `select * from public.${table}`));
			assert.doesNotMatch(rows, /SECRET-KP/, table);
		}
	}));
});

describe('at publication', () => {
	test('they are copied to the article, trimmed and in order', withSite(async (site) => {
		const article = await publishedWith(site, {key_points: ['  First point.  ', ...POINTS.slice(1)]});
		assert.deepEqual(article.key_points, ['First point.', ...POINTS.slice(1)]);
	}));

	test('an article whose authors wrote none has an empty list', withSite(async (site) => {
		assert.deepEqual((await publishedWith(site, {})).key_points, []);
	}));

	test('the points sent with the revision are the ones published', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {key_points: ['Old point.']}));
		await site.call('author', 'submit_submission', paper);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await state(site, 'author', paper, complete(site, {key_points: ['New point.', 'Another new point.']}));
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done');
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await publishPaper(site, 'editor', paper, {doi: '10.5555/kp.2'});
		const [article] = await site.run(null, 'select * from public.articles where submission_id = $1', [paper]);
		assert.deepEqual(article.key_points, ['New point.', 'Another new point.']);
	}));

	test('a proof shows what publication would record, and a preprint request holds them', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, complete(site, {key_points: POINTS}));
		await site.call('author', 'submit_submission', paper);
		const [{made}] = (await site.db.query('select to_jsonb(app.preview_article($1)) as made', [paper])).rows;
		assert.deepEqual(made.key_points, POINTS);
		const [{content}] = (await site.db.query('select app.preprint_content($1) as content', [paper])).rows;
		assert.deepEqual(content.key_points, POINTS);
	}));

	test('a technical correction cannot change them', withSite(async (site) => {
		const article = await publishedWith(site, {key_points: POINTS});
		await assert.rejects(site.call('editor', 'correct_published', article.submission_id, 'Fix a typo',
			JSON.stringify({key_points: ['Changed.']})), /cannot change key_points/);
	}));

	test('the authors see them in the summary of what they stated', withSite(async (site) => {
		const body = complete(site, {key_points: POINTS});
		const rows = statementsSummary(body, [{full_name: 'Ada Author', email: site.email('author')}]);
		assert.deepEqual(rows.find((r) => r.title === 'Key points'), {title: 'Key points', text: POINTS.join(' ')});
		assert.equal(statementsSummary(complete(site), []).find((r) => r.title === 'Key points').text, 'None');
	}));
});

const details = (more = {}) => ({title: 'An old article', abstract: 'Text', published: '2021-03-04', volume: '2', issue: '1',
	first_page: '', doi: '10.5555/old.1', licence: 'CC BY 4.0', old_addresses: [],
	authors: [{name: 'Old Author', email: 'old@example.org', affiliation: 'A University, United Kingdom'}], ...more});
const fullText = () => ({version: 1, references: [], acknowledgements: null, sections: [{id: 's1', title: 'Introduction', level: 1,
	blocks: [{type: 'paragraph', content: [{text: 'Words'}]}]}]});

describe('imported articles', () => {
	async function bring(site, id) {
		await site.upload('manager', await site.call('manager', 'import_prepare', JOURNAL, id, 'pdf'), `file ${id}`);
		return site.call('manager', 'import_article', JOURNAL, id, JSON.stringify(details()));
	}

	test('can be given key points with their text, and refuse bad ones', withSite(async (site) => {
		const id = await bring(site, '31');
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: fullText(),
			key_points: ['1', '2', '3', '4', '5', '6']})), /key points/);
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: fullText(),
			key_points: ['<b>x</b>']})), /key points/);
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: fullText(),
			key_points: 'text'})), /key points/);
		await denied(site.call('editor', 'add_imported_text', id, JSON.stringify({full_text: fullText(), key_points: POINTS})));
		await site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: fullText(), key_points: [` ${POINTS[0]} `, POINTS[1]]}));
		const [article] = await site.run(null, 'select key_points from public.articles where submission_id = $1', [id]);
		assert.deepEqual(article.key_points, POINTS.slice(0, 2));
	}));

	test('have none unless given', withSite(async (site) => {
		const id = await bring(site, '32');
		const [article] = await site.run(null, 'select key_points from public.articles where submission_id = $1', [id]);
		assert.deepEqual(article.key_points, []);
	}));
});

// The record the writers below are given, as the site reads it
const record = (more = {}) => ({submission_id: '00000000-0000-4000-8000-000000000042', journal_id: 'j',
	title: 'A sample article', abstract: 'Objective: To test x in y. We did more.\nResults: x fell by 10%. Other things.\nConclusions: x works. Caveats follow.',
	authors: ['Ada B'], author_details: [{name: 'Ada B', given_names: 'Ada', family_name: 'B', affiliation: 'Simulated Institute, London, United Kingdom'}],
	published_at: new Date('2026-03-01'), volume: '1', issue: '1', elocation_id: 'e0001', licence: 'CC BY 4.0', file_extension: 'pdf',
	file_path: 'p', doi: '10.5555/t.1', language: 'en', competing_interests: 'None declared.', funding: 'No funding.',
	keywords: ['one'], key_points: POINTS, funders: [], section: 'Original research', ...more});
const journal = {id: 'j', slug: 'medicine-test', name: 'Test Journal', issn: '2999-0017', review_model: 'double_anonymous', about: {}};

describe('in the JATS file', () => {
	const xmlOf = (article) => jatsArticle({journal, article});

	test('are a bullet list, in a paragraph, in an abstract of their own, after the abstract', () => {
		const {xml: written} = xmlOf(record());
		const xml = written.replace(/>\s+</g, '><');
		assert.match(xml, /<abstract abstract-type="key-points"><title>Key Points<\/title><p><list list-type="bullet">(<list-item><p>[^<]+<\/p><\/list-item>){3}<\/list><\/p><\/abstract>/);
		assert.ok(xml.indexOf('<abstract>') < xml.indexOf('abstract-type="key-points"'));
		const root = readXml(xml);
		assert.ok(root, 'well-formed');
		const abstracts = [...xml.matchAll(/<abstract\b[^>]*>/g)].map((m) => m[0]);
		assert.deepEqual(abstracts, ['<abstract>', '<abstract abstract-type="key-points">']);
		for (const point of POINTS) assert.ok(xml.includes(`<p>${point}</p>`), point);
	});

	test('are written out as text, never as markup', () => {
		const {xml} = xmlOf(record({key_points: ['A & B < C and "D"']}));
		assert.ok(xml.includes('<p>A &amp; B &lt; C and "D"</p>') || xml.includes('<p>A &amp; B &lt; C and &quot;D&quot;</p>'));
		assert.ok(readXml(xml));
	});

	test('an article without them has no such abstract, and the PMC check does not complain of these', () => {
		const {xml} = xmlOf(record({key_points: []}));
		assert.doesNotMatch(xml, /key-points/);
		const {xml: withPoints, problems} = xmlOf(record());
		assert.deepEqual(pmcCheck(readXml(withPoints), {}).filter((p) => /abstract|key/i.test(p)), [], String(problems));
	});
});

describe('on the website', () => {
	const files = (article) => buildSite({journal: {...journal, about: {}}, articles: [article], notices: [], files: new Map([[article.submission_id, new Uint8Array(1)]])}, 'https://example.org/');
	const page = (article) => String(files(article).get(`articles/${article.submission_id}/index.html`));

	test('key points replace the digest, in the authors’ words, with no note about the abstract', () => {
		const html = page(record());
		assert.match(html, /<aside class="glance keypoints" aria-labelledby="glance"><h2 id="glance">Key points<\/h2><ul>(<li[^>]*>[^<]+<\/li>){3}<\/ul><\/aside>/);
		for (const point of POINTS) assert.ok(html.includes(`${point}</li>`), point);
		assert.doesNotMatch(html, /first sentences/);
		assert.doesNotMatch(html, /<dt>Objective<\/dt>/);
		assert.doesNotMatch(html, /At a glance/);
	});

	test('without key points the digest panel is as before', () => {
		const html = page(record({key_points: []}));
		assert.match(html, /<aside class="glance" aria-labelledby="glance"><h2 id="glance">At a glance<\/h2><dl>/);
		assert.match(html, /<dt>Objective<\/dt><dd[^>]*>To test x in y\.<\/dd>/);
		assert.doesNotMatch(html, /first sentences/);
		assert.doesNotMatch(html, /keypoints/);
		// A record from before the column existed
		const old = record();
		delete old.key_points;
		assert.match(page(old), /At a glance/);
	});

	test('they are escaped', () => {
		const html = page(record({key_points: ['x <img src=1 onerror=alert(1)> & "y"']}));
		assert.doesNotMatch(html, /<img src=1/);
		assert.match(html, /x &lt;img src=1 onerror=alert\(1\)&gt; &amp; &quot;y&quot;/);
	});

	test('the heading is worded in every language', () => {
		for (const code of ['en', 'fr', 'pt', 'ar']) {
			assert.ok(siteLabels(code).t('keyPoints'), code);
		}
		for (const code of ['fr', 'pt', 'ar']) assert.notEqual(siteLabels(code).t('keyPoints'), siteLabels('en').t('keyPoints'), code);
	});
});

describe('in the book and the parity check', () => {
	const text = {version: 1, references: [], acknowledgements: null, sections: [{id: 's1', title: 'Introduction', level: 1,
		blocks: [{type: 'paragraph', content: [{text: 'Words'}]}]}]};

	test('the e-book shows them after the abstract, listed in its contents', () => {
		const files = epubFiles({journal, article: record({full_text: text})});
		const page = String([...files].find(([name]) => /article\.xhtml$/.test(name))[1]);
		assert.match(page, /<h2 id="key-points">Key points<\/h2>\s*<ul>(<li dir="auto">[^<]+<\/li>\s*){3}<\/ul>/);
		assert.ok(page.indexOf('id="abstract"') < page.indexOf('id="key-points"'));
		assert.match(String([...files].find(([name]) => /nav\.xhtml$|toc/.test(name) && typeof files.get(name) === 'string')?.[1] ?? page),
			/href="article\.xhtml#key-points"/);
		const without = epubFiles({journal, article: record({full_text: text, key_points: []})});
		assert.doesNotMatch(String([...without].find(([name]) => /article\.xhtml$/.test(name))[1]), /key-points/);
	});

	test('the page and the file are compared: a changed point is found', () => {
		const article = record({full_text: text});
		const {xml} = jatsArticle({journal, article});
		const html = articleBody(article.full_text);
		assert.deepEqual(parityProblems({xml, html, article, readXml}).filter((p) => /key points/.test(p)), []);
		const changed = {...article, key_points: [...POINTS.slice(0, 2), 'A different third point.']};
		assert.equal(parityProblems({xml, html, article: changed, readXml}).filter((p) => /key points/.test(p)).length, 1);
	});
});
