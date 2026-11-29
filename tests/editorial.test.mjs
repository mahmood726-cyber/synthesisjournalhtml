// Statements, names, notes for editors, reviewer finding, manuscript numbers,
// decision letters and the desk check. With XML_OUT set, sample article files are
// written there for checking against the official DTD.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {freshSite, oldSite, submitted, decide, publishPaper, denied, statements, declare, people, tomorrow,
	JOURNAL, OTHER_JOURNAL} from './harness.mjs';
import {CREDIT, declarationsOf, declarationsHtml, statementsSummary, trialAddress} from '../app/statements.js';
import {jatsArticle} from '../app/xml/jats.js';
import {pmcCheck, readXml} from '../app/xml/check.js';
import {fillLetter, wordingFor, unfinished, STANDARD_LETTERS} from '../app/letters.js';
import {isNamed, namedIn, suggestReviewers, sameAddressForm} from '../app/reviewer-finding.js';
import {TABLES} from '../app/schema.js';

const withSite = (fn, options) => async () => {
	const site = await freshSite(options);
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const one = async (site, sql, params = []) => (await site.db.query(sql, params)).rows[0];

const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};

const names = (site, paper, list) => site.call('author', 'describe_submission', paper, JSON.stringify(list), 'None.', '');
/** A draft by "author" with both files, names in parts and nothing stated yet */
async function draft(site, {parts = true} = {}) {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'A made-up trial', 'Abstract', 'Ada Author',
		JSON.stringify([{name: 'Sam Second', email: 'sam@example.org'}]));
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	if (parts) {
		await names(site, paper, [{email: site.email('author'), given_names: 'Ada', family_name: 'Author'},
			{email: 'sam@example.org', given_names: 'Sam', family_name: 'Second'}]);
	}
	return paper;
}
const emails = (site) => [site.email('author'), 'sam@example.org'];
const state = (site, who, paper, body) => site.call(who, 'declare_statements', paper, JSON.stringify(body));

/** Statements in which every part names the authors or their institution */
const telling = (site) => statements(emails(site), {
	ethics: {choice: 'approved', text: 'SECRET-ETHICS committee of Secretville University, number SU-1. Consent was written.'},
	data: {choice: 'repository', text: 'https://data.secretville.example/SECRET-DATA'},
	ai: {choice: 'used', text: 'SECRET-AI: a language tool for grammar, checked by Ada.'},
	trial: {choice: 'registered', registry: 'ClinicalTrials.gov', number: 'NCT01234567'},
	funding: {choice: 'funded', funders: [{name: 'SECRET-FUNDER Foundation', grants: ['SECRET-G1', ' ', 'G2']},
		{name: 'Second <Funder> & Co', grants: []}]},
	acknowledgements: 'SECRET-THANKS to the librarians.\n\nAnd to the porters.',
	publish_email: true,
	contributions: {[site.email('author')]: ['writing-original-draft', 'conceptualization'],
		'sam@example.org': ['supervision']},
});

describe('names in parts', () => {
	test('each author has a family name, or is said to have only one name', withSite(async (site) => {
		const paper = await draft(site, {parts: false});
		await declare(site, 'author', paper);
		const send = () => site.call('author', 'submit_submission', paper);
		const first = site.email('author');
		const said = (email, parts) => names(site, paper, [{email, ...parts}]);
		await assert.rejects(send(), /family name of Ada Author, or say/);
		await said(first, {given_names: 'Ada', family_name: ''});
		await assert.rejects(send(), /Ada Author/);
		await said(first, {given_names: '', family_name: 'Author'});
		await assert.rejects(send(), /Ada Author/);
		await said(first, {given_names: 'Ada', family_name: 'Author'});
		await assert.rejects(send(), /Sam Second/);
		// A single name is recorded whole, and nothing is split
		await said('sam@example.org', {given_names: '', family_name: 'Sam  Second'});
		await send();
		const row = await one(site, 'select given_names, family_name from public.submission_authors where email = $1',
			['sam@example.org']);
		assert.deepEqual([row.given_names, row.family_name], [null, 'Sam  Second']);
	}));

	test('a revision asks for them where an older manuscript lacks them', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'revisions', 'Again.');
		await site.db.query('update public.submission_authors set family_name = null, given_names = null');
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		await assert.rejects(site.call('author', 'submit_revision', paper, 'T', 'A', 'Done'), /family name/);
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done', '', '', JSON.stringify(
			[site.email('author'), site.email('editorAuthor'), site.email('emailEditor')]
				.map((email) => ({email, given_names: 'Made', family_name: 'Up'}))));
	}));
});

