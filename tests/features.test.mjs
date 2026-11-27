// Sections, keywords and issues; the public website's pages; reports; and what
// the server offers indexes and counts about readers.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshSite, submitted, decide, publishPaper, denied, JOURNAL, OTHER_JOURNAL} from './harness.mjs';
import {buildSite, missingForIndexing} from '../app/site.js';
import {issuesOf, issueName, issueSlug} from '../app/issues.js';
import {ris} from '../app/cite.js';
import {figures, reviewerFigures, csv, median} from '../app/report.js';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const section = (site, name, more = {}) => site.call('manager', 'save_section', JOURNAL, more.id ?? null, name,
	more.policy ?? '', more.position ?? 1, more.open ?? true);
const draft = async (site) => {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'Paper', 'Abstract', 'Ada');
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	return paper;
};
const classify = (site, who, paper, sectionId, words = []) => site.call(who, 'classify', paper, sectionId, words);

describe('sections and keywords', () => {
	test('only a manager arranges sections, and visitors can read them', withSite(async (site) => {
		for (const who of ['editor', 'author', 'stranger', null]) {
			await denied(site.call(who, 'save_section', JOURNAL, null, 'Mine', '', 1, true));
		}
		const research = await section(site, 'Research', {policy: 'Original work.'});
		assert.equal((await site.run(null, 'select name from public.sections'))[0].name, 'Research');
		await assert.rejects(section(site, 'Research'), /unique/);
		await assert.rejects(section(site, '   '), /check/);
		await denied(site.call('manager', 'save_section', OTHER_JOURNAL, research, 'Moved', '', 1, true));
		await denied(site.call('editor', 'delete_section', research));
	}));

	test('a journal with open sections asks each submission to name one', withSite(async (site) => {
		const paper = await draft(site);
		const research = await section(site, 'Research');
		await assert.rejects(site.call('author', 'submit_submission', paper), /choose a section/);
		const closed = await section(site, 'Old', {open: false});
		await assert.rejects(classify(site, 'author', paper, closed), /takes no submissions/);
		await classify(site, 'author', paper, research);
		await site.call('author', 'submit_submission', paper);
		await assert.rejects(site.call('manager', 'delete_section', research), /close it instead/);
		await site.call('manager', 'delete_section', closed);
	}));

	test('keywords are tidied and limited', withSite(async (site) => {
		const paper = await draft(site);
		await classify(site, 'author', paper, null, ['  sleep ', 'sleep', '', 'blood\nsugar', 'x'.repeat(100)]);
		const [row] = await site.run('author', 'select keywords from public.submissions where id = $1', [paper]);
		assert.deepEqual(row.keywords, ['sleep', 'blood sugar', 'x'.repeat(80)]);
		await assert.rejects(classify(site, 'author', paper, null, Array.from({length: 11}, (_, i) => `k${i}`)), /ten/);
		await assert.rejects(classify(site, 'author', paper, '00000000-0000-4000-8000-000000000999'), /section/);
	}));

	test('authors classify while drafting, editors until publication, others never', withSite(async (site) => {
		const paper = await submitted(site);
		for (const who of ['author', 'stranger', 'reviewer1', 'otherEditor', 'editorAuthor']) {
			await denied(classify(site, who, paper, null, ['x']));
		}
		const research = await section(site, 'Research');
		await classify(site, 'editor', paper, research, ['trial']);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await publishPaper(site, 'editor', paper);
		await denied(classify(site, 'editor', paper, research, ['late']));
		const [article] = await site.run(null, 'select section, keywords from public.articles');
		assert.deepEqual(article, {section: 'Research', keywords: ['trial']});
	}));

	test('staff describe issues; nobody else', withSite(async (site) => {
		await site.call('editor', 'save_issue', JOURNAL, '2', '1', 'Spring', 'About spring.');
		for (const who of ['author', 'otherEditor', null]) {
			await denied(site.call(who, 'save_issue', JOURNAL, '2', '1', 'Theirs', ''));
		}
		await assert.rejects(site.call('editor', 'save_issue', JOURNAL, ' ', '', 'x', ''), /volume or the issue/);
		assert.equal(await site.count(null, 'issues'), 1);
		await site.call('editor', 'save_issue', JOURNAL, '2', '1', '', '');
		assert.equal(await site.count(null, 'issues'), 0);
	}));
});

