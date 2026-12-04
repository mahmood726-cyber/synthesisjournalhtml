// Key points and the plain-language summary on preprints: the version posted holds
// what the authors stated for it, both ways of posting copy it, the page shows it
// and withdrawing clears it. Everyone and everything is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {freshSite, statements, JOURNAL} from './harness.mjs';
import {PLEDGE} from '../app/statements.js';
import {buildSite} from '../app/site.js';

const BASE = 'https://journal.test/';
const CONSENT = {licence: 'CC BY 4.0', authors: true, permanent: true, ethics: true, names: true};
const POINTS = ['Rivers fell by 10% in a year.', 'The effect held in every region.'];
const SUMMARY = 'Rivers in the study area got lower.\n\nThe fall was the same everywhere we looked.';
const system = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

async function prepare(site) {
	await system(site, `select app.system_service(true, 'invented', true, true, null)`);
	await site.call('manager', 'save_automation', JOURNAL, JSON.stringify({active: true, auto_return: true, auto_invite: true}));
	await site.call('manager', 'set_preprints', JOURNAL, true);
	await site.call('manager', 'set_preprints_automatic', JOURNAL, true);
}
/** A manuscript with the authors' statements, sent, and a preprint asked for */
async function sent(site, changes) {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'An invented study of rivers',
		'An invented abstract.', 'Ada Author', '[]');
	await site.call('author', 'classify', paper, null, ['rivers']);
	const pdf = await site.call('author', 'add_file', paper, 'preprint_pdf', 'pdf');
	await site.upload('author', pdf, `preprint pdf ${paper}`);
	for (const kind of ['manuscript', 'anonymised_manuscript']) {
		const place = await site.call('author', 'add_file', paper, kind, 'docx');
		await site.upload('author', place, `${kind} ${paper} ${randomUUID()}`);
	}
	await site.ready('author', paper);
	await site.call('author', 'declare_statements', paper, JSON.stringify(statements([site.email('author')], changes)));
	await site.call('author', 'pledge_review', paper, PLEDGE, ['rivers']);
	await site.call('author', 'submit_submission', paper);
	await site.call('author', 'request_preprint', paper, JSON.stringify(CONSENT));
	const s = (await system(site, 'select round, version from public.submissions where id = $1', [paper]))[0];
	await system(site, `select app.system_screening_result($1, $2, $3, false, 'PASS', $4::jsonb, $5::jsonb, '{}'::jsonb)`,
		[paper, s.round, s.version, JSON.stringify({status: 'PASS', message: 'Nothing found.', notes: [], items: []}),
			JSON.stringify({checks: []})]);
	return paper;
}
async function pages(site) {
	const read = (table) => site.run(null, `select * from public.${table}`);
	const [[journal], articles, notices, preprints, preprintVersions] = await Promise.all([
		site.run(null, 'select * from public.journals where id = $1', [JOURNAL]), read('articles'),
		read('article_notices'), read('preprints'), read('preprint_versions')]);
	return buildSite({journal, articles, notices, preprints, preprintVersions, files: new Map(),
		preprintFiles: new Map(preprintVersions.map((v) => [v.id, new Uint8Array([2])]))}, BASE);
}
const versionPage = (files) => [...files].find(([name]) => /^preprints\/.+\/v1\/index\.html$/.test(name))?.[1];
const text = (page) => (typeof page === 'string' ? page : new TextDecoder().decode(page));

describe('key points and the plain-language summary on preprints', () => {
	test('the posted version holds them and its page shows them', withSite(async (site) => {
		await prepare(site);
		const pp = await sent(site, {key_points: POINTS, plain_language_summary: SUMMARY});
		const [v] = await site.run(null, 'select key_points, plain_language_summary from public.preprint_versions');
		assert.deepEqual(v.key_points, POINTS);
		assert.equal(v.plain_language_summary, SUMMARY);
		const page = text(versionPage(await pages(site)));
		assert.ok(page, 'the version page is built');
		for (const point of POINTS) assert.ok(page.includes(point.replace('%', '%')), point);
		assert.match(page, /class="glance keypoints"/);
		assert.match(page, /id="plain-language-summary"/);
		assert.ok(page.includes('Rivers in the study area got lower.'));
		assert.ok(page.includes('href="#plain-language-summary"'), 'it is in the contents');
	}));

	test('without them the page has no empty headings, and the version holds nothing', withSite(async (site) => {
		await prepare(site);
		await sent(site, {});
		const [v] = await site.run(null, 'select key_points, plain_language_summary from public.preprint_versions');
		assert.deepEqual(v.key_points, []);
		assert.equal(v.plain_language_summary, null);
		const page = text(versionPage(await pages(site)));
		assert.doesNotMatch(page, /plain-language-summary/);
		assert.doesNotMatch(page, /class="glance keypoints"/);
	}));

	test('withdrawing the preprint clears both', withSite(async (site) => {
		await prepare(site);
		const paper = await sent(site, {key_points: POINTS, plain_language_summary: SUMMARY});
		await site.call('editor', 'withdraw_preprint', paper, 'Posted by mistake.');
		const [v] = await site.run(null, 'select key_points, plain_language_summary from public.preprint_versions');
		assert.deepEqual(v.key_points, []);
		assert.equal(v.plain_language_summary, null);
		const page = text(versionPage(await pages(site)));
		assert.doesNotMatch(page, /Rivers fell by 10%/);
		assert.doesNotMatch(page, /Rivers in the study area/);
	}));

	test('the other way of posting, by an editor, copies them too', withSite(async (site) => {
		await system(site, `select app.system_service(true, 'invented', true, true, null)`);
		await site.call('manager', 'set_preprints', JOURNAL, true);
		const body = await system(site, `select pg_get_functiondef('public.release_preprint(uuid, integer, uuid, uuid, text[], text[], text)'::regprocedure) as d`);
		assert.match(body[0].d, /key_points, plain_language_summary/);
		assert.match(body[0].d, /held ->> 'plain_language_summary'/);
	}));
});