describe('statements asked at submission', () => {
	test('nothing is sent until each is answered', withSite(async (site) => {
		const paper = await draft(site);
		const refused = async (body, message) => {
			await state(site, 'author', paper, body);
			await assert.rejects(site.call('author', 'submit_submission', paper), message);
		};
		await assert.rejects(site.call('author', 'submit_submission', paper), /fill in the statements/);
		const full = statements(emails(site));
		for (const [changes, message] of [
			[{ethics: {choice: ''}}, /ethics committee approved/],
			[{ethics: {choice: 'approved', text: ' '}}, /name the ethics committee/],
			[{ethics: {choice: 'not_required', text: ''}}, /why ethics approval was not needed/],
			[{data: {choice: ''}}, /where the data can be found/],
			[{data: {choice: 'not_shared'}}, /why they cannot be shared/],
			[{data: {choice: 'repository', text: '​'}}, /where the data are/],
			[{ai: {choice: ''}}, /whether AI tools were used/],
			[{ai: {choice: 'used', text: ''}}, /which AI tool/],
			[{trial: {choice: ''}}, /clinical trial/],
			[{trial: {choice: 'registered', registry: 'ISRCTN', number: ''}}, /registration number/],
			[{trial: {choice: 'not_registered'}}, /why the trial was not registered/],
			[{funding: {choice: ''}}, /who funded the work/],
			[{funding: {choice: 'funded', funders: []}}, /at least one funder/],
			[{funding: {choice: 'funded', funders: [{name: ' ', grants: ['1']}]}}, /name each funder/],
			[{corresponding: 'stranger@example.org'}, /corresponding author/],
			[{contributions: {[site.email('author')]: ['software']}}, /at least one contribution for Sam Second/],
			[{checklist: ['original', 'approved']}, /each item of the checklist/],
		]) await refused({...full, ...changes}, message);
		const {corresponding, ...without} = full;
		await refused(without, /corresponding author/);
		await state(site, 'author', paper, full);
		await site.call('author', 'submit_submission', paper);
		assert.equal((await one(site, 'select status from public.submissions where id = $1', [paper])).status,
			'submitted');
	}));

	test('the anonymised-copy item is asked only where reviewers must not know', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'Open', 'A', 'Ada Author');
		await site.addFile('author', paper, 'manuscript');
		await names(site, paper, [{email: site.email('author'), given_names: 'Ada', family_name: 'Author'}]);
		await declare(site, 'author', paper, {checklist: ['original', 'approved']});
		await site.call('author', 'submit_submission', paper);
	}, {model: 'open'}));

	test('a draft is saved as far as it is filled in, and nonsense is refused', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, {});
		await state(site, 'author', paper, {ethics: {choice: ''}, corresponding: '  AUTHOR@Example.org '});
		const kept = await one(site, 'select body from public.declarations where submission_id = $1', [paper]);
		assert.equal(kept.body.corresponding, 'author@example.org');
		for (const [body, message] of [
			[[], /not understood/], ['x', /not understood/], [{surprise: 1}, /unknown/],
			[{ethics: 'yes'}, /ethics/], [{ethics: {choice: 'maybe'}}, /ethics/], [{ethics: {extra: 1}}, /ethics/],
			[{ethics: {text: 'a‮b'}}, /ethics/], [{ethics: {text: 'x'.repeat(5001)}}, /ethics/],
			[{data: {choice: 7}}, /data/], [{ai: {text: 'a\u0007'}}, /AI/],
			[{trial: {registry: 'a\nb'}}, /trial/], [{trial: {number: 'x'.repeat(101)}}, /trial/],
			[{funding: []}, /funding/], [{funding: {choice: 'lots'}}, /funding/], [{funding: {funders: {}}}, /funding/],
			[{funding: {funders: ['x']}}, /funder/], [{funding: {funders: [{name: 1}]}}, /funder/],
			[{funding: {funders: [{name: 'A', grants: 'x'}]}}, /funder/],
			[{funding: {funders: [{name: 'A', grants: [5]}]}}, /grant/],
			[{funding: {funders: Array(31).fill({name: 'A'})}}, /at most 30/],
			[{acknowledgements: 'x'.repeat(5001)}, /acknowledgements/],
			[{corresponding: ['a']}, /corresponding/], [{publish_email: 'yes'}, /e-mail/],
			[{contributions: []}, /contributions/], [{contributions: {a: 'software'}}, /contributions/],
			[{contributions: {a: ['writing']}}, /CRediT/],
			[{checklist: 'all'}, /checklist/], [{checklist: ['other']}, /checklist/],
		]) {
			await assert.rejects(state(site, 'author', paper, body), message, JSON.stringify(body).slice(0, 60));
		}
	}));

	test('the database and the screens know the same fourteen CRediT roles', withSite(async (site) => {
		const {roles} = await one(site, 'select app.credit_roles() as roles');
		assert.deepEqual(roles, CREDIT.map(([key]) => key));
		assert.equal(roles.length, 14);
	}));

	test('only an author states them, and only for a draft or a requested revision', withSite(async (site) => {
		const paper = await draft(site);
		for (const who of ['stranger', 'editor', 'manager', 'otherEditor', 'reviewer1', null]) {
			await denied(state(site, who, paper, {}));
		}
		await denied(site.run('author', `insert into public.declarations (submission_id, round, body)
			values ('${paper}', 1, '{}')`));
		await declare(site, 'author', paper);
		await site.call('author', 'submit_submission', paper);
		await denied(state(site, 'author', paper, {}));
		await decide(site, 'editor', paper, 'reject', 'No.');
		await denied(state(site, 'author', paper, {}));
	}));

	test('a revision carries them on, and editors see new ones only once sent', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'revisions', 'Again.');
		const people_ = [site.email('author'), site.email('editorAuthor'), site.email('emailEditor')];
		const newer = statements(people_, {acknowledgements: 'NOT YET'});
		await state(site, 'author', paper, newer);
		assert.equal(await site.count('author', 'declarations'), 2);
		assert.deepEqual((await site.run('editor', 'select round from public.declarations')).map((r) => r.round), [1]);
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		// A statement left unfinished stops the revision and nothing changes
		await state(site, 'author', paper, {...newer, ethics: {choice: ''}});
		await assert.rejects(site.call('author', 'submit_revision', paper, 'T', 'A', 'Done'), /ethics/);
		assert.equal((await one(site, 'select round from public.submissions where id = $1', [paper])).round, 1);
		await state(site, 'author', paper, newer);
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done');
		assert.deepEqual((await site.run('editor', 'select round from public.declarations order by round'))
			.map((r) => r.round), [1, 2]);
		// Nothing new saved: those of the version before go with the next one
		await decide(site, 'editor', paper, 'revisions', 'Once more.');
		await site.addFile('author', paper, 'manuscript', 'v3');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v3 blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done');
		const third = await one(site, 'select body from public.declarations where submission_id = $1 and round = 3', [paper]);
		assert.equal(third.body.acknowledgements, 'NOT YET');
	}));

	test('only the authors and the paper’s editors read them', withSite(async (site) => {
		const paper = await submitted(site);
		for (const who of ['author', 'editorAuthor', 'editor', 'manager']) {
			assert.equal(await site.count(who, 'declarations'), 1, who);
		}
		for (const who of ['stranger', 'reviewer1', 'otherEditor']) {
			assert.equal(await site.count(who, 'declarations'), 0, who);
		}
		await denied(site.count(null, 'declarations'));
		await site.call('editor', 'declare_conflict', paper);
		assert.equal(await site.count('editor', 'declarations'), 0);
	}));
});

const note = (site, who, paper, letter, suggested = [], opposed = []) =>
	site.call(who, 'save_editor_notes', paper, letter, JSON.stringify(suggested), JSON.stringify(opposed));
