// Sections, keywords and issues; the public website's pages; reports; and what
// the server offers indexes and counts about readers.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshSite, submitted, decide, publishPaper, denied, people, tomorrow, JOURNAL, OTHER_JOURNAL, statementsVia} from './harness.mjs';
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
		await site.send('author', paper);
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

	test('authors classify while drafting, editors until the decision, others never', withSite(async (site) => {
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

	test('staff describe issues; nobody else writes them', withSite(async (site) => {
		await site.call('editor', 'save_issue', JOURNAL, '2', '1', 'Spring', 'About spring.');
		for (const who of ['author', 'otherEditor', null]) {
			await denied(site.call(who, 'save_issue', JOURNAL, '2', '1', 'Theirs', ''));
		}
		await assert.rejects(site.call('editor', 'save_issue', JOURNAL, ' ', '', 'x', ''), /volume or the issue/);
		// Nothing is published in it yet, so only staff read it
		assert.equal(await site.count('manager', 'issues'), 1);
		await site.call('editor', 'save_issue', JOURNAL, '2', '1', '', '');
		assert.equal(await site.count('manager', 'issues'), 0);
	}));
});

const asService = (site, sql, params = []) => site.db.transaction(async (tx) => {
	await tx.exec('set local role service_role');
	return (await tx.query(sql, params)).rows;
});
const talk = (site, who, paper) => site.run(who, 'select * from public.discussion($1)', [paper]);
const messagesOf = async (site, kind) =>
	(await site.db.query('select * from public.messages where kind = $1 order by created_at', [kind])).rows;

describe('messages between authors and editors', () => {
	test('both sides write and read; nobody else, and no editor is named', withSite(async (site) => {
		const paper = await submitted(site);
		await site.call('editor', 'assign_editor', paper, people.editor);
		await site.call('author', 'post_message', paper, 'When will we hear?');
		await site.call('editor', 'post_message', paper, 'Soon.');
		const seen = await talk(site, 'author', paper);
		assert.deepEqual(seen.map((m) => [m.from_side, m.mine]), [['authors', true], ['editors', false]]);
		assert.deepEqual(Object.keys(seen[0]).sort(), ['body', 'created_at', 'from_side', 'mine']);
		assert.equal((await talk(site, 'editor', paper)).length, 2);
		const invited = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', invited, true);
		for (const who of ['stranger', 'reviewer1', 'otherEditor', null]) {
			await denied(talk(site, who, paper));
			await denied(site.call(who, 'post_message', paper, 'Hello'));
		}
		await denied(site.run('author', 'select * from public.discussion'));
		// A conflicted editor is an author here, and speaks as one
		await site.call('editorAuthor', 'post_message', paper, 'From a co-author');
		assert.equal((await talk(site, 'editor', paper)).at(-1).from_side, 'authors');
		const mail = await messagesOf(site, 'discussion');
		assert.equal(mail.filter((m) => m.to_email === site.email('editor')).length, 2);
		assert.equal(mail.filter((m) => /A message from the editors/.test(m.subject)).length, 3);
	}));

	test('not on a draft, not empty, and not without end', withSite(async (site) => {
		const draftPaper = await draft(site);
		await denied(site.call('author', 'post_message', draftPaper, 'Early'));
		const paper = await submitted(site);
		await assert.rejects(site.call('author', 'post_message', paper, '  '), /check/);
		for (let i = 0; i < 20; i += 1) await site.call('author', 'post_message', paper, `n${i}`);
		await assert.rejects(site.call('author', 'post_message', paper, 'more'), /too many/);
		await site.call('editor', 'post_message', paper, 'The other side may still answer.');
	}));
});

describe('the journal’s review questions', () => {
	const ask = (site, prompt, kind, more = {}) => site.call('manager', 'save_question', JOURNAL, more.id ?? null,
		prompt, kind, more.position ?? 1, more.required ?? true, more.active ?? true);
	const accept = async (site, paper) => {
		const a = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', a, true);
		return a;
	};
	const send = (site, a, answers) => site.run('reviewer1',
		'select public.submit_review($1, $2, $3, $4, $5)', [a, 'To authors', '', 'accept', JSON.stringify(answers)]);

	test('only a manager sets them', withSite(async (site) => {
		for (const who of ['editor', 'author', null]) {
			await denied(site.call(who, 'save_question', JOURNAL, null, 'Q', 'text', 1, true, true));
		}
		await assert.rejects(ask(site, 'Q', 'essay'), /check/);
	}));

	test('are required, checked, and kept as they were asked', withSite(async (site) => {
		const sound = await ask(site, 'Are the methods sound?', 'yesno');
		const score = await ask(site, 'Importance', 'scale', {position: 2});
		const note = await ask(site, 'Anything else?', 'text', {position: 3, required: false});
		await ask(site, 'Retired', 'text', {active: false});
		const paper = await submitted(site);
		const a = await accept(site, paper);
		await assert.rejects(send(site, a, {}), /required question/);
		await assert.rejects(send(site, a, {[sound]: 'maybe', [score]: '3'}), /expected form/);
		await assert.rejects(send(site, a, {[sound]: 'yes', [score]: '9'}), /expected form/);
		await send(site, a, {[sound]: 'no', [score]: '4', [note]: ' ', stray: 'x'});
		await ask(site, 'Changed wording', 'yesno', {id: sound});
		const [review] = await site.run('editor', 'select answers from public.reviews');
		assert.deepEqual(review.answers.map((x) => [x.prompt, x.answer]),
			[['Are the methods sound?', 'no'], ['Importance', '4']]);
		assert.equal(await site.count('author', 'reviews'), 0);
	}));
});

describe('e-mail wording and reminders', () => {
	test('uses the journal’s wording and never drops the letter', withSite(async (site) => {
		for (const who of ['editor', 'author', null]) {
			await denied(site.call(who, 'save_template', JOURNAL, 'decision', 'S', 'B'));
		}
		await assert.rejects(site.call('manager', 'save_template', JOURNAL, 'decision', 'two\nlines', ''), /check/);
		await site.call('manager', 'save_template', JOURNAL, 'decision', '{journal}: about {title}', 'Dear colleague,');
		await site.call('manager', 'save_template', JOURNAL, 'invitation', '', 'Please help {journal}.\n{message}\nThanks.');
		const paper = await submitted(site);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const [invitation] = await messagesOf(site, 'invitation');
		assert.match(invitation.body, /^Please help Pilot Journal\.\nWould you review[\s\S]*\nThanks\.$/);
		assert.match(invitation.subject, /^Invitation to review for/);
		await decide(site, 'editor', paper, 'reject', 'The letter with {journal} in it.');
		const [decision] = await messagesOf(site, 'decision');
		assert.equal(decision.subject, 'Pilot Journal: about A made-up trial');
		assert.match(decision.body, /^Dear colleague,\n\nA decision has been made[\s\S]*The letter with \{journal\} in it\./);
		await site.call('manager', 'save_template', JOURNAL, 'decision', '', '');
		assert.equal(await site.count('editor', 'message_templates'), 1);
		assert.equal(await site.count('author', 'message_templates'), 0);
	}));

	test('reminds reviewers by itself only where automatic e-mail is on, and not too often', withSite(async (site) => {
		const paper = await submitted(site);
		const a = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', a, true);
		const claim = () => asService(site, 'select * from public.store_claim_mail(50)');
		const age = () => site.db.query(`update public.messages set created_at = created_at - interval '8 days'`);
		const reminders = async () => (await messagesOf(site, 'reminder'));
		await age();
		await claim();
		assert.equal((await reminders()).length, 0);
		await site.call('manager', 'set_automatic_mail', JOURNAL, true);
		await claim();
		assert.match((await reminders())[0].body, /is due on/);
		await claim();
		assert.equal((await reminders()).length, 1);
		await site.db.query('update public.review_assignments set due_date = current_date - 1 where id = $1', [a]);
		for (let i = 0; i < 6; i += 1) {
			await age();
			await claim();
		}
		const all = await reminders();
		assert.equal(all.length, 4);
		assert.match(all.at(-1).body, /was due on/);
	}));

	test('nudges an unanswered invitation, but not a reviewer who has stepped back', withSite(async (site) => {
		await site.call('manager', 'set_automatic_mail', JOURNAL, true);
		const paper = await submitted(site);
		const due = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer1, due);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer2, due);
		await site.call('reviewer2', 'declare_conflict', paper);
		await site.db.query(`update public.review_assignments set invited_at = invited_at - interval '6 days'`);
		await site.db.query(`update public.messages set created_at = created_at - interval '6 days'`);
		await asService(site, 'select * from public.store_claim_mail(50)');
		const sent = await messagesOf(site, 'reminder');
		assert.deepEqual(sent.map((m) => m.to_email), [site.email('reviewer1')]);
		assert.match(sent[0].body, /have not heard from you/);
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
		// Citation downloads are data, not pages: they carry names as they are
		const all = [...pages].filter(([name]) => !/\.(ris|bib|json)$/.test(name)).map(([, text]) => text).join('');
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
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Yes', p_reviews_seen: [], p_requests_seen: []});
		const final = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(final, new TextEncoder().encode('%PDF-1.7 final'));
		await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(),
			p_details: JSON.stringify({volume: '1', issue: '2',
			proof_reason: 'Made-up test paper; no proof was sent.'})});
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
			['verb=ListRecords&metadataPrefix=oai_dc&from=2026-02-30', 'badArgument'], ['verb=ListRecords&metadataPrefix=oai_dc&from=2026-13-01', 'badArgument'],
			['verb=ListRecords&metadataPrefix=oai_dc&from=2030-01-01&until=2020-01-01', 'badArgument'],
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

describe('security review of 2026-11-28: section and keywords', () => {
	const kept = async (site, paper) => (await site.db.query(
		'select section_id, keywords, version, round from public.submissions where id = $1', [paper])).rows[0];
	const revise = async (site, paper, tag = 'v2') => {
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		await site.addFile('author', paper, 'manuscript', `full ${tag}`);
		await site.addFile('author', paper, 'anonymised_manuscript', `blind ${tag}`);
	};
	const send = (site, paper, more = {}) => {
		const names = Object.keys(more);
		return site.run('author', `select public.submit_revision($1, 'T', 'A', 'Done.'${
			names.map((n, i) => `, ${n} => $${i + 2}`).join('')})`, [paper, ...names.map((n) => more[n])]);
	};

	test('nobody changes them once the paper is accepted', withSite(async (site) => {
		const paper = await submitted(site);
		await classify(site, 'editor', paper, null, ['agreed']);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		for (const who of ['editor', 'manager', 'author']) {
			await denied(classify(site, who, paper, null, ['changed']));
		}
		await publishPaper(site, 'editor', paper);
		assert.deepEqual((await site.run(null, 'select keywords from public.articles'))[0].keywords, ['agreed']);
	}));

	test('an editor’s correction before the decision makes a new version', withSite(async (site) => {
		const paper = await submitted(site);
		const research = await section(site, 'Research');
		const {version: seen} = await kept(site, paper);
		await classify(site, 'editor', paper, null, ['sleep']);
		assert.equal((await kept(site, paper)).version, seen + 1);
		// A colleague deciding on the earlier text is told to look again
		await assert.rejects(site.call('manager', 'record_decision', paper, seen, 'accept', 'Yes', [], []), /reload/);
		await classify(site, 'editor', paper, research, ['sleep']);
		assert.equal((await kept(site, paper)).version, seen + 2);
		// Saving what is already there changes nothing
		await classify(site, 'editor', paper, research, [' sleep ']);
		assert.equal((await kept(site, paper)).version, seen + 2);
		await decide(site, 'editor', paper, 'reject', 'No.');
		await denied(classify(site, 'editor', paper, research, ['late']));
		await site.call('editor', 'reopen_decision', paper, (await kept(site, paper)).version);
		await classify(site, 'editor', paper, research, ['corrected']);
	}));

	test('authors change them only by sending a revision', withSite(async (site) => {
		const research = await section(site, 'Research');
		const reports = await section(site, 'Reports');
		const closed = await section(site, 'Old', {open: false});
		const paper = await draft(site);
		await classify(site, 'author', paper, research, ['first']);
		await site.send('author', paper);
		await revise(site, paper);
		for (const who of ['author', 'editor']) await denied(classify(site, who, paper, reports, ['swapped']));
		const before = await kept(site, paper);
		assert.deepEqual([before.section_id, before.keywords], [research, ['first']]);
		// A refused choice sends nothing at all
		await assert.rejects(send(site, paper, {p_section: closed}), /takes no submissions/);
		await assert.rejects(send(site, paper, {p_keywords: Array.from({length: 11}, (_, i) => `k${i}`)}), /ten/);
		assert.deepEqual(await kept(site, paper), before);
		await send(site, paper, {p_section: reports, p_keywords: ['  second ', 'second']});
		const after = await kept(site, paper);
		assert.deepEqual([after.section_id, after.keywords, after.round], [reports, ['second'], 2]);
		assert.equal(after.version, before.version + 1);
		// Left out, they stay as they were; an empty list clears the keywords
		await revise(site, paper, 'v3');
		await send(site, paper);
		const same = await kept(site, paper);
		assert.deepEqual([same.section_id, same.keywords, same.round], [reports, ['second'], 3]);
		await revise(site, paper, 'v4');
		await send(site, paper, {p_keywords: []});
		const cleared = await kept(site, paper);
		assert.deepEqual([cleared.section_id, cleared.keywords], [reports, []]);
	}));

	test('removing a section does not show that a draft uses it', withSite(async (site) => {
		const research = await section(site, 'Research');
		const cases = await section(site, 'Case reports');
		const paper = await draft(site);
		await classify(site, 'author', paper, cases, ['x']);
		await site.call('manager', 'delete_section', cases);
		const row = await kept(site, paper);
		assert.deepEqual([row.section_id, row.keywords], [null, ['x']]);
		await assert.rejects(site.call('author', 'submit_submission', paper), /choose a section/);
		await classify(site, 'author', paper, research, ['x']);
		await site.send('author', paper);
		await assert.rejects(site.call('manager', 'delete_section', research), /close it instead/);
	}));
});

describe('security review of 2026-11-28: who reads what', () => {
	test('review questions are read by the journal’s staff and its reviewers at work', withSite(async (site) => {
		const ask = (prompt, active) => site.call('manager', 'save_question', JOURNAL, null, prompt, 'text', 1,
			true, active);
		await ask('Current', true);
		await ask('Retired', false);
		const read = async (who) => (await site.run(who, 'select prompt from public.review_questions order by prompt'))
			.map((r) => r.prompt);
		for (const who of ['stranger', 'author', 'otherEditor', 'reviewer1']) assert.deepEqual(await read(who), [], who);
		await denied(read(null));
		for (const who of ['manager', 'editor']) assert.deepEqual(await read(who), ['Current', 'Retired'], who);
		const paper = await submitted(site);
		const asked = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.deepEqual(await read('reviewer1'), ['Current']);
		await site.call('reviewer1', 'respond_to_invitation', asked, true);
		assert.deepEqual(await read('reviewer1'), ['Current']);
		assert.deepEqual(await read('reviewer2'), []);
		await site.db.query('update auth.users set email_confirmed_at = null where id = $1', [people.reviewer1]);
		assert.deepEqual(await read('reviewer1'), []);
		await site.db.query('update auth.users set email_confirmed_at = now() where id = $1', [people.reviewer1]);
		await site.call('editor', 'cancel_assignment', asked);
		assert.deepEqual(await read('reviewer1'), []);
		// A request in one journal opens no other journal's questions
		await site.db.query(`insert into public.review_questions (journal_id, prompt, kind)
			values ($1, 'Theirs', 'text')`, [OTHER_JOURNAL]);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		assert.deepEqual(await read('reviewer2'), ['Current']);
	}));

	test('visitors read about an issue only once something is published in it', withSite(async (site) => {
		await site.call('editor', 'save_issue', JOURNAL, '9', '9', 'Unannounced', 'Embargoed');
		await site.call('editor', 'save_issue', JOURNAL, '2', '', 'A volume', '');
		const titles = async (who) => (await site.run(who, 'select title from public.issues order by title'))
			.map((r) => r.title);
		for (const who of [null, 'stranger', 'author', 'otherEditor']) assert.deepEqual(await titles(who), [], who);
		for (const who of ['editor', 'manager']) {
			assert.deepEqual(await titles(who), ['A volume', 'Unannounced'], who);
		}
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await publishPaper(site, 'editor', paper, {volume: '2'});
		for (const who of [null, 'stranger']) assert.deepEqual(await titles(who), ['A volume'], who);
	}));
});
