// The preprint stream: consent, release by a person, what is published about it,
// refusal and appeal, withdrawal, DOIs, deposits and the public pages; and above
// all who cannot read anything not released. With XML_OUT set, sample deposits
// are written there for checking against Crossref's format.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshSite, oldSite, submitted, decide, publishPaper, versionOf, tomorrow, denied, statements, statementsVia,
	people, JOURNAL, UNPROOFED, declare} from './harness.mjs';
import {LICENCES, CONSENT, SCREENING, STATEMENTS, GROUPS, screeningFor, supported, badgeGroups, preprintPath,
	preprintsWith, standing, COVERED, proposed} from '../app/preprints.js';
import {CREDIT, ROLE_SETS, roleSetOf, statementsSummary} from '../app/statements.js';
import {LABELS, siteLabels} from '../app/site-labels.js';
import {buildSite} from '../app/site.js';
import {crossrefXml, preprintXml, doajXml} from '../app/deposit.js';
import {pubmedSet} from '../app/xml/pubmed.js';
import {readXml} from '../app/xml/check.js';
import {readiness} from '../app/readiness.js';
import {policiesOf} from '../app/policies.js';
import {oai} from '../server/oai.mjs';
import {screen} from '../app/screen/report.js';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};
const withSite = (fn, options) => async () => {
	const site = await freshSite(options);
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const HOSTILE = '"\'></section></script><script>alert(1)</script><img src=x onerror=alert(2)> & ]]> <!--';
const CONSENTED = {licence: 'CC BY 4.0', authors: true, permanent: true, ethics: true, names: true};
const BASE = 'https://j.example.org/';
const WHO = {depositor: 'Desk', email: 'desk@example.org', registrant: 'A Society', batch: 'batch-1',
	now: new Date('2026-05-01T12:00:00Z')};

const on = (site) => site.call('manager', 'set_preprints', JOURNAL, true);
const ask = (site, paper, consent = CONSENTED, who = 'author') =>
	site.call(who, 'request_preprint', paper, JSON.stringify(consent));
/** Accepts a review, giving the undertaking where the journal asks for it */
const accept = async (site, who, invitation) => site.call(who, 'respond_to_invitation', invitation, true,
	await site.call(who, 'review_undertaking', invitation));
const one = async (site, sql, params = []) => (await site.db.query(sql, params)).rows[0];
const all = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
const requestOf = (site, paper, round = 1) => one(site,
	`select * from public.preprint_requests where submission_id = $1 and round = $2 and cancelled_at is null`,
	[paper, round]);
const decisionsOf = (site, paper) => all(site,
	'select * from public.preprint_decisions where submission_id = $1 order by decided_at', [paper]);
const publicOf = (site, paper) => one(site, `select p.* from public.preprints p
	join public.preprint_links l on l.preprint_id = p.id where l.submission_id = $1`, [paper]);
const versionsOf = (site, paper) => all(site, `select v.* from public.preprint_versions v
	join public.preprint_links l on l.preprint_id = v.preprint_id where l.submission_id = $1 order by v.number`, [paper]);
const logged = async (site, paper) => (await all(site,
	'select action from public.audit_log where submission_id = $1 order by at', [paper])).map((r) => r.action);

/** A report as the screens keep it */
const REPORT = {rules: '1', read: 'Read from the pasted text.', checks: [
	{id: 'orcid', result: 'na'}, {id: 'numbers.arithmetic', result: 'pass'}, {id: 'refs.cited', result: 'review'},
	{id: 'registration', result: 'insufficient'}, {id: 'similarity.runs', result: 'pass'},
	{id: 'retraction', result: 'pass'}, {id: 'writing.injection', result: 'pass'}]};
const keep = async (site, paper, report = REPORT, who = 'editor') => {
	const {round} = await one(site, 'select round from public.submissions where id = $1', [paper]);
	await site.call(who, 'record_checks', paper, round, 'PASS', JSON.stringify(report));
	return (await one(site, 'select id from public.check_reports where submission_id = $1 order by recorded_at desc limit 1',
		[paper])).id;
};

/** A manuscript sent in by "author", asking for a preprint */
async function asked(site, {consent = CONSENTED, extension = 'pdf', title = 'A made-up trial'} = {}) {
	const paper = await site.call('author', 'create_submission', JOURNAL, title, 'Abstract of the first version.',
		'Ada Author');
	if (consent) await ask(site, paper, consent);
	const manuscript = await site.call('author', 'add_file', paper, 'manuscript', extension);
	await site.upload('author', manuscript, `manuscript of ${paper}`);
	await site.addFile('author', paper, 'anonymised_manuscript');
	await site.send('author', paper);
	return paper;
}

/** What the releasing editor would name and confirm */
async function releaseArguments(site, paper, changes = {}) {
	const {round, version} = await one(site, 'select round, version from public.submissions where id = $1', [paper]);
	const report = await one(site, `select id from public.check_reports where submission_id = $1 and round = $2
		order by recorded_at desc, id limit 1`, [paper, round]);
	const {review_model: model} = await one(site, 'select review_model from public.journals where id = $1', [JOURNAL]);
	return [paper, changes.version ?? version,
		changes.request ?? (await requestOf(site, paper, round))?.id ?? null,
		'report' in changes ? changes.report : report?.id ?? null,
		'confirmed' in changes ? changes.confirmed : screeningFor(model).map(([key]) => key),
		'badges' in changes ? changes.badges : [], changes.doi ?? null];
}
const release = async (site, paper, changes = {}, who = 'editor') =>
	site.call(who, 'release_preprint', ...await releaseArguments(site, paper, changes));
const decline = async (site, paper, reason = 'It lacks a limitation section.', who = 'editor') => {
	const {round} = await one(site, 'select round from public.submissions where id = $1', [paper]);
	return site.call(who, 'decline_preprint', paper, (await requestOf(site, paper, round)).id, reason);
};
async function posted(site, options) {
	const paper = await asked(site, options);
	await keep(site, paper);
	await release(site, paper);
	return paper;
}
/** Asks for revisions, then sends the next version */
async function revise(site, paper, {consent = CONSENTED, title = 'A made-up trial, revised'} = {}) {
	await decide(site, 'editor', paper, 'revisions', 'Please revise.');
	if (consent) await ask(site, paper, consent);
	const {round} = await one(site, 'select round from public.submissions where id = $1', [paper]);
	for (const kind of ['manuscript', 'anonymised_manuscript']) {
		await site.addFile('author', paper, kind, `${kind} after version ${round} of ${paper}`);
	}
	await site.call('author', 'submit_revision', paper, title, 'Abstract of the second version.', 'Changed.');
}

/** Everything a visitor can read, as the website is built from it */
async function publicData(site) {
	const read = (table) => site.run(null, `select * from public.${table}`);
	const [[journal], articles, notices, preprints, preprintVersions] = await Promise.all([
		site.run(null, 'select * from public.journals where id = $1', [JOURNAL]), read('articles'),
		read('article_notices'), read('preprints'), read('preprint_versions')]);
	return {journal, articles, notices, preprints, preprintVersions,
		files: new Map(articles.map((a) => [a.submission_id, new Uint8Array([1])])),
		preprintFiles: new Map(preprintVersions.map((v) => [v.id, new Uint8Array([2])]))};
}
const pagesOf = async (site) => buildSite(await publicData(site), BASE);
const mayTake = async (site, who, place) =>
	(await site.run(who, `select 1 from storage.objects where bucket_id = 'papers' and name = $1`, [place])).length > 0;
/** The file store's row for each arrived file, as the server keeps it */
const stored = (site) => site.db.query(`insert into storage.objects (bucket_id, name)
	select 'papers', f.storage_path from public.files f join app.uploads u on u.file_id = f.id
	where u.stored_at is not null on conflict do nothing`);

describe('the fixed lists', () => {
	test('the database and the screens offer the same licences, screening items and statements', withSite(async (site) => {
		const got = await one(site, `select app.preprint_licences() as licences, app.preprint_screening(true) as screening,
			app.preprint_screening(false) as plain, app.preprint_statements() as statements`);
		assert.deepEqual(got.licences, LICENCES);
		assert.deepEqual(got.screening, SCREENING.map(([key]) => key));
		assert.deepEqual(got.plain, screeningFor('open').map(([key]) => key));
		assert.deepEqual(got.statements, STATEMENTS);
		assert.deepEqual(CONSENT.map(([key]) => key), ['authors', 'permanent', 'ethics', 'names']);
	}));

	test('every statement has words in each language, and none is about an integrity matter', () => {
		for (const [key, rule] of Object.entries(STATEMENTS)) {
			assert.ok(GROUPS.includes(rule.group) && rule.group !== 'peer', key);
			assert.ok(['program', 'editor'].includes(rule.by), key);
			for (const code of Object.keys(LABELS)) assert.ok(siteLabels(code).t(`ppS_${key}`), `${code} ${key}`);
			assert.doesNotMatch(`${key} ${rule.check ?? ''}`, /simil|overlap|retract|writing|\bai\b|model|injection|plagiar/i);
			assert.doesNotMatch(siteLabels('en').t(`ppS_${key}`), /passed|certif|verified\b(?!\.)|plagiar|retract|artificial|similar/i);
		}
	});

	test('no program statement rests on the checks of ethics and integrity, or on a model', () => {
		const {checks} = screen({title: 'A trial', abstract: 'Of 40, 12 (30%) walked.', keywords: [], design: 'trial',
			pasted: 'Methods\nPatients were randomised [1].\nResults\nIn all, 12 of 40 (30%).\nReferences\n1. A work.',
			authors: [{full_name: 'A', orcid: '0000-0002-1825-0097'}], statements: null, others: [], retractions: null});
		const used = Object.values(STATEMENTS).map((rule) => rule.check).filter(Boolean);
		assert.ok(used.length);
		for (const id of used) {
			const found = checks.find((c) => c.id === id);
			assert.ok(found, `the checks no longer have ${id}`);
			assert.ok(['technical', 'numbers', 'references'].includes(found.group), `${id} is in ${found.group}`);
		}
		for (const key of ['registration', 'people', 'similarity']) assert.ok(!(key in STATEMENTS));
	});

	test('badges show only known statements, each by whoever the rules say, and nothing overall', () => {
		const groups = badgeGroups([{key: 'file_read', by: 'program', group: 'open', source: '<b>'},
			{key: 'authors_read', by: 'program'}, {key: 'similarity', by: 'program'}, {key: '__proto__'}, null,
			{key: 'numbers', by: 'program', source: 'pasted'}, {key: 'citations', by: 'program', source: 'file'}]);
		assert.deepEqual(groups.map((g) => g.group), ['authorship', 'ethics', 'integrity', 'open']);
		assert.deepEqual(groups.map((g) => g.lines), [[{key: 'authors_read', by: 'editor', source: null}], [],
			[{key: 'file_read', by: 'editor', source: null}], []]);
		assert.deepEqual(badgeGroups('x').flatMap((g) => g.lines), []);
		// The checks cannot read the PDF that is posted, so say nothing of its numbers or citations
		assert.equal(supported('numbers', {}, {report: REPORT}), false);
		assert.equal(supported('citations', {}, {report: REPORT}), false);
		assert.equal(supported('orcid_format', {}, {report: REPORT}), false);
		assert.equal(supported('orcid_format', {}, {report: {checks: [{id: 'orcid', result: 'pass'}]}}), true);
		assert.equal(supported('similarity', {}, {report: REPORT}), false);
		assert.equal(supported('authors_read', {}, null), true);
	});

	test('only a preprint’s own address can be made', () => {
		const id = '00000000-0000-4000-8000-000000000001';
		assert.equal(preprintPath(id), `preprints/${id}/`);
		assert.equal(preprintPath(id, 2), `preprints/${id}/v2/`);
		for (const [bad, n] of [['../x'], [`${id}/..`], ['<script>'], [id, 0], [id, 1.5], [id, '1'], [undefined]]) {
			assert.throws(() => preprintPath(bad, n), /not a preprint address/, String(bad));
		}
	});

	test('where a version stands is read from its request and decisions', () => {
		const q = {round: 1, content: {}};
		const d = (decision, appeal, at = '2026-01-01') => ({round: 1, decision, appeal, decided_at: at});
		assert.equal(standing([], [], 1), 'none');
		assert.equal(standing([{round: 1}], [], 1), 'asked');
		assert.equal(standing([q], [], 1), 'waiting');
		assert.equal(standing([{...q, cancelled_at: 'x'}], [], 1), 'none');
		assert.equal(standing([q], [d('declined')], 1), 'declined');
		assert.equal(standing([q], [d('declined', {body: 'x', outcome: null})], 1), 'appealed');
		assert.equal(standing([q], [d('declined', {outcome: 'upheld'})], 1), 'declined');
		assert.equal(standing([q], [d('declined', {outcome: 'reconsider'})], 1), 'reopened');
		assert.equal(standing([q], [d('released', null, '2026-02-01'), d('declined', {outcome: 'reconsider'})], 1), 'released');
		assert.equal(standing([q], [d('released')], 2), 'none');
	});
});

describe('the setting and the consent', () => {
	test('the stream is off until a manager switches it on', withSite(async (site) => {
		assert.deepEqual(await site.run(null, 'select preprints from public.journals where id = $1', [JOURNAL]),
			[{preprints: false}]);
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', 'A', 'Ada Author');
		await assert.rejects(ask(site, paper), /does not take preprints/);
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'set_preprints', JOURNAL, true));
		}
		await denied(site.run('manager', 'update public.journals set preprints = true'));
		await on(site);
		await ask(site, paper);
		await site.call('manager', 'set_preprints', JOURNAL, false);
		await assert.rejects(ask(site, paper), /does not take preprints/);
	}));

	test('every part of the consent is needed, and hostile shapes are refused whole', withSite(async (site) => {
		await on(site);
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', 'A', 'Ada Author');
		for (const [consent, said] of [
			[{...CONSENTED, licence: undefined}, /choose a licence/],
			[{...CONSENTED, licence: 'All rights reserved'}, /choose a licence/],
			[{...CONSENTED, licence: HOSTILE}, /choose a licence/],
			[{...CONSENTED, licence: ['CC BY 4.0']}, /choose a licence/],
			[{...CONSENTED, authors: false}, /every author/],
			[{...CONSENTED, authors: 'true'}, /every author/],
			[{...CONSENTED, authors: 1}, /every author/],
			[{...CONSENTED, permanent: undefined}, /stays public and citable/],
			[{...CONSENTED, ethics: null}, /identifies a patient/],
			[{...CONSENTED, names: undefined}, /names while the review is anonymous/],
			[{...CONSENTED, anonymous_review: false}, /not understood/],
			[{...CONSENTED, extra: 'x'}, /not understood/],
			[{...CONSENTED, licence: 'x'.repeat(2000)}, /not understood/],
			[[CONSENTED], /not understood/], ['yes', /not understood/], [true, /not understood/], [null, /not understood/],
		]) await assert.rejects(ask(site, paper, consent), said, JSON.stringify(consent)?.slice(0, 80));
		await assert.rejects(site.call('author', 'request_preprint', paper, null), /not understood/);
		assert.equal((await all(site, 'select 1 from public.preprint_requests')).length, 0);
		for (const who of ['stranger', 'editor', 'manager', 'reviewer1', 'otherEditor', null]) {
			await denied(ask(site, paper, CONSENTED, who));
		}
		await denied(ask(site, '00000000-0000-4000-8000-000000000999'));
	}));

	test('an anonymous review needs the names acknowledged, an open one does not', withSite(async (site) => {
		await on(site);
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', 'A', 'Ada Author');
		const {names, ...without} = CONSENTED;
		await ask(site, paper, without);
		const kept = await requestOf(site, paper);
		assert.deepEqual(kept.consent, {...without, anonymous_review: false});
		assert.equal(kept.content, null);
	}, {model: 'single_anonymous'}));

	test('consent is recorded for each version, with who, when and what', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		const first = await requestOf(site, paper);
		assert.deepEqual([first.round, first.requested_by, first.licence, first.wording],
			[1, people.author, 'CC BY 4.0', 1]);
		assert.deepEqual(first.consent, {...CONSENTED, anonymous_review: true});
		assert.ok(first.requested_at && first.content_at);
		assert.ok((await logged(site, paper)).includes(
			'preprint requested for version 1, with the authors’ acknowledgement that it names them during anonymous review'));
		// A revision carries no consent over
		await revise(site, paper, {consent: null});
		assert.equal(await requestOf(site, paper, 2), undefined);
		await ask(site, paper, {...CONSENTED, licence: 'CC0 1.0'});
		assert.equal((await requestOf(site, paper, 2)).licence, 'CC0 1.0');
		// Asking again keeps the earlier record, marked as replaced
		await ask(site, paper);
		assert.equal((await all(site, 'select 1 from public.preprint_requests where submission_id = $1', [paper])).length, 3);
		await site.call('author', 'cancel_preprint_request', paper, 2);
		assert.equal(await requestOf(site, paper, 2), undefined);
		await assert.rejects(site.call('author', 'cancel_preprint_request', paper, 2), /no request to take back/);
		for (const who of ['editor', 'stranger', null]) await denied(site.call(who, 'cancel_preprint_request', paper, 1));
	}));

	test('what would be posted is fixed when the authors send it', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		const {content} = await requestOf(site, paper);
		assert.equal(content.title, 'A made-up trial');
		assert.deepEqual(content.authors, ['Ada Author']);
		assert.equal(content.file_extension, 'pdf');
		assert.match(content.file_sha256, /^[0-9a-f]{32,64}$/);
		assert.equal(content.competing_interests, 'None.');
		assert.match(content.ethics_statement, /not required/);
		// Nothing for editors only is in it
		assert.doesNotMatch(JSON.stringify(content), /cover_letter|opposed|suggested|example\.org/);
		// An editor's later correction does not change what was asked for
		await site.call('editor', 'update_submission', paper, await versionOf(site, paper), 'Another title', 'Other words');
		await keep(site, paper);
		await release(site, paper);
		const [version] = await versionsOf(site, paper);
		assert.equal(version.title, 'A made-up trial');
		assert.equal(version.abstract, 'Abstract of the first version.');
		// Publication's own trial run leaves nothing behind
		assert.equal((await all(site, 'select 1 from public.articles')).length, 0);
		assert.equal((await all(site, 'select 1 from app.dois where preprint_number is null')).length, 0);
	}));

	test('asked after sending, it takes the version then current, and only a PDF', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		assert.equal((await all(site, 'select 1 from public.preprint_requests')).length, 0);
		await ask(site, paper);
		assert.equal((await requestOf(site, paper)).content.title, 'A made-up trial');
		const other = await asked(site, {consent: null, extension: 'docx'});
		await assert.rejects(ask(site, other), /posted as a PDF/);
		// Asked before sending, sending still works; the release is refused
		const third = await asked(site, {extension: 'docx'});
		assert.equal((await one(site, 'select status from public.submissions where id = $1', [third])).status, 'submitted');
		await keep(site, third);
		await assert.rejects(release(site, third), /posted as a PDF/);
		// Once accepted, no new request
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await denied(ask(site, paper));
	}));
});