const SUGGESTED = [{name: 'SECRET-SUGGESTED Person', email: 'secret-suggested@example.org', reason: 'SECRET-WHY'}];
const OPPOSED = [{name: 'SECRET-OPPOSED Person', email: '', reason: 'SECRET-QUARREL'}];

describe('the cover letter and the reviewers authors name', () => {
	test('are saved by authors, with limits', withSite(async (site) => {
		const paper = await draft(site);
		await note(site, 'author', paper, '  Dear editor  ',
			[{name: 'A', email: ' Some.One@Example.ORG '}], [{name: 'B'}]);
		const row = await one(site, 'select * from public.editor_notes where submission_id = $1', [paper]);
		assert.deepEqual([row.cover_letter, row.suggested[0].email, row.opposed],
			['Dear editor', 'some.one@example.org', [{name: 'B'}]]);
		for (const [letter, suggested, opposed, message] of [
			['x'.repeat(20001), [], [], /cover letter/], ['a‮b', [], [], /cover letter/],
			['', [{name: 'A'}], [], /suggested/], ['', [{email: 'a@b.org'}], [], /suggested/],
			['', [{name: ' ', email: 'a@b.org'}], [], /suggested/], ['', [{name: 'A', email: 'a b@c'}], [], /suggested/],
			['', [{name: 'A', email: 'a@b.org', extra: 1}], [], /suggested/], ['', 'x', [], /suggested/],
			['', Array(11).fill({name: 'A', email: 'a@b.org'}), [], /at most ten/],
			['', [], [{name: 'A', email: 'half@'}], /opposed/], ['', [], [{name: 'x'.repeat(201)}], /opposed/],
			['', [], [{name: 'A', reason: 'x'.repeat(1001)}], /opposed/], ['', [], [5], /opposed/],
			['', [], Array(11).fill({name: 'A'}), /opposed/],
		]) {
			await assert.rejects(note(site, 'author', paper, letter, suggested, opposed), message,
				JSON.stringify([letter.slice(0, 8), suggested, opposed]).slice(0, 80));
		}
	}));

	test('belong to the authors and the paper’s editors, once sent', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'revisions', 'Again.');
		for (const who of ['stranger', 'editor', 'manager', 'reviewer1', 'otherEditor', null]) {
			await denied(note(site, who, paper, 'x'));
		}
		await note(site, 'author', paper, 'With version two', SUGGESTED, OPPOSED);
		assert.equal(await site.count('author', 'editor_notes'), 1);
		// Not before the version it belongs to is sent
		assert.equal(await site.count('editor', 'editor_notes'), 0);
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done');
		assert.equal(await site.count('editor', 'editor_notes'), 1);
		await denied(note(site, 'author', paper, 'late'));
		for (const who of ['stranger', 'reviewer1', 'otherEditor']) {
			assert.equal(await site.count(who, 'editor_notes'), 0, who);
		}
		await denied(site.count(null, 'editor_notes'));
		await denied(site.run('author', `delete from public.editor_notes`));
		await site.call('editor', 'declare_conflict', paper);
		assert.equal(await site.count('editor', 'editor_notes'), 0);
	}));

	test('are never shown to reviewers, never e-mailed to them and never published', withSite(async (site) => {
		await journalSettings(site, {publisher: 'Invented Press'});
		const paper = await draft(site);
		await declare(site, 'author', paper);
		await note(site, 'author', paper, 'SECRET-LETTER from Secretville', SUGGESTED, OPPOSED);
		await site.call('author', 'submit_submission', paper);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.match(await everythingSeen(site, 'editor', paper), /SECRET-LETTER/);
		assert.doesNotMatch(await everythingSeen(site, 'reviewer1', paper), /SECRET/i);
		await site.call('reviewer1', 'submit_review', assignment, 'Fine.', '', 'accept');
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await publishPaper(site, 'editor', paper);
		assert.doesNotMatch(JSON.stringify((await site.db.query('select * from public.messages')).rows), /SECRET/i);
		assert.doesNotMatch(JSON.stringify(await site.run(null, 'select * from public.articles')), /SECRET/i);
		assert.doesNotMatch(JSON.stringify((await site.db.query('select action from public.audit_log')).rows), /SECRET/i);
	}));

	test('a person named is found by address or by name', () => {
		const rui = {name: 'Rui  Reviewer', email: 'rui@example.org'};
		for (const entry of [{name: 'Someone else', email: 'RUI@example.org'}, {name: 'rui reviewer.'},
			{name: 'x', email: 'rui+journals@example.org'}]) assert.ok(isNamed(entry, rui), JSON.stringify(entry));
		for (const entry of [{name: 'Rui'}, {name: '', email: ''}, {name: 'x', email: 'ruin@example.org'}, undefined]) {
			assert.ok(!isNamed(entry, rui), JSON.stringify(entry));
		}
		assert.equal(namedIn(undefined, rui), undefined);
		assert.ok(!isNamed({name: ''}, {name: undefined, email: undefined}));
	});
});

describe('reviewers’ expertise', () => {
	const set = (site, who, user, words) => site.run(who, 'select public.set_expertise($1, $2, $3)',
		[JOURNAL, people[user], words]);
	const mine = async (site, who) => (await site.run(who, 'select public.my_expertise($1) as words', [JOURNAL]))[0].words;

	test('written by the reviewer or the staff, and read by no one else', withSite(async (site) => {
		await set(site, 'reviewer1', 'reviewer1', [' Sleep ', 'sleep', 'night\u0007 work', '']);
		assert.deepEqual(await mine(site, 'reviewer1'), ['Sleep', 'sleep', 'night work']);
		assert.deepEqual(await mine(site, 'reviewer2'), []);
		await set(site, 'editor', 'reviewer2', ['salt']);
		await set(site, 'manager', 'reviewer1', ['sleep']);
		assert.equal(await site.count('editor', 'reviewer_expertise'), 2);
		assert.equal(await site.count('reviewer1', 'reviewer_expertise'), 1);
		await denied(site.count(null, 'reviewer_expertise'));
		for (const who of ['reviewer2', 'author', 'stranger', 'otherEditor', null]) {
			await denied(set(site, who, 'reviewer1', ['x']));
		}
		await denied(site.run(null, 'select public.my_expertise($1)', [JOURNAL]));
		await assert.rejects(set(site, 'editor', 'reviewer1', Array.from({length: 31}, (_, i) => `k${i}`)), /thirty/);
		await assert.rejects(set(site, 'editor', 'reviewer1', Array(201).fill('x')), /thirty/);
		await denied(site.run('editor', `update public.reviewer_expertise set keywords = '{x}'`));
		// An empty list removes it, and leaving the reviewer list takes it too
		await set(site, 'reviewer1', 'reviewer1', []);
		assert.equal(await site.count('editor', 'reviewer_expertise'), 1);
		await site.call('manager', 'remove_reviewer', JOURNAL, people.reviewer2);
		assert.equal(await site.count('editor', 'reviewer_expertise'), 0);
		assert.equal(await mine(site, 'reviewer2'), null);
		await assert.rejects(set(site, 'editor', 'reviewer2', ['x']), /not on the journal/);
	}));

	test('an editor with a conflicting paper open leaves others’ to a colleague', withSite(async (site) => {
		await submitted(site);
		await assert.rejects(set(site, 'editorAuthor', 'reviewer1', ['x']), /another editor/);
		await set(site, 'editor', 'reviewer1', ['x']);
	}));
});

