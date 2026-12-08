// Shared by the tests of the editorial pipeline. Everyone and every manuscript is
// invented; the program's part is played by calling the functions the server calls.
import {randomUUID} from 'node:crypto';
import {freshSite, versionOf, people, JOURNAL} from './harness.mjs';
import {PLEDGE} from '../app/statements.js';

export const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ON = {active: true, auto_return: true, auto_invite: true};
export const ALL = {...ON, notices: true, release_reviews: true, clock: true, subject_fallback: true,
	prepare: true, reviewers: 2, replace_days: 3, review_days: 30};

export const rows = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
export const one = async (site, sql, params = []) => (await rows(site, sql, params))[0];
export const statusOf = async (site, paper) =>
	(await one(site, 'select status from public.submissions where id = $1', [paper])).status;
export const mail = async (site, kind) =>
	rows(site, 'select to_email, to_staff, subject, body from public.messages where kind = $1 order by to_email', [kind]);

export const announce = (site) => rows(site, `select app.system_service(true, 'invented', true, true, null)`);
export const save = (site, settings, who = 'manager') =>
	site.call(who, 'save_automation', JOURNAL, JSON.stringify(settings));
export const switchOn = async (site, settings = {}) => {
	await announce(site);
	await save(site, {...ON, ...settings});
};

/** A fresh journal for one test */
export function withSite(use, options) {
	return async () => {
		const site = await freshSite(options);
		try {
			await use(site);
		} finally {
			await site.close();
		}
	};
}

let made = 300;
/** Somebody with their own address, so that nothing ties them to the authors */
export async function person(site, name, {email = `${name}@${name}.example`, knows = ['sleep'], listed = true} = {}) {
	const userId = id(made += 1);
	people[name] = userId;
	await site.db.query('insert into auth.users (id, email) values ($1, $2)', [userId, email]);
	if (listed) {
		await site.db.query('insert into public.reviewer_pool values ($1, $2, $3)', [JOURNAL, userId, `Dr ${name}`]);
	}
	if (knows) await site.db.query('insert into public.reviewer_expertise values ($1, $2, $3)', [JOURNAL, userId, knows]);
	return userId;
}

export async function files(site, paper, who = 'author', extension = 'docx') {
	for (const kind of ['manuscript', 'anonymised_manuscript']) {
		const place = await site.call(who, 'add_file', paper, kind, extension);
		await site.upload(who, place, `${kind} ${paper} ${randomUUID()}`);
	}
}

/** A manuscript made ready by "author" but not yet sent */
export async function drafted(site, {who = 'author', coauthors = [], keywords = ['sleep'], pledge = true,
	title = 'An invented study of sleep'} = {}) {
	const paper = await site.call(who, 'create_submission', JOURNAL, title, 'An invented abstract.',
		'Ada Author', JSON.stringify(coauthors));
	await site.call(who, 'classify', paper, null, keywords);
	await files(site, paper, who);
	await site.ready(who, paper);
	if (pledge) await site.call(who, 'pledge_review', paper, PLEDGE, keywords);
	return paper;
}
export async function sent(site, given = {}) {
	const paper = await drafted(site, given);
	await site.call(given.who ?? 'author', 'submit_submission', paper);
	return paper;
}

/** The checks' report arriving, as the server hands it over */
export async function check(site, paper, outcome = 'PASS') {
	const s = await one(site, 'select round, version from public.submissions where id = $1', [paper]);
	const report = outcome === 'RETURN'
		? {status: 'RETURN', message: 'Please correct each point.', notes: [], items: [{key: 'numbers:1', source: 'rules',
			title: 'Arithmetic', ask: 'Check these figures.', passages: []}]}
		: {status: outcome === 'PASS' ? 'PASS' : 'WITH_EDITOR', message: 'Read.', notes: [], items: []};
	return (await one(site, `select app.system_screening_result($1, $2, $3, false, $4, $5::jsonb,
		'{"checks": []}'::jsonb, '{}'::jsonb) as done`, [paper, s.round, s.version, outcome, JSON.stringify(report)])).done;
}

/** The server's check of the copy for reviewers, then the invitations */
export async function invite(site, paper) {
	const ask = async () => (await one(site, 'select app.system_invite($1) as said', [paper])).said;
	const first = await ask();
	if (first.state !== 'check') return first;
	await site.db.query('select app.system_copy_check($1, $2, $3, $4::jsonb)', [paper, first.round, first.sha256, '[]']);
	return ask();
}

export const nameOf = (userId) => Object.keys(people).find((n) => people[n] === userId);
/** Who is on the manuscript's current version: {name: {id, status, due}} */
export async function assigned(site, paper) {
	const found = await rows(site, `select a.id, a.reviewer_id, a.status, to_char(a.due_date, 'YYYY-MM-DD') as due,
		a.due_date - current_date as days
		from public.review_assignments a join public.submissions s on s.id = a.submission_id and s.round = a.round
		where a.submission_id = $1`, [paper]);
	return Object.fromEntries(found.map((a) => [nameOf(a.reviewer_id), a]));
}

export async function review(site, paper, who, recommendation = 'accept', {toEditor = '', toAuthor} = {}) {
	const a = (await assigned(site, paper))[who];
	if (a.status === 'invited') await site.call(who, 'respond_to_invitation', a.id, true);
	await site.call(who, 'submit_review', a.id, toAuthor ?? `Comments of ${who} for the authors.`, toEditor,
		recommendation);
	return a.id;
}

export async function revise(site, paper, who = 'author') {
	const s = await one(site, 'select title, abstract from public.submissions where id = $1', [paper]);
	await files(site, paper, who);
	await site.call(who, 'submit_revision', paper, s.title, s.abstract, 'Corrected.', 'None.', '', '[]');
}

/**
 * The pipeline as the owner uses it: "manager" is the standing reviewer, one other
 * reviewer ("rhea") and a spare ("sol") are listed.
 */
export async function journal(site, settings = {}) {
	await announce(site);
	await site.db.query('delete from public.reviewer_pool');
	await person(site, 'rhea', {knows: ['sleep']});
	await person(site, 'sol', {knows: ['sleep']});
	await save(site, {...ALL, standing_reviewer: people.manager, ...settings});
	await site.db.query(`update public.reviewer_expertise set keywords = '{sleep,invented}' where user_id = $1`,
		[people.rhea]);
}
/** Sent, passed and given its reviewers */
export async function underReview(site, given = {}) {
	const paper = await sent(site, given);
	await check(site, paper);
	await invite(site, paper);
	return paper;
}

export {versionOf};