describe('a person releases every preprint', () => {
	test('nothing is posted by sending, checking or deciding the manuscript', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await keep(site, paper, {...REPORT, checks: REPORT.checks.map((c) => ({...c, result: 'pass'}))});
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		assert.equal((await all(site, 'select 1 from public.preprints')).length, 0);
		await publishPaper(site, 'editor', paper);
		assert.equal((await all(site, 'select 1 from public.preprints')).length, 0);
		await assert.rejects(release(site, paper), /article is published/);
	}));

	test('only an editor without a conflict, who confirms every item and has the newest report', withSite(async (site) => {
		await on(site);
		const paper = await submitted(site);
		await ask(site, paper);
		await assert.rejects(release(site, paper), /run the automated checks/);
		const first = await keep(site, paper);
		// Anyone with a conflict, no part, or another journal
		for (const who of ['author', 'editorAuthor', 'emailEditor', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(release(site, paper, {}, who));
			await denied(decline(site, paper, 'No.', who));
		}
		const everything = screeningFor('double_anonymous').map(([key]) => key);
		for (const confirmed of [null, [], everything.slice(1), everything.filter((k) => k !== 'names'),
			[...everything, 'extra'], [...everything.slice(1), everything[1]], [...everything.slice(1), null]]) {
			await assert.rejects(release(site, paper, {confirmed}), /confirm every screening item/, JSON.stringify(confirmed));
		}
		await assert.rejects(release(site, paper, {report: null}), /newer report/);
		const second = await keep(site, paper);
		await assert.rejects(release(site, paper, {report: first}), /newer report/);
		await assert.rejects(release(site, paper, {version: 1}), /changed by someone else/);
		await assert.rejects(release(site, paper, {request: '00000000-0000-4000-8000-000000000999'}),
			/not the one shown/);
		await site.call('manager', 'set_preprints', JOURNAL, false);
		await assert.rejects(release(site, paper), /switched off/);
		await on(site);
		assert.equal((await all(site, 'select 1 from public.preprints')).length, 0);
		const made = await release(site, paper, {report: second});
		assert.equal(made.number, 1);
		const [decision] = await decisionsOf(site, paper);
		assert.deepEqual([decision.decision, decision.decided_by, decision.report_id, decision.number,
			decision.confirmed.includes('names')], ['released', people.editor, second, 1, true]);
		assert.ok((await logged(site, paper)).includes(
			'preprint version 1 released; it names the authors during anonymous review. Screening confirmed: report, scope, complete, ethics, identifiable, harm, file, names. Statements published: none'));
		await assert.rejects(release(site, paper), /has been decided/);
		await assert.rejects(decline(site, paper), /already been decided/);
		await assert.rejects(ask(site, paper), /already posted/);
		await assert.rejects(site.call('author', 'cancel_preprint_request', paper, 1), /only be withdrawn/);
	}));

	test('a withdrawn manuscript gets no preprint, and a rejected one may', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await keep(site, paper);
		await site.call('author', 'withdraw_submission', paper);
		await assert.rejects(release(site, paper), /authors withdrew/);
		const other = await asked(site, {title: 'Another'});
		await keep(site, other);
		await decide(site, 'editor', other, 'reject', 'Not for us.');
		assert.equal((await release(site, other)).number, 1);
	}));

	test('an editor who declares a conflict, or reviews it, cannot release', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await keep(site, paper);
		await site.call('editor', 'declare_conflict', paper);
		await denied(release(site, paper, {}, 'editor'));
		await denied(site.call('editor', 'preprint_history', paper));
		assert.equal(await site.count('editor', 'preprint_requests'), 0);
		assert.equal((await release(site, paper, {}, 'manager')).number, 1);
	}));
});

describe('what the page says was looked at', () => {
	test('only fixed statements, and a program’s only where record or report shows it', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await keep(site, paper);
		for (const badges of [['similarity'], ['similarity.runs'], ['retraction'], ['writing.injection'], ['peer_reviewed'],
			['all_passed'], [HOSTILE], ['__proto__'], [''], [null], ['file_read', 'file_read'],
			Array(41).fill('file_read')]) {
			await assert.rejects(release(site, paper, {badges}), /cannot be published/, JSON.stringify(badges).slice(0, 60));
		}
		await assert.rejects(release(site, paper, {badges: ['orcid_format']}), /does not support/);
		// Not even where the report shows a passed check
		await keep(site, paper, {...REPORT, checks: REPORT.checks.map((c) => ({...c, result: 'pass'}))});
		for (const badges of [['numbers'], ['citations'], ['file_read', 'numbers'], ['roles', 'citations']]) {
			await assert.rejects(release(site, paper, {badges}), /cannot be published/, String(badges));
		}
		assert.equal((await all(site, 'select 1 from public.preprints')).length, 0);
		await release(site, paper, {badges: ['orcid_format', 'roles', 'funding_recorded', 'identifiable', 'authors_read',
			'data_recorded']});
		const [{badges}] = await versionsOf(site, paper);
		assert.deepEqual(badges, [
			{key: 'orcid_format', group: 'authorship', by: 'program', source: 'records'},
			{key: 'roles', group: 'authorship', by: 'program', source: 'records'},
			{key: 'funding_recorded', group: 'ethics', by: 'program', source: 'records'},
			{key: 'identifiable', group: 'ethics', by: 'editor', source: null},
			{key: 'authors_read', group: 'authorship', by: 'editor', source: null},
			{key: 'data_recorded', group: 'open', by: 'program', source: 'records'}]);
	}));

	test('releasing with nothing chosen says “Not checked” everywhere, and no seal', withSite(async (site) => {
		await on(site);
		const paper = await posted(site);
		const {id} = await publicOf(site, paper);
		const page = (await pagesOf(site)).get(`preprints/${id}/v1/index.html`);
		assert.equal(page.match(/<p class="unchecked">Not checked<\/p>/g).length, 4);
		assert.match(page, /This version has not been peer reviewed\./);
		assert.doesNotMatch(page, /class="by-whom/);
		assert.doesNotMatch(page, /passed|similar|retraction watch|plagiar|overall score|seal of/i);
		// What the checks found is nowhere in the public record
		assert.doesNotMatch(JSON.stringify(await publicData(site)), /similarity|retraction|writing\.injection|HOLD|"route"/);
	}));
});

