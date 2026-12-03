// Automatic posting of preprints: when a journal switches it on, a version the
// authors asked to post and confirmed goes public at once if the automated
// checks have passed it, with no editor step. Everyone and everything is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {freshSite, denied, JOURNAL} from './harness.mjs';
import {PLEDGE} from '../app/statements.js';

const CONSENT = {licence: 'CC BY 4.0', authors: true, permanent: true, ethics: true, names: true};
const system = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
const one = async (site, sql, params = []) => (await site.db.query(sql, params)).rows[0];
const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

/** Stream on, automated checks on, and automatic posting as asked */
async function prepare(site, {automatic = true} = {}) {
	await system(site, `select app.system_service(true, 'invented', true, true, null)`);
	await site.call('manager', 'save_automation', JOURNAL, JSON.stringify({active: true, auto_return: true, auto_invite: true}));
	await site.call('manager', 'set_preprints', JOURNAL, true);
	if (automatic) await site.call('manager', 'set_preprints_automatic', JOURNAL, true);
}
async function files(site, paper) {
	const pdf = await site.call('author', 'add_file', paper, 'preprint_pdf', 'pdf');
	await site.upload('author', pdf, `preprint pdf ${paper}`);
	for (const kind of ['manuscript', 'anonymised_manuscript']) {
		const place = await site.call('author', 'add_file', paper, kind, 'docx');
		await site.upload('author', place, `${kind} ${paper} ${randomUUID()}`);
	}
}
/** A manuscript the author sends; the request for a preprint comes before or after sending */
async function sent(site, {ask = 'after', consent = CONSENT} = {}) {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'An invented study of sleep',
		'An invented abstract.', 'Ada Author', '[]');
	await site.call('author', 'classify', paper, null, ['sleep']);
	await files(site, paper);
	if (ask === 'before') await site.call('author', 'request_preprint', paper, JSON.stringify(consent));
	await site.ready('author', paper);
	await site.call('author', 'pledge_review', paper, PLEDGE, ['sleep']);
	await site.call('author', 'submit_submission', paper);
	if (ask === 'after') await site.call('author', 'request_preprint', paper, JSON.stringify(consent));
	return paper;
}
const PASS = {status: 'PASS', message: 'Nothing found.', notes: [], items: []};
async function screened(site, paper, outcome = 'PASS') {
	const s = await one(site, 'select round, version from public.submissions where id = $1', [paper]);
	const author = outcome === 'PASS' ? PASS : {status: 'WITH_EDITOR', message: 'An editor will look.', notes: [], items: []};
	const [row] = await system(site, `select app.system_screening_result($1, $2, $3, false, $4, $5::jsonb, $6::jsonb, '{}'::jsonb) as done`,
		[paper, s.round, s.version, outcome, JSON.stringify(author), JSON.stringify({checks: []})]);
	return row.done;
}
const posted = (site, paper) => system(site, `select d.*, v.number as version from public.preprint_decisions d
	join public.preprint_versions v on true join public.preprint_links l on l.preprint_id = v.preprint_id and l.submission_id = d.submission_id
	where d.submission_id = $1 and d.decision = 'released'`, [paper]);

