// One click to publish: what the program prepares, the proof's two days, what is
// never made up, and who may press the button. Everyone is invented, and the
// "converter" here only stands in for LibreOffice and Ghostscript.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {denied, people, JOURNAL} from './harness.mjs';
import {rows, one, mail, save, withSite, statusOf, journal, underReview, review, versionOf} from './pipeline-helpers.mjs';
import {sampleArticle, docx, p, h} from './fulltext-docs.mjs';
import {preparation} from '../server/prepare.mjs';

const PRESET = {reviewers: 1, licence: 'CC BY 4.0', first_year: 2020};
const PDF = new TextEncoder().encode('%PDF-1.7\nAn invented article\n');
const convert = async () => ({bytes: PDF, notes: []});

/** A manuscript every report is content with */
async function ready(site, {assess = true} = {}) {
	const paper = await underReview(site);
	await review(site, paper, 'rhea', 'accept');
	if (assess) await site.call('manager', 'save_assessment', paper, 1, 'accept', 'Sound.');
	return paper;
}
/** The server's preparation, over this test's database */
async function prepared(site, {manuscript = sampleArticle(), converter = convert} = {}) {
	const dataDir = await mkdtemp(path.join(tmpdir(), 'pj-prepare-'));
	try {
		const data = {dataDir, own: async (sql, params) => (await site.db.query(sql, params)).rows};
		const wanted = await data.own('select * from app.system_to_prepare()');
		for (const one_ of wanted) {
			const at = path.join(dataDir, 'files', ...one_.path.split('/'));
			await mkdir(path.dirname(at), {recursive: true});
			await writeFile(at, manuscript);
			await preparation({data, convert: converter}).one(one_);
		}
		return wanted.length;
	} finally {
		await rm(dataDir, {recursive: true, force: true});
	}
}
const details = async (site, paper, who = 'manager') =>
	(await site.run(who, 'select public.ready_details($1) as d', [paper]))[0].d;
const publish = async (site, paper, who = 'manager', extra = {}) => {
	const d = await details(site, paper);
	return site.call(who, 'publish_ready', paper, await versionOf(site, paper), JSON.stringify(
		{volume: d.volume, issue: d.issue, elocation_id: d.elocation_id, licence: d.licence, doi: d.doi, ...extra}));
};
const approve = async (site, paper) => site.call('author', 'answer_proof',
	(await one(site, 'select id from public.proofs where submission_id = $1 order by number desc limit 1', [paper])).id,
	true, '');

describe('preparing', () => {
	test('makes the full text, the file and a proof with two days to answer; accepts nothing', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await ready(site);
		assert.equal(await prepared(site), 1);
		assert.equal(await prepared(site), 0, 'once for each version');
		const proof = await one(site, `select before_acceptance, answer,
			round(extract(epoch from due_at - sent_at) / 3600) as hours from public.proofs`);
		assert.deepEqual([proof.before_acceptance, proof.answer, Number(proof.hours)], [true, null, 48]);
		assert.equal((await mail(site, 'proof')).length, 1);
		const d = await details(site, paper);
		assert.deepEqual([d.ready, d.has_file, d.has_text, d.licence, d.issue], [true, true, true, 'CC BY 4.0',
			String(new Date().getMonth() + 1)]);
		assert.equal(d.volume, String(new Date().getFullYear() - 2019));
		assert.equal(d.elocation_id, 'e1');
		assert.equal(await statusOf(site, paper), 'under_review');
		assert.equal((await rows(site, 'select 1 from public.decisions')).length, 0);
		assert.equal((await rows(site, 'select 1 from public.articles')).length, 0);
	}));

	test('the proof counts as current before any acceptance, so it can be approved', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await ready(site);
		await prepared(site);
		const status = async (who) => (await site.run(who, 'select public.proof_status($1) as s', [paper]))[0].s;
		assert.equal((await status('author')).current, true);
		await approve(site, paper);
		assert.deepEqual(await status('manager'), {number: 1, current: true, approved: true});
		assert.equal(await statusOf(site, paper), 'under_review');
	}));

	test('reminds once, a day before the answer is due', withSite(async (site) => {
		await journal(site, PRESET);
		await ready(site);
		await prepared(site);
		const remind = async () => (await one(site, 'select app.system_proof_reminders() as n')).n;
		assert.equal(await remind(), 0);
		await site.db.query(`update public.proofs set due_at = due_at - interval '25 hours'`);
		assert.equal(await remind(), 1);
		assert.equal(await remind(), 0);
		assert.equal((await mail(site, 'proof_reminder')).length, 1);
	}));

	test('without a converter says so, and invents nothing the journal has not recorded', withSite(async (site) => {
		await journal(site, {reviewers: 1});
		const paper = await ready(site);
		await prepared(site, {manuscript: docx({body: h(1, 'Methods') + p('Invented.')}),
			converter: async () => { throw new Error('LibreOffice is not installed'); }});
		const d = await details(site, paper);
		assert.deepEqual([d.volume, d.licence, d.doi, d.has_file], [null, null, null, false]);
		for (const word of ['file readers', 'licence', 'volume', 'ISSN', 'publisher', 'DOI prefix']) {
			assert.ok(d.missing.some((m) => m.includes(word)), word);
		}
		assert.ok(d.notes.some((n) => n.includes('LibreOffice is not installed')));
		assert.equal((await rows(site, 'select 1 from public.proofs')).length, 0);
		await assert.rejects(publish(site, paper, 'manager', {proof_reason: 'Invented.'}), /upload the file/);
		assert.equal(await statusOf(site, paper), 'under_review', 'a failed publication accepts nothing');
	}));

	test('does nothing where it is off', withSite(async (site) => {
		await journal(site, {...PRESET, prepare: false});
		await ready(site);
		assert.equal(await prepared(site), 0);
	}));
});