describe('refusal, appeal and answer', () => {
	test('the authors read the reason, appeal once, and an editor answers; the submission is untouched',
		withSite(async (site) => {
			await on(site);
			const paper = await asked(site);
			await keep(site, paper);
			const before_ = await one(site, 'select * from public.submissions where id = $1', [paper]);
			for (const reason of ['', '  \n ', null]) await assert.rejects(decline(site, paper, reason), /give the authors/);
			await assert.rejects(decline(site, paper, 'x'.repeat(5001)), /longer than 5,000/);
			await assert.rejects(decline(site, paper, 'a‮b'), /cannot be used/);
			await decline(site, paper, `No: ${HOSTILE}`);
			await assert.rejects(decline(site, paper), /already been decided/);
			await assert.rejects(release(site, paper), /only after an appeal/);
			const history = await site.call('author', 'preprint_history', paper);
			assert.equal(history.length, 1);
			assert.equal(history[0].reason, `No: ${HOSTILE}`);
			// Which editor decided is not told
			assert.doesNotMatch(JSON.stringify(history), new RegExp(people.editor));
			assert.equal(await site.count('author', 'preprint_decisions'), 0);
			for (const who of ['stranger', 'reviewer1', 'otherEditor', null]) {
				await denied(site.call(who, 'preprint_history', paper));
			}
			const decision = history[0].id;
			for (const who of ['editor', 'manager', 'stranger', 'reviewer1', null]) {
				await denied(site.call(who, 'appeal_preprint', decision, 'Please'));
			}
			await denied(site.call('author', 'appeal_preprint', '00000000-0000-4000-8000-000000000999', 'Please'));
			await assert.rejects(site.call('author', 'appeal_preprint', decision, ' '), /say why/);
			await assert.rejects(site.call('author', 'appeal_preprint', decision, 'x'.repeat(5001)), /longer than 5,000/);
			await assert.rejects(site.call('editor', 'answer_preprint_appeal', decision, true, 'ok'), /not allowed/);
			await site.call('author', 'appeal_preprint', decision, `Look again ${HOSTILE}`);
			await assert.rejects(site.call('author', 'appeal_preprint', decision, 'Again'), /already been appealed/);
			// Taking the request back and asking anew does not get round the refusal
			await site.call('author', 'cancel_preprint_request', paper, 1);
			await ask(site, paper);
			await assert.rejects(release(site, paper), /only after an appeal/);
			for (const who of ['author', 'stranger', 'reviewer1', 'otherEditor', null]) {
				await denied(site.call(who, 'answer_preprint_appeal', decision, true, 'Yes'));
			}
			await assert.rejects(site.call('editor', 'answer_preprint_appeal', decision, null, 'x'), /whether the refusal/);
			await assert.rejects(site.call('editor', 'answer_preprint_appeal', decision, true, ''), /in words/);
			await site.call('manager', 'answer_preprint_appeal', decision, false, 'It stands.');
			await assert.rejects(site.call('editor', 'answer_preprint_appeal', decision, true, 'x'), /already been answered/);
			await assert.rejects(release(site, paper), /only after an appeal/);
			const [answered] = await site.call('author', 'preprint_history', paper);
			assert.deepEqual([answered.appeal.outcome, answered.appeal.answer], ['upheld', 'It stands.']);
			assert.doesNotMatch(JSON.stringify(answered), new RegExp(people.manager));
			assert.deepEqual(await one(site, 'select * from public.submissions where id = $1', [paper]), before_);
			const record = await logged(site, paper);
			for (const words of [`preprint of version 1 declined. Reason given: No: ${HOSTILE}`,
				`preprint refusal appealed by an author: Look again ${HOSTILE}`,
				'preprint appeal answered: the refusal stands. Answer: It stands.']) {
				assert.ok(record.includes(words), words);
			}
			// The decision record is for a manager without a conflict, nobody else
			for (const who of ['author', 'editor', 'stranger', 'editorAuthor']) {
				assert.equal(await site.count(who, 'audit_log', `action like 'preprint%'`), 0, who);
			}
		}));

	test('an appeal answered in the authors’ favour lets the version be decided once more', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await keep(site, paper);
		await decline(site, paper);
		const [first] = await decisionsOf(site, paper);
		await site.call('author', 'appeal_preprint', first.id, 'Please.');
		await site.call('manager', 'answer_preprint_appeal', first.id, true, 'We will look again.');
		await decline(site, paper, 'Still no.');
		const [, second] = await decisionsOf(site, paper);
		// The new refusal has its own one appeal
		await site.call('author', 'appeal_preprint', second.id, 'And again.');
		await site.call('manager', 'answer_preprint_appeal', second.id, true, 'Very well.');
		assert.equal((await release(site, paper)).number, 1);
		await assert.rejects(site.call('author', 'appeal_preprint', (await decisionsOf(site, paper))[2].id, 'x'),
			/only a refusal/);
	}));
});

describe('who can read what has not been released', () => {
	const PRIVATE = ['preprint_links', 'preprint_requests', 'preprint_decisions', 'preprint_appeals', 'check_reports'];

	test('a visitor reads nothing before a release, and no reasons, appeals or reports ever', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await keep(site, paper);
		await decline(site, paper, 'A private reason.');
		const [decision] = await decisionsOf(site, paper);
		await site.call('author', 'appeal_preprint', decision.id, 'A private appeal.');
		await stored(site);
		for (const table of PRIVATE) await denied(site.count(null, table));
		await denied(site.run(null, 'select * from app.preprint_withdrawn'));
		await denied(site.call(null, 'preprint_history', paper));
		assert.equal(await site.count(null, 'preprints'), 0);
		assert.equal(await site.count(null, 'preprint_versions'), 0);
		const places = (await all(site, 'select storage_path from public.files')).map((f) => f.storage_path);
		assert.equal(places.length, 2);
		for (const place of places) assert.equal(await mayTake(site, null, place), false);
		await site.call('manager', 'answer_preprint_appeal', decision.id, true, 'Yes.');
		await release(site, paper);
		for (const table of PRIVATE) await denied(site.count(null, table));
		const seen = JSON.stringify(await publicData(site));
		assert.doesNotMatch(seen, /private reason|private appeal/);
		assert.ok(!seen.includes(people.editor) && !seen.includes(people.author));
		// Only the released file, which names the authors, and not the copy for reviewers
		const [version] = await versionsOf(site, paper);
		assert.equal(await mayTake(site, null, version.file_path), true);
		for (const place of places.filter((p) => p !== version.file_path)) {
			assert.equal(await mayTake(site, null, place), false);
		}
	}));

	test('a reviewer reaches no request, decision or unreleased version, of their round or any other',
		withSite(async (site) => {
			await on(site);
			const paper = await asked(site);
			const invite = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
			await accept(site, 'reviewer1', invite);
			await keep(site, paper);
			await stored(site);
			const files = async (round) => all(site,
				'select kind, storage_path from public.files where submission_id = $1 and round = $2', [paper, round]);
			const named = (list) => list.find((f) => f.kind === 'manuscript').storage_path;
			const nothing = async () => {
				for (const table of PRIVATE) assert.equal(await site.count('reviewer1', table), 0, table);
				await denied(site.call('reviewer1', 'preprint_history', paper));
				await denied(release(site, paper, {}, 'reviewer1'));
				await denied(ask(site, paper, CONSENTED, 'reviewer1'));
				await denied(site.call('reviewer1', 'cancel_preprint_request', paper, 1));
				await denied(site.call('reviewer1', 'withdraw_preprint', paper, 'x'));
				await denied(site.call('reviewer1', 'assign_preprint_doi', paper, 1));
				await denied(site.run('reviewer1', `select app.preprint_content('${paper}')`));
				await denied(site.run('reviewer1', 'select * from app.preprint_withdrawn'));
			};
			await nothing();
			assert.equal(await mayTake(site, 'reviewer1', named(await files(1))), false);
			assert.equal(await site.count('reviewer1', 'preprint_versions'), 0);
			await release(site, paper);
			// What is released is public, to a reviewer as to anyone
			assert.equal(await mayTake(site, 'reviewer1', named(await files(1))), true);
			await nothing();
			// Version 2 is asked for but not released: neither it nor its file is there
			await site.call('reviewer1', 'submit_review', invite, 'Comments.', '', 'major_revisions');
			await revise(site, paper);
			await keep(site, paper);
			await stored(site);
			await nothing();
			for (const who of ['reviewer1', 'stranger', null]) {
				assert.equal(await mayTake(site, who, named(await files(2))), false, String(who));
				const seen = await site.run(who, 'select number, title from public.preprint_versions');
				assert.deepEqual(seen, [{number: 1, title: 'A made-up trial'}], String(who));
			}
			// A reviewer of the new round gets the copy without names, nothing of the preprint desk
			const next = await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
			await accept(site, 'reviewer2', next);
			for (const table of PRIVATE) assert.equal(await site.count('reviewer2', table), 0, table);
			assert.equal(await mayTake(site, 'reviewer2', named(await files(2))), false);
			assert.equal(await site.count('reviewer2', 'preprint_versions'), 1);
		}));

	test('strangers, other journals and conflicted editors read none of the desk', withSite(async (site) => {
		await on(site);
		const paper = await submitted(site);
		await ask(site, paper);
		await keep(site, paper);
		await decline(site, paper);
		for (const who of ['stranger', 'otherEditor', 'reviewer1']) {
			for (const table of PRIVATE) assert.equal(await site.count(who, table), 0, `${who} ${table}`);
		}
		// An editor who is an author sees what an author sees
		assert.equal(await site.count('editorAuthor', 'preprint_decisions'), 0);
		assert.equal(await site.count('editorAuthor', 'check_reports'), 0);
		assert.equal((await site.call('editorAuthor', 'preprint_history', paper)).length, 1);
		for (const table of [...PRIVATE, 'preprints', 'preprint_versions']) {
			for (const sql of [`delete from public.${table}`, `insert into public.${table} default values`]) {
				await denied(site.run('manager', sql));
			}
		}
		await denied(site.run('editor', `update public.preprint_requests set content = '{}'`));
	}));

	test('editors do not see a request for a version not yet sent', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		await ask(site, paper);
		assert.equal(await site.count('editor', 'preprint_requests'), 0);
		assert.equal(await site.count('author', 'preprint_requests'), 1);
	}));
});

