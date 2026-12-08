// The near-automatic journal, first part: the database's rules for switches,
// reports, automatic returns, the reviewers' pledge and automatic invitations;
// and the self-contained server carrying a manuscript from submission through a
// return to its invitations, across restarts. Everyone and every manuscript is
// invented. The "model" is a stand-in on a port of this computer: no real model
// is run and nothing is fetched from outside.
import {describe, test, before, after, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {freshSite, oldSite, submitted, decide, versionOf, tomorrow, denied, statements, statementsVia,
	people, JOURNAL} from './harness.mjs';
import {docx, p, h} from './fulltext-docs.mjs';
import {PLEDGE} from '../app/statements.js';
import {namesIn} from '../app/screen/names.js';
import {manuscript} from '../app/screen/text.js';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ON = {active: true, auto_return: true, auto_invite: true};

// --- Helpers for the database's own tests -------------------------------------

/** As the self-contained server does: the program itself, with nobody named */
const system = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
const announce = (site) => system(site, `select app.system_service(true, 'invented', true, true, null)`);
const one = async (site, sql, params = []) => (await site.db.query(sql, params)).rows[0];
const stateOf = async (site, paper) => one(site, `select st.* from public.screening_states st
	join public.submissions s on s.id = st.submission_id and s.round = st.round where st.submission_id = $1`, [paper]);
const statusOf = async (site, paper) => (await one(site, 'select status from public.submissions where id = $1', [paper])).status;
const save = (site, settings, who = 'manager') => site.call(who, 'save_automation', JOURNAL, JSON.stringify(settings));
const switchOn = async (site, settings = {}) => {
	await announce(site);
	await save(site, {...ON, ...settings});
};

let people_ = 200;
/** Somebody with their own address, so that nothing ties them to the authors */
async function person(site, name, {email = `${name}@${name}.example`, knows, listed = true} = {}) {
	const userId = id(people_ += 1);
	people[name] = userId;
	await site.db.query('insert into auth.users (id, email) values ($1, $2)', [userId, email]);
	if (listed) {
		await site.db.query('insert into public.reviewer_pool values ($1, $2, $3)', [JOURNAL, userId, `Dr ${name}`]);
	}
	if (knows) {
		await site.db.query('insert into public.reviewer_expertise values ($1, $2, $3)', [JOURNAL, userId, knows]);
	}
	return userId;
}
/** Only the reviewers a test makes are on the list */
const emptyList = (site) => site.db.query('delete from public.reviewer_pool');

/**
 * A manuscript sent by "author". `extension` is the kind of both files.
 * @param {{coauthors?: object[], affiliation?: string, keywords?: string[], extension?: string,
 *   pledge?: boolean, who?: string, notes?: object[], title?: string}} [given]
 */
async function sent(site, {coauthors = [], affiliation, keywords = ['sleep'], extension = 'docx', pledge = true,
	who = 'author', notes, title = 'An invented study of sleep'} = {}) {
	const paper = await site.call(who, 'create_submission', JOURNAL, title, 'An invented abstract.',
		'Ada Author', JSON.stringify(coauthors));
	if (affiliation) {
		await site.db.query('update public.submission_authors set affiliation = $2 where submission_id = $1 and position = 1',
			[paper, affiliation]);
	}
	if (keywords) await site.call(who, 'classify', paper, null, keywords);
	if (notes) await site.call(who, 'save_editor_notes', paper, '', '[]', JSON.stringify(notes));
	await files(site, paper, extension, who);
	await site.ready(who, paper);
	if (pledge) await site.call(who, 'pledge_review', paper, PLEDGE, keywords ?? []);
	await site.call(who, 'submit_submission', paper);
	return paper;
}
async function files(site, paper, extension = 'docx', who = 'author') {
	for (const kind of ['manuscript', 'anonymised_manuscript']) {
		const place = await site.call(who, 'add_file', paper, kind, extension);
		await site.upload(who, place, `${kind} ${paper} ${randomUUID()}`);
	}
}

const ITEM = {key: 'numbers.arithmetic:0a1b2c3d', source: 'rules', title: 'Arithmetic',
	ask: 'Check these figures.', passages: [{where: 'Results', quote: 'zebrafinch 50 of 200 (35%)'}]};
const REPORTS = {
	PASS: {status: 'PASS', message: 'Nothing found.', notes: [], items: []},
	RETURN: {status: 'RETURN', message: 'Please correct each point.', notes: [], items: [ITEM]},
	HOLD: {status: 'WITH_EDITOR', message: 'An editor will look.', notes: [], items: []},
	NOT_ENOUGH_INFO: {status: 'WITH_EDITOR', message: 'An editor will look.', notes: [], items: []},
};
/** The server handing a report to the database */
async function report(site, paper, outcome, {early = false, author = REPORTS[outcome], editor = {checks: []},
	others = {}, version, round} = {}) {
	const s = await one(site, 'select round, version from public.submissions where id = $1', [paper]);
	const [row] = await system(site, `select app.system_screening_result($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb,
		$8::jsonb) as done`, [paper, round ?? s.round, version ?? s.version, early, outcome, JSON.stringify(author),
		JSON.stringify(editor), JSON.stringify(others)]);
	return row.done;
}
const invite = async (site, paper) => (await system(site, 'select app.system_invite($1) as said', [paper]))[0].said;
/** The server's check of the copy for reviewers, then the invitations */
async function inviteChecked(site, paper, found = []) {
	const first = await invite(site, paper);
	if (first.state !== 'check') return first;
	await system(site, 'select app.system_copy_check($1, $2, $3, $4::jsonb)',
		[paper, first.round, first.sha256, JSON.stringify(found)]);
	return invite(site, paper);
}
const invited = async (site, paper, statuses = ['invited', 'accepted', 'submitted']) =>
	(await site.db.query(`select a.reviewer_id, p.full_name, a.status, a.id from public.review_assignments a
		left join public.reviewer_pool p on p.user_id = a.reviewer_id
		where a.submission_id = $1 and a.status = any ($2) order by p.full_name`, [paper, statuses])).rows;
const names = async (site, paper, statuses) => (await invited(site, paper, statuses)).map((r) => r.full_name);
const candidates = async (site, paper) => (await site.db.query(`select p.full_name from app.candidates($1)
	with ordinality as c (id, n) join public.reviewer_pool p on p.user_id = c.id order by c.n`, [paper]))
	.rows.map((r) => r.full_name);
const revise = async (site, paper, {extension = 'docx', disputes} = {}) => {
	const s = await one(site, 'select title, abstract from public.submissions where id = $1', [paper]);
	await files(site, paper, extension);
	if (disputes) await site.call('author', 'dispute_screening', paper, JSON.stringify(disputes), false);
	await site.call('author', 'submit_revision', paper, s.title, s.abstract, 'Corrected.', 'None.', '', '[]');
};

/** A fresh journal for each test of a group */
function withSite(use, options) {
	return async () => {
		const site = await freshSite(options);
		try {
			await use(site);
		} finally {
			await site.close();
		}
	};
}

// --- Switches ----------------------------------------------------------------

describe('the switches', () => {
	test('an existing journal is unchanged: nothing is screened, asked or invited', withSite(async (site) => {
		await announce(site);
		const paper = await submitted(site); // PDF files, no pledge
		assert.equal(await statusOf(site, paper), 'submitted');
		assert.equal((await system(site, 'select * from public.screening_states')).length, 0);
		assert.equal((await system(site, 'select * from app.system_wanted()')).length, 0);
		assert.equal((await system(site, 'select * from app.system_invitable()')).length, 0);
		await assert.rejects(site.call('author', 'pledge_review', paper, PLEDGE, []), /not allowed/);
		await assert.rejects(site.call('editor', 'overrule_screening', paper, 2, 'pass'), /switched off/);
	}));

	test('only a server that runs the checks lets automation be switched on', withSite(async (site) => {
		await assert.rejects(save(site, {active: true}), /self-contained server/);
		// Other settings may be kept while it is off
		await save(site, {reviewers: 3});
		await announce(site);
		await save(site, {active: true});
		const kept = await one(site, 'select * from public.automation');
		assert.deepEqual([kept.active, kept.auto_return, kept.auto_invite, kept.return_early, kept.model_returns,
			kept.require_readable, kept.reviewers, kept.replace_days, kept.review_days, kept.open_limit],
		[true, false, false, false, false, true, 3, 7, 21, 2]);
	}));

	test('a model’s points hold, advise or return: never two at once', withSite(async (site) => {
		await announce(site);
		await save(site, {active: true});
		const wanted = async () => (await system(site, 'select model_advice, model_returns from app.system_wanted()'))[0];
		await sent(site, {pledge: false});
		assert.deepEqual(await wanted(), {model_advice: true, model_returns: false});
		await save(site, {model_advice: false});
		assert.deepEqual(await wanted(), {model_advice: false, model_returns: false});
		await assert.rejects(save(site, {model_advice: true, model_returns: true}), /advice only and also return/);
		// Choosing that they return ends their being advice
		await save(site, {model_advice: true});
		await save(site, {model_returns: true});
		assert.deepEqual(await wanted(), {model_advice: false, model_returns: true});
		await assert.rejects(system(site, 'update public.automation set model_advice = true'), /model_points_one_way/);
		await denied(save(site, {model_advice: true}, 'editor'));
	}));

	test('only a manager without a conflicting paper changes them, and only sensible values', withSite(async (site) => {
		await announce(site);
		for (const who of ['editor', 'author', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(save(site, {active: true}, who));
		}
		for (const bad of [null, [], 'on', {active: 'yes'}, {active: 1}, {reviewers: '2'}, {reviewers: 2.5},
			{reviewers: 0}, {reviewers: 7}, {replace_days: -1}, {review_days: 2}, {open_limit: 999999999},
			{open_limit: 1e300}, {journal_id: JOURNAL}, {['active; drop table public.journals']: true},
			{reviewers: null}, {active: true, extra: 'x'.repeat(3000)}]) {
			await assert.rejects(save(site, bad), undefined, JSON.stringify(bad)?.slice(0, 60));
		}
		assert.equal((await system(site, 'select * from public.automation')).length, 0);
		await site.call('manager', 'create_submission', JOURNAL, 'A paper of the manager', '', 'Mo Manager', '[]');
		await save(site, {active: true});
		const paper = (await one(site, 'select id from public.submissions')).id;
		await files(site, paper, 'docx', 'manager');
		await site.send('manager', paper);
		await assert.rejects(save(site, {active: false}), /another manager/);
	}));

	test('what the service says is told to staff, and to authors only in outline', withSite(async (site) => {
		await denied(site.call(null, 'screening_service', JOURNAL));
		assert.deepEqual(await site.call('author', 'screening_service', JOURNAL),
			{present: false, running: false, model: 'unknown'});
		await system(site, `select app.system_service(true, 'secret-model', false, false, 'it is asleep')`);
		assert.deepEqual(await site.call('author', 'screening_service', JOURNAL),
			{present: true, running: true, model: 'unreachable'});
		assert.equal((await site.call('editor', 'screening_service', JOURNAL)).model_name, 'secret-model');
		await system(site, `update app.screening_service set seen_at = now() - interval '1 hour'`);
		assert.equal((await site.call('editor', 'screening_service', JOURNAL)).running, false);
		await system(site, `select app.system_service(false, null, false, null, null)`);
		assert.equal((await site.call('author', 'screening_service', JOURNAL)).model, 'none');
	}));
});

// --- Who may run the program's own steps -------------------------------------

const SYSTEM = [
	`app.system_service(true, 'x', true, true, null)`, 'app.system_wanted()', `app.system_moved_on('${id(1)}', 1)`,
	`app.system_waiting('${id(1)}', 1, true)`,
	`app.system_screening_result('${id(1)}', 1, 1, false, 'PASS', '{}', '{}', '{}')`,
	`app.system_copy_check('${id(1)}', 1, 'x', '[]')`, 'app.system_invitable()', `app.system_invite('${id(1)}')`,
	'app.system_expire()',
	'app.system_clock()',
	'app.system_nominations()',
	"app.system_nomination_sent('a@example.org', false)",
	'app.system_to_prepare()',
	"app.system_prepared_file('00000000-0000-4000-8000-000000000000', 1, '00000000-0000-4000-8000-000000000000', 1, 'a')",
	"app.system_prepared_text('00000000-0000-4000-8000-000000000000', 1, '{}', '[]')",
	"app.system_prepared_proof('00000000-0000-4000-8000-000000000000', 1)",
	"app.system_prepared('00000000-0000-4000-8000-000000000000', 1, '[]')",
	'app.system_proof_reminders()',
	'app.system_means(false, false)',
];

describe('the program’s own steps', () => {
	test('no visitor, person or hosted service may run them, even if the right were granted by mistake', withSite(async (site) => {
		const as = (role, sub, sql) => site.db.transaction(async (tx) => {
			await tx.exec(`set local role ${role}`);
			await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]);
			return tx.query(`select * from ${sql}`);
		});
		for (const sql of SYSTEM) {
			await denied(as('anon', '', sql));
			await denied(as('authenticated', people.manager, sql));
			await denied(as('service_role', '', sql));
		}
		await site.db.exec(`grant usage on schema app to anon, service_role;
			grant execute on all functions in schema app to anon, authenticated, service_role`);
		for (const sql of SYSTEM) {
			await denied(as('anon', '', sql));
			await denied(as('authenticated', people.manager, sql));
			await denied(as('service_role', '', sql));
		}
		// Nor the owner, while a person is named
		await denied(site.db.transaction(async (tx) => {
			await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [people.manager]);
			return tx.query('select app.system_expire()');
		}));
		assert.equal((await system(site, 'select app.system_expire() as n'))[0].n, 0);
	}));

	test('every one of them is a definer’s function in the list tested here', withSite(async (site) => {
		const rows = await system(site, `select p.proname, p.prosecdef, p.proconfig from pg_proc p
			join pg_namespace n on n.oid = p.pronamespace
			where n.nspname = 'app' and p.proname like 'system\\_%' and p.proname <> 'system_only' order by 1`);
		assert.deepEqual(rows.map((r) => r.proname),
			SYSTEM.map((s) => s.slice(4, s.indexOf('('))).sort());
		for (const row of rows) {
			assert.equal(row.prosecdef, true, row.proname);
			assert.deepEqual(row.proconfig, ['search_path=pg_catalog, pg_temp'], row.proname);
		}
	}));

	test('nobody reads or writes the engine’s work, the editors’ report or the notices sent', withSite(async (site) => {
		for (const table of ['app.screening_jobs', 'app.screening_answers', 'app.editor_reports',
			'app.screening_service', 'app.screening_told']) {
			await denied(site.run('manager', `select * from ${table}`));
			await denied(site.run('manager', `delete from ${table}`));
		}
		for (const table of ['automation', 'screening_states', 'author_reports', 'screening_disputes', 'copy_checks',
			'automatic_invitations', 'invitation_gaps', 'review_pledges', 'reviewer_standing']) {
			await denied(site.run(null, `select * from public.${table}`));
			await denied(site.run('manager', `delete from public.${table}`));
		}
	}));
});