describe('automatic posting of preprints', () => {
	test('asked, then passed by the automated checks: posted at once, by the program', withSite(async (site) => {
		await prepare(site);
		const paper = await sent(site);
		assert.equal((await posted(site, paper)).length, 0, 'nothing before the checks have passed');
		assert.equal(await screened(site, paper), 'passed');
		const [d] = await posted(site, paper);
		assert.ok(d, 'posted');
		assert.equal(d.automatic, true);
		assert.equal(d.decided_by, null);
		assert.deepEqual(d.badges, [], 'no statement is made about what was looked at');
		const log = await system(site, `select * from public.audit_log where submission_id = $1`, [paper]).catch(() => []);
		if (log.length) assert.ok(log.some((r) => /posted automatically/.test(JSON.stringify(r))));
	}));

	test('passed first, asked afterwards: posted when asked', withSite(async (site) => {
		await prepare(site);
		const paper = await sent(site, {ask: 'none'});
		assert.equal(await screened(site, paper), 'passed');
		assert.equal((await posted(site, paper)).length, 0);
		await site.call('author', 'request_preprint', paper, JSON.stringify(CONSENT));
		assert.equal((await posted(site, paper)).length, 1);
	}));

	test('asked while still preparing: posted once sent and passed', withSite(async (site) => {
		await prepare(site);
		const paper = await sent(site, {ask: 'before'});
		assert.equal((await posted(site, paper)).length, 0);
		await screened(site, paper);
		assert.equal((await posted(site, paper)).length, 1);
	}));

	test('nothing is posted when the setting is off, when the checks hold it, or when nobody asked', withSite(async (site) => {
		await prepare(site, {automatic: false});
		const off = await sent(site);
		await screened(site, off);
		assert.equal((await posted(site, off)).length, 0, 'setting off');
		await site.call('manager', 'set_preprints_automatic', JOURNAL, true);
		const held = await sent(site);
		await screened(site, held, 'HOLD');
		assert.equal((await posted(site, held)).length, 0, 'held for an editor');
		const unasked = await sent(site, {ask: 'none'});
		await screened(site, unasked);
		assert.equal((await posted(site, unasked)).length, 0, 'not asked');
		// the manual route is untouched: the request waits for an editor
		assert.equal((await system(site, `select * from public.preprint_requests where submission_id = $1`, [off])).length, 1);
	}));

	test('only a manager can switch it, and only with the stream and the checks on', withSite(async (site) => {
		await assert.rejects(site.call('manager', 'set_preprints_automatic', JOURNAL, true), /switch the preprint stream on first/);
		await site.call('manager', 'set_preprints', JOURNAL, true);
		await assert.rejects(site.call('manager', 'set_preprints_automatic', JOURNAL, true), /automated checks/);
		await prepare(site, {automatic: false});
		for (const who of ['editor', 'author', 'stranger']) await denied(site.call(who, 'set_preprints_automatic', JOURNAL, true));
		await site.call('manager', 'set_preprints_automatic', JOURNAL, true);
		const [j] = await system(site, 'select preprints_auto from public.journals where id = $1', [JOURNAL]);
		assert.equal(j.preprints_auto, true);
		await site.call('manager', 'set_preprints_automatic', JOURNAL, false);
	}));

	test('a version is posted once only, and the authors cannot post without ticking everything', withSite(async (site) => {
		await prepare(site);
		await assert.rejects(sent(site, {consent: {...CONSENT, ethics: false}}), /confirm that research with people/);
		const paper = await sent(site);
		await screened(site, paper);
		await screened(site, paper);
		assert.equal((await posted(site, paper)).length, 1);
	}));

	test('what is posted is the PDF the authors sent for it, and the public can find it', withSite(async (site) => {
		await prepare(site);
		const paper = await sent(site);
		await screened(site, paper);
		const [pdf] = await system(site, `select f.storage_path from public.files f where f.submission_id = $1 and f.kind = 'preprint_pdf'`, [paper]);
		const visible = await site.run(null, 'select v.file_path, v.file_extension from public.preprint_versions v');
		assert.deepEqual(visible.map((v) => [v.file_path, v.file_extension]), [[pdf.storage_path, 'pdf']]);
		// The file record itself is not for strangers
		const seen = await site.run('stranger', `select count(*)::int as n from public.files where kind = 'preprint_pdf'`);
		assert.equal(seen[0].n, 0);
	}));
});

describe('what the preprint policy says', () => {
	test('it says a person decides, unless automatic posting is on, and then says so plainly', async () => {
		const {policiesOf} = await import('../app/policies.js');
		const base = {name: 'J', slug: 'j', review_model: 'double_anonymous', about: {}};
		const manual = policiesOf({...base}).find((p) => p.id === 'preprints').text;
		assert.match(manual, /A person decides every posting; no program posts anything/);
		const auto = policiesOf({...base, preprints_auto: true}).find((p) => p.id === 'preprints').text;
		assert.doesNotMatch(auto, /no program posts anything/);
		assert.match(auto, /posted at once, by a program/);
		assert.match(auto, /no person reads it first/);
		assert.match(auto, /the authors answer for all of that/);
	});
});