describe('versions, the published article and withdrawal', () => {
	test('each revision can be a new version; earlier ones stay and say so', withSite(async (site) => {
		await on(site);
		const paper = await posted(site);
		await revise(site, paper);
		await assert.rejects(site.call('editor', 'release_preprint', paper, await versionOf(site, paper),
			(await one(site, 'select id from public.preprint_requests where submission_id = $1 and round = 1', [paper])).id,
			null, ['report'], []), /not the one shown/);
		await assert.rejects(release(site, paper), /run the automated checks/);
		await keep(site, paper);
		assert.equal((await release(site, paper)).number, 2);
		const [first, second] = await versionsOf(site, paper);
		assert.deepEqual([first.title, second.title], ['A made-up trial', 'A made-up trial, revised']);
		assert.notEqual(first.file_path, second.file_path);
		const {id} = await publicOf(site, paper);
		const pages = await pagesOf(site);
		const old = pages.get(`preprints/${id}/v1/index.html`);
		const newer = pages.get(`preprints/${id}/v2/index.html`);
		assert.match(old, /A newer version of this preprint exists: <a href="\.\.\/\.\.\/\.\.\/preprints\/[0-9a-f-]+\/v2\/index\.html">Version 2<\/a>/);
		assert.match(old, /Abstract of the first version/);
		assert.ok(pages.has(`preprints/${id}/v1/preprint.pdf`) && pages.has(`preprints/${id}/v2/preprint.pdf`));
		assert.doesNotMatch(newer, /A newer version/);
		assert.match(pages.get(`preprints/${id}/index.html`), /Abstract of the second version/);
		assert.match(pages.get(`preprints/${id}/index.html`),
			new RegExp(`<link rel="canonical" href="${BASE}preprints/${id}/v2/">`));
		assert.doesNotMatch(pages.get(`preprints/${id}/index.html`), /citation_title/);
		// A posted file stays with its page
		await assert.rejects(site.db.query('delete from public.files where storage_path = $1', [first.file_path]),
			/posted as a preprint/);
	}));

	test('publication of the same manuscript links the two by itself', withSite(async (site) => {
		await on(site);
		const paper = await posted(site);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		// A proof builds the article and takes it back; nothing is linked by that
		await site.addFile('editor', paper, 'published', 'final');
		await site.call('editor', 'send_proof', paper, await versionOf(site, paper), tomorrow(), '', null);
		assert.equal((await publicOf(site, paper)).article_id, null);
		await site.call('editor', 'publish', paper, await versionOf(site, paper),
			JSON.stringify({proof_reason: UNPROOFED}));
		const preprint = await publicOf(site, paper);
		assert.equal(preprint.article_id, paper);
		const pages = await pagesOf(site);
		const page = pages.get(`preprints/${preprint.id}/v1/index.html`);
		assert.match(page, new RegExp(`later published as an article in this journal: <a href="\\.\\./\\.\\./\\.\\./articles/${paper}/index\\.html"`));
		assert.match(page, /That does not mean that this version was peer reviewed/);
		assert.match(page, /This version has not been peer reviewed/);
		assert.match(pages.get(`articles/${paper}/index.html`), /An earlier version was posted as a preprint/);
		await assert.rejects(release(site, paper), /article is published/);
		await denied(ask(site, paper));
		// A retraction of the article is said on the preprint
		await site.call('editor', 'post_notice', paper, 'retraction', 'Unreliable.');
		assert.match((await pagesOf(site)).get(`preprints/${preprint.id}/v1/index.html`),
			/That article has since been retracted/);
	}));

	test('withdrawal leaves a tombstone with the reason, and takes the text and files away', withSite(async (site) => {
		await on(site);
		const paper = await posted(site);
		await revise(site, paper);
		await keep(site, paper);
		await release(site, paper, {badges: ['file_read']});
		await stored(site);
		const before_ = await versionsOf(site, paper);
		for (const who of ['author', 'stranger', 'otherEditor', 'reviewer1', null]) {
			await denied(site.call(who, 'withdraw_preprint', paper, 'x'));
		}
		for (const reason of ['', ' ', null]) {
			await assert.rejects(site.call('editor', 'withdraw_preprint', paper, reason), /give the reason/);
		}
		await assert.rejects(site.call('editor', 'withdraw_preprint', paper, 'x'.repeat(2001)), /longer than 2,000/);
		await assert.rejects(site.call('editor', 'withdraw_preprint', paper, 'a\u0007'), /cannot be used/);
		await site.call('editor', 'withdraw_preprint', paper, `A patient could be identified. ${HOSTILE}`);
		await assert.rejects(site.call('editor', 'withdraw_preprint', paper, 'x'), /already been withdrawn/);
		const preprint = await publicOf(site, paper);
		for (const v of await site.run(null, 'select * from public.preprint_versions')) {
			assert.deepEqual([v.abstract, v.file_path, v.file_extension, v.ethics_statement, v.competing_interests,
				v.corresponding, v.badges], ['', null, null, null, null, null, []]);
			assert.ok(v.title && v.authors.length && v.posted_at);
		}
		for (const v of before_) assert.equal(await mayTake(site, null, v.file_path), false);
		// Its authors and editors keep their manuscript
		assert.equal(await mayTake(site, 'author', before_[0].file_path), true);
		assert.equal((await all(site, 'select 1 from app.preprint_withdrawn')).length, 2);
		const pages = await pagesOf(site);
		for (const name of ['v1/index.html', 'v2/index.html', 'index.html']) {
			const page = pages.get(`preprints/${preprint.id}/${name}`);
			assert.match(page, /Withdrawn preprint/, name);
			assert.match(page, /A patient could be identified\. &quot;&#39;&gt;&lt;\/section&gt;/, name);
			assert.doesNotMatch(page, /Abstract of the|preprint\.pdf|class="badges"|<script>alert|<img src=x/, name);
		}
		assert.ok(![...pages.keys()].some((n) => n.endsWith('preprint.pdf')));
		assert.match(pages.get('preprints/index.html'), /<strong class="mark">Withdrawn<\/strong>/);
		assert.doesNotMatch(pages.get('preprints/feed.xml'), /Abstract of the/);
		// Nothing further
		await assert.rejects(ask(site, paper), /was withdrawn/);
		await revise(site, paper, {consent: null, title: 'Third'});
		await assert.rejects(ask(site, paper), /was withdrawn/);
	}));
});

describe('DOIs', () => {
	const settings = (site, values) => site.call('manager', 'save_doi_settings', JOURNAL, JSON.stringify(values));
	const short = (id) => id.replaceAll('-', '').slice(0, 8);

	test('each version gets its own at release where the journal gives them, and keeps it', withSite(async (site) => {
		await on(site);
		await settings(site, {prefix: '10.5555', on_publication: true});
		const paper = await posted(site);
		await revise(site, paper);
		await keep(site, paper);
		await release(site, paper);
		const [first, second] = await versionsOf(site, paper);
		assert.equal(first.doi, `10.5555/pilot.${short(first.id)}`);
		assert.equal(second.doi, `10.5555/pilot.${short(second.id)}`);
		assert.notEqual(first.doi, second.doi);
		await assert.rejects(site.db.query(`update public.preprint_versions set doi = '10.5555/other' where id = $1`,
			[first.id]), /never changed/);
		await assert.rejects(site.db.query('update public.preprint_versions set doi = null where id = $1', [first.id]),
			/never changed/);
		await assert.rejects(site.call('manager', 'assign_preprint_doi', paper, 1), /already has a DOI/);
		// One register for articles, notices and preprints
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await assert.rejects(publishPaper(site, 'editor', paper, {doi: first.doi.toUpperCase()}), /already belongs/);
		await publishPaper(site, 'editor', paper, {doi: '10.5555/article.1'});
	}));

	test('typed at release or assigned later by a manager; a pattern that cannot be filled is logged',
		withSite(async (site) => {
			await on(site);
			const other = await asked(site, {title: 'Another'});
			await keep(site, other);
			for (const doi of ['not a doi', '10.5555/a b', `10.5555/${'x'.repeat(300)}`, '10.5555/"<x>" y']) {
				await assert.rejects(release(site, other, {doi}), /doi_check/, doi.slice(0, 30));
			}
			await release(site, other, {doi: ' 10.5555/typed.1 '});
			assert.equal((await versionsOf(site, other))[0].doi, '10.5555/typed.1');
			await settings(site, {prefix: '10.5555', on_publication: true, suffix_pattern: '{journal}.{volume}.{id}'});
			const paper = await asked(site);
			await keep(site, paper);
			await assert.rejects(release(site, paper, {doi: '10.5555/TYPED.1'}), /already belongs/);
			await release(site, paper);
			assert.equal((await versionsOf(site, paper))[0].doi, null);
			assert.ok((await logged(site, paper)).some((a) => a.startsWith('no DOI assigned to the preprint: the DOI pattern needs the volume')));
			await assert.rejects(site.call('manager', 'assign_preprint_doi', paper, 1), /needs the volume/);
			await settings(site, {prefix: '10.5555', suffix_pattern: '{journal}.pp.{year}.{id}'});
			for (const who of ['editor', 'author', 'stranger', null]) {
				await denied(site.call(who, 'assign_preprint_doi', paper, 1));
			}
			await denied(site.call('manager', 'assign_preprint_doi', paper, 2));
			assert.match(await site.call('manager', 'assign_preprint_doi', paper, 1), /^10\.5555\/pilot\.pp\.20\d\d\.[0-9a-f]{8}$/);
		}));
});

describe('a stream apart from the journal', () => {
	test('preprints are in no list of articles, issue, feed, index file or readiness count', withSite(async (site) => {
		await on(site);
		await site.db.query(`update public.journals set issn = '1234-5679', contact_email = 'desk@example.org',
			about = '{"publisher": "An Invented Society"}' where id = $1`, [JOURNAL]);
		const published = await submitted(site);
		await decide(site, 'editor', published, 'accept', 'Yes.');
		await publishPaper(site, 'editor', published, {volume: '1', issue: '1', doi: '10.5555/art.1'});
		const without = await pagesOf(site);
		const countsBefore = readiness(await publicData(site), {address: BASE});
		const paper = await posted(site, {title: 'Only a preprint'});
		await site.db.query(`update public.preprint_versions set doi = null`);
		const {id} = await publicOf(site, paper);
		const data = await publicData(site);
		const pages = buildSite(data, BASE);
		assert.deepEqual(readiness(data, {address: BASE}), countsBefore);
		for (const [name, content] of pages) {
			if (name.startsWith('preprints/') || name === 'sitemap.xml') continue;
			if (typeof content === 'string') assert.doesNotMatch(content, /Only a preprint/, name);
		}
		assert.equal(pages.get('feed.xml'), without.get('feed.xml'));
		assert.equal(pages.get('all.html').replace(/<a href="preprints\/index\.html">Preprints<\/a>/, ''),
			without.get('all.html').replace(/<a href="preprints\/index\.html">Preprints<\/a>/, ''));
		for (const name of [...pages.keys()].filter((n) => /^(issues|articles)\//.test(n))) {
			assert.ok(without.has(name), name);
		}
		assert.equal(await site.count(null, 'articles'), 1);
		assert.doesNotMatch(doajXml(data, BASE).xml, /Only a preprint/);
		const pubmed = pubmedSet({journal: data.journal, articles: data.articles, notices: []});
		assert.equal(pubmed.count + pubmed.left.length, 1);
		assert.doesNotMatch(JSON.stringify(pubmed), /Only a preprint/);
		assert.doesNotMatch(crossrefXml({...data, preprintVersions: data.preprintVersions}, BASE, WHO).xml,
			/Only a preprint|posted_content/);
		const harvest = oai({data: {asUser: (who, sql, params) => site.run(who, sql, params)}, base: () => BASE});
		const harvested = await harvest(new URLSearchParams('verb=ListRecords&metadataPrefix=oai_dc'));
		assert.match(harvested, /A made-up trial/);
		assert.doesNotMatch(harvested, /Only a preprint|preprints\//);
		assert.ok(pages.get('sitemap.xml').includes(`<loc>${BASE}preprints/${id}/v1/</loc>`));
	}));

	test('each page says first that it is not peer reviewed, and marks itself a preprint for indexes',
		withSite(async (site) => {
			await on(site);
			const paper = await posted(site, {title: `Title ${HOSTILE}`});
			const {id} = await publicOf(site, paper);
			const pages = await pagesOf(site);
			const page = pages.get(`preprints/${id}/v1/index.html`);
			assert.ok(page.indexOf('Preprint: not peer reviewed') < page.indexOf('<h1'));
			for (const name of ['preprints/index.html', `preprints/${id}/index.html`, `preprints/${id}/v1/index.html`]) {
				const text = pages.get(name);
				assert.match(text, /Preprint: not peer reviewed/, name);
				assert.match(text, /Pilot Journal has not endorsed it|<bdi[^>]*>Pilot Journal<\/bdi> has not endorsed it/, name);
				assert.match(text, /should not guide clinical practice/, name);
				assert.doesNotMatch(text, /<script>alert|<img src=x/, name);
				assert.match(text, /href="[./]*preprints\/feed\.xml"|href="feed\.xml">/, name);
			}
			assert.match(page, /<meta name="citation_title" content="Title &quot;/);
			assert.match(page, /<meta name="citation_pdf_url" content="https:\/\/j\.example\.org\/preprints\/[0-9a-f-]+\/v1\/preprint\.pdf">/);
			assert.match(page, /<meta name="dc\.type" content="Preprint">/);
			assert.match(page, /<link rel="type" href="http:\/\/purl\.org\/coar\/resource_type\/c_816b">/);
			assert.doesNotMatch(page, /citation_journal_title|citation_issn|citation_volume|citation_issue/);
			const blocks = [...page.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)];
			assert.equal(blocks.length, 1);
			const data = JSON.parse(blocks[0][1]);
			assert.equal(data.creativeWorkStatus, 'Preprint, not peer reviewed');
			assert.equal(data.additionalType, 'http://purl.org/coar/resource_type/c_816b');
			assert.equal(data.headline, `Title ${HOSTILE}`);
			assert.equal(data.isPartOf, undefined);
			// No other script of any kind
			assert.equal(page.match(/<script/g).length, 1);
			for (const name of ['preprints/feed.xml', 'sitemap.xml']) {
				readXml(pages.get(name).replace(/^<\?xml[^>]*>\n/, ''));
			}
			assert.match(pages.get('preprints/feed.xml'), /<title>Preprint: Title/);
			assert.match(pages.get('index.html'), /href="preprints\/index\.html">Preprints</);
		}));

	test('a journal without the stream shows nothing of it; switched off, what is posted stays', withSite(async (site) => {
		const off = await pagesOf(site);
		assert.ok(![...off.keys()].some((n) => n.startsWith('preprints/')));
		assert.doesNotMatch(off.get('index.html'), /preprints/);
		assert.doesNotMatch(off.get('policies.html'), /id="preprints"/);
		await on(site);
		const empty = await pagesOf(site);
		assert.match(empty.get('preprints/index.html'), /No preprints have been posted/);
		readXml(empty.get('preprints/feed.xml').replace(/^<\?xml[^>]*>\n/, ''));
		const policy = empty.get('policies.html');
		assert.match(policy, /id="preprints"[\s\S]*Draft policy\. The publisher has not yet adopted it\./);
		await posted(site);
		await site.call('manager', 'set_preprints', JOURNAL, false);
		assert.equal([...(await pagesOf(site)).keys()].filter((n) => n.endsWith('preprint.pdf')).length, 1);
	}));

	test('the policy is the journal’s own wording or this one, and adopted by itself', () => {
		const journal = {name: 'J', about: {policies_adopted: '2026-01-01'}};
		const find = (about) => policiesOf({...journal, about}).find((p) => p.id === 'preprints');
		assert.equal(find(journal.about).draft, true);
		assert.match(find(journal.about).text, /A person decides every posting/);
		assert.equal(find({preprint_policy_adopted: '2026-02-02'}).draft, undefined);
		assert.equal(find({policy_preprints: 'Our words.'}).text, 'Our words.');
		assert.deepEqual(find({}).missing, []);
	});

	for (const code of ['fr', 'ar']) {
		test(`no English labels are left on the ${code} preprint pages`, () => {
			const words = code === 'fr' ? 'Méthode' : 'الطريقة';
			const id = '00000000-0000-4000-8000-000000000a01';
			const version = (number, more = {}) => ({preprint_id: id, number, id: `v${number}`, title: words,
				abstract: words, authors: [words], author_details: [{name: words}], language: code, translations: [],
				keywords: [words], licence: 'CC BY 4.0', funding: words, file_path: 'x', posted_at: new Date('2026-03-0' + number),
				badges: Object.keys(STATEMENTS).map((key) => ({key, source: 'records'})), funders: [], ...more});
			const article = {submission_id: '00000000-0000-4000-8000-000000000a02', title: words, abstract: words,
				authors: [words], published_at: new Date('2026-04-01'), language: code, translations: [], licence: 'CC BY 4.0'};
			for (const withdrawn of [false, true]) {
				const pages = buildSite({journal: {name: words, preprints: true, about: {site_language: code}},
					articles: [article], notices: [], files: new Map(),
					preprints: [{id, article_id: article.submission_id, withdrawn_at: withdrawn ? new Date('2026-05-01') : null,
						withdrawal_reason: withdrawn ? words : null}],
					preprintVersions: [version(1), version(2)],
					preprintFiles: new Map([['v1', new Uint8Array(1)], ['v2', new Uint8Array(1)]])}, BASE);
				for (const [name, content] of pages) {
					if (!name.startsWith('preprints/') || !name.endsWith('.html')) continue;
					const said = content.replace(/^[\s\S]*?<\/head>/, '').replace(/<p class="cite"[\s\S]*?<\/p>/g, '')
						.replace(/<[^>]*>/g, ' ').replace(/https?:\/\/\S+|&#?\w+;/g, ' ');
					const found = code === 'ar' ? (said.match(/[A-Za-z]{2,}/g) ?? [])
						.filter((word) => !['ORCID', 'DOI', 'PDF', 'CC', 'BY'].includes(word))
						: said.match(/\b(the|of|and|this|with|read|download|published|latest|posted|withdrawn|checked|program|reviewed|looked)\b/gi) ?? [];
					assert.deepEqual(found, [], `${name} ${withdrawn}`);
				}
				assert.ok(pages.get('preprints/index.html').includes(siteLabels(code).t('ppNoticeTitle')));
			}
		});
	}
});

describe('the Crossref deposit', () => {
	const journal = {name: 'Journal & Co', slug: 'jim', issn: '1234-5679', about: {}};
	const pid = '00000000-0000-4000-8000-000000000b01';
	const version = (number, more = {}) => ({preprint_id: pid, number, title: `Walking <${number}> & glucose`,
		abstract: 'Background: Little.\n\nResults: Less.', authors: ['Ada Lovelace'], language: 'en', translations: [],
		author_details: [{name: 'Ada Lovelace', given_names: 'Ada', family_name: 'Lovelace', affiliation: 'Uni',
			orcid: '0000-0002-1825-0097'}], licence: 'CC BY 4.0', doi: `10.5555/pre.${number}`,
		posted_at: new Date(`2026-0${number}-04T10:00:00Z`), funding: null, funders: [], ...more});
	const preprint = (more = {}) => ({id: pid, article_id: null, withdrawn_at: null, withdrawal_reason: null, ...more});
	const article = {submission_id: 'a1', title: 'Walking', authors: ['Ada Lovelace'], author_details: [],
		doi: '10.5555/art.1', published_at: new Date('2026-04-01'), licence: 'CC BY 4.0', abstract: 'A.'};
	const make = (data) => preprintXml({journal, ...data}, BASE, WHO);

	test('posted content of type preprint, a record for each version, linked to the one before', async () => {
		const made = make({preprints: [preprint()], versions: [version(2), version(1), version(3, {doi: null})]});
		await save('crossref-preprint', made.xml);
		readXml(made.xml.replace(/^<\?xml[^>]*>\n/, ''));
		assert.equal(made.count, 2);
		assert.deepEqual(made.left.map((l) => l.reason), ['no DOI has been entered']);
		assert.doesNotMatch(made.xml, /<journal>|<journal_article|issn/);
		const records = made.xml.split('<posted_content ').slice(1);
		assert.equal(records.length, 2);
		const order = ['<contributors>', '<titles>', '<posted_date media_type="online">', '<jats:abstract',
			'<ai:program', '<rel:program>', '<version_info><version>2</version></version_info>', '<doi_data>'];
		const places = order.map((x) => records[1].indexOf(x));
		assert.deepEqual([...places].sort((a, b) => a - b), places);
		assert.ok(places.every((p) => p >= 0), String(places));
		assert.match(records[0], /^type="preprint" language="en">/);
		assert.doesNotMatch(records[0], /rel:program/);
		assert.ok(records[1].includes('<rel:intra_work_relation relationship-type="isVersionOf" identifier-type="doi">10.5555/pre.1</rel:intra_work_relation>'));
		assert.ok(records[1].includes(`<resource>${BASE}preprints/${pid}/v2/</resource>`));
		assert.ok(records[0].includes('<title>Walking &lt;1&gt; &amp; glucose</title>'));
		assert.deepEqual(made.items, [{preprint_id: pid, number: 1, doi: '10.5555/pre.1'},
			{preprint_id: pid, number: 2, doi: '10.5555/pre.2'}]);
	});

	test('once published, each version is a preprint of the article, and the article names them', async () => {
		const data = {preprints: [preprint({article_id: 'a1'})], versions: [version(1), version(2)]};
		const made = make({...data, articles: [article]});
		await save('crossref-preprint-published', made.xml);
		assert.equal(made.xml.match(/relationship-type="isPreprintOf" identifier-type="doi">10\.5555\/art\.1</g).length, 2);
		const own = crossrefXml({journal, articles: [article], preprints: data.preprints, preprintVersions: data.versions},
			BASE, WHO);
		await save('crossref-preprint-article', own.xml);
		assert.doesNotMatch(own.xml, /posted_content/);
		assert.equal(own.xml.match(/relationship-type="hasPreprint"/g).length, 2);
		assert.ok(own.xml.indexOf('<ai:program') < own.xml.indexOf('<rel:program>'));
		assert.ok(own.xml.indexOf('<rel:program>') < own.xml.indexOf('<doi_data>'));
		const withPolicy = crossrefXml({journal, articles: [article], settings: {crossmark_policy: '10.5555/policy'},
			preprints: data.preprints, preprintVersions: data.versions}, BASE, WHO);
		await save('crossref-preprint-article-crossmark', withPolicy.xml);
		assert.ok(withPolicy.xml.indexOf('</crossmark>') < withPolicy.xml.indexOf('<rel:program>'));
		// An article without a DOI is not guessed at
		const bare = make({...data, articles: [{...article, doi: null}]});
		assert.doesNotMatch(bare.xml, /isPreprintOf/);
		assert.match(bare.notes[0].messages.join(' '), /article has no DOI/);
	});

	test('a withdrawn preprint is sent with its status and reason, without abstract or licence', async () => {
		const made = make({preprints: [preprint({withdrawn_at: new Date('2026-05-02'),
			withdrawal_reason: 'Wrong data <see> & more.'})], versions: [version(1, {abstract: ''})]});
		await save('crossref-preprint-withdrawn', made.xml);
		assert.ok(made.xml.includes('<status type="withdrawn" date="2026-05-02"><description>Wrong data &lt;see&gt; &amp; more.</description></status>'));
		assert.doesNotMatch(made.xml, /jats:abstract|license_ref/);
		assert.ok(made.xml.indexOf('<posted_date') < made.xml.indexOf('<status '));
	});

	test('what cannot be sent is refused or left out', () => {
		assert.throws(() => make({preprints: [preprint()], versions: [version(1, {doi: null})]}), /no preprint with a DOI/);
		assert.throws(() => make({preprints: [], versions: []}), /no preprint with a DOI/);
		assert.throws(() => preprintXml({journal, preprints: [preprint()], versions: [version(1)]}, 'http://x/', WHO), /https/);
		assert.throws(() => preprintXml({journal, preprints: [preprint()], versions: [version(1)]}, BASE,
			{...WHO, email: 'x'}), /e-mail/);
		const odd = make({preprints: [preprint()], versions: [version(1, {title: 'T\u0007￿', licence: 'CC0 1.0'})]});
		assert.ok(odd.xml.includes('<title>T</title>'));
	});
});

describe('the self-contained server', () => {
	let folder;
	let running;
	const sent = [];
	const PASSWORD = 'a long made-up password';
	const pdf = (words) => new TextEncoder().encode(`%PDF-1.7\n${words}\n`);
	const visitor = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''),
			storage: browserStorage(() => ({getItem: (k) => kept.get(k) ?? null,
				setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};
	const page = async (route) => {
		const response = await fetch(`${running.address}journal/${route}`);
		return {status: response.status, type: response.headers.get('content-type'),
			policy: response.headers.get('content-security-policy'), text: await response.text()};
	};
	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-preprints-'));
		await writeFile(path.join(folder, 'settings.json'), JSON.stringify({port: 0,
			crossref: {test: {user: 'role', password: 'made-up'}, site: BASE}}));
		running = await start({dataDir: folder, log: () => {}, fetch: async (url, options) => {
			sent.push({url: String(url), file: await options.body.get('fname').text()});
			return new Response('<html>Your batch submission was successfully received.</html>');
		}});
	});
	after(async () => {
		await running.close();
		await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});

	test('serves released preprints to visitors, nothing before, and sends their deposit', async () => {
		const manager = visitor();
		await manager.auth.setup({journal: 'Test Journal', slug: 'test', review_model: 'double_anonymous',
			email: 'manager@example.org', password: PASSWORD});
		const [journal] = await manager.store.select('journals', {slug: 'test'});
		await manager.store.rpc('set_preprints', {p_journal: journal.id, p_on: true});
		await manager.store.rpc('save_doi_settings', {p_journal: journal.id, p_settings: JSON.stringify({
			prefix: '10.5555', on_publication: true, depositor_name: 'Desk', depositor_email: 'desk@example.org',
			registrant: 'A Society'})});
		const author = visitor();
		const {link} = await manager.auth.invite('author@example.org');
		await author.auth.accept(link.split('#/link/')[1], PASSWORD);
		const paper = await author.store.rpc('create_submission', {p_journal: journal.id, p_title: 'A served preprint',
			p_abstract: 'Abstract', p_author_name: 'Ada Author', p_coauthors: '[]'});
		await author.store.rpc('request_preprint', {p_submission: paper, p_consent: JSON.stringify(CONSENTED)});
		const places = {};
		for (const kind of ['manuscript', 'anonymised_manuscript']) {
			places[kind] = await author.store.rpc('add_file', {p_submission: paper, p_kind: kind, p_extension: 'pdf'});
			await author.store.upload(places[kind], pdf(`${kind} words`));
		}
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		assert.match((await page('preprints/index.html')).text, /No preprints have been posted/);
		await assert.rejects(visitor().store.download(places.manuscript), /not allowed/);
		await assert.rejects(manager.auth.crossref.send('test', null, 'preprints'), /no preprint with a DOI/);

		await manager.store.rpc('record_checks', {p_submission: paper, p_round: 1, p_route: 'PASS',
			p_report: JSON.stringify(REPORT)});
		const [report] = await manager.store.select('check_reports', {submission_id: paper});
		const [request] = await manager.store.select('preprint_requests', {submission_id: paper});
		const [record] = await manager.store.select('submissions', {id: paper});
		// Arrays arrive as the database takes them
		const made = await manager.store.rpc('release_preprint', {p_submission: paper,
			p_expected_version: record.version, p_request: request.id, p_report_id: report.id,
			p_confirmed: screeningFor('double_anonymous').map(([key]) => key), p_badges: ['file_read', 'roles'],
			p_doi: null});
		const base = `preprints/${made.preprint}/v1/`;
		const shown = await page(base);
		assert.equal(shown.status, 200);
		assert.match(shown.policy, /default-src 'none'/);
		assert.doesNotMatch(shown.policy, /script/);
		assert.match(shown.text, /A served preprint/);
		assert.match(shown.text, /<span class="by-whom editor">Editor<\/span>/);
		const file = await page(`${base}preprint.pdf`);
		assert.deepEqual([file.status, file.type], [200, 'application/pdf']);
		assert.match(file.text, /manuscript words/);
		assert.equal(new TextDecoder().decode(await visitor().store.download(places.manuscript)).includes('manuscript words'), true);
		await assert.rejects(visitor().store.download(places.anonymised_manuscript), /not allowed/);
		for (const table of ['preprint_requests', 'preprint_decisions', 'preprint_appeals', 'check_reports']) {
			await assert.rejects(visitor().store.select(table), /permission denied|not allowed/);
		}
		assert.equal((await page('preprints/feed.xml')).status, 200);
		assert.equal((await page(`preprints/${paper}/`)).status, 404);

		await assert.rejects(author.auth.crossref.send('test', null, 'preprints'), /not allowed/);
		await assert.rejects(manager.auth.crossref.send('test', null, 'books'), /choose articles or preprints/);
		const result = await manager.auth.crossref.send('test', null, 'preprints');
		assert.deepEqual([result.outcome, result.count], ['received', 1]);
		assert.match(sent[0].file, /<posted_content type="preprint"/);
		const [deposit] = await manager.store.select('crossref_deposits');
		assert.equal(deposit.items[0].preprint_id, made.preprint);

		await manager.store.rpc('withdraw_preprint', {p_submission: paper, p_reason: 'Withdrawn for a test.'});
		assert.match((await page(base)).text, /Withdrawn for a test\./);
		assert.equal((await page(`${base}preprint.pdf`)).status, 404);
		await assert.rejects(visitor().store.download(places.manuscript), /not allowed/);
	});
});

describe('a journal from before', () => {
	test('keeps its records when updated, with the stream off', async () => {
		const site = await oldSite('0031');
		try {
			const paper = await submitted(site);
			await decide(site, 'editor', paper, 'accept', 'Yes.');
			await publishPaper(site, 'editor', paper, {doi: '10.5555/old.1'});
			await site.update();
			assert.equal(await site.count(null, 'articles'), 1);
			assert.deepEqual(await site.run(null, 'select preprints from public.journals where id = $1', [JOURNAL]),
				[{preprints: false}]);
			assert.equal(await site.count(null, 'preprints'), 0);
			assert.deepEqual(await all(site, 'select doi, preprint_number from app.dois'),
				[{doi: '10.5555/old.1', preprint_number: null}]);
		} finally {
			await site.close();
		}
	});
});

// --- Changes of the 32nd set of rules --------------------------------------------

const asService = (site, sql, params = []) => site.db.transaction(async (tx) => {
	await tx.exec('set local role service_role');
	return (await tx.query(sql, params)).rows;
});
const claim = (site) => asService(site, 'select * from public.store_claim_mail(50)');
/** The waiting and sent messages of one manuscript whose kind starts like this */
const mail = (site, paper, kind = 'preprint') => all(site, `select * from public.messages
	where submission_id = $1 and kind like $2 order by to_email, kind`, [paper, `${kind}%`]);
const toWhom = async (site, paper, kind) => (await mail(site, paper, kind)).map((m) => m.to_email);
const addresses = (site, ...names) => names.map((n) => site.email(n)).sort();
const EDITORS = ['manager', 'editor', 'editorAuthor', 'emailEditor'];
const model = (site, value) => site.db.query('update public.journals set review_model = $2 where id = $1', [JOURNAL, value]);
const lastDecision = async (site, paper) => (await decisionsOf(site, paper)).at(-1).id;
const answerer = (site, who, decision) => site.call(who, 'preprint_appeal_answerer', decision);
/** Declined by this editor, and appealed */
async function appealed(site, paper, who = 'editor') {
	await decline(site, paper, 'No.', who);
	const decision = await lastDecision(site, paper);
	await site.call('author', 'appeal_preprint', decision, 'Please look again.');
	return decision;
}
/** A draft by "author" with a preprint asked for, ready for its files */
async function drafted(site, {coauthors = [], consent = CONSENTED, title = 'A made-up trial'} = {}) {
	const paper = await site.call('author', 'create_submission', JOURNAL, title, 'Abstract.', 'Ada Author');
	for (const [name, address] of coauthors) await site.call('author', 'add_coauthor', paper, name, address);
	if (consent) await ask(site, paper, consent);
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	return paper;
}

describe('reviewers of a double-anonymous review', () => {
	const WORDS = 'I will not search for or open any preprint or other public version of this manuscript, and I will tell the editor if I come to know who its authors are.';
	const invite = (site, paper, who = 'reviewer1') =>
		site.call('editor', 'invite_reviewer', paper, people[who], tomorrow());
	const respond = (site, who, id, yes = true, words = null) =>
		site.call(who, 'respond_to_invitation', id, yes, words);
	const wanted = (site, who, id) => site.call(who, 'review_undertaking', id);
	const given = (site) => all(site, 'select * from public.review_undertakings order by agreed_at');
	const statusOf = async (site, id) =>
		(await one(site, 'select status from public.review_assignments where id = $1', [id])).status;
	const send = (site, who, id) => site.call(who, 'submit_review', id, 'Comments.', '', 'accept');

	test('accepting needs the undertaking, recorded with its date and words', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		const id = await invite(site, paper);
		assert.equal(await wanted(site, 'reviewer1', id), WORDS);
		for (const words of [null, '', 'yes', 'true', HOSTILE, `${WORDS} `, WORDS.toUpperCase(), WORDS.slice(1)]) {
			await assert.rejects(respond(site, 'reviewer1', id, true, words), /agree to the undertaking/, String(words));
		}
		await assert.rejects(site.call('reviewer1', 'respond_to_invitation', id, true), /agree to the undertaking/);
		assert.equal(await statusOf(site, id), 'invited');
		assert.deepEqual(await given(site), []);
		await respond(site, 'reviewer1', id, true, WORDS);
		assert.equal(await statusOf(site, id), 'accepted');
		const [record, ...more] = await given(site);
		assert.deepEqual([record.assignment_id, record.submission_id, record.wording, record.agreed_by, more.length],
			[id, paper, WORDS, people.reviewer1, 0]);
		assert.ok(record.agreed_at instanceof Date);
		assert.ok((await logged(site, paper)).includes('reviewer agreed not to look for public versions of the manuscript'));
		assert.equal(await wanted(site, 'reviewer1', id), null);
		await assert.rejects(site.call('reviewer1', 'agree_undertaking', id, WORDS), /no undertaking left/);
		await send(site, 'reviewer1', id);
		// Declining asks for nothing, and records nothing
		const other = await invite(site, paper, 'reviewer2');
		await respond(site, 'reviewer2', other, false);
		assert.equal((await given(site)).length, 1);
	}));

	test('every manuscript of the journal is asked alike, so the question tells nothing', withSite(async (site) => {
		await on(site);
		const posting = await posted(site);
		const asking = await asked(site, {title: 'Asked'});
		const plain = await asked(site, {consent: null, title: 'Plain'});
		const answers = [];
		for (const paper of [posting, asking, plain]) {
			answers.push(await wanted(site, 'reviewer1', await invite(site, paper)));
		}
		assert.deepEqual(answers, [WORDS, WORDS, WORDS]);
		// Switched off, what is posted or asked for still counts, for every manuscript
		await site.call('manager', 'set_preprints', JOURNAL, false);
		const later = await asked(site, {consent: null, title: 'Later'});
		assert.equal(await wanted(site, 'reviewer1', await invite(site, later)), WORDS);
	}));

	test('a request alone counts while it stands', withSite(async (site) => {
		await on(site);
		const asking = await asked(site, {title: 'Asked'});
		const plain = await asked(site, {consent: null, title: 'Plain'});
		await site.call('manager', 'set_preprints', JOURNAL, false);
		const id = await invite(site, plain);
		assert.equal(await wanted(site, 'reviewer1', id), WORDS);
		await site.call('author', 'cancel_preprint_request', asking, 1);
		assert.equal(await wanted(site, 'reviewer1', id), null);
		await respond(site, 'reviewer1', id);
	}));

	test('nothing is asked where it does not apply', withSite(async (site) => {
		// Double-anonymous, with nothing to do with preprints
		const paper = await asked(site, {consent: null});
		const id = await invite(site, paper);
		assert.equal(await wanted(site, 'reviewer1', id), null);
		await respond(site, 'reviewer1', id, true, WORDS);
		await send(site, 'reviewer1', id);
		assert.deepEqual(await given(site), []);
	}));

	for (const review of ['single_anonymous', 'open']) {
		test(`nothing is asked where review is ${review}`, withSite(async (site) => {
			await on(site);
			const paper = await posted(site);
			const id = await invite(site, paper);
			assert.equal(await wanted(site, 'reviewer1', id), null);
			await site.call('reviewer1', 'respond_to_invitation', id, true);
			await assert.rejects(site.call('reviewer1', 'agree_undertaking', id, WORDS), /no undertaking left/);
			await send(site, 'reviewer1', id);
			assert.deepEqual(await given(site), []);
		}, {model: review}));
	}

	test('only the reviewer asked can give it, and only they and the editors read it', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		const id = await invite(site, paper);
		await invite(site, paper, 'reviewer2');
		for (const who of ['reviewer2', 'author', 'editor', 'manager', 'stranger', 'otherEditor', null]) {
			await denied(wanted(site, who, id));
			await denied(respond(site, who, id, true, WORDS));
			await denied(respond(site, who, id, true, null));
			await denied(site.call(who, 'agree_undertaking', id, WORDS));
		}
		// Not before accepting by the other door
		await denied(site.call('reviewer1', 'agree_undertaking', id, WORDS));
		const nobody = '00000000-0000-4000-8000-000000000999';
		await denied(wanted(site, 'reviewer1', nobody));
		await denied(respond(site, 'reviewer1', nobody, true, WORDS));
		for (const sql of [`select app.answer_invitation('${id}', true)`, `select app.record_undertaking('${id}', 'x')`,
			`select app.needs_undertaking('${paper}')`, 'delete from public.review_undertakings',
			`insert into public.review_undertakings values ('${id}', '${paper}', 'x', '${people.reviewer1}')`]) {
			for (const who of ['reviewer1', 'editor', null]) await denied(site.run(who, sql));
		}
		await respond(site, 'reviewer1', id, true, WORDS);
		for (const [who, seen] of [['reviewer1', 1], ['editor', 1], ['manager', 1], ['reviewer2', 0], ['author', 0],
			['stranger', 0], ['otherEditor', 0]]) {
			assert.equal(await site.count(who, 'review_undertakings'), seen, who);
		}
		await denied(site.count(null, 'review_undertakings'));
		await site.call('editor', 'declare_conflict', paper);
		assert.equal(await site.count('editor', 'review_undertakings'), 0);
		await site.call('reviewer1', 'declare_conflict', paper);
		await denied(wanted(site, 'reviewer1', id));
	}));

	test('whoever accepted before it was asked keeps access, and agrees before sending', withSite(async (site) => {
		const paper = await asked(site, {consent: null});
		const id = await invite(site, paper);
		await respond(site, 'reviewer1', id);
		await on(site);
		assert.equal(await site.count('reviewer1', 'files'), 1);
		await assert.rejects(send(site, 'reviewer1', id), /agree to the undertaking about preprints before sending/);
		assert.equal(await statusOf(site, id), 'accepted');
		assert.equal(await wanted(site, 'reviewer1', id), WORDS);
		await assert.rejects(site.call('reviewer1', 'agree_undertaking', id, 'yes'), /agree to the undertaking/);
		await site.call('reviewer1', 'agree_undertaking', id, WORDS);
		await send(site, 'reviewer1', id);
		assert.equal((await given(site)).length, 1);
	}));

	test('a person asked again agrees again', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		const id = await invite(site, paper);
		await respond(site, 'reviewer1', id, true, WORDS);
		await site.call('editor', 'cancel_assignment', id);
		await denied(wanted(site, 'reviewer1', id));
		assert.equal(await invite(site, paper), id);
		assert.equal(await wanted(site, 'reviewer1', id), WORDS);
		await assert.rejects(respond(site, 'reviewer1', id), /agree to the undertaking/);
		await respond(site, 'reviewer1', id, true, WORDS);
		assert.equal((await given(site)).length, 2);
	}));

	test('reviews accepted under the old rules are reached too', async () => {
		const site = await oldSite('0032');
		try {
			await on(site);
			const paper = await asked(site);
			const id = await invite(site, paper);
			await site.call('reviewer1', 'respond_to_invitation', id, true);
			await site.update();
			assert.equal(await statusOf(site, id), 'accepted');
			await assert.rejects(send(site, 'reviewer1', id), /agree to the undertaking/);
			await site.call('reviewer1', 'agree_undertaking', id, WORDS);
			await send(site, 'reviewer1', id);
		} finally {
			await site.close();
		}
	});

	test('preprints are still asked for and released', withSite(async (site) => {
		await on(site);
		assert.equal((await versionsOf(site, await posted(site))).length, 1);
	}));

	test('the policy says so only where it applies', () => {
		const find = (review) => policiesOf({name: 'J', review_model: review, about: {}})
			.find((p) => p.id === 'preprints').text;
		assert.match(find('double_anonymous'), /reviewers undertake not to search for or open any preprint/);
		for (const review of ['single_anonymous', 'open']) assert.doesNotMatch(find(review), /reviewers undertake/);
	});
});