// --- Sending, and the pledge --------------------------------------------------

describe('sending a manuscript with automation on', () => {
	test('a PDF is refused with the reason, unless the journal does not ask for a readable file', withSite(async (site) => {
		await switchOn(site);
		await assert.rejects(sent(site, {extension: 'pdf'}), /Word \(\.docx\) or plain text.*cannot read the text of a PDF/);
		await save(site, {require_readable: false});
		const paper = await sent(site, {extension: 'pdf', title: 'Another invented study'});
		assert.equal((await stateOf(site, paper)).state, 'reading');
		await report(site, paper, 'RETURN');
		await save(site, {require_readable: true});
		// A revision is asked the same
		await assert.rejects(revise(site, paper, {extension: 'pdf'}), /cannot read/);
		await revise(site, paper);
		assert.equal((await stateOf(site, paper)).round, 2);
	}));

	test('the promise to review is needed, in exactly these words, and is recorded with its date', withSite(async (site) => {
		await switchOn(site);
		await assert.rejects(sent(site, {pledge: false}), /agree to review at least four/);
		const paper = (await one(site, `select id from public.submissions where status = 'draft'`)).id;
		for (const words of [null, '', 'yes', PLEDGE.replace('four', 'one'), `${PLEDGE} `]) {
			await assert.rejects(site.call('author', 'pledge_review', paper, words, []), /as it is worded now/);
		}
		for (const who of ['stranger', 'editor', 'manager', 'reviewer1', null]) {
			await denied(site.call(who, 'pledge_review', paper, PLEDGE, []));
		}
		await assert.rejects(site.call('author', 'pledge_review', paper, PLEDGE, Array(500).fill('x')), /thirty/);
		assert.equal((await one(site, 'select app.pledge_wording() as w')).w, PLEDGE);
		await emptyList(site);
		await site.call('author', 'pledge_review', paper, PLEDGE, [' Sleep ', 'shift work', 'sleep']);
		// Nobody joins by a promise made for something not yet sent
		assert.equal(await one(site, 'select 1 from public.reviewer_pool'), undefined);
		await site.call('author', 'submit_submission', paper);
		const pledge = await one(site, 'select * from public.review_pledges where submission_id = $1', [paper]);
		assert.equal(pledge.wording, PLEDGE);
		assert.ok(pledge.agreed_at instanceof Date && pledge.joined_at instanceof Date);
		assert.equal(pledge.papers, 4);
		assert.deepEqual((await one(site, 'select * from public.reviewer_pool')).full_name, 'Ada Author');
		assert.ok((await one(site, 'select keywords from public.reviewer_expertise where user_id = $1', [people.author]))
			.keywords.length >= 2);
		const log = await system(site, 'select action from public.audit_log where submission_id = $1', [paper]);
		assert.ok(log.some((e) => e.action === `promise to review agreed: ${PLEDGE}`));
		// Read by its maker alone
		assert.equal(await site.count('author', 'review_pledges'), 1);
		assert.equal(await site.count('manager', 'review_pledges'), 0);
		assert.equal(await site.count('reviewer1', 'review_pledges'), 0);
	}));

	test('no promise is asked where invitations are not automatic', withSite(async (site) => {
		await switchOn(site, {auto_invite: false});
		const paper = await sent(site, {pledge: false});
		assert.equal((await stateOf(site, paper)).state, 'reading');
		assert.equal((await system(site, 'select * from public.review_pledges')).length, 0);
		await report(site, paper, 'PASS');
		assert.deepEqual(await invite(site, paper), {state: 'off'});
	}));
});