describe('suggesting reviewers', () => {
	const person = (id, name, email, problem = null) => ({user_id: id, full_name: name, problem, email});
	const pool = [
		person('a', 'Ann Match', 'ann@north.example'), person('b', 'Ben Busy', 'ben@south.example'),
		person('c', 'Cy Late', 'cy@east.example'), person('d', 'Di None', 'di@west.example'),
		person('e', 'Ed Opposed', 'ed@gmail.com'), person('f', 'Flo Nearby', 'flo@lab.uni.example'),
		person('g', 'Gil Author', 'author+reviews@uni.example'), person('h', 'Hal Out', 'hal@far.example', 'conflict of interest'),
		person('i', 'Ida Open', 'ida@gmail.com')];
	const given = {
		paper: {id: 'p', round: 1, title: 'Walking and blood sugar', abstract: 'A trial among night workers.',
			keywords: ['Walking', 'blood sugar']},
		authors: [{full_name: 'Ada Author', email: 'author@uni.example'}, {full_name: 'Sam', email: 'sam@gmail.com'}],
		choices: pool.map(({email, ...choice}) => choice),
		people: pool.map((p) => ({user_id: p.user_id, email: p.email, role: 'reviewer'})),
		expertise: [{user_id: 'a', keywords: ['walking', 'Blood Sugar', 'night workers']},
			{user_id: 'b', keywords: ['walking']}, {user_id: 'c', keywords: ['walking']},
			{user_id: 'e', keywords: ['walking']}, {user_id: 'd', keywords: ['salt']}],
		assignments: [
			{id: '1', reviewer_id: 'b', submission_id: 'q', status: 'accepted', due_date: '2026-01-01', round: 1},
			{id: '2', reviewer_id: 'b', submission_id: 'r', status: 'invited', due_date: '2027-01-01', round: 1},
			{id: '3', reviewer_id: 'c', submission_id: 'q', status: 'submitted', due_date: '2026-01-10', round: 1},
			{id: '4', reviewer_id: 'c', submission_id: 'r', status: 'submitted', due_date: '2026-01-10', round: 1},
			{id: '5', reviewer_id: 'd', submission_id: 'p', status: 'declined', due_date: '2026-01-10', round: 1}],
		reviews: [{assignment_id: '3', submitted_at: new Date('2026-01-10T22:00:00Z')},
			{assignment_id: '4', submitted_at: new Date('2026-02-01T00:00:00Z')}],
		notes: {opposed: [{name: 'ed opposed', email: '', reason: 'A dispute.'}],
			suggested: [{name: 'x', email: 'ann@north.example'}]},
	};

	test('ranks by subject, then work in hand, then timeliness, and says why', () => {
		const {ranked, flagged, excluded} = suggestReviewers(given, new Date('2026-06-01T00:00:00Z'));
		assert.deepEqual(ranked.map((p) => p.user_id), ['a', 'c', 'b', 'i', 'd']);
		assert.equal(ranked[0].why, 'Expertise matches 2 keywords: Walking, blood sugar. '
			+ 'Their expertise in the title or abstract: night workers. No review in hand. '
			+ 'No earlier review here to judge timeliness by. Suggested by the authors.');
		assert.match(ranked[1].why, /Sent 1 of 2 earlier reviews by the date due\./);
		assert.match(ranked[2].why, /2 reviews in hand, 1 overdue\./);
		assert.match(ranked[3].why, /^No expertise is recorded\./);
		assert.match(ranked[4].why, /No keyword.*Has declined this version\./);
		// Flagged for the editor to decide: opposed, and an address at an author's institution
		assert.deepEqual(flagged.map((p) => [p.user_id, p.warnings]), [
			['e', ['The authors ask that this person does not review: A dispute.']],
			['f', ['Shares the e-mail domain lab.uni.example with an author.']]]);
		assert.deepEqual(excluded.map((p) => [p.user_id, p.why]),
			[['g', 'has the same e-mail address as an author'], ['h', 'conflict of interest']]);
		assert.equal(sameAddressForm(' A+b@X.org '), 'a@x.org');
		assert.deepEqual(suggestReviewers({paper: given.paper, authors: [], choices: [], people: []}),
			{ranked: [], flagged: [], excluded: []});
	});

	test('an editor’s records give nothing about manuscripts closed to them', withSite(async (site) => {
		// editorAuthor wrote this paper; reviewer1 is asked to review it
		const own = await submitted(site);
		await site.call('editor', 'invite_reviewer', own, people.reviewer1, tomorrow());
		assert.equal(await site.count('editorAuthor', 'review_assignments'), 0);
		assert.equal(await site.count('editorAuthor', 'reviews'), 0);
		assert.equal(await site.count('editor', 'review_assignments'), 1);
		const other = await site.call('reviewer2', 'create_submission', JOURNAL, 'Another', '', 'R Two');
		await site.addFile('reviewer2', other, 'manuscript');
		await site.addFile('reviewer2', other, 'anonymised_manuscript');
		await site.send('reviewer2', other);
		const choices = await site.run('editorAuthor', 'select * from public.reviewer_choices($1)', [other]);
		const found = suggestReviewers({paper: {id: other, round: 1, title: 'Another', abstract: '', keywords: []},
			authors: [{full_name: 'R Two', email: site.email('reviewer2')}], choices,
			people: (await site.run('editorAuthor', 'select * from public.journal_people($1)', [JOURNAL])),
			assignments: await site.run('editorAuthor', 'select * from public.review_assignments')});
		const one_ = [...found.ranked, ...found.flagged].find((p) => p.user_id === people.reviewer1);
		assert.equal(one_.open, 0);
		assert.equal(found.excluded.find((p) => p.user_id === people.reviewer2).why,
			'has the same e-mail address as an author');
	}));
});