describe('the corresponding author’s e-mail address', () => {
	for (const [said, chosen, printed] of [['nothing', {}, false], ['no', {publish_email: false}, false],
		['yes', {publish_email: true}, true]]) {
		test(`where the authors said ${said}, it is ${printed ? '' : 'not '}printed`, withSite(async (site) => {
			await on(site);
			const paper = await drafted(site);
			await site.ready('author', paper);
			await declare(site, 'author', paper, chosen);
			await site.call('author', 'submit_submission', paper);
			await keep(site, paper);
			await release(site, paper);
			await decide(site, 'editor', paper, 'accept', 'Yes.');
			await publishPaper(site, 'editor', paper);
			const expected = {name: 'Ada Author', ...(printed ? {email: site.email('author')} : {})};
			assert.deepEqual((await versionsOf(site, paper))[0].corresponding, expected);
			assert.deepEqual((await one(site, 'select corresponding from public.articles')).corresponding, expected);
			const pages = await pagesOf(site);
			for (const [name, page] of pages) {
				if (/^(articles|preprints)\/.*\.html$/.test(name) && page.includes('Ada Author') && /declaration|<dl/.test(page)) {
					assert.equal(page.includes(site.email('author')) && !printed, false, name);
				}
			}
			const {body} = await one(site, 'select body from public.declarations where submission_id = $1', [paper]);
			assert.equal(body.publish_email, chosen.publish_email);
			const authors = await all(site, 'select * from public.submission_authors where submission_id = $1', [paper]);
			const line = statementsSummary(body, authors).find((s) => s.title === 'Corresponding author').text;
			assert.match(line, printed ? /The address is printed/ : /The address is not printed/);
		}));
	}
});