// --- What follows from a report -----------------------------------------------

describe('what follows from a report', () => {
	let site;
	beforeEach(async () => {
		site = await freshSite();
		await switchOn(site);
	});
	afterEach(() => site.close());

	test('a pass is recorded once, and the authors are shown it', async () => {
		const paper = await sent(site);
		assert.deepEqual((await system(site, 'select submission_id from app.system_wanted()')).map((w) => w.submission_id), [paper]);
		assert.equal(await report(site, paper, 'PASS'), 'passed');
		assert.equal(await report(site, paper, 'RETURN'), 'done');
		assert.equal((await stateOf(site, paper)).state, 'passed');
		assert.equal(await statusOf(site, paper), 'submitted');
		assert.equal(await site.count('author', 'author_reports'), 1);
		assert.equal((await system(site, 'select * from app.system_wanted()')).length, 0);
	});

	test('a report of a manuscript that has changed, moved on or never waited is not taken', async () => {
		const paper = await sent(site);
		const version = await versionOf(site, paper);
		await site.call('editor', 'update_submission', paper, version, 'A new title', 'x');
		assert.equal(await report(site, paper, 'RETURN', {version}), 'stale');
		assert.equal(await report(site, paper, 'PASS', {round: 2}), 'stale');
		await site.call('author', 'withdraw_submission', paper);
		assert.equal(await report(site, paper, 'PASS'), 'stale');
		assert.equal((await stateOf(site, paper)).state, 'reading');
		assert.equal((await one(site, 'select app.system_moved_on($1, 1) as m', [paper])).m, true);
		await save(site, {active: false});
		assert.equal(await report(site, paper, 'PASS'), 'off');
	});

	test('a report that is not one is refused whole', async () => {
		const paper = await sent(site);
		for (const given of [{author: []}, {author: {}}, {author: {items: 'x'}}, {editor: []}, {others: {a: 'not an id'}},
			{others: {a: 5}}, {author: {...REPORTS.PASS, message: 'x'.repeat(1_100_000)}}]) {
			await assert.rejects(report(site, paper, 'PASS', given), /not a report/, Object.keys(given)[0]);
		}
		await assert.rejects(report(site, paper, 'REJECT', {author: REPORTS.PASS}), /not a report/);
		assert.equal((await stateOf(site, paper)).state, 'reading');
	});

	test('a failing paper goes back as a return recorded as automatic, never a rejection', async () => {
		const paper = await sent(site, {coauthors: [{name: 'Una Unconfirmed', email: 'una@nowhere.example'}]});
		assert.equal(await report(site, paper, 'RETURN'), 'returned');
		assert.equal(await statusOf(site, paper), 'revisions_requested');
		const decision = await one(site, 'select * from public.decisions where submission_id = $1', [paper]);
		assert.deepEqual([decision.decision, decision.automatic, decision.decided_by], ['revisions', true, null]);
		assert.match(decision.letter_to_author, /Arithmetic[\s\S]*zebrafinch/);
		const entry = await one(site, `select * from public.audit_log where submission_id = $1 and action like 'automatic:%'`, [paper]);
		assert.equal(entry.actor, null);
		assert.match(entry.action, /returned to the authors.*nothing was rejected/);
		// The rules of the table themselves forbid anything else
		for (const [decision_, automatic, by] of [['reject', true, null], ['accept', true, null],
			['revisions', false, null], ['revisions', true, people.editor]]) {
			await assert.rejects(site.db.query(`insert into public.decisions (submission_id, decided_by, decision,
				letter_to_author, automatic) values ($1, $2, $3, 'x', $4)`, [paper, by, decision_, automatic]),
			/violates check constraint/);
		}
		const mail = await system(site, `select to_email, subject, body from public.messages where kind = 'returned' order by to_email`);
		assert.equal(mail.length, 2);
		assert.match(mail[0].body, /^Your manuscript "An invented study of sleep" was returned[\s\S]*zebrafinch/);
		// An address no account has confirmed is told neither title nor passage
		assert.equal(mail[1].to_email, 'una@nowhere.example');
		assert.doesNotMatch(mail[1].body + mail[1].subject, /invented study|zebrafinch|Arithmetic/);
		assert.equal((await system(site, `select * from public.messages where kind = 'decision'`)).length, 0);
		const feedback = await site.run('author', 'select * from public.author_feedback($1)', [paper]);
		assert.equal(feedback[0].source, 'Decision: returned');
		assert.equal(await site.count('author', 'author_reports'), 1);
		assert.equal(await site.count('author', 'screening_states'), 1);
		for (const who of ['reviewer1', 'stranger', 'otherEditor']) {
			assert.equal(await site.count(who, 'author_reports'), 0, who);
			assert.equal(await site.count(who, 'screening_states'), 0, who);
		}
	});

	test('after three automatic returns it goes to an editor', async () => {
		const paper = await sent(site);
		for (let n = 1; n <= 3; n += 1) {
			assert.equal(await report(site, paper, 'RETURN'), 'returned', `return ${n}`);
			await revise(site, paper);
		}
		assert.equal(await report(site, paper, 'RETURN'), 'held');
		assert.equal(await statusOf(site, paper), 'submitted');
		assert.equal((await system(site, 'select * from public.decisions where automatic')).length, 3);
		const kept = await site.call('editor', 'screening_report', paper, 4);
		assert.match(kept.report.held_because, /three times/);
		// The authors are not shown a report that nothing came of
		assert.equal(await site.count('author', 'author_reports', 'round = 4'), 0);
		const told = await system(site, `select to_email from public.messages where kind = 'screening_held'`);
		assert.ok(told.length > 0);
		assert.ok(told.every((m) => /manager|editor/.test(m.to_email)));
	});

	test('where automatic return is off, or somebody has acted already, an editor decides', async () => {
		await save(site, {auto_return: false});
		const first = await sent(site);
		assert.equal(await report(site, first, 'RETURN'), 'held');
		assert.match((await site.call('editor', 'screening_report', first, 1)).report.held_because, /switched off/);
		await save(site, {auto_return: true});
		const second = await sent(site, {title: 'Second invented study'});
		await site.call('editor', 'invite_reviewer', second, people.reviewer1, tomorrow());
		assert.equal(await report(site, second, 'RETURN'), 'held');
		assert.equal(await statusOf(site, second), 'submitted');
	});

	test('a held paper says nothing of why to its authors, and one notice goes to each editor', async () => {
		const paper = await sent(site);
		const secret = {checks: [{id: 'retraction.authors', result: 'review', detail: 'quillfeather'}]};
		assert.equal(await report(site, paper, 'HOLD', {editor: secret}), 'held');
		const seen = JSON.stringify([await site.run('author', 'select * from public.author_reports'),
			await site.run('author', 'select * from public.screening_states'),
			await site.run('author', 'select * from public.messages'),
			await site.run('author', 'select * from public.author_feedback($1)', [paper])]);
		assert.doesNotMatch(seen, /quillfeather|retraction/);
		await denied(site.call('author', 'screening_report', paper, 1));
		const told = await system(site, `select to_email from public.messages where kind = 'screening_held'`);
		assert.equal(new Set(told.map((m) => m.to_email)).size, told.length);
		await system(site, `select app.tell_editors($1, 'screening_held', 'x', 'y')`, [paper]);
		assert.equal((await system(site, `select * from public.messages where kind = 'screening_held'`)).length, told.length);
	});

	test('returned early on the rules alone only where the journal says so', async () => {
		const paper = await sent(site);
		assert.equal(await report(site, paper, 'RETURN', {early: true}), 'wait');
		assert.equal((await stateOf(site, paper)).state, 'reading');
		await save(site, {return_early: true});
		assert.equal((await system(site, 'select return_early from app.system_wanted()'))[0].return_early, true);
		assert.equal(await report(site, paper, 'HOLD', {early: true}), 'wait');
		assert.equal(await report(site, paper, 'PASS', {early: true}), 'wait');
		assert.equal(await report(site, paper, 'RETURN', {early: true}), 'returned');
		assert.equal((await one(site, 'select app.system_moved_on($1, 1) as m', [paper])).m, true);
	});

	test('the editors’ report names an unpublished manuscript only to someone who may open it', async () => {
		const secret = await sent(site, {title: 'Marmalade secret draft'});
		const paper = await sent(site, {title: 'The one being read'});
		const editor = {checks: [{id: 'similarity.other-1', title: 'Shared wording with: Manuscript [other-1]',
			detail: '40% of the words read are shared. The titles are nearly the same.'}]};
		await report(site, paper, 'HOLD', {editor, others: {'other-1': secret}});
		const open = await site.call('editor', 'screening_report', paper, 1);
		assert.deepEqual(open.others, {'other-1': 'Marmalade secret draft'});
		assert.doesNotMatch(JSON.stringify(open.report), /Marmalade/);
		// An editor who declared a conflict on the other manuscript, and one asked to
		// review it, learn nothing of it
		await site.call('editor', 'declare_conflict', secret);
		const closed = await site.call('editor', 'screening_report', paper, 1);
		assert.deepEqual(closed.others, {'other-1': null});
		assert.doesNotMatch(JSON.stringify(closed), /Marmalade|titles are nearly/);
		assert.match(closed.report.checks[0].detail, /a manuscript you may not open/);
		assert.match(open.report.checks[0].detail, /titles are nearly the same/);
		assert.equal((await site.call('manager', 'screening_report', paper, 1)).others['other-1'], 'Marmalade secret draft');
		// Nobody conflicted on the manuscript itself reads its report
		await site.call('editor', 'declare_conflict', paper);
		for (const who of ['editor', 'author', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'screening_report', paper, 1));
		}
		await denied(site.call('manager', 'screening_report', paper, 2));
	});
});

