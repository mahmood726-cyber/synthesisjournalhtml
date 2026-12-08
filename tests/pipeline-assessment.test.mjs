// The editor-in-chief's assessment, the reports going back to authors, the second
// round, and what nobody can accept or publish. Everyone is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {denied, decide, publishPaper, tomorrow, people, JOURNAL} from './harness.mjs';
import {rows, one, mail, save, withSite, statusOf, journal, underReview, sent, check, invite, assigned, review,
	revise, versionOf, person} from './pipeline-helpers.mjs';

const PRESET = {reviewers: 1};
const assess = (site, paper, who = 'manager', recommendation = 'accept', words = 'The methods are sound.') =>
	one(site, 'select round from public.submissions where id = $1', [paper])
		.then(({round}) => site.call(who, 'save_assessment', paper, round, recommendation, words));
const outcome = async (site, paper) => (await one(site,
	'select outcome, reason from public.report_outcomes where submission_id = $1 order by round desc limit 1', [paper])) ?? null;
const feedback = async (site, paper) => site.run('author', 'select * from public.author_feedback($1)', [paper]);
const seen = (site, who, paper) => site.run(who, `select v.comments_to_author from public.reviews v
	join public.review_assignments a on a.id = v.assignment_id where a.submission_id = $1`, [paper]);
const released = async (site) => (await mail(site, 'author_comments')).length;

describe('the editor-in-chief’s assessment', () => {
	test('they are never a reviewer in the record; one other person is asked', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		assert.deepEqual(Object.keys(await assigned(site, paper)), ['rhea']);
		assert.equal(await site.count('manager', 'submissions', 'id = $1', [paper]), 1);
		await site.db.query('insert into public.reviewer_pool values ($1, $2, $3)', [JOURNAL, people.manager, 'Mo Manager']);
		await assert.rejects(site.call('editor', 'invite_reviewer', paper, people.manager, tomorrow()), /journal staff/);
	}));

	test('only they write it, once, and nobody else reads it', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		for (const who of ['editor', 'author', 'rhea', 'stranger', 'otherEditor', null]) {
			await denied(assess(site, paper, who));
		}
		await assert.rejects(assess(site, paper, 'manager', 'accept', '  '), /check constraint|violates/);
		await assess(site, paper);
		await assert.rejects(assess(site, paper), /already saved/);
		assert.equal(await site.count('author', 'assessments'), 0);
		assert.equal(await site.count('rhea', 'assessments'), 0);
		const kept = await one(site, 'select knew_authors, as_chief from public.assessments');
		assert.deepEqual(kept, {knew_authors: true, as_chief: true});
	}));

	test('other reports are hidden from them until theirs is saved, and from nobody else', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		assert.equal((await seen(site, 'manager', paper)).length, 0);
		assert.equal((await seen(site, 'editor', paper)).length, 1);
		assert.equal((await seen(site, 'rhea', paper)).length, 1);
		await assess(site, paper, 'manager', 'minor_revisions');
		assert.equal((await seen(site, 'manager', paper)).length, 1);
	}));

	test('never on their own paper or after declaring a conflict: another editor stands in', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site, {coauthors: [{name: 'Mo Manager', email: 'manager@example.org'}]});
		await denied(assess(site, paper, 'manager'));
		await review(site, paper, 'rhea');
		assert.equal((await outcome(site, paper)).outcome, 'held');
		assert.match((await outcome(site, paper)).reason, /another editor/);
		assert.equal(await released(site), 0);
		await assess(site, paper, 'editor');
		assert.deepEqual(await one(site, 'select as_chief from public.assessments'), {as_chief: false});
	}));

	test('declared later, it also ends their part', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await site.call('manager', 'declare_conflict', paper);
		await denied(assess(site, paper, 'manager'));
		await assess(site, paper, 'editor');
	}));
});