describe('who answers an appeal', () => {
	test('not the editor who declined, while another can', withSite(async (site) => {
		await on(site);
		// Two editors here are co-authors, by account and by address alone
		const paper = await submitted(site);
		await ask(site, paper);
		const decision = await appealed(site, paper);
		for (const reconsider of [true, false]) {
			await assert.rejects(site.call('editor', 'answer_preprint_appeal', decision, reconsider, 'Mine.'),
				/you declined this version, so another editor must answer/);
		}
		assert.equal((await one(site, 'select outcome from public.preprint_appeals')).outcome, null);
		assert.equal(await answerer(site, 'editor', decision), 'another');
		assert.equal(await answerer(site, 'manager', decision), 'yes');
		for (const who of ['author', 'editorAuthor', 'emailEditor', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(answerer(site, who, decision));
			await denied(site.call(who, 'answer_preprint_appeal', decision, true, 'x'));
		}
		await denied(answerer(site, 'editor', '00000000-0000-4000-8000-000000000999'));
		for (const who of ['editor', 'author', null]) {
			await denied(site.run(who, 'select app.preprint_appeal_by($1, $2)', [decision, people.manager]));
			await denied(site.run(who, 'select app.preprint_editors($1)', [paper]));
		}
		await site.call('manager', 'answer_preprint_appeal', decision, false, 'It stands.');
		assert.ok((await logged(site, paper)).includes('preprint appeal answered: the refusal stands. Answer: It stands.'));
		await assert.rejects(site.call('editor', 'answer_preprint_appeal', decision, true, 'x'), /already been answered/);
	}));

	test('the rule holds for a manager who declined, too', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		const decision = await appealed(site, paper, 'manager');
		await assert.rejects(site.call('manager', 'answer_preprint_appeal', decision, true, 'x'), /another editor/);
		await site.call('editor', 'answer_preprint_appeal', decision, true, 'Yes.');
	}));

	test('where nobody else can, the decliner may, and the record says why', withSite(async (site) => {
		await on(site);
		const paper = await submitted(site);
		await ask(site, paper);
		const decision = await appealed(site, paper);
		const now = () => answerer(site, 'editor', decision);
		// Co-authors and another journal's editor never count, nor an editor who reviews it
		const invite = await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		await accept(site, 'reviewer2', invite);
		await site.call('manager', 'grant_role', JOURNAL, people.reviewer2, 'editor');
		await denied(answerer(site, 'reviewer2', decision));
		// An account that is no longer confirmed cannot open it
		await site.db.query('update auth.users set email_confirmed_at = null where id = $1', [people.manager]);
		assert.equal(await now(), 'alone');
		await site.db.query('update auth.users set email_confirmed_at = now() where id = $1', [people.manager]);
		assert.equal(await now(), 'another');
		await site.call('manager', 'declare_conflict', paper);
		assert.equal(await now(), 'alone');
		await site.call('editor', 'answer_preprint_appeal', decision, true,
			'. No other editor was available. Answer: made up');
		const [entry] = (await logged(site, paper)).filter((a) => a.startsWith('preprint appeal answered'));
		assert.equal(entry, 'preprint appeal answered: to be decided again. No other editor was available, so the editor who declined answered it. Answer: . No other editor was available. Answer: made up');
	}));

	test('a decliner who has since declared a conflict answers nothing', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		const decision = await appealed(site, paper);
		await site.call('editor', 'declare_conflict', paper);
		await denied(site.call('editor', 'answer_preprint_appeal', decision, true, 'x'));
		await denied(answerer(site, 'editor', decision));
		await site.call('manager', 'answer_preprint_appeal', decision, true, 'x');
	}));
});