// --- Disputes and overruling ---------------------------------------------------

describe('an author who disagrees, and an editor who overrules', () => {
	let site;
	let paper;
	beforeEach(async () => {
		site = await freshSite();
		await switchOn(site);
		paper = await sent(site);
		await report(site, paper, 'RETURN');
	});
	afterEach(() => site.close());
	const dispute = (points, send = true, who = 'author') =>
		site.call(who, 'dispute_screening', paper, JSON.stringify(points), send);
	const overrule = async (action, who = 'editor', version) =>
		site.call(who, 'overrule_screening', paper, version ?? await versionOf(site, paper), action);

	test('a point said not to apply sends the paper to an editor, with the words', async () => {
		await dispute([{key: ITEM.key, why: '  The percentage is of those analysed. '}]);
		assert.equal(await statusOf(site, paper), 'submitted');
		const state = await stateOf(site, paper);
		assert.deepEqual([state.state, state.disputed], ['held', true]);
		const [kept] = await site.run('editor', 'select * from public.screening_disputes');
		assert.deepEqual([kept.why, kept.title, kept.sent], ['The percentage is of those analysed.', 'Arithmetic', true]);
		assert.equal((await system(site, `select * from public.messages where kind = 'returned' and sent_at is null`)).length, 0);
		assert.ok((await system(site, `select * from public.messages where kind = 'screening_held'`)).length > 0);
		// Nothing more to dispute while it is with the editor
		await denied(dispute([{key: ITEM.key, why: 'again'}]));
	});

	test('only an author, only points in the report, only a few honest words', async () => {
		for (const who of ['editor', 'manager', 'reviewer1', 'stranger', null]) {
			await denied(dispute([{key: ITEM.key, why: 'no'.repeat(3)}], true, who));
		}
		for (const bad of [null, {}, 'x', [null], [5], [{key: ITEM.key}], [{why: 'because'}], [{key: 5, why: 'because'}],
			[{key: 'writing.steering:1', why: 'because'}], [{key: ITEM.key, why: 'no'}], [{key: ITEM.key, why: '   '}],
			[{key: ITEM.key, why: 'x'.repeat(501)}], [{key: ITEM.key, why: `hidden${String.fromCharCode(0x202e)}words`}],
			Array(101).fill({key: ITEM.key, why: 'because'})]) {
			await assert.rejects(dispute(bad), undefined, JSON.stringify(bad)?.slice(0, 80));
		}
		await assert.rejects(dispute([]), /say which point/);
		assert.equal(await statusOf(site, paper), 'revisions_requested');
		assert.equal((await system(site, 'select * from public.screening_disputes')).length, 0);
	});

	test('once an editor has answered a point, the next version is judged afresh; checking again keeps it with the editor', async () => {
		await dispute([{key: ITEM.key, why: 'It is of those analysed.'}]);
		await overrule('again');
		assert.deepEqual((await system(site, 'select disputed from app.system_wanted()'))[0].disputed, [ITEM.key]);
		await report(site, paper, 'HOLD');
		await decide(site, 'editor', paper, 'revisions', 'I have read your answer; please correct it all the same.');
		await revise(site, paper);
		assert.deepEqual((await system(site, 'select disputed from app.system_wanted()'))[0].disputed, []);
	});

	test('answers written to a return and never sent are dropped when it is taken back', async () => {
		await dispute([{key: ITEM.key, why: 'It is of those analysed.'}], false);
		await overrule('pass');
		assert.equal((await system(site, 'select * from public.screening_disputes')).length, 0);
	});

	test('kept for the next version, it goes with it to the engine, and editors see it only then', async () => {
		await dispute([{key: ITEM.key, why: 'It is of those analysed.'}], false);
		assert.equal(await site.count('editor', 'screening_disputes'), 0);
		assert.equal(await site.count('author', 'screening_disputes'), 1);
		await revise(site, paper);
		assert.equal(await site.count('editor', 'screening_disputes'), 1);
		const [wanted] = await system(site, 'select * from app.system_wanted()');
		assert.deepEqual([wanted.round, wanted.disputed], [2, [ITEM.key]]);
		await report(site, paper, 'HOLD');
		assert.equal((await stateOf(site, paper)).state, 'held');
	});

	test('a return is taken back in one step and the paper goes on to review, with the record', async () => {
		await overrule('pass');
		assert.equal(await statusOf(site, paper), 'submitted');
		const state = await stateOf(site, paper);
		assert.deepEqual([state.state, state.automatic], ['passed', false]);
		assert.ok((await one(site, 'select withdrawn_at from public.decisions')).withdrawn_at);
		assert.equal((await system(site, `select * from public.messages where kind = 'returned' and sent_at is null`)).length, 0);
		const entry = await one(site, `select actor, action from public.audit_log where action like 'automated outcome overruled%'`);
		assert.equal(entry.actor, people.editor);
		assert.match(entry.action, /passed for review/);
		await assert.rejects(overrule('pass'), /already passed/);
		await overrule('hold');
		assert.equal((await stateOf(site, paper)).state, 'held');
		await assert.rejects(overrule('hold'), /already held/);
	});

	test('the older button that takes a decision back works on a return too', async () => {
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		const state = await stateOf(site, paper);
		assert.deepEqual([state.state, state.automatic], ['held', false]);
		assert.equal((await system(site, `select * from public.messages where kind = 'returned' and sent_at is null`)).length, 0);
	});

	test('a held paper is returned with the report in one step, which is the editor’s decision', async () => {
		await overrule('pass');
		await overrule('hold');
		await overrule('return');
		assert.equal(await statusOf(site, paper), 'revisions_requested');
		const decision = await one(site, 'select * from public.decisions where withdrawn_at is null');
		assert.deepEqual([decision.automatic, decision.from_report, decision.decided_by], [false, true, people.editor]);
		// It can be disputed like the automatic one
		await dispute([{key: ITEM.key, why: 'It is of those analysed.'}]);
		assert.equal((await stateOf(site, paper)).state, 'held');
	});

	test('nobody else overrules, not on a stale page, and not a person’s own decision', async () => {
		for (const who of ['author', 'reviewer1', 'stranger', 'otherEditor', 'editorAuthor', null]) {
			if (who === 'editorAuthor') await site.call('editorAuthor', 'declare_conflict', paper).catch(() => {});
			await denied(overrule('pass', who));
		}
		await assert.rejects(overrule('pass', 'editor', 1), /changed by someone else/);
		await assert.rejects(overrule('reject'), /only a return|choose to/);
		await assert.rejects(overrule('hold'), /only a return/);
		await overrule('pass');
		await assert.rejects(overrule('nonsense'), /choose to pass/);
		await decide(site, 'editor', paper, 'revisions', 'My own letter.');
		await assert.rejects(overrule('pass'), /only a return made from the automated checks/);
		await assert.rejects(dispute([{key: ITEM.key, why: 'because'}]), /only a return made from the automated checks/);
		// The editor's decision stays readable to the authors after a later return
		await revise(site, paper);
		await report(site, paper, 'RETURN');
		const feedback = await site.run('author', 'select * from public.author_feedback($1)', [paper]);
		assert.deepEqual(feedback.map((f) => f.source), ['Decision: returned', 'Decision: revisions']);
		assert.equal(feedback[1].body, 'My own letter.');
	});

	test('checking again starts a new reading', async () => {
		await overrule('pass');
		await overrule('again');
		const state = await stateOf(site, paper);
		assert.deepEqual([state.state, state.reported, state.attempt], ['reading', false, 2]);
		assert.equal((await system(site, 'select attempt from app.system_wanted()'))[0].attempt, 2);
	});

	test('an editor who acts while it is still being read is not overridden by the report', async () => {
		const other = await sent(site, {title: 'Still being read'});
		await site.call('editor', 'overrule_screening', other, await versionOf(site, other), 'pass');
		assert.equal(await report(site, other, 'RETURN'), 'kept');
		assert.equal(await statusOf(site, other), 'submitted');
		assert.equal((await stateOf(site, other)).state, 'passed');
		assert.ok(await site.call('editor', 'screening_report', other, 1));
		assert.equal(await site.count('author', 'author_reports', 'submission_id = $1', [other]), 0);
	});
});

// --- Who is invited ------------------------------------------------------------

