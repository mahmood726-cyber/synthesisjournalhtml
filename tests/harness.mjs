// A throwaway in-memory Postgres per test, with made-up people only.
import {readFile, readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';

const here = new URL('./', import.meta.url);
const migrations = new URL('../db/migrations/', import.meta.url);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const people = {
	manager: id(1),
	editor: id(2),
	editorAuthor: id(3), // an editor who is also an author
	author: id(4),
	reviewer1: id(5),
	reviewer2: id(6),
	stranger: id(7),
	otherEditor: id(8), // edits a different journal
	emailEditor: id(9), // an editor listed as co-author by e-mail only
};
const email = (name) => `${name.toLowerCase()}@example.org`;
export const JOURNAL = id(100);
export const OTHER_JOURNAL = id(101);

const wanted = async (test) => (await readdir(migrations)).filter((n) => n.endsWith('.sql') && test(n)).sort();
const read = (name) => readFile(new URL(name, migrations), 'utf8');
async function schemaSql(test = () => true) {
	const parts = [await readFile(new URL('../db/local/hosted-shim.sql', here), 'utf8')];
	for (const name of await wanted(test)) parts.push(await read(name));
	return parts;
}

// The rules are loaded once per test file; each test gets its own copy
let template;
async function prepare() {
	const db = new PGlite();
	for (const sql of await schemaSql()) await db.exec(sql);
	// tests/mutations.mjs weakens one rule at a time to prove the tests notice
	if (process.env.MUTATION_SQL) await db.exec(process.env.MUTATION_SQL);
	const copy = await db.dumpDataDir('none');
	await db.close();
	return copy;
}

export async function freshSite({model = 'double_anonymous'} = {}) {
	template ??= prepare();
	const db = new PGlite({loadDataDir: await template});
	await db.waitReady;
	return peopled(db, model);
}

/**
 * A journal made by the rules as they were before the file named `before`;
 * update() then applies the rest, as updating an installed journal does.
 */
export async function oldSite(before) {
	const db = new PGlite();
	for (const sql of await schemaSql((n) => n < before)) await db.exec(sql);
	const site = await peopled(db, 'double_anonymous');
	site.update = async () => {
		for (const name of await wanted((n) => n >= before)) await db.exec(await read(name));
	};
	return site;
}

/** Made-up people, two journals, and ways to act as each person */
async function peopled(db, model) {
	for (const [name, userId] of Object.entries(people)) {
		await db.query('insert into auth.users (id, email) values ($1, $2)', [userId, email(name)]);
	}
	await db.query(
		`insert into public.journals (id, slug, name, review_model)
		 values ($1, 'pilot', 'Pilot Journal', $2), ($3, 'other', 'Other Journal', $2)`,
		[JOURNAL, model, OTHER_JOURNAL],
	);
	await db.query(
		`insert into public.journal_roles values
		 ($1, $3, 'manager'), ($1, $4, 'editor'), ($1, $5, 'editor'), ($1, $6, 'editor'),
		 ($2, $7, 'editor')`,
		[JOURNAL, OTHER_JOURNAL, people.manager, people.editor, people.editorAuthor,
			people.emailEditor, people.otherEditor],
	);

	await db.query(
		`insert into public.reviewer_pool (journal_id, user_id, full_name)
		 select $1, id, email from auth.users`, [JOURNAL]);

	/** Runs one statement exactly as the API would for this person (null = visitor) */
	const run = (who, sql, params = []) =>
		db.transaction(async (tx) => {
			await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}`);
			await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [
				who ? people[who] : '',
			]);
			return (await tx.query(sql, params)).rows;
		});
	/** Calls a function and returns its single value */
	const call = async (who, fn, ...args) => {
		const marks = args.map((_, i) => `$${i + 1}`).join(', ');
		const rows = await run(who, `select public.${fn}(${marks}) as value`, args);
		return rows[0]?.value;
	};
	const count = async (who, table, where = 'true', params = []) =>
		(await run(who, `select count(*)::int as n from public.${table} where ${where}`, params))[0].n;
	/** What the file store does: ask permission as the person, then record arrival */
	const upload = async (who, path, contents = path) => {
		const [{ok}] = await run(who, 'select app.may_upload($1) as ok', [path]);
		if (!ok) throw new Error('not allowed');
		await db.query('select app.record_upload($1, $2, md5($3))', [path, contents.length, contents]);
	};
	const addFile = async (who, paper, kind, contents) => {
		const path = await call(who, 'add_file', paper, kind, 'pdf');
		await upload(who, path, contents ?? `${kind} of ${paper}`);
		return path;
	};
	const site = {db, run, call, count, email, upload, addFile, close: () => db.close()};
	/** Fills in what an author must before a version can be sent */
	site.ready = async (who, paper) => {
		// Anyone not yet named in parts is recorded as having only one name
		await db.query(`update public.submission_authors set family_name = full_name
			where submission_id = $1 and given_names is null and family_name is null`, [paper]);
		await declare(site, who, paper);
	};
	/** States what an author must, then sends the manuscript */
	site.send = async (who, paper) => {
		await site.ready(who, paper);
		return call(who, 'submit_submission', paper);
	};
	return site;
}

/** Why these made-up papers are published without an author's approval of a proof */
export const UNPROOFED = 'Made-up test paper; no proof was sent.';

/** Complete, made-up statements for these authors */
export const statements = (emails, changes = {}) => ({
	ethics: {choice: 'not_required', text: 'No people or animals were studied.'},
	data: {choice: 'no_data'}, ai: {choice: 'none'}, trial: {choice: 'not_a_trial'}, funding: {choice: 'none'},
	acknowledgements: '', corresponding: emails[0],
	contributions: Object.fromEntries(emails.map((e) => [e, ['writing-original-draft']])),
	checklist: ['original', 'approved', 'anonymised'], ...changes,
});

export async function declare(site, who, paper, changes) {
	const {rows} = await site.db.query(
		`select email from public.submission_authors
		 where submission_id = $1 and email is not null order by position`, [paper]);
	await site.call(who, 'declare_statements', paper,
		JSON.stringify(statements(rows.map((r) => r.email), changes)));
	// Competing interests are kept apart from the statements, and also asked
	await site.db.query(`insert into public.statements (submission_id, competing_interests)
		values ($1, 'None.') on conflict (submission_id) do update set competing_interests = 'None.'
		where public.statements.competing_interests !~ '[^[:space:]]'`, [paper]);
}

/** The same through a store, as the screens do it */
export async function statementsVia(store, paper, changes) {
	const authors = await store.select('submission_authors', {submission_id: paper});
	const [kept] = await store.select('statements', {submission_id: paper});
	if (!kept?.competing_interests || authors.some((a) => !a.given_names && !a.family_name)) {
		await store.rpc('describe_submission', {p_submission: paper,
			p_competing: kept?.competing_interests || 'None.', p_funding: kept?.funding ?? '',
			p_authors: JSON.stringify(authors.map((a) => ({email: a.email, affiliation: a.affiliation, orcid: a.orcid,
				...(a.given_names || a.family_name ? {} : {family_name: a.full_name})})))});
	}
	await store.rpc('declare_statements', {p_submission: paper, p_statements: JSON.stringify(
		statements(authors.sort((a, b) => a.position - b.position).map((a) => a.email), changes))});
}

export const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

/** A submitted paper by "author", with "editorAuthor" and "emailEditor" as co-authors */
export async function submitted(site) {
	const {call} = site;
	const paper = await call('author', 'create_submission', JOURNAL, 'A made-up trial', 'Abstract', 'Ada Author');
	await call('author', 'add_coauthor', paper, 'Eli Editor-Author', site.email('editorAuthor'));
	await call('author', 'add_coauthor', paper, 'Mo Email', ` ${site.email('emailEditor').toUpperCase()} `);
	// Link the first co-author to their account, as a verified claim would
	await site.db.query(
		'update public.submission_authors set user_id = $1 where submission_id = $2 and email = $3',
		[people.editorAuthor, paper, site.email('editorAuthor')],
	);
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	await site.send('author', paper);
	return paper;
}

/** Adds two submitted reviews */
export async function reviewed(site) {
	const paper = await submitted(site);
	const assignments = {};
	for (const who of ['reviewer1', 'reviewer2']) {
		assignments[who] = await site.call('editor', 'invite_reviewer', paper, people[who], tomorrow());
		await site.call(who, 'respond_to_invitation', assignments[who], true);
		await site.call(who, 'submit_review', assignments[who], `To authors from ${who === 'reviewer1' ? 'A' : 'B'}`,
			`Secret note ${who}`, 'major_revisions');
	}
	return {paper, assignments};
}

export const versionOf = async (site, paper) =>
	(await site.db.query('select version from public.submissions where id = $1', [paper])).rows[0].version;

/** The reviews an editor would have in front of them */
export const reviewsOf = async (site, paper) =>
	(await site.db.query(
		`select r.assignment_id from public.reviews r
		 join public.review_assignments a on a.id = r.assignment_id
		 join public.submissions s on s.id = a.submission_id and s.round = a.round
		 where a.submission_id = $1`,
		[paper])).rows.map((r) => r.assignment_id);

export const requestsOf = async (site, paper) =>
	(await site.db.query(
		`select id from public.review_assignments
		 where submission_id = $1 and status in ('invited', 'accepted')`, [paper])).rows.map((r) => r.id);

export const decide = async (site, who, paper, decision, letter) =>
	site.call(who, 'record_decision', paper, await versionOf(site, paper), decision, letter,
		await reviewsOf(site, paper), await requestsOf(site, paper));

export const publishPaper = async (site, who, paper, details = {}) => {
	await site.addFile(who, paper, 'published', `published ${paper}`);
	return site.call(who, 'publish', paper, await versionOf(site, paper),
		JSON.stringify({proof_reason: UNPROOFED, ...details}));
};

export const denied = (promise) =>
	assert.rejects(promise, (error) => {
		assert.match(String(error.message), /not allowed|permission denied/);
		return true;
	});