describe('reports go back to the authors', () => {
	test('with a request for revision, and no decision is recorded', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		assert.equal(await released(site), 0);
		assert.equal((await feedback(site, paper)).length, 0);
		await assess(site, paper, 'manager', 'minor_revisions', 'Please say how many were lost.');
		assert.equal(await statusOf(site, paper), 'revisions_requested');
		assert.equal((await rows(site, 'select 1 from public.decisions')).length, 0);
		const said = await feedback(site, paper);
		assert.deepEqual(said.map((f) => f.source),
			['Reports: no editor has decided yet', 'Reviewer 1', 'Editor-in-chief’s assessment']);
		assert.match(said[0].body, /No editor has decided/);
		assert.match(said[2].body, /how many were lost/);
		assert.ok(await released(site) > 0);
		assert.equal(await site.count('author', 'report_outcomes'), 0);
	}));

	for (const [why, theirs, mine, toEditor] of [
		['any rejection', 'reject', 'accept', ''],
		['their own rejection', 'accept', 'reject', ''],
		['accept against major revisions', 'accept', 'major_revisions', ''],
		['major revisions against accept', 'major_revisions', 'accept', ''],
		['anything written to the editor', 'accept', 'accept', 'thanks'],
	]) {
		test(`are held, releasing nothing, on ${why}`, withSite(async (site) => {
			await journal(site, PRESET);
			const paper = await underReview(site);
			await review(site, paper, 'rhea', theirs, {toEditor});
			await assess(site, paper, 'manager', mine);
			assert.equal((await outcome(site, paper)).outcome, 'held');
			assert.equal(await statusOf(site, paper), 'under_review');
			assert.equal(await released(site), 0);
			assert.equal((await feedback(site, paper)).length, 0);
		}));
	}

	test('are held when a report is empty', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await assess(site, paper);
		await review(site, paper, 'rhea', 'accept', {toAuthor: '...'});
		assert.equal((await outcome(site, paper)).reason, 'A report is empty.');
		assert.equal(await released(site), 0);
	}));

	test('not at all unless the journal switched that on', withSite(async (site) => {
		await journal(site, {...PRESET, release_reviews: false});
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		await assess(site, paper, 'manager', 'minor_revisions');
		assert.equal(await statusOf(site, paper), 'under_review');
		assert.equal(await outcome(site, paper), null);
		assert.equal(await released(site), 0);
	}));

	test('the revised version goes to those who asked for changes, and then it is ready', withSite(async (site) => {
		await journal(site, {reviewers: 2});
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		await review(site, paper, 'sol', 'accept');
		await assess(site, paper, 'manager', 'accept');
		assert.equal(await statusOf(site, paper), 'revisions_requested');
		await revise(site, paper);
		await check(site, paper);
		await invite(site, paper);
		const again = await assigned(site, paper);
		assert.deepEqual(Object.keys(again), ['rhea']);
		assert.equal(again.rhea.days, 3);
		await review(site, paper, 'rhea', 'accept');
		// The editor-in-chief was content before, so is not asked again
		assert.equal((await outcome(site, paper)).outcome, 'ready');
		assert.equal(await statusOf(site, paper), 'under_review');
		assert.equal((await rows(site, 'select 1 from public.decisions')).length, 0);
	}));

	test('the checks’ dispute path and cap on returns are not touched', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		await assess(site, paper, 'manager', 'minor_revisions');
		await assert.rejects(site.call('author', 'dispute_screening', paper,
			JSON.stringify([{key: 'numbers:1', reason: 'no'}]), false));
		assert.equal((await rows(site, 'select 1 from public.decisions where automatic')).length, 0);
	}));
});

describe('acceptance and publication', () => {
	test('are impossible without the external report and the assessment', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await assert.rejects(decide(site, 'editor', paper, 'accept', 'Yes.'), /external report/);
		await review(site, paper, 'rhea', 'accept');
		await assert.rejects(decide(site, 'editor', paper, 'accept', 'Yes.'), /assessment/);
		await assess(site, paper);
		await decide(site, 'manager', paper, 'accept', 'Accepted.');
		const made = await one(site, 'select decided_by, decider_assessed from public.decisions');
		assert.deepEqual(made, {decided_by: people.manager, decider_assessed: true});
		await publishPaper(site, 'manager', paper);
	}));

	test('a paper accepted before the mode was on is not published without them', withSite(async (site) => {
		await journal(site, PRESET);
		await save(site, {standing_reviewer: ''});
		const paper = await underReview(site);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await save(site, {standing_reviewer: people.manager});
		await site.addFile('editor', paper, 'published', 'file');
		await assert.rejects(site.call('editor', 'publish', paper, await versionOf(site, paper),
			JSON.stringify({proof_reason: 'Invented.'})), /external report/);
	}));

	test('rejecting stays a person’s, with or without them', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await decide(site, 'editor', paper, 'reject', 'No.');
		assert.equal(await statusOf(site, paper), 'rejected');
		assert.deepEqual(await one(site, 'select decider_assessed from public.decisions'), {decider_assessed: false});
	}));
});