describe('manuscript numbers', () => {
	const year = new Date().getUTCFullYear();
	const numberOf = async (site, paper) => (await one(site,
		'select manuscript_number from public.submissions where id = $1', [paper])).manuscript_number;

	test('given when first sent, counted by journal and year, and kept', withSite(async (site) => {
		const unsent = await draft(site);
		assert.equal(await numberOf(site, unsent), null);
		const first = await submitted(site);
		assert.equal(await numberOf(site, first), `PILOT-${year}-0001`);
		await journalSettings(site, {abbreviation: ' j.i-m? '});
		const second = await submitted(site);
		assert.equal(await numberOf(site, second), `JIM-${year}-0002`);
		// A revision keeps it
		await decide(site, 'editor', first, 'revisions', 'Again.');
		await site.addFile('author', first, 'manuscript', 'v2');
		await site.addFile('author', first, 'anonymised_manuscript', 'v2 blind');
		await site.call('author', 'submit_revision', first, 'T', 'A', 'Done');
		assert.equal(await numberOf(site, first), `PILOT-${year}-0001`);
		// Another journal counts for itself
		const other = await site.call('author', 'create_submission', OTHER_JOURNAL, 'Elsewhere', '', 'Ada Author');
		await site.addFile('author', other, 'manuscript');
		await site.addFile('author', other, 'anonymised_manuscript');
		await site.send('author', other);
		assert.equal(await numberOf(site, other), `OTHER-${year}-0001`);
		// A number once used is passed over, even after the counter is behind it
		await site.db.query('update app.manuscript_counters set last = 0');
		await journalSettings(site, {});
		const third = await submitted(site);
		assert.equal(await numberOf(site, third), `PILOT-${year}-0002`);
		await denied(site.run('manager', 'select * from app.manuscript_counters'));
		await denied(site.run('author', `update public.submissions set manuscript_number = 'X-1'`));
	}));

	test('a refused sending uses no number, and reviewers are not given it', withSite(async (site) => {
		const paper = await draft(site);
		await assert.rejects(site.call('author', 'submit_submission', paper), /statements/);
		await declare(site, 'author', paper);
		await site.call('author', 'submit_submission', paper);
		assert.equal(await numberOf(site, paper), `PILOT-${year}-0001`);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.doesNotMatch(await everythingSeen(site, 'reviewer1', paper), /PILOT-\d{4}/);
	}));
});

describe('decision letters', () => {
	const keep = (site, who, decision, body) => site.call(who, 'save_decision_template', JOURNAL, decision, body);

	test('a manager words them, staff read them, and empty words bring back the standard', withSite(async (site) => {
		await keep(site, 'manager', 'accept', 'Yes to {title}.');
		await keep(site, 'manager', 'accept', 'Yes, {title}.');
		assert.deepEqual(await site.run('editor', 'select decision, body from public.decision_templates'),
			[{decision: 'accept', body: 'Yes, {title}.'}]);
		for (const who of ['author', 'reviewer1', 'stranger', 'otherEditor']) {
			assert.equal(await site.count(who, 'decision_templates'), 0, who);
		}
		await denied(site.count(null, 'decision_templates'));
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(keep(site, who, 'accept', 'x'));
		}
		await assert.rejects(keep(site, 'manager', 'maybe', 'x'), /check/);
		await assert.rejects(keep(site, 'manager', 'reject', 'x'.repeat(20001)), /check/);
		await keep(site, 'manager', 'accept', '  ');
		assert.equal(await site.count('editor', 'decision_templates'), 0);
		// A manager with a paper of their own open leaves the wording to another
		const own = await site.call('manager', 'create_submission', JOURNAL, 'Own', '', 'Boss');
		await site.addFile('manager', own, 'manuscript');
		await site.addFile('manager', own, 'anonymised_manuscript');
		await site.send('manager', own);
		await assert.rejects(keep(site, 'manager', 'accept', 'x'), /another manager/);
	}));

	test('are filled in with the number and the journal, never the submitter’s words', () => {
		const details = {title: 'CHEAP PILLS', number: 'J-2026-0001', journal: 'J'};
		assert.equal(fillLetter('{number} in {journal}. {title} {other}', details),
			'J-2026-0001 in J. {title} {other}');
		assert.equal(fillLetter('{number}', {journal: 'J'}), '(not numbered)');
		assert.equal(wordingFor([], 'accept'), STANDARD_LETTERS.accept);
		assert.equal(wordingFor([{decision: 'accept', body: 'Own'}], 'accept'), 'Own');
		for (const decision of ['accept', 'revisions', 'reject']) {
			assert.doesNotMatch(fillLetter(STANDARD_LETTERS[decision], details), /\{|PILLS/);
		}
		assert.equal(unfinished(STANDARD_LETTERS.reject), '[Main reasons]');
		assert.equal(unfinished(STANDARD_LETTERS.revisions), '[Editor’s points]');
		assert.equal(unfinished(STANDARD_LETTERS.accept), null);
	});
});