describe('the one button', () => {
	test('records the acceptance under whoever clicks, and publishes with the approved proof', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await ready(site);
		await prepared(site);
		await approve(site, paper);
		await publish(site, paper);
		const article = await one(site, 'select elocation_id, volume, licence from public.articles');
		assert.equal(article.elocation_id, 'e1');
		const made = await one(site, 'select decided_by, decider_assessed, decision from public.decisions');
		assert.deepEqual(made, {decided_by: people.manager, decider_assessed: true, decision: 'accept'});
		assert.ok((await rows(site, `select 1 from public.audit_log
			where action like 'published with the authors’ approval%'`)).length);
		assert.equal((await mail(site, 'published')).length, 1);
	}));

	test('an unapproved proof needs a typed reason', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await ready(site);
		await prepared(site);
		await assert.rejects(publish(site, paper), /give the reason/);
		await assert.rejects(publish(site, paper, 'manager', {proof_reason: '   '}), /give the reason/);
		assert.equal(await statusOf(site, paper), 'under_review');
		await publish(site, paper, 'editor', {proof_reason: 'The authors agreed by telephone.'});
		assert.equal((await one(site, 'select decided_by from public.decisions')).decided_by, people.editor);
	}));

	test('is refused to everyone else, and before the reports and the assessment are in', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await ready(site, {assess: false});
		await assert.rejects(site.call('manager', 'publish_ready', paper, await versionOf(site, paper), '{}'), /not allowed/);
		await site.call('manager', 'save_assessment', paper, 1, 'accept', 'Sound.');
		await prepared(site);
		for (const who of ['author', 'rhea', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'publish_ready', paper, await versionOf(site, paper), '{}'));
			await denied(site.run(who, 'select public.ready_details($1)', [paper]));
		}
		assert.equal((await rows(site, 'select 1 from public.articles')).length, 0);
	}));

	test('gives the DOI of the journal’s own pattern', withSite(async (site) => {
		await journal(site, PRESET);
		await site.call('manager', 'save_doi_settings', JOURNAL, JSON.stringify(
			{prefix: '10.5555', suffix_pattern: '{journal}.{volume}.{page}', on_publication: false}));
		const paper = await ready(site);
		await prepared(site);
		const d = await details(site, paper);
		assert.equal(d.doi, `10.5555/pilot.${d.volume}.e1`);
		await approve(site, paper);
		await publish(site, paper);
		assert.equal((await one(site, 'select doi from public.articles')).doi, d.doi);
	}));
});

describe('one action for the whole pipeline', () => {
	test('only a manager; it lists what is missing and switches e-mail on only where it can be sent', withSite(async (site) => {
		await site.db.query(`select app.system_service(false, null, false, null, null)`);
		for (const who of ['editor', 'author', 'stranger', null]) {
			await denied(site.call(who, 'apply_preset', JOURNAL));
		}
		const missing = await site.call('manager', 'apply_preset', JOURNAL);
		for (const word of ['e-mail', 'language model', 'Retraction Watch', 'editor-in-chief', 'licence', 'PDFs']) {
			assert.ok(missing.some((m) => m.includes(word)), word);
		}
		const set = await one(site, 'select * from public.automation');
		assert.deepEqual([set.active, set.auto_return, set.auto_invite, set.notices, set.release_reviews, set.clock,
			set.nominees, set.prepare, set.approve_reviewers, set.reviewers, set.replace_days, set.review_days],
		[true, true, true, true, true, true, true, true, false, 1, 3, 30]);
		assert.equal((await one(site, 'select mail_since from public.journals where id = $1', [JOURNAL])).mail_since, null);
		await site.db.query('select app.system_means(true, true)');
		await site.call('manager', 'apply_preset', JOURNAL);
		assert.ok((await one(site, 'select mail_since from public.journals where id = $1', [JOURNAL])).mail_since);
		const pipeline = (await one(site, 'select pipeline from public.journals where id = $1', [JOURNAL])).pipeline;
		assert.deepEqual([pipeline.external, pipeline.release, pipeline.nominations, pipeline.assessment],
			[1, true, true, undefined]);
	}));
});