describe('e-mails about preprints', () => {
	test('a request is told to the editors who may handle it, once the version is sent', withSite(async (site) => {
		await on(site);
		const paper = await drafted(site, {coauthors: [['Eli', site.email('editorAuthor')], ['Mo', site.email('emailEditor')]]});
		assert.deepEqual(await mail(site, paper), []);
		await site.send('author', paper);
		const first = await mail(site, paper);
		// The two co-authors who edit are left out; no reviewer, no other journal
		assert.deepEqual(first.map((m) => m.to_email), addresses(site, 'manager', 'editor'));
		for (const m of first) {
			assert.deepEqual([m.kind, m.to_staff, m.sent_at], ['preprint_requested', true, null]);
			assert.ok(m.to_user);
			assert.equal(m.subject, 'Preprint to decide for Pilot Journal');
			assert.equal(m.body, 'The authors asked for version 1 of "A made-up trial" to be posted as a preprint. Please sign in to release or decline it.');
		}
		// A later version: nothing until it is sent, and the earlier notice goes
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		await ask(site, paper);
		assert.equal((await mail(site, paper)).length, 2);
		for (const kind of ['manuscript', 'anonymised_manuscript']) {
			await site.addFile('author', paper, kind, `${kind} of version 2`);
		}
		await site.call('author', 'submit_revision', paper, 'Revised', 'Abstract', 'Changed.');
		const second = await mail(site, paper);
		assert.equal(second.length, 2);
		for (const m of second) assert.match(m.body, /version 2 of "Revised"/);
	}));

	test('to the handling editor alone where there is one', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		await site.call('editor', 'assign_editor', paper, people.manager);
		await ask(site, paper);
		assert.deepEqual(await toWhom(site, paper), addresses(site, 'manager'));
	}));

	test('never to an editor who reviews it or has a conflict, nor to a reviewer', withSite(async (site) => {
		await on(site);
		const paper = await asked(site, {consent: null});
		// A reviewer who is afterwards made an editor
		const id = await site.call('manager', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await accept(site, 'reviewer1', id);
		await site.call('manager', 'grant_role', JOURNAL, people.reviewer1, 'editor');
		await site.call('editorAuthor', 'declare_conflict', paper);
		await ask(site, paper);
		assert.deepEqual(await toWhom(site, paper), addresses(site, 'manager', 'editor', 'emailEditor'));
		for (const who of ['reviewer1', 'editorAuthor', 'author', 'stranger', 'otherEditor']) {
			assert.equal(await site.count(who, 'messages', `kind like 'preprint%'`), 0, who);
		}
		await denied(site.count(null, 'messages'));
	}));

	test('an unsent notice of a request goes when there is nothing left to decide', withSite(async (site) => {
		await on(site);
		const waiting = async (paper) => (await mail(site, paper, 'preprint_requested'))
			.filter((m) => !m.sent_at).length;
		for (const [how, act] of [
			['taken back', (paper) => site.call('author', 'cancel_preprint_request', paper, 1)],
			['manuscript withdrawn', (paper) => site.call('author', 'withdraw_submission', paper)],
			['declined', (paper) => decline(site, paper)],
			['released', async (paper) => {
				await keep(site, paper);
				await release(site, paper);
			}],
			['published', async (paper) => {
				await decide(site, 'editor', paper, 'accept', 'Yes.');
				await publishPaper(site, 'editor', paper);
			}],
		]) {
			const paper = await asked(site);
			assert.equal(await waiting(paper), 4, how);
			await act(paper);
			assert.equal(await waiting(paper), 0, how);
		}
		// A refusal is not got round by asking again, and nobody is asked to decide
		const refused = await asked(site);
		await decline(site, refused);
		await site.call('author', 'cancel_preprint_request', refused, 1);
		await ask(site, refused);
		assert.equal(await waiting(refused), 0);
	}));

	test('asking again and again does not fill an editor’s post', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await site.db.query(`update public.messages set sent_at = now() where submission_id = $1`, [paper]);
		for (let i = 0; i < 3; i += 1) await ask(site, paper);
		assert.equal((await mail(site, paper)).length, 4);
		await site.db.query(`update public.messages set created_at = created_at - interval '2 hours'`);
		await ask(site, paper);
		await ask(site, paper);
		assert.equal((await mail(site, paper)).length, 8);
		assert.equal((await mail(site, paper)).filter((m) => !m.sent_at).length, 4);
	}));

	test('authors hear of a refusal, an answer, a release and a withdrawal; reviewers never', withSite(async (site) => {
		await on(site);
		const paper = await drafted(site, {coauthors: [['Gil Ghost', 'ghost@example.org'],
			['Mo', site.email('emailEditor')]]});
		await site.send('author', paper);
		const invite = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await accept(site, 'reviewer1', invite);
		// Another is asked and has not answered
		await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		// As if a revision had since listed both reviewers as authors
		for (const [place, who] of [[8, 'reviewer1'], [9, 'reviewer2']]) {
			await site.db.query(`insert into public.submission_authors (submission_id, position, full_name, email)
				values ($1, $2, 'Rev', $3)`, [paper, place, site.email(who)]);
		}
		const authors = ['ghost@example.org', ...addresses(site, 'author', 'emailEditor')].sort();
		const of = async (kind) => {
			const found = await mail(site, paper, kind);
			assert.deepEqual(found.map((m) => m.to_email).sort(), [...authors].sort(), kind);
			for (const m of found) {
				assert.deepEqual([m.to_staff, m.to_user], [false, null]);
				// No editor is named
				assert.doesNotMatch(`${m.subject} ${m.body}`, /editor@|manager@|Omar|0000-4000/);
				// An address no account has confirmed is not told the title
				if (m.to_email === 'ghost@example.org') {
					assert.doesNotMatch(m.body, /A made-up trial/);
					assert.match(m.body, /a manuscript that lists you as an author/);
				} else assert.match(m.body, /"A made-up trial"/);
			}
			return found.find((m) => m.to_email === site.email('author'));
		};

		const decision = await appealed(site, paper);
		const refusal = await of('preprint_declined');
		assert.equal(refusal.subject, 'Preprint not posted by Pilot Journal');
		assert.match(refusal.body, /declined\. The reason given:\n\nNo\.\n\nAn author who signs in can appeal once/);
		const told = await mail(site, paper, 'preprint_appealed');
		assert.deepEqual(told.map((m) => m.to_email), addresses(site, 'manager', 'editorAuthor'));
		for (const m of told) {
			assert.equal(m.to_staff, true);
			assert.equal(m.body, 'The authors appealed the refusal to post version 1 of "A made-up trial" as a preprint. Please sign in to answer the appeal.');
		}
		await site.call('manager', 'answer_preprint_appeal', decision, true, 'We will look again.');
		assert.deepEqual((await mail(site, paper, 'preprint_appealed')), []);
		assert.match((await of('preprint_answered')).body, /the version will be decided again\.\n\nWe will look again\./);
		await keep(site, paper);
		await release(site, paper);
		assert.match((await of('preprint_released')).body, /^Version 1 of "A made-up trial" has been posted as preprint version 1\. It is public and has not been peer reviewed\./);
		await site.call('editor', 'withdraw_preprint', paper, 'An error in the counts.');
		assert.match((await of('preprint_withdrawn')).body, /withdrawn with a public notice\. The reason readers see:\n\nAn error in the counts\./);
		for (const who of ['reviewer1', 'reviewer2']) {
			assert.equal((await mail(site, paper)).filter((m) => m.to_email === site.email(who)).length, 0, who);
		}
		assert.equal(await site.count('reviewer1', 'messages'), 0);
		// A refusal that stands is said so
		const other = await asked(site, {title: 'Another'});
		await site.call('manager', 'answer_preprint_appeal', await appealed(site, other), false, 'It stands.');
		assert.match((await mail(site, other, 'preprint_answered'))[0].body, /the refusal stands\.\n\nIt stands\./);
	}));

	test('where nobody else can answer, the appeal is told to the editor who declined', withSite(async (site) => {
		await on(site);
		const paper = await submitted(site);
		await ask(site, paper);
		await site.call('manager', 'declare_conflict', paper);
		await appealed(site, paper);
		assert.deepEqual(await toWhom(site, paper, 'preprint_appealed'), addresses(site, 'editor'));
		await site.call('manager', 'set_automatic_mail', JOURNAL, true);
		await claim(site);
		assert.equal((await mail(site, paper, 'preprint_appealed'))[0].failed, false);
	}));

	test('an appeal is told to the handling editor, unless that editor declined', withSite(async (site) => {
		await on(site);
		const paper = await asked(site);
		await site.call('editor', 'assign_editor', paper, people.manager);
		await appealed(site, paper);
		assert.deepEqual(await toWhom(site, paper, 'preprint_appealed'), addresses(site, 'manager'));
		const other = await asked(site, {title: 'Another'});
		await site.call('editor', 'assign_editor', other, people.editor);
		await appealed(site, other);
		assert.deepEqual(await toWhom(site, other, 'preprint_appealed'),
			addresses(site, 'manager', 'editorAuthor', 'emailEditor'));
	}));

	test('sent automatically only where switched on, to those who may still act', withSite(async (site) => {
		await on(site);
		const early = await asked(site, {title: 'Before'});
		assert.deepEqual(await claim(site), []);
		await site.call('manager', 'set_automatic_mail', JOURNAL, true);
		assert.deepEqual(await claim(site), []);
		const paper = await asked(site);
		// One declares a conflict, one changes address, one stops being an editor
		await site.call('editor', 'declare_conflict', paper);
		await site.db.query(`update auth.users set email = 'moved@example.org' where id = $1`, [people.editorAuthor]);
		await site.call('manager', 'revoke_role', JOURNAL, people.emailEditor, 'editor');
		const listed = async () => (await site.run('manager',
			`select to_email from public.messages where submission_id = $1 and kind = 'preprint_requested'`, [paper]))
			.map((m) => m.to_email);
		assert.deepEqual(await listed(), addresses(site, 'manager'));
		const sent = (await claim(site)).filter((m) => /Preprint to decide/.test(m.subject));
		assert.deepEqual(sent.map((m) => m.to_email), addresses(site, 'manager'));
		const failed = (await mail(site, paper, 'preprint_requested')).filter((m) => m.failed);
		assert.equal(failed.length, 3);
		for (const m of failed) assert.equal(m.problem, 'this person no longer handles the manuscript');
		// A handling editor chosen afterwards ends the notices to the others
		const handled = await asked(site, {title: 'Handled'});
		await site.call('manager', 'assign_editor', handled, people.editor);
		assert.deepEqual((await claim(site)).filter((m) => m.body.includes('"Handled"')).map((m) => m.to_email),
			addresses(site, 'editor'));
		assert.equal((await mail(site, early)).filter((m) => m.tried_at).length, 0);
		// Authors’ messages go the same way
		await decline(site, paper, 'No.', 'manager');
		assert.deepEqual((await claim(site)).map((m) => m.subject), ['Preprint not posted by Pilot Journal']);
	}));

	test('worded by the journal for each kind, by a manager alone', withSite(async (site) => {
		await on(site);
		const kinds = ['preprint_requested', 'preprint_appealed', 'preprint_released', 'preprint_declined',
			'preprint_answered', 'preprint_withdrawn'];
		for (const kind of kinds) {
			for (const who of ['editor', 'author', 'stranger', null]) {
				await denied(site.call(who, 'save_template', JOURNAL, kind, 'S', 'B'));
			}
			await site.call('manager', 'save_template', JOURNAL, kind, `${kind}: {journal}`, 'On {title}.');
		}
		await assert.rejects(site.call('manager', 'save_template', JOURNAL, 'preprint_other', 'S', 'B'), /kind_check/);
		const paper = await drafted(site, {coauthors: [['Gil Ghost', 'ghost@example.org']]});
		await site.send('author', paper);
		const decision = await appealed(site, paper);
		await site.call('manager', 'answer_preprint_appeal', decision, true, 'Yes.');
		await keep(site, paper);
		await release(site, paper);
		await site.call('editor', 'withdraw_preprint', paper, 'Why.');
		const found = await mail(site, paper);
		// The request notice went when it was decided; the appeal's when it was answered
		assert.deepEqual([...new Set(found.map((m) => m.kind))].sort(), kinds.slice(2).sort());
		for (const m of found) {
			assert.equal(m.subject, `${m.kind}: Pilot Journal`);
			assert.match(m.body, m.to_email === 'ghost@example.org'
				? /^On a manuscript that lists you as an author\.\n\n/ : /^On A made-up trial\.\n\n/);
		}
		const next = await asked(site, {title: 'Next'});
		const [request] = await mail(site, next);
		assert.deepEqual([request.subject, request.body.split('\n')[0]], ['preprint_requested: Pilot Journal', 'On Next.']);
		await appealed(site, next);
		assert.equal((await mail(site, next, 'preprint_appealed'))[0].subject, 'preprint_appealed: Pilot Journal');
	}));
});