describe('choosing reviewers', () => {
	let site;
	beforeEach(async () => {
		site = await freshSite();
		await switchOn(site, {reviewers: 2});
		await emptyList(site);
	});
	afterEach(() => site.close());
	const passed = async (given) => {
		const paper = await sent(site, given);
		// The author who sends it joins the list; here only the invented others count
		assert.equal(await report(site, paper, 'PASS'), 'passed');
		return paper;
	};

	test('best subject match first, then least in hand; nobody without a match', async () => {
		await person(site, 'both', {knows: ['sleep', 'nursing']});
		await person(site, 'one', {knows: ['sleep']});
		await person(site, 'busy', {knows: ['sleep']});
		await person(site, 'words', {knows: ['invented study']});
		await person(site, 'none', {knows: ['volcanoes']});
		await person(site, 'blank');
		const other = await passed({keywords: ['sleep'], title: 'An earlier one'});
		await site.call('editor', 'invite_reviewer', other, people.busy, tomorrow());
		const paper = await passed({keywords: ['sleep', 'nursing']});
		const order = await candidates(site, paper);
		assert.deepEqual(order, ['Dr both', 'Dr one', 'Dr busy', 'Dr words']);
	});

	test('never an author, a listed co-author, a namesake, staff, a conflict or the unconfirmed', async () => {
		for (const name of ['plain', 'listed', 'namesake', 'unconfirmed', 'declared', 'plus']) {
			await person(site, name, {knows: ['sleep']});
		}
		await site.db.query(`update public.reviewer_pool set full_name = 'Ada  AUTHOR' where user_id = $1`, [people.namesake]);
		await site.db.query('update auth.users set email_confirmed_at = null where id = $1', [people.unconfirmed]);
		await site.db.query(`insert into public.reviewer_pool values ($1, $2, 'Eve Editor') on conflict do nothing`,
			[JOURNAL, people.editor]);
		await site.db.query(`insert into public.reviewer_expertise values ($1, $2, '{sleep}')`, [JOURNAL, people.editor]);
		const paper = await passed({coauthors: [{name: 'Lee Listed', email: 'listed@listed.example'},
			{name: 'Pat Plus', email: 'plus+review@plus.example'}]});
		await site.db.query(`insert into public.conflicts values ($1, $2, 'declared')`, [paper, people.declared]);
		assert.deepEqual(await candidates(site, paper), ['Dr plain']);
	});

	test('never anyone who has written with an author in this journal', async () => {
		await person(site, 'once', {knows: ['sleep']});
		await person(site, 'free', {knows: ['sleep']});
		await sent(site, {coauthors: [{name: 'Once Together', email: 'once@once.example'}], title: 'Written together'});
		const paper = await passed();
		assert.deepEqual(await candidates(site, paper), ['Dr free']);
		// A draft that names somebody, which anyone could write, excludes nobody
		await site.call('author', 'create_submission', JOURNAL, 'A draft', '', 'Ada Author',
			JSON.stringify([{name: 'Free Person', email: 'free@free.example'}]));
		assert.deepEqual(await candidates(site, paper), ['Dr free']);
	});

	test('never the same institution, by affiliation or by the domain of an address', async () => {
		await person(site, 'campus', {knows: ['sleep']});
		await person(site, 'domain', {email: 'x@med.uni-lake.example', knows: ['sleep']});
		await person(site, 'open', {email: 'someone@gmail.com', knows: ['sleep']});
		await person(site, 'apart', {knows: ['sleep']});
		for (const [name, place] of [['campus', 'School of Nursing, University of the Lake, Townsville'],
			['apart', 'Department of Medicine, University of the Hills']]) {
			await sent(site, {who: 'stranger', title: `Earlier by ${name}`, keywords: ['x']}).then(async (earlier) => {
				await site.db.query(`update public.submission_authors set email = $2, user_id = $3, affiliation = $4,
					full_name = $5, family_name = $5 where submission_id = $1 and position = 1`,
				[earlier, `${name}@${name}.example`, people[name], place, `Dr ${name}`]);
			});
		}
		const paper = await sent(site, {affiliation: 'Department of Medicine, UNIVERSITY OF THE LAKE',
			coauthors: [{name: 'Gee Mail', email: 'friend@gmail.com'}, {name: 'U Colleague', email: 'u@uni-lake.example'}]});
		const got = await candidates(site, paper);
		assert.ok(!got.includes('Dr campus') && !got.includes('Dr domain'), got.join());
		assert.ok(got.includes('Dr open') && got.includes('Dr apart'), got.join());
	});

	test('never somebody the authors ask to leave out', async () => {
		await person(site, 'byaddress', {knows: ['sleep']});
		await person(site, 'byname', {knows: ['sleep']});
		await person(site, 'other', {knows: ['sleep']});
		const paper = await passed({notes: [
			{name: 'Somebody', email: 'byaddress@byaddress.example', reason: ''},
			{name: 'DR  Byname', email: '', reason: 'a dispute'}]});
		assert.deepEqual(await candidates(site, paper), ['Dr other']);
	});

	test('never two people reviewing each other’s current manuscripts', async () => {
		await person(site, 'swap', {knows: ['sleep']});
		await person(site, 'other', {knows: ['sleep']});
		// "swap" wrote a manuscript that this author is reviewing
		const theirs = await sent(site, {who: 'stranger', title: 'Their manuscript', keywords: ['x']});
		await site.db.query(`update public.submission_authors set email = 'swap@swap.example', user_id = $2,
			full_name = 'Dr swap', family_name = 'Dr swap' where submission_id = $1`, [theirs, people.swap]);
		await site.db.query('insert into public.reviewer_pool values ($1, $2, $3) on conflict do nothing',
			[JOURNAL, people.author, 'Ada Author']);
		const held = await site.call('editor', 'invite_reviewer', theirs, people.author, tomorrow());
		const paper = await passed({title: 'My manuscript'});
		assert.deepEqual(await candidates(site, paper), ['Dr other']);
		// Once the other request is over, they may be asked
		await site.call('editor', 'cancel_assignment', held);
		assert.deepEqual((await candidates(site, paper)).sort(), ['Dr other', 'Dr swap']);
	});

	test('nobody beyond the limit of open reviews, or who paused or left', async () => {
		await person(site, 'full', {knows: ['sleep']});
		await person(site, 'paused', {knows: ['sleep']});
		await person(site, 'gone', {knows: ['sleep']});
		await save(site, {open_limit: 1});
		const first = await passed({title: 'First'});
		await site.call('editor', 'invite_reviewer', first, people.full, tomorrow());
		await site.call('paused', 'set_reviewer_standing', JOURNAL, 'paused');
		await site.call('gone', 'set_reviewer_standing', JOURNAL, 'left');
		const paper = await passed({title: 'Second'});
		assert.deepEqual(await candidates(site, paper), []);
		for (const who of ['paused', 'gone']) {
			await assert.rejects(site.call('editor', 'invite_reviewer', paper, people[who], tomorrow()), /paused or left/);
		}
		const choices = await site.run('editor', 'select * from public.reviewer_choices($1)', [paper]);
		assert.equal(choices.find((c) => c.user_id === people.paused).problem, 'has paused reviewing');
		assert.equal(choices.find((c) => c.user_id === people.gone).problem, 'has left the reviewer list');
		await site.call('paused', 'set_reviewer_standing', JOURNAL, 'active');
		assert.deepEqual(await candidates(site, paper), ['Dr paused']);
	});

	test('a person’s own place: only they change it, and see their counts', async () => {
		await person(site, 'me', {knows: ['sleep']});
		for (const who of ['stranger', 'editor', null]) {
			await denied(site.call(who, 'set_reviewer_standing', JOURNAL, 'paused'));
		}
		await assert.rejects(site.call('me', 'set_reviewer_standing', JOURNAL, 'asleep'), /choose/);
		assert.equal(await site.call('stranger', 'my_reviewing', JOURNAL), null);
		const paper = await passed();
		await inviteChecked(site, paper);
		const mine = await site.call('me', 'my_reviewing', JOURNAL);
		assert.deepEqual([mine.standing, mine.pledged, mine.done, mine.open], ['active', 0, 0, 1]);
		await site.call('me', 'set_reviewer_standing', JOURNAL, 'left');
		assert.equal(await one(site, 'select 1 from public.reviewer_expertise where user_id = $1', [people.me]), undefined);
		// The request they already have stays theirs to answer
		const [asked] = await invited(site, paper);
		await site.call('me', 'respond_to_invitation', asked.id, true, null).catch(async () => {
			const words = await site.call('me', 'review_undertaking', asked.id);
			await site.call('me', 'respond_to_invitation', asked.id, true, words);
		});
		assert.equal((await invited(site, paper))[0].status, 'accepted');
		const author = await site.call('author', 'my_reviewing', JOURNAL);
		assert.deepEqual([author.pledged, author.wording], [4, PLEDGE]);
	});

	test('staff are given counts only of manuscripts they may open', async () => {
		await person(site, 'rev', {knows: ['sleep']});
		const paper = await passed({coauthors: [{name: 'Eli Editor-Author', email: site.email('editorAuthor')}]});
		await inviteChecked(site, paper);
		const row = async (who) => (await site.run(who, 'select * from public.reviewer_commitments($1)', [JOURNAL]))
			.find((r) => r.user_id === people.rev);
		assert.equal((await row('editor')).open_now, 1);
		// An editor who wrote the manuscript cannot tell who reviews it
		assert.equal((await row('editorAuthor')).open_now, 0);
		for (const who of ['author', 'reviewer1', 'rev', 'stranger', 'otherEditor', null]) {
			await denied(site.run(who, 'select * from public.reviewer_commitments($1)', [JOURNAL]));
		}
		assert.equal(await site.count('editorAuthor', 'automatic_invitations'), 0);
		assert.equal(await site.count('editorAuthor', 'copy_checks'), 0);
	});
});