describe('the desk check', () => {
	const check = (site, who, paper, scope = 'yes', ethics = 'yes', anonymised = 'yes', registration = 'not_applicable',
		note_ = '') => site.call(who, 'record_screening', paper, scope, ethics, anonymised, registration, note_);

	test('is recorded by the paper’s editors and goes into the decision record', withSite(async (site) => {
		const paper = await submitted(site);
		await check(site, 'editor', paper, 'yes', 'no', 'yes', 'not_applicable', ' SECRET-DESK note ');
		await check(site, 'manager', paper);
		const rows = await site.run('editor', 'select * from public.screenings order by recorded_at');
		assert.deepEqual(rows.map((r) => [r.round, r.ethics, r.note, r.recorded_by]),
			[[1, 'no', 'SECRET-DESK note', people.editor], [1, 'yes', '', people.manager]]);
		const [entry] = await site.run('manager', `select action, actor from public.audit_log
			where action like 'desk check%' order by at limit 1`);
		assert.equal(entry.action, 'desk check of version 1: in scope yes, ethics statement no, anonymised copy yes, '
			+ 'trial registration not applicable');
		assert.equal(entry.actor, people.editor);
	}));

	test('authors, reviewers and conflicted editors neither make nor read it', withSite(async (site) => {
		const paper = await submitted(site);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		await check(site, 'editor', paper, 'yes', 'yes', 'yes', 'yes', 'SECRET-DESK');
		for (const who of ['author', 'editorAuthor', 'emailEditor', 'reviewer1', 'stranger', 'otherEditor']) {
			await denied(check(site, who, paper));
			assert.equal(await site.count(who, 'screenings'), 0, who);
		}
		await denied(check(site, null, paper));
		await denied(site.count(null, 'screenings'));
		assert.doesNotMatch(await everythingSeen(site, 'author', paper), /SECRET-DESK|desk check/);
		assert.doesNotMatch(await everythingSeen(site, 'reviewer1', paper), /SECRET-DESK|desk check/);
		await denied(site.run('editor', 'delete from public.screenings'));
	}));

	test('asks every question, and only while the paper is being considered', withSite(async (site) => {
		const unsent = await draft(site);
		await denied(check(site, 'editor', unsent));
		const paper = await submitted(site);
		for (const bad of [['maybe'], [null], ['yes', ''], ['not_applicable'], ['yes', 'yes', 'yes', null]]) {
			await assert.rejects(check(site, 'editor', paper, ...bad), /each question/, JSON.stringify(bad));
		}
		await assert.rejects(check(site, 'editor', paper, 'yes', 'yes', 'not_applicable'), /free of names/);
		await assert.rejects(check(site, 'editor', paper, 'yes', 'yes', 'yes', 'yes', 'x'.repeat(5001)), /5,000/);
		await decide(site, 'editor', paper, 'reject', 'No.');
		await denied(check(site, 'editor', paper));
	}));

	test('an open journal has no anonymised copy to check', withSite(async (site) => {
		const paper = await submitted(site);
		await check(site, 'editor', paper, 'yes', 'not_applicable', 'not_applicable', 'no');
	}, {model: 'open'}));
});

/** Every row and answer a person can get from the journal, as one text */
async function everythingSeen(site, who, paper) {
	const seen = [];
	for (const table of Object.keys(TABLES)) {
		const rows = await site.run(who, `select * from public.${table}`).catch(() => []);
		seen.push(table, JSON.stringify(rows));
	}
	for (const sql of ['select * from public.author_feedback($1)', 'select * from public.author_names($1)',
		'select * from public.reviewer_choices($1)', 'select * from public.discussion($1)']) {
		seen.push(JSON.stringify(await site.run(who, sql, [paper]).catch(() => [])));
	}
	seen.push(JSON.stringify(await site.run(who, 'select * from public.journal_people($1)', [JOURNAL]).catch(() => [])));
	return seen.join('\n');
}

describe('what a reviewer can find out about the authors', () => {
	test('nothing from the statements, in either round, under double-anonymous review', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, telling(site));
		await site.call('author', 'submit_submission', paper);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const hidden = /SECRET|Secretville|Ada Author|Sam Second|author@example|sam@example|NCT01234567|supervision|conceptualization/i;
		assert.match(await everythingSeen(site, 'editor', paper), /SECRET-FUNDER/);
		for (const stage of ['invited', 'accepted']) {
			const seen = await everythingSeen(site, 'reviewer1', paper);
			// What a reviewer may see is really being looked at
			assert.match(seen, /A made-up trial/, stage);
			assert.doesNotMatch(seen, hidden, stage);
			if (stage === 'invited') await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		}
		await site.call('reviewer1', 'submit_review', assignment, 'Fine.', '', 'accept');
		assert.doesNotMatch(await everythingSeen(site, 'reviewer1', paper), hidden);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		await state(site, 'author', paper, telling(site));
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done');
		const second = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', second, true);
		assert.doesNotMatch(await everythingSeen(site, 'reviewer1', paper), hidden);
	}));

	test('statements stay unread by reviewers under open review too', withSite(async (site) => {
		const paper = await draft(site);
		await state(site, 'author', paper, telling(site));
		await site.call('author', 'submit_submission', paper);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.doesNotMatch(await everythingSeen(site, 'reviewer1', paper), /SECRET|author@example|sam@example/);
	}, {model: 'open'}));
});

const journalSettings = (site, about) => site.call('manager', 'update_journal', JOURNAL, 'Pilot Journal',
	'1234-5679', 'desk@example.org', JSON.stringify(about));

/** Published with the telling statements; returns the public record */
async function published(site, changes = {}, about = {copyright_holder: '{authors}'}) {
	await journalSettings(site, {publisher: 'Invented Press', ...about});
	const paper = await draft(site);
	await site.call('author', 'describe_submission', paper, JSON.stringify([
		{email: site.email('author'), given_names: 'Ada', family_name: 'Author', affiliation: 'Secretville University'},
		{email: 'sam@example.org', given_names: 'Sam', family_name: 'Second'}]), 'None.', 'The funders did not take part.');
	await state(site, 'author', paper, {...telling(site), ...changes});
	await site.call('author', 'submit_submission', paper);
	await decide(site, 'editor', paper, 'accept', 'Yes.');
	await publishPaper(site, 'editor', paper, {volume: '1', issue: '2', first_page: '5', last_page: '9', doi: '10.5555/pilot.1'});
	return (await site.run(null, 'select * from public.articles where submission_id = $1', [paper]))[0];
}