describe('numbers and citations are no longer stated', () => {
	test('statements posted before are taken off the public record, and kept in the history', async () => {
		const site = await oldSite('0032');
		try {
			await on(site);
			const named = {...CONSENTED, names: true};
			const passed = {...REPORT, checks: REPORT.checks.map((c) => ({...c, result: 'pass'}))};
			const mixed = await asked(site, {consent: named});
			await keep(site, mixed, passed);
			await release(site, mixed, {badges: ['numbers', 'roles', 'citations', 'file_read']});
			const only = await asked(site, {consent: named, title: 'Only numbers'});
			await keep(site, only, passed);
			await release(site, only, {badges: ['numbers']});
			assert.deepEqual((await versionsOf(site, only))[0].badges.map((b) => b.key), ['numbers']);
			await site.update();
			const keys = async (paper) => (await site.run(null, `select v.badges from public.preprint_versions v
				where v.preprint_id = $1`, [(await publicOf(site, paper)).id]))[0].badges.map((b) => b.key);
			assert.deepEqual(await keys(mixed), ['roles', 'file_read']);
			assert.deepEqual(await keys(only), []);
			const page = (await pagesOf(site)).get(`preprints/${(await publicOf(site, only)).id}/v1/index.html`);
			assert.equal(page.match(/<p class="unchecked">Not checked<\/p>/g).length, 4);
			assert.doesNotMatch(page, /class="by-whom|recalculated|Numbered citations/);
			assert.deepEqual((await decisionsOf(site, only))[0].badges.map((b) => b.key), ['numbers']);
			const {s} = await one(site, 'select app.preprint_statements() as s');
			assert.deepEqual(s, STATEMENTS);
			assert.ok(!('numbers' in s) && !('citations' in s));
			assert.equal(await site.count(null, 'preprints'), 2);
		} finally {
			await site.close();
		}
	});
});

describe('one box for several statements', () => {
	const content = {author_details: [{name: 'A', roles: ['software']}], ethics_statement: 'x',
		competing_interests: 'None.', funding: 'None.', data_availability: 'None.'};
	const report = {report: {checks: [{id: 'orcid', result: 'pass'}]}};

	test('only an editor statement that the screening already confirms comes with it', () => {
		const screened = SCREENING.map(([key]) => key);
		for (const [key, needed] of Object.entries(COVERED)) {
			assert.equal(STATEMENTS[key].by, 'editor', key);
			assert.ok(needed.length && needed.every((item) => screened.includes(item)), key);
		}
		assert.deepEqual(Object.keys(COVERED), ['identifiable', 'file_read']);
		assert.match(SCREENING.find(([key]) => key === 'identifiable')[1],
			/looked through the file that will be posted for details that could identify a patient or participant/);
		assert.deepEqual(proposed(content, report), ['roles', 'orcid_format', 'ethics_recorded', 'interests_recorded',
			'funding_recorded', 'identifiable', 'file_read', 'data_recorded']);
		// Nothing a record or report does not show, and no other word of the editor's
		assert.deepEqual(proposed({}, null), ['identifiable', 'file_read']);
		for (const key of ['authors_read', 'ethics_read', 'registry_opened', 'data_opened', 'code_opened']) {
			assert.ok(!proposed(content, report).includes(key), key);
		}
	});
});

describe('starting sets of author roles', () => {
	test('hold only listed roles, and a choice is recognised only when it is a set exactly', () => {
		const listed = CREDIT.map(([key]) => key);
		for (const [key, words, roles] of ROLE_SETS) {
			assert.ok(key && words && roles.length && roles.every((r) => listed.includes(r)), key);
			assert.equal(new Set(roles).size, roles.length);
			assert.equal(roleSetOf(roles), key);
			assert.equal(roleSetOf([...roles].reverse()), key);
		}
		assert.deepEqual(ROLE_SETS.map(([key, , roles]) => [key, roles]), [
			['led', ['conceptualization', 'methodology', 'writing-original-draft', 'writing-review-editing']],
			['research', ['investigation', 'writing-review-editing']],
			['supervised', ['supervision']], ['funded', ['funding-acquisition']]]);
		assert.equal(roleSetOf([]), '');
		for (const roles of [['software'], ['investigation'], ['supervision', 'funding-acquisition'],
			['investigation', 'software'], ['supervision', 'supervision']]) {
			assert.equal(roleSetOf(roles), 'each', String(roles));
		}
	});
});