describe('inviting, replacing and telling the editor', () => {
	let site;
	let paper;
	beforeEach(async () => {
		site = await freshSite();
		await switchOn(site, {reviewers: 2, replace_days: 5, review_days: 14});
		await emptyList(site);
		for (const name of ['ann', 'bea', 'cal', 'dee']) await person(site, name, {knows: ['sleep']});
		paper = await sent(site);
	});
	afterEach(() => site.close());

	test('nobody is invited before it passes, or before the copy is checked for names', async () => {
		assert.deepEqual(await invite(site, paper), {state: 'not_waiting'});
		await report(site, paper, 'HOLD');
		assert.deepEqual(await invite(site, paper), {state: 'not_waiting'});
		await site.call('editor', 'overrule_screening', paper, await versionOf(site, paper), 'pass');
		const first = await invite(site, paper);
		assert.equal(first.state, 'check');
		assert.equal((await invited(site, paper)).length, 0);
		// A check of other contents counts for nothing
		await system(site, `select app.system_copy_check($1, 1, 'other', '[]')`, [paper]);
		assert.equal((await invite(site, paper)).state, 'check');
		const done = await inviteChecked(site, paper);
		assert.deepEqual([done.state, done.invited], ['done', 2]);
	});

	test('as many as configured, once, with due date, mail and record', async () => {
		await report(site, paper, 'PASS');
		await inviteChecked(site, paper);
		for (let i = 0; i < 3; i += 1) assert.deepEqual(await invite(site, paper), {state: 'enough'});
		const rows = await system(site, 'select due_date - current_date as days, status from public.review_assignments');
		assert.deepEqual(rows.map((r) => [r.days, r.status]), [[14, 'invited'], [14, 'invited']]);
		assert.equal((await system(site, `select * from public.messages where kind = 'invitation'`)).length, 2);
		const log = await system(site, `select actor from public.audit_log where action = 'automatic: reviewer invited'`);
		assert.deepEqual(log.map((e) => e.actor), [null, null]);
		assert.equal(await site.count('editor', 'automatic_invitations'), 2);
		// A reviewer learns nothing new: no state, report, check or mark of it
		const [one_] = await invited(site, paper);
		const who = Object.keys(people).find((k) => people[k] === one_.reviewer_id);
		for (const table of ['screening_states', 'author_reports', 'automatic_invitations', 'invitation_gaps',
			'copy_checks', 'screening_disputes']) {
			assert.equal(await site.count(who, table), 0, table);
		}
		await denied(site.call(who, 'screening_report', paper, 1));
	});

	test('a declined invitation is replaced at once, an unanswered one after the days set', async () => {
		await report(site, paper, 'PASS');
		await inviteChecked(site, paper);
		const [first, second] = await invited(site, paper);
		const who = (row) => Object.keys(people).find((k) => people[k] === row.reviewer_id);
		await site.call(who(first), 'respond_to_invitation', first.id, false, null);
		assert.equal((await invite(site, paper)).invited, 1);
		assert.equal((await system(site, 'select app.system_expire() as n'))[0].n, 0);
		await system(site, `update public.review_assignments set invited_at = invited_at - interval '6 days' where id = $1`, [second.id]);
		await system(site, `update public.automatic_invitations set invited_at =
			(select invited_at from public.review_assignments r where r.id = assignment_id)`);
		assert.equal((await system(site, 'select app.system_expire() as n'))[0].n, 1);
		assert.equal((await system(site, 'select app.system_expire() as n'))[0].n, 0);
		assert.equal((await one(site, 'select status from public.review_assignments where id = $1', [second.id])).status, 'cancelled');
		assert.equal((await invite(site, paper)).invited, 1);
		const all = await system(site, 'select reviewer_id from public.review_assignments');
		assert.equal(new Set(all.map((r) => r.reviewer_id)).size, 4);
	});

	test('what an editor asked is never ended by the program', async () => {
		const mine = await site.call('editor', 'invite_reviewer', paper, people.ann, tomorrow());
		await report(site, paper, 'PASS');
		assert.equal((await inviteChecked(site, paper)).invited, 1);
		await system(site, `update public.review_assignments set invited_at = invited_at - interval '60 days' where id = $1`, [mine]);
		assert.equal((await system(site, 'select app.system_expire() as n'))[0].n, 0);
		assert.equal((await one(site, 'select status from public.review_assignments where id = $1', [mine])).status, 'invited');
	});

	test('when nobody suitable is left the editors are told once, and somebody new is asked later', async () => {
		await system(site, `delete from public.reviewer_pool where full_name <> 'Dr ann'`);
		await report(site, paper, 'PASS');
		assert.deepEqual(await inviteChecked(site, paper), {state: 'done', invited: 1, short: 'nobody'});
		await invite(site, paper);
		await invite(site, paper);
		const [gap] = await site.run('editor', 'select * from public.invitation_gaps');
		assert.deepEqual([gap.reason, gap.missing], ['nobody', 1]);
		const told = await system(site, `select to_email from public.messages where kind = 'reviewer_short'`);
		assert.equal(new Set(told.map((m) => m.to_email)).size, told.length);
		assert.ok(told.length > 0);
		// A gap is looked into again a minute later, not at every turn
		const waiting = async () => (await system(site, 'select * from app.system_invitable() as x (id)')).length;
		assert.equal(await waiting(), 0);
		await system(site, `update public.invitation_gaps set tried_at = now() - interval '2 minutes'`);
		assert.equal(await waiting(), 1);
		await person(site, 'late', {knows: ['sleep']});
		assert.equal((await invite(site, paper)).invited, 1);
		assert.equal((await system(site, 'select * from public.invitation_gaps')).length, 0);
		assert.equal(await waiting(), 0);
	});

	test('a name in the copy stops the invitations until an editor has read it', async () => {
		await report(site, paper, 'PASS');
		const found = [{who: 'Ada Author', where: 'Title', quote: 'by Ada Author'}];
		assert.deepEqual(await inviteChecked(site, paper, found), {state: 'done', invited: 0, short: 'names'});
		// The program cannot talk itself round, and only the editors may
		await system(site, `select app.system_copy_check($1, 1, app.copy_sha($1, 1), '[]')`, [paper]);
		assert.equal((await invite(site, paper)).short, 'names');
		for (const who of ['author', 'reviewer1', 'stranger', null]) {
			await denied(site.call(who, 'confirm_anonymised', paper));
		}
		await site.call('editor', 'confirm_anonymised', paper);
		assert.equal((await invite(site, paper)).invited, 2);
		// A copy replaced afterwards is checked afresh
		const place = await site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'docx');
		await site.upload('editor', place, 'a new copy');
		await system(site, `update public.review_assignments set status = 'declined'`);
		assert.equal((await invite(site, paper)).state, 'check');
	});

	test('holding a passed paper takes back what nobody has answered', async () => {
		await report(site, paper, 'PASS');
		await inviteChecked(site, paper);
		await site.call('editor', 'overrule_screening', paper, await versionOf(site, paper), 'hold');
		assert.equal((await invited(site, paper)).length, 0);
		assert.deepEqual(await invite(site, paper), {state: 'not_waiting'});
		assert.equal((await system(site, `select * from public.messages where kind = 'invitation' and sent_at is null`)).length, 0);
	});

	test('a decision taken back does not set the journal inviting again', async () => {
		await report(site, paper, 'PASS');
		await inviteChecked(site, paper);
		await decide(site, 'editor', paper, 'reject', 'No.');
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		assert.deepEqual(await invite(site, paper), {state: 'not_waiting'});
		assert.equal((await system(site, 'select * from app.system_invitable()')).length, 0);
	});

	test('a version that follows reviews is left to the editor', async () => {
		await report(site, paper, 'PASS');
		await inviteChecked(site, paper);
		const [first] = await invited(site, paper);
		const who = Object.keys(people).find((k) => people[k] === first.reviewer_id);
		const words = await site.call(who, 'review_undertaking', first.id);
		await site.call(who, 'respond_to_invitation', first.id, true, words);
		await site.call(who, 'submit_review', first.id, 'Comments.', '', 'major_revisions');
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await revise(site, paper);
		assert.equal(await report(site, paper, 'PASS'), 'passed');
		assert.deepEqual(await invite(site, paper), {state: 'not_waiting'});
		assert.equal((await system(site, 'select * from app.system_invitable()')).length, 0);
	});

	test('where review is not anonymous no copy is checked', async () => {
		await system(site, `update public.journals set review_model = 'single_anonymous'`);
		await report(site, paper, 'PASS');
		assert.equal((await invite(site, paper)).invited, 2);
	});

	test('the editor is told of a held version, not of each automatic round trip', async () => {
		await site.db.query('insert into public.handling values ($1, $2)', [paper, people.editor]);
		await report(site, paper, 'RETURN');
		await revise(site, paper);
		assert.equal((await system(site, `select * from public.messages where kind = 'revision'`)).length, 0);
		await report(site, paper, 'HOLD');
		const told = await system(site, `select to_email from public.messages where kind = 'screening_held'`);
		assert.deepEqual(told.map((m) => m.to_email), [site.email('editor')]);
		// A conflict declared since means the notice is not sent
		await site.call('editor', 'declare_conflict', paper);
		await system(site, `update public.journals set mail_since = now() - interval '1 day'`);
		const claimed = await system(site, 'select * from public.store_claim_mail(50)');
		assert.ok(!claimed.some((m) => m.to_email === site.email('editor') && /waiting for an editor/.test(m.subject)));
	});
});