describe('statements on the published record', () => {
	test('they are copied at publication, with the journal’s copyright holder', withSite(async (site) => {
		const article = await published(site);
		assert.match(article.ethics_statement, /^SECRET-ETHICS committee/);
		assert.equal(article.data_availability,
			'The data are available in a repository. https://data.secretville.example/SECRET-DATA');
		assert.match(article.ai_use, /^SECRET-AI/);
		assert.deepEqual(article.trial, {registry: 'ClinicalTrials.gov', number: 'NCT01234567'});
		assert.match(article.acknowledgements, /^SECRET-THANKS[\s\S]*porters\.$/);
		assert.deepEqual(article.funders, [{name: 'SECRET-FUNDER Foundation', grants: ['SECRET-G1', 'G2']},
			{name: 'Second <Funder> & Co', grants: []}]);
		assert.equal(article.funding, 'This work was funded by SECRET-FUNDER Foundation (grant SECRET-G1, G2); '
			+ 'Second <Funder> & Co. The funders did not take part.');
		assert.deepEqual(article.corresponding, {name: 'Ada Author', email: 'author@example.org'});
		assert.equal(article.copyright_holder, 'Ada Author, Sam Second');
		assert.deepEqual(article.author_details.map((a) => [a.name, a.family_name, a.roles, a.corresponding]), [
			['Ada Author', 'Author', ['conceptualization', 'writing-original-draft'], true],
			['Sam Second', 'Second', ['supervision'], false]]);
		// Only the chosen address, and no other author's
		assert.doesNotMatch(JSON.stringify(article), /sam@example/);
	}));

	test('an address is printed only when the authors ask, and nothing is made up', withSite(async (site) => {
		const article = await published(site, {publish_email: false, funding: {choice: 'none'},
			data: {choice: 'no_data'}, ai: {choice: 'none'}, trial: {choice: 'not_a_trial'}, acknowledgements: ' ',
			ethics: {choice: 'not_required', text: 'Only published reports were used.'}}, {});
		assert.deepEqual(article.corresponding, {name: 'Ada Author'});
		assert.doesNotMatch(JSON.stringify(article), /@/);
		assert.equal(article.copyright_holder, null);
		assert.equal(article.trial, null);
		assert.equal(article.acknowledgements, null);
		assert.deepEqual(article.funders, []);
		assert.equal(article.funding, 'The funders did not take part.');
		assert.equal(article.ethics_statement, 'Ethics approval was not required. Only published reports were used.');
		assert.equal(article.data_availability, 'Not applicable: no new data were created or analysed.');
		assert.match(article.ai_use, /no artificial intelligence tools/);
		assert.deepEqual(declarationsOf(article).map((d) => d.id),
			['ethics', 'data', 'contributions', 'funding', 'interests', 'ai', 'corresponding']);
	}));

	test('no funding and nothing written gives the plain sentence; an unregistered trial says why',
		withSite(async (site) => {
			const paper = await draft(site);
			await state(site, 'author', paper, statements(emails(site),
				{trial: {choice: 'not_registered', text: 'It began before the registry opened.'}}));
			await site.call('author', 'submit_submission', paper);
			await decide(site, 'editor', paper, 'accept', 'Yes.');
			await publishPaper(site, 'editor', paper);
			const [article] = await site.run(null, 'select * from public.articles');
			assert.equal(article.funding, 'This work received no specific funding.');
			assert.deepEqual(article.trial,
				{statement: 'This trial was not registered. It began before the registry opened.'});
		}));

	test('an imported article is given no statements and no copyright holder', withSite(async (site) => {
		await journalSettings(site, {copyright_holder: 'The Society'});
		await site.call('manager', 'import_prepare', JOURNAL, '9', null);
		await site.call('manager', 'import_article', JOURNAL, '9', JSON.stringify({title: 'Old',
			published: '2020-01-01', authors: [{name: 'Nadia Example'}]}));
		const [article] = await site.run(null, 'select * from public.articles');
		assert.deepEqual([article.copyright_holder, article.ethics_statement, article.corresponding, article.funding,
			article.funders], [null, null, null, '', []]);
		assert.deepEqual(declarationsOf(article), []);
		assert.equal(declarationsHtml(article), '');
	}));

	test('they are shown safely', withSite(async (site) => {
		const article = await published(site, {acknowledgements: '<img src=x onerror=alert(1)> "thanks"'});
		const html = declarationsHtml(article);
		for (const title of ['Ethics approval and consent', 'Trial registration', 'Data availability',
			'Author contributions', 'Funding', 'Competing interests', 'Use of artificial intelligence',
			'Acknowledgements', 'Corresponding author', 'Copyright']) assert.ok(html.includes(`<dt>${title}</dt>`), title);
		assert.ok(html.includes('Ada Author: Conceptualization, Writing – original draft.<br>Sam Second: Supervision.'));
		assert.ok(html.includes('<a href="https://clinicaltrials.gov/study/NCT01234567">ClinicalTrials.gov NCT01234567</a>'));
		assert.ok(html.includes('<a href="mailto:author@example.org">author@example.org</a>'));
		assert.ok(html.includes('Second &lt;Funder&gt; &amp; Co'));
		assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &quot;thanks&quot;'));
		assert.doesNotMatch(html, /<img|undefined|null/);
		// A hostile address or registry makes no link of its own
		const odd = declarationsHtml({corresponding: {name: 'N', email: '"><script>@x.example'},
			trial: {registry: 'javascript:alert(1)', number: 'NCT01234567'}});
		assert.doesNotMatch(odd, /<script|href="javascript|"></);
		assert.equal(trialAddress({registry: 'ClinicalTrials.gov', number: 'NCT1'}), null);
		// Thanks already at the end of the full text are not repeated
		assert.ok(!declarationsHtml({...article, full_text: {acknowledgements: 'In the text.'}})
			.includes('Acknowledgements'));
	}));

	test('the screens’ summary says what was stated', () => {
		const body = statements(['a@x.example'], {funding: {choice: 'funded', funders: [{name: 'F', grants: ['1']}]}});
		const said = Object.fromEntries(statementsSummary(body, [{email: 'a@x.example', full_name: 'A'}])
			.map((s) => [s.title, s.text]));
		assert.equal(said.Funders, 'F (grant 1)');
		assert.equal(said.Contributions, 'A: Writing – original draft');
		assert.match(said['Corresponding author'], /^A \(a@x\.example\).*not printed/);
		assert.deepEqual(statementsSummary(undefined, []), []);
	});

	test('the article XML carries them where PubMed Central looks', withSite(async (site) => {
		const article = await published(site);
		const [journal] = await site.run(null, 'select * from public.journals where id = $1', [JOURNAL]);
		const {xml} = jatsArticle({journal, article: {...article, section: 'Research', keywords: ['walking']}});
		await save('jats-statements', xml);
		readXml(xml);
		for (const piece of [
			'<contrib contrib-type="author" corresp="yes">', '<xref ref-type="corresp" rid="cor-1"/>',
			'<role vocab="credit" vocab-identifier="https://credit.niso.org/" vocab-term="Conceptualization" '
				+ 'vocab-term-identifier="https://credit.niso.org/contributor-roles/conceptualization/">Conceptualization</role>',
			'<author-notes>\n<corresp id="cor-1">Corresponding author: Ada Author, <email>author@example.org</email></corresp>',
			'<copyright-statement>© ', '<copyright-holder>Ada Author, Sam Second</copyright-holder>',
			'<related-object id="trial-1" source-type="clinical-trials-registry" source-id="ClinicalTrials.gov" '
				+ 'source-id-type="registry-name" document-id="NCT01234567" document-id-type="clinical-trial-number" '
				+ 'xlink:href="https://clinicaltrials.gov/study/NCT01234567">ClinicalTrials.gov: NCT01234567</related-object>',
			'<award-group id="award-1"><funding-source><institution-wrap><institution>SECRET-FUNDER Foundation</institution>'
				+ '</institution-wrap></funding-source><award-id>SECRET-G1</award-id><award-id>G2</award-id></award-group>',
			'<institution>Second &lt;Funder&gt; &amp; Co</institution>', '<funding-statement>This work was funded by',
			'<ack>\n<title>Acknowledgements</title>\n<p>SECRET-THANKS to the librarians.</p>\n<p>And to the porters.</p>\n</ack>',
			'<sec sec-type="data-availability">\n<title>Data availability</title>',
			'<sec sec-type="ethics-statement">', '<sec sec-type="ai-statement">',
		]) assert.ok(xml.includes(piece), piece);
		// In the order the format asks for
		const order = ['</contrib-group>', '<author-notes>', '<pub-date', '</permissions>', '<related-object', '<abstract>',
			'<funding-group>', '<ack>', '<sec sec-type="data-availability">', '<fn-group>'].map((x) => xml.indexOf(x));
		assert.deepEqual(order, [...order].sort((a, b) => a - b));
		assert.ok(!pmcCheck(xml, {pdf: true}).some((p) => /funding|competing/i.test(p.message)));
		const unsent = jatsArticle({journal, article: {...article, section: 'Research',
			trial: {statement: 'Not registered because.'}, funders: [], corresponding: {name: 'Ada Author'}}});
		await save('jats-statements-other', unsent.xml);
		assert.match(unsent.xml, /<sec sec-type="trial-registration">/);
		assert.doesNotMatch(unsent.xml, /<related-object|<award-group|<email>/);
	}));
});