const article = (n, more = {}) => ({submission_id: `00000000-0000-4000-8000-0000000000${n}`, title: `Article ${n}`,
	abstract: 'About it.', authors: ['Ada <Author>'], author_details: [], published_at: new Date(Date.UTC(2026, 0, n)),
	volume: null, issue: null, first_page: null, last_page: null, doi: null, licence: 'CC BY 4.0',
	file_extension: null, section: null, keywords: [], ...more});

describe('issues and the plain website', () => {
	test('groups articles into issues, newest first, in page order', () => {
		const articles = [article(11, {volume: '2', issue: '1', first_page: '20'}), article(12, {volume: '10', issue: '1'}),
			article(13, {volume: '2', issue: '1', first_page: '3'}), article(14, {volume: '2', issue: '2'}), article(15)];
		const issues = issuesOf(articles, [{volume: '2', number: '1', title: 'Spring', description: 'D'}]);
		assert.deepEqual(issues.map((i) => `${i.volume}.${i.number}`), ['10.1', '2.2', '2.1']);
		assert.deepEqual(issues[2].articles.map((a) => a.first_page), ['3', '20']);
		assert.equal(issueName(issues[2]), 'Volume 2, issue 1: Spring');
		assert.equal(issueName({volume: '', number: '4'}), 'Issue 4');
		assert.equal(issueSlug({volume: '2', number: '3/4 "x"'}), 'v2-n3-4-x-');
	});

	test('writes issue pages, a feed, author guidelines and citation files, all escaped', () => {
		const journal = {name: 'The <Journal>', issn: '1234-5678', contact_email: 'j@example.org',
			about: {guidelines: 'Be <brief>.', news: 'Call for papers & more', publisher: 'P'}};
		const one = article(11, {volume: '1', issue: '1', section: 'Re<search>', keywords: ['a"b', 'c']});
		const pages = buildSite({journal, articles: [one], notices: [], files: new Map(),
			issues: [{volume: '1', number: '1', title: '<First>', description: ''}]}, 'https://j.example.net/');
		for (const name of ['archive.html', 'issues/v1-n1.html', 'guidelines.html', 'feed.xml',
			`articles/${one.submission_id}/citation.ris`]) assert.ok(pages.has(name), name);
		const all = [...pages].filter(([name]) => !name.endsWith('.ris')).map(([, text]) => text).join('');
		assert.doesNotMatch(all, /<brief>|<First>|<search>|The <Journal>|content="a"b"/);
		assert.match(pages.get('index.html'), /Call for papers &amp; more/);
		assert.match(pages.get(`articles/${one.submission_id}/index.html`), /citation_keywords" content="a&quot;b"/);
		assert.match(pages.get('sitemap.xml'), /issues\/v1-n1\.html/);
		assert.ok(!buildSite({journal: {name: 'J'}, articles: [], notices: [], files: new Map()},
			'https://j.example.net/').has('archive.html'));
		assert.ok(!missingForIndexing(journal).some((m) => /guidelines|Announcements/.test(m)));
	});

	test('a citation file keeps one fact to a line', () => {
		const text = ris({name: 'J'}, article(11, {title: 'Line\r\nER  -  breaks', abstract: ''}), 'https://x/');
		const lines = text.split('\r\n').filter(Boolean);
		assert.equal(lines.filter((l) => l.startsWith('ER')).length, 1);
		assert.ok(lines.every((l) => /^[A-Z0-9]{2}  - /.test(l)));
		assert.ok(!lines.some((l) => l.startsWith('AB')));
	});
});

describe('reports', () => {
	const at = (n) => new Date(Date.UTC(2026, 0, n));
	const paper = (id, status, day) => ({id, title: id, status, submitted_at: at(day)});
	const data = {
		submissions: [paper('a', 'accepted', 1), paper('b', 'rejected', 2), paper('c', 'under_review', 20),
			{id: 'd', status: 'draft'}],
		decisions: [{submission_id: 'a', decided_at: at(11)}, {submission_id: 'b', decided_at: at(6)},
			{submission_id: 'b', decided_at: at(3), withdrawn_at: at(4)}],
		articles: [{submission_id: 'a', published_at: at(21)}, {submission_id: 'old', imported: true}],
		assignments: [{id: 'r1', submission_id: 'a', reviewer_id: 'x', status: 'submitted', invited_at: at(1), due_date: at(9)},
			{id: 'r2', submission_id: 'c', reviewer_id: 'x', status: 'accepted', invited_at: at(20), due_date: at(22)},
			{id: 'r3', submission_id: 'c', reviewer_id: 'y', status: 'declined', invited_at: at(20), due_date: at(22)}],
	};

	test('counts manuscripts, times and reviews', () => {
		const f = figures(data, undefined, at(30));
		assert.deepEqual([f.received, f.accepted, f.rejected, f.open, f.acceptance], [3, 1, 1, 1, 0.5]);
		assert.deepEqual([f.toDecision, f.toPublication], [7, 20]);
		assert.deepEqual([f.reviewsAsked, f.reviewsSent, f.reviewsDeclined, f.late], [3, 1, 1, 1]);
		assert.equal(figures(data, at(10), at(30)).received, 1);
		assert.equal(figures({submissions: [], decisions: [], assignments: [], articles: []}).acceptance, null);
		const [x] = reviewerFigures({assignments: data.assignments, reviews: [{assignment_id: 'r1', submitted_at: at(6)}]}, at(30));
		assert.deepEqual([x.id, x.asked, x.sent, x.late, x.usually], ['x', 2, 1, 1, 5]);
		assert.equal(median([4, 1, 3, 2]), 2.5);
	});

	test('a spreadsheet cell is never a formula', () => {
		const out = csv([['=1+1', '+x', '-2', '@y', 'a,b', 'say "hi"', null]]);
		assert.equal(out, `'=1+1,'+x,'-2,'@y,"a,b","say ""hi""",\r\n`);
	});
});

const PASSWORD = 'a long made-up password';
const visitor = (address) => {
	const kept = new Map();
	return createServerSite({base: address.replace(/\/$/, ''), storage: browserStorage(() => ({
		getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
};

describe('the server’s public side', () => {
	let folder;
	let running;
	let manager;
	let author;
	let journal;
	let paper;
	const get = (route, agent = 'Mozilla/5.0 (a reader)', more = {}) =>
		fetch(`${running.address}${route}`, {headers: {'user-agent': agent}, redirect: 'manual', ...more});
	const oai = async (query) => (await get(`oai?${query}`)).text();
	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-public-'));
		await mkdir(path.join(folder, 'data'));
		await writeFile(path.join(folder, 'data', 'settings.json'), '{"port": 0}');
		running = await start({dataDir: path.join(folder, 'data'), log: () => {}});
		manager = visitor(running.address);
		await manager.auth.setup({journal: 'Public & Journal', slug: 'public', review_model: 'open',
			email: 'manager@example.org', password: PASSWORD});
		[journal] = await manager.store.select('journals');
		await manager.store.rpc('save_section', {p_journal: journal.id, p_section: null, p_name: 'Research',
			p_policy: '', p_position: 1, p_open: true});
		const [section] = await manager.store.select('sections');
		const {link} = await manager.auth.invite('author@example.org');
		author = visitor(running.address);
		await author.auth.accept(link.split('#/link/')[1], PASSWORD);
		paper = await author.store.rpc('create_submission', {p_journal: journal.id, p_title: 'Salt <and> health',
			p_abstract: 'Made up.', p_author_name: 'Ada & Co'});
		await author.store.rpc('classify', {p_submission: paper, p_section: section.id, p_keywords: ['salt']});
	});
	after(async () => {
		await running.close();
		await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});

	test('publishes plain pages at /journal/ as soon as an article is out', async () => {
		assert.match(await (await get('journal/')).text(), /Public &amp; Journal/);
		const place = await author.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'});
		await author.store.upload(place, new TextEncoder().encode('%PDF-1.7 m'));
		await author.store.rpc('submit_submission', {p_submission: paper});
		const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Yes', p_reviews_seen: [], p_requests_seen: []});
		const final = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(final, new TextEncoder().encode('%PDF-1.7 final'));
		await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(),
			p_details: JSON.stringify({volume: '1', issue: '2'})});
		assert.match(await (await get('journal/')).text(), /Salt &lt;and&gt; health/);
		const issue = await get('journal/issues/v1-n2.html');
		assert.equal(issue.status, 200);
		assert.match(issue.headers.get('content-security-policy'), /default-src 'none'/);
		assert.match(await (await get('journal/feed.xml')).text(), /<entry>/);
		assert.equal((await get('journal')).status, 308);
		for (const bad of ['journal/../server/main.mjs', 'journal/nothing', 'journal/__proto__', 'journal/constructor']) {
			assert.equal((await get(bad)).status, 404, bad);
		}
	});

	test('counts readers but not robots, and shows the figures to staff only', async () => {
		const page = `journal/articles/${paper}/`;
		for (const agent of ['Mozilla/5.0', 'Mozilla/5.0', 'Googlebot/2.1', 'curl/8']) await get(page, agent);
		await get(page, 'Mozilla/5.0', {method: 'HEAD'});
		await get(`${page}article.pdf`);
		const [article] = await visitor(running.address).store.select('articles');
		await visitor(running.address).store.download(article.file_path);
		const [row] = await manager.auth.usage();
		// A download by the program running these tests counts; Node names itself
		assert.equal(row.submission_id, paper);
		assert.deepEqual([row.views, row.recent], [2, 2]);
		assert.ok(row.downloads >= 1);
		await assert.rejects(visitor(running.address).auth.usage(), /sign in/);
		await assert.rejects(author.auth.usage(), /not allowed/);
	});

	test('offers records to indexes once there is a contact address', async () => {
		assert.equal((await get('oai?verb=Identify')).status, 404);
		await manager.store.rpc('update_journal', {p_journal: journal.id, p_name: journal.name, p_issn: '1234-5678',
			p_contact: 'desk@example.org', p_about: '{"publisher": "Imagined Press"}'});
		assert.match(await oai('verb=Identify'), /<adminEmail>desk@example\.org<\/adminEmail>/);
		const records = await oai('verb=ListRecords&metadataPrefix=oai_dc');
		assert.match(records, /<dc:title>Salt &lt;and&gt; health<\/dc:title>/);
		assert.match(records, /<dc:subject>salt<\/dc:subject>/);
		const identifier = /<identifier>(oai:[^<]+)<\/identifier>/.exec(records)[1];
		assert.match(await oai(`verb=GetRecord&metadataPrefix=oai_dc&identifier=${identifier}`), /<GetRecord>/);
		assert.match(await oai('verb=ListIdentifiers&metadataPrefix=oai_dc'), /<ListIdentifiers><header>/);
		assert.match(await oai('verb=ListMetadataFormats'), /oai_dc/);
		const posted = await fetch(`${running.address}oai`, {method: 'POST', body: new URLSearchParams({verb: 'Identify'})});
		assert.match(await posted.text(), /<Identify>/);
		for (const [query, code] of [['', 'badVerb'], ['verb=Nonsense', 'badVerb'], ['verb=Identify&x=1', 'badArgument'],
			['verb=Identify&verb=Identify', 'badArgument'], ['verb=ListRecords', 'badArgument'],
			['verb=ListRecords&metadataPrefix=marc', 'cannotDisseminateFormat'], ['verb=ListSets', 'noSetHierarchy'],
			['verb=ListRecords&metadataPrefix=oai_dc&set=a', 'noSetHierarchy'],
			['verb=ListRecords&metadataPrefix=oai_dc&from=2999-01-01', 'noRecordsMatch'],
			['verb=ListRecords&metadataPrefix=oai_dc&from=yesterday', 'badArgument'],
			['verb=ListRecords&resumptionToken=junk', 'badResumptionToken'],
			['verb=ListRecords&resumptionToken=500!!', 'badResumptionToken'],
			['verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:x:article/1', 'idDoesNotExist']]) {
			assert.match(await oai(query), new RegExp(`<error code="${code}"`), query);
		}
		assert.doesNotMatch(await oai('verb=<script>'), /<script>/);
		if (process.env.XML_OUT) {
			await mkdir(process.env.XML_OUT, {recursive: true});
			for (const [name, query] of [['identify', 'verb=Identify'], ['records', 'verb=ListRecords&metadataPrefix=oai_dc'],
				['error', 'verb=Nonsense']]) {
				await writeFile(path.join(process.env.XML_OUT, `oai-${name}.xml`), await oai(query));
			}
		}
	});

	test('hands long lists over in parts', async () => {
		await running.data.own(`
			with made as (
				insert into public.submissions (journal_id, title, abstract, status)
				select $1, 'Bulk ' || n, '', 'accepted' from generate_series(1, 150) n returning id, journal_id, title)
			insert into public.articles (submission_id, journal_id, title, abstract, authors, file_path, file_extension, licence, imported)
				select id, journal_id, title, '', '{Someone}', null, null, null, true from made`, [journal.id]);
		const first = await oai('verb=ListIdentifiers&metadataPrefix=oai_dc');
		assert.equal(first.match(/<header>/g).length, 100);
		const token = /<resumptionToken[^>]*>([^<]+)</.exec(first)[1];
		const second = await oai(`verb=ListIdentifiers&resumptionToken=${encodeURIComponent(token)}`);
		assert.equal(second.match(/<header>/g).length, 51);
		assert.match(second, /cursor="100"><\/resumptionToken>/);
	});
});