describe('an installed journal', () => {
	test('is brought up to date with everything off and its records as they were', async () => {
		const site = await oldSite('0033');
		try {
			// Statements as they were then
			const paper = await submitted(site);
			await decide(site, 'editor', paper, 'revisions', 'An old letter.');
			await site.update();
			assert.equal((await system(site, 'select * from public.automation')).length, 0);
			const decision = await one(site, 'select * from public.decisions');
			assert.deepEqual([decision.automatic, decision.from_report, decision.decided_by], [false, false, people.editor]);
			assert.equal((await site.run('author', 'select * from public.author_feedback($1)', [paper]))[0].body, 'An old letter.');
		} finally {
			await site.close();
		}
	});
});

// --- Names in the copy for reviewers -------------------------------------------

describe('looking for authors’ names in the copy for reviewers', () => {
	const authors = [{full_name: 'Amina Zawadi Example', given_names: 'Amina Zawadi', family_name: 'Example',
		email: 'amina@lake.example', orcid: '0000-0002-1825-0097'}];
	const look = (pasted, unshown = [], who = authors) =>
		namesIn(manuscript({title: 'A study', pasted}), unshown, who);
	for (const [name, text] of [['written out', 'Methods\nAs Amina Example showed, it works.'],
		['family name first', 'Methods\nEXAMPLE AMINA collected the data.'],
		['initials', 'Methods\nData were checked by A.Z. Example.'],
		['the family name alone', 'Methods\nThe Example laboratory ran the tests.'],
		['accented and broken by invisible characters', `Methods\nAm${String.fromCharCode(0x00ad)}ína Exam${String.fromCharCode(0x200b)}ple wrote.`],
		['an e-mail address', 'Methods\nWrite to AMINA@lake.example for data.'],
		['an ORCID identifier', 'Methods\nSee orcid.org/0000-0002-1825-0097 for more.'],
		['a full name in the references', 'Methods\nSee [1].\nReferences\n1. Amina Example. Earlier work.']]) {
		test(`finds a name ${name}`, () => assert.equal(look(text).length, 1, text));
	}
	test('looks in headers and properties, and leaves self-citation by initials alone', () => {
		assert.equal(look('Methods\nNothing here.', [{label: 'The file’s properties', text: 'Amina Example'}]).length, 1);
		assert.equal(look('Methods\nNothing here.', [{label: 'A header or footer', text: 'Example et al.'}]).length, 1);
		assert.deepEqual(look('Methods\nSee [1].\nReferences\n1. Example AZ. Earlier work.',
			[{label: 'The Word file’s text', text: 'Example AZ. Earlier work.'}]), []);
	});
	test('does not take an ordinary word for a name, and reads other scripts', () => {
		assert.deepEqual(look('Methods\nfor example, we counted. Examples follow.'), []);
		assert.deepEqual(look('Methods\nNothing to see.', [], [{full_name: 'Li Na'}]), []);
		assert.equal(look('Methods\n本研究由王小明完成。', [], [{full_name: '王小明'}]).length, 1);
		assert.equal(look('Methods\nأجرى الدراسة أحمد حسن وحده.', [], [{full_name: 'أحمد حسن'}]).length, 1);
	});
});

// --- The self-contained server, end to end ------------------------------------

const BODY = `Introduction
Blood pressure is often poorly controlled in the invented district studied here [1]. Earlier invented work from the same district suggested that written reminders handed out at the pharmacy counter might help, although that work had no comparison group and followed people for a short while only. We therefore set out to compare reminders sent by telephone message with the usual advice given at the end of a clinic visit.
Methods
Adults were randomly assigned using a computer-generated sequence with opaque envelopes. The trial was registered with ClinicalTrials.gov (NCT00000000). The ethics committee approved the protocol and participants gave informed consent. The primary outcome was systolic pressure after six months. The sample size was calculated for 90% power. The study was open-label. A statistical analysis plan was written. Funding came from an invented grant. Nurses who measured pressure used one validated cuff at every visit and recorded the reading twice after a period of seated rest. Participants who missed a visit were telephoned once and then visited at home by a community worker. Records were kept on paper and entered into a spreadsheet by two clerks who worked apart from one another and compared their entries at the end of each week.
Results
Of 200 participants, 50 of 200 (25%) reached the target. Adverse events were uncommon. The CONSORT flow diagram is shown. The mean fall was 7.4 mmHg [2]. Most missed visits happened during the harvest, when many households were away from town for several weeks, and nearly all of those people returned later in the year.
Discussion
A limitation is the single site. Another is that the clerks knew which group each person was in. The findings may not apply to larger towns, where telephone coverage and pharmacy access differ a good deal from what we found here, and a further trial in several districts would be needed before any programme is changed.
Data availability
Data are available on reasonable request.
Competing interests
The authors declare no competing interests.
References
1. First invented reference. https://doi.org/10.5555/one
2. Second invented reference. https://doi.org/10.5555/two`;
const WRONG = BODY.replace('(25%)', '(35%)');
const HEADINGS = /^(Introduction|Methods|Results|Discussion|Data availability|Competing interests|References)$/;
/**
 * The same manuscript in wording of its own: a made-up word after every few, so
 * that it shares no long run with another. The figures are left together.
 */
const unlike = (text, token) => text.split('\n').map((line) => {
	if (HEADINGS.test(line) || /^\d\. /.test(line)) return line;
	let n = 0;
	return line.replace(/50 of 200 \(\d+%\)|\S+/g, (found) => ((n += 1) % 3 ? found : `${found} ${token}`));
}).join('\n');
const word = (text) => docx({body: text.split('\n').map((line) => (HEADINGS.test(line) ? h(1, line) : p(line))).join('')});
const ABSTRACT = 'Of 200 participants, 25% reached the target and pressure fell by 7.4 mmHg.';
const PASSWORD = 'a long made-up password';