describe('updating a journal that is in use', () => {
	test('drafts, open revisions, accepted, published and imported work all carry on', async () => {
		const site = await oldSite('0021');
		try {
			const make = async (title) => {
				const paper = await site.call('author', 'create_submission', JOURNAL, title, 'A', 'Ada Author');
				await site.addFile('author', paper, 'manuscript', `${title} full`);
				await site.addFile('author', paper, 'anonymised_manuscript', `${title} blind`);
				return paper;
			};
			const sent = async (title) => {
				const paper = await make(title);
				await site.call('author', 'submit_submission', paper);
				return paper;
			};
			const waiting = await make('Draft');
			const revising = await sent('Revising');
			await decide(site, 'editor', revising, 'revisions', 'Again.');
			const accepted = await sent('Accepted');
			await decide(site, 'editor', accepted, 'accept', 'Yes.');
			const printed = await sent('Printed');
			await decide(site, 'editor', printed, 'accept', 'Yes.');
			await publishPaper(site, 'editor', printed);
			await site.call('manager', 'import_prepare', JOURNAL, '1', null);
			await site.call('manager', 'import_article', JOURNAL, '1', JSON.stringify({title: 'Imported',
				published: '2019-05-01', authors: [{name: 'Sukarno'}]}));

			await site.update();

			assert.equal(await site.count(null, 'articles'), 2);
			// Manuscripts already sent in are numbered in the order they were sent;
			// drafts and imported articles are not
			const numbered = (await site.db.query(
				'select title, manuscript_number as number from public.submissions order by title')).rows;
			const year = new Date().getUTCFullYear();
			assert.deepEqual(numbered.map((r) => [r.title, r.number]), [['Accepted', `PILOT-${year}-0002`],
				['Draft', null], ['Imported', null], ['Printed', `PILOT-${year}-0003`], ['Revising', `PILOT-${year}-0001`]]);
			const [old] = await site.run(null, `select * from public.articles where title = 'Printed'`);
			assert.deepEqual([old.ethics_statement, old.funders, old.corresponding], [null, [], null]);
			// Accepted before the update: published without statements
			await publishPaper(site, 'editor', accepted);
			// A draft states them, and names in parts, before it goes
			await assert.rejects(site.call('author', 'submit_submission', waiting), /statements/);
			await site.send('author', waiting);
			// So does a revision, once
			await site.addFile('author', revising, 'manuscript', 'second');
			await site.addFile('author', revising, 'anonymised_manuscript', 'second blind');
			await assert.rejects(site.call('author', 'submit_revision', revising, 'T', 'A', 'Done'), /statements/);
			await site.ready('author', revising);
			await site.call('author', 'submit_revision', revising, 'T', 'A', 'Done');
			await decide(site, 'editor', revising, 'accept', 'Yes.');
			await publishPaper(site, 'editor', revising);
			// Imports still arrive
			await site.call('manager', 'import_prepare', JOURNAL, '2', null);
			await site.call('manager', 'import_article', JOURNAL, '2', JSON.stringify({title: 'Imported later',
				published: '2019-06-01', authors: [{name: 'Sukarno'}]}));
			assert.equal(await site.count(null, 'articles'), 5);
		} finally {
			await site.close();
		}
	});
});