describe('the self-contained server', () => {
	let folder;
	let model;
	let running;
	let journal;
	let manager;
	let author;
	const reviewers = {};
	const asked = [];
	let modelAway = false;
	let modelSlow = false;
	const logged = [];

	const visitor = () => {
		const kept = new Map();
		const storage = browserStorage(() => ({getItem: (k) => kept.get(k) ?? null,
			setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}));
		const site = createServerSite({base: running.address.replace(/\/$/, ''), storage});
		return site;
	};
	const signIn = async (email) => {
		const site = visitor();
		await site.auth.signIn(email, PASSWORD);
		return site;
	};
	const until = async (what, why = 'it did not happen') => {
		for (let i = 0; i < 600; i += 1) {
			const value = await what();
			if (value) return value;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		throw new Error(`${why}\n${logged.join('\n')}`);
	};
	const own = (sql, params) => running.data.own(sql, params);
	const open = async () => {
		running = await start({dataDir: folder, log: (line) => logged.push(line), automationEvery: 100});
	};
	/** Signs everyone in again: a restart gives another port */
	const everyone = async () => {
		manager = await signIn('manager@example.org');
		author = await signIn('ada@ada.example');
	};
	async function submit(title, text, {keywords = ['hypertension']} = {}) {
		const paper = await author.store.rpc('create_submission', {p_journal: journal, p_title: title,
			p_abstract: ABSTRACT, p_author_name: 'Ada Author', p_coauthors: '[]'});
		await author.store.rpc('classify', {p_submission: paper, p_section: null, p_keywords: keywords});
		await upload(paper, text);
		await statementsVia(author.store, paper);
		await author.store.rpc('pledge_review', {p_submission: paper, p_words: PLEDGE, p_subjects: keywords});
		await author.store.rpc('submit_submission', {p_submission: paper});
		return paper;
	}
	async function upload(paper, text, blind = `${text}\n`) {
		for (const [kind, contents] of [['manuscript', text], ['anonymised_manuscript', blind]]) {
			const place = await author.store.rpc('add_file', {p_submission: paper, p_kind: kind, p_extension: 'docx'});
			await author.store.upload(place, word(contents));
		}
	}
	const state = (paper) => own(`select st.state, st.round, st.waiting from public.screening_states st
		join public.submissions s on s.id = st.submission_id and s.round = st.round where st.submission_id = $1`, [paper])
		.then((rows) => rows[0]);
	const reaches = (paper, wanted) => until(async () => (await state(paper))?.state === wanted && state(paper),
		`${paper} did not become ${wanted}`);

	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-automation-'));
		model = createServer((request, response) => {
			const parts = [];
			request.on('data', (part) => parts.push(part));
			request.on('end', () => {
				if (modelAway) {
					response.writeHead(503);
					response.end('{}');
					return;
				}
				if (request.method === 'GET') {
					response.writeHead(200);
					response.end('{"data":[]}');
					return;
				}
				asked.push(JSON.parse(Buffer.concat(parts).toString()));
				// Takes the question and never answers
				if (modelSlow) return;
				response.writeHead(200, {'content-type': 'application/json'});
				response.end(JSON.stringify({choices: [{finish_reason: 'stop',
					message: {content: JSON.stringify({state: 'read', points: []})}}]}));
			});
		});
		await new Promise((resolve) => model.listen(0, '127.0.0.1', resolve));
		await writeFile(path.join(folder, 'rw.csv'), 'Record ID,Title,Author,OriginalPaperDOI,RetractionNature\n'
			+ '1,Unrelated invented work,Some Person,10.5555/zzz,Retraction\n');
		await writeFile(path.join(folder, 'settings.json'), JSON.stringify({port: 0, screening: {
			retractionWatch: 'rw.csv', model: {url: `http://127.0.0.1:${model.address().port}/v1`, model: 'invented'}}}));
		await open();
		manager = visitor();
		await manager.auth.setup({journal: 'Automatic Journal', slug: 'auto', review_model: 'double_anonymous',
			email: 'manager@example.org', password: PASSWORD});
		[{id: journal}] = await manager.store.select('journals', {slug: 'auto'});
		for (const [name, email, role] of [['Ada', 'ada@ada.example', 'author'], ['Rui', 'rui@rui.example', 'reviewer'],
			['Noor', 'noor@noor.example', 'reviewer'], ['Li', 'li@li.example', 'reviewer']]) {
			const {link} = await manager.auth.invite(email, {role, name});
			const person_ = visitor();
			await person_.auth.accept(link.split('#/link/')[1], PASSWORD);
			if (role === 'reviewer') {
				reviewers[name] = person_;
				await person_.store.rpc('set_expertise', {p_journal: journal, p_user: person_.auth.user().id,
					p_keywords: ['hypertension']});
			} else author = person_;
		}
		await until(async () => (await manager.store.rpc('screening_service', {p_journal: journal})).running);
		await manager.store.rpc('save_automation', {p_journal: journal, p_settings: JSON.stringify(
			{...ON, return_early: false, reviewers: 2})});
	});
	after(async () => {
		await running?.close();
		model?.closeAllConnections();
		model?.close();
		if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});

	let paper;
	test('says that it is running and that the model answers', async () => {
		const service = await until(async () => {
			const s = await manager.store.rpc('screening_service', {p_journal: journal});
			return s.model === 'ready' && s;
		});
		assert.deepEqual([service.running, service.model_name, service.retraction], [true, 'invented', true]);
	});

	test('nobody signed in reaches the program’s own steps or records through the server', async () => {
		for (const fn of ['system_expire', 'system_service', 'candidates', 'app.system_expire']) {
			await assert.rejects(manager.store.rpc(fn, {}), undefined, fn);
		}
		for (const table of ['editor_reports', 'screening_jobs', 'screening_told']) {
			await assert.rejects(manager.store.select(table), undefined, table);
		}
		await assert.rejects(visitor().store.rpc('screening_service', {p_journal: journal}), /not allowed|permission/);
		await assert.rejects(visitor().store.select('screening_states'), /not allowed|permission/);
		await assert.rejects(author.store.rpc('save_automation', {p_journal: journal, p_settings: '{"active": false}'}),
			/not allowed/);
	});

	test('a paper with a figure that does not agree is returned to its author by itself', async () => {
		paper = await submit('A randomised trial of invented reminders', WRONG);
		await reaches(paper, 'returned');
		const [s] = await author.store.select('submissions', {id: paper});
		assert.equal(s.status, 'revisions_requested');
		const [mine] = await author.store.select('author_reports', {submission_id: paper});
		assert.equal(mine.report.status, 'RETURN');
		assert.match(JSON.stringify(mine.report.items), /35%/);
		assert.equal((await own(`select * from public.messages where kind = 'returned'`)).length, 1);
		assert.equal((await own('select * from public.review_assignments')).length, 0);
		await assert.rejects(author.store.rpc('screening_report', {p_submission: paper, p_round: 1}), /not allowed/);
		const seen = await manager.store.rpc('screening_report', {p_submission: paper, p_round: 1});
		assert.equal(seen.outcome, 'RETURN');
	});

	test('corrected and sent again, it passes and reviewers are invited', async () => {
		asked.length = 0;
		await upload(paper, BODY);
		await author.store.rpc('submit_revision', {p_submission: paper, p_title: 'A randomised trial of invented reminders',
			p_abstract: ABSTRACT, p_response: 'The percentage is corrected.', p_competing: 'None.', p_funding: '',
			p_authors: '[]'});
		await reaches(paper, 'passed');
		assert.ok(asked.length > 0);
		const rows = await until(async () => {
			const found = await own(`select reviewer_id, status from public.review_assignments where submission_id = $1`, [paper]);
			return found.length === 2 && found;
		});
		assert.ok(rows.every((r) => r.status === 'invited'));
		assert.equal((await own('select ok from public.copy_checks where submission_id = $1', [paper]))[0].ok, true);
		assert.equal((await own(`select * from public.messages where kind = 'invitation'`)).length, 2);
	});

	test('after a restart nothing is done twice', async () => {
		const count = async () => own(`select (select count(*) from public.review_assignments) as asked,
			(select count(*) from public.messages) as mail, (select count(*) from public.decisions) as decisions,
			(select count(*) from public.audit_log) as log`).then((rows) => rows[0]);
		const before_ = await count();
		asked.length = 0;
		await running.close();
		await open();
		await everyone();
		await running.automation.kick();
		await running.automation.kick();
		await running.screening.whenIdle();
		assert.deepEqual(await count(), before_);
		assert.equal(asked.length, 0);
	});

	test('a rule problem goes back at once where the journal says so, and the model’s reading is given up', async () => {
		await manager.store.rpc('save_automation', {p_journal: journal, p_settings: JSON.stringify({return_early: true})});
		modelSlow = true;
		asked.length = 0;
		try {
			const quick = await submit('A quickly returned supposed study', unlike(WRONG, 'quokka'));
			await reaches(quick, 'returned');
			await until(() => running.screening.unfinished().length === 0);
			assert.equal((await own('select * from app.screening_jobs where submission_id = $1', [quick])).length, 0);
			const [kept] = await own('select early, report from app.editor_reports where submission_id = $1', [quick]);
			assert.equal(kept.early, true);
			assert.match(kept.report.reasons.join(' '), /rules alone/);
			assert.doesNotMatch(kept.report.reasons.join(' '), /No language model is set up/);
		} finally {
			modelSlow = false;
			await manager.store.rpc('save_automation', {p_journal: journal, p_settings: JSON.stringify({return_early: false})});
		}
	});

	test('a model that is away is said to be, nothing passes, and a restart takes the paper up again', async () => {
		modelAway = true;
		const other = await submit('Another report about imagined prompts', unlike(BODY, 'narwhal'));
		await until(async () => (await state(other))?.waiting);
		assert.equal((await manager.store.rpc('screening_service', {p_journal: journal})).model, 'unreachable');
		assert.equal((await state(other)).state, 'reading');
		await running.close();
		modelAway = false;
		await open();
		await everyone();
		await until(async () => (await state(other)).state !== 'reading');
	});

	test('an author’s name in the copy for reviewers stops the invitation until an editor has looked', async () => {
		const text = unlike(BODY, 'okapi');
		const third = await author.store.rpc('create_submission', {p_journal: journal, p_title: 'A third study of nothing real',
			p_abstract: ABSTRACT, p_author_name: 'Ada Author', p_coauthors: '[]'});
		await author.store.rpc('classify', {p_submission: third, p_section: null, p_keywords: ['hypertension']});
		await upload(third, text, `${text}\nCorrespondence: Ada Author`);
		await statementsVia(author.store, third);
		await author.store.rpc('pledge_review', {p_submission: third, p_words: PLEDGE, p_subjects: []});
		await author.store.rpc('submit_submission', {p_submission: third});
		const got = await until(async () => (await state(third)).state !== 'reading' && state(third));
		if (got.state !== 'passed') {
			await manager.store.rpc('overrule_screening', {p_submission: third,
				p_expected_version: (await manager.store.select('submissions', {id: third}))[0].version, p_action: 'pass'});
		}
		await until(async () => (await own(`select reason from public.invitation_gaps where submission_id = $1`, [third]))[0]?.reason === 'names');
		assert.equal((await own('select * from public.review_assignments where submission_id = $1', [third])).length, 0);
		await manager.store.rpc('confirm_anonymised', {p_submission: third});
		await until(async () => (await own('select * from public.review_assignments where submission_id = $1', [third])).length > 0);
	});

	test('said nothing to the log about any fault', () => {
		assert.deepEqual(logged.filter((line) => /could not|failed|error/i.test(line)), []);
	});
});
