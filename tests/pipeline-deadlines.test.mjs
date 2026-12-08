// The clock: capped due dates, reminders, replacements and backups. Nothing is
// ever rejected or published for being late. Everyone is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {denied, people} from './harness.mjs';
import {rows, one, mail, withSite, statusOf, journal, underReview, sent, check, invite, assigned, review, person,
	nameOf} from './pipeline-helpers.mjs';

const PRESET = {reviewers: 1};
const clock = (site, paper) => one(site, `select started_at, author_due - current_date as author_days
	from public.clocks where submission_id = $1`, [paper]);
const tick = async (site) => (await one(site, 'select app.system_clock() as n')).n;
const expire = async (site) => (await one(site, 'select app.system_expire() as n')).n;
/** As if everything had happened that many days earlier */
async function ago(site, paper, days) {
	await site.db.query(`update public.clocks set started_at = started_at - make_interval(days => $2),
		author_due = author_due - $2::int where submission_id = $1`, [paper, days]);
	// The capping trigger is not what moves dates into the past here
	await site.db.exec('alter table public.review_assignments disable trigger cap_due_date');
	await site.db.query(`update public.review_assignments set due_date = due_date - $2::int,
		invited_at = invited_at - make_interval(days => $2) where submission_id = $1`, [paper, days]);
	await site.db.query(`update public.automatic_invitations set invited_at = invited_at - make_interval(days => $2)
		where submission_id = $1`, [paper, days]);
	await site.db.exec('alter table public.review_assignments enable trigger cap_due_date');
}
const accept = async (site, paper, who) =>
	site.call(who, 'respond_to_invitation', (await assigned(site, paper))[who].id, true);

describe('the clock', () => {
	test('starts when a manuscript first passes, and only once', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await sent(site);
		assert.equal(await clock(site, paper), undefined);
		await check(site, paper);
		const first = await clock(site, paper);
		assert.ok(first.started_at);
		await site.db.query(`update public.screening_states set state = 'held' where submission_id = $1`, [paper]);
		await site.db.query(`update public.screening_states set state = 'passed' where submission_id = $1`, [paper]);
		assert.deepEqual(await clock(site, paper), first);
	}));

	test('does not run unless switched on', withSite(async (site) => {
		await journal(site, {...PRESET, clock: false, review_days: 60});
		const paper = await underReview(site);
		assert.equal(await clock(site, paper), undefined);
		assert.equal((await assigned(site, paper)).rhea.days, 60);
		await ago(site, paper, 70);
		await accept(site, paper, 'rhea');
		assert.equal(await tick(site), 0);
		assert.deepEqual(await mail(site, 'at_risk'), []);
	}));

	test('caps every review at day thirty, however an editor sets it', withSite(async (site) => {
		await journal(site, {...PRESET, review_days: 90});
		const paper = await underReview(site);
		const first = (await assigned(site, paper)).rhea;
		assert.equal(first.days, 30);
		await site.call('editor', 'change_due_date', first.id, '2099-01-01');
		assert.equal((await assigned(site, paper)).rhea.days, 30);
	}));

	test('gives a month to correct before review and a week after', withSite(async (site) => {
		await journal(site, PRESET);
		const returned = await sent(site, {title: 'An invented study of sleep, returned'});
		await check(site, returned, 'RETURN');
		assert.equal((await clock(site, returned)).author_days, 30);
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		await site.call('manager', 'save_assessment', paper, 1, 'minor_revisions', 'Please explain.');
		assert.equal((await clock(site, paper)).author_days, 7);
	}));
});

describe('lateness', () => {
	test('an unanswered invitation ends after three days, the person is told, and another is asked', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await ago(site, paper, 2);
		assert.equal(await expire(site), 0);
		await ago(site, paper, 2);
		assert.equal(await expire(site), 1);
		assert.deepEqual((await mail(site, 'invitation_lapsed')).map((m) => m.to_email), ['rhea@rhea.example']);
		await invite(site, paper);
		assert.equal((await assigned(site, paper)).sol.status, 'invited');
	}));

	test('a review that looks like being missed gets a backup, once; the late one is closed only when enough are in',
		withSite(async (site) => {
			await journal(site, PRESET);
			const paper = await underReview(site);
			await accept(site, paper, 'rhea');
			assert.equal(await tick(site), 0);
			await ago(site, paper, 28);
			assert.equal(await tick(site), 1);
			assert.equal((await assigned(site, paper)).sol.status, 'invited');
			assert.equal(await tick(site), 0);
			await ago(site, paper, 5);
			// Late, but nothing else is in: still waited for
			await tick(site);
			assert.equal((await assigned(site, paper)).rhea.status, 'accepted');
			await review(site, paper, 'sol', 'accept');
			await tick(site);
			assert.equal((await assigned(site, paper)).rhea.status, 'closed');
			assert.deepEqual((await mail(site, 'review_closed')).map((m) => m.to_email), ['rhea@rhea.example']);
		}));

	test('is put before the editor-in-chief; nothing is rejected, accepted or published', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await accept(site, paper, 'rhea');
		await ago(site, paper, 60);
		await tick(site);
		await tick(site);
		const listed = await site.run('manager', 'select * from public.at_risk($1)', ['00000000-0000-4000-8000-000000000100']);
		assert.equal(listed.length, 1);
		assert.match(listed[0].why, /late/);
		assert.match(listed[0].why, /Day 40/);
		const told = (await mail(site, 'standing_notice')).filter((m) => /at risk/.test(m.subject));
		assert.deepEqual(told.map((m) => m.to_email), ['manager@example.org']);
		assert.equal(await statusOf(site, paper), 'under_review');
		assert.equal((await rows(site, 'select 1 from public.decisions')).length, 0);
		assert.equal((await rows(site, 'select 1 from public.articles')).length, 0);
	}));

	test('authors are reminded before their date and once after, never rejected', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await underReview(site);
		await review(site, paper, 'rhea', 'minor_revisions');
		await site.call('manager', 'save_assessment', paper, 1, 'minor_revisions', 'Please explain.');
		await tick(site);
		assert.deepEqual(await mail(site, 'author_reminder'), []);
		await ago(site, paper, 6);
		await tick(site);
		await tick(site);
		assert.equal((await mail(site, 'author_reminder')).length, 1);
		await ago(site, paper, 5);
		await tick(site);
		await tick(site);
		assert.equal((await mail(site, 'author_reminder')).length, 2);
		assert.equal(await statusOf(site, paper), 'revisions_requested');
	}));

	test('the list of what is at risk is the editors’ only', withSite(async (site) => {
		await journal(site, PRESET);
		for (const who of ['author', 'rhea', 'otherEditor', null]) {
			await denied(site.run(who, 'select * from public.at_risk($1)', ['00000000-0000-4000-8000-000000000100']));
		}
		await assert.rejects(site.run('manager', 'select app.system_clock()'));
	}));

	test('without a subject match anyone free is asked, and it is noted', withSite(async (site) => {
		await journal(site, PRESET);
		await site.db.query('delete from public.reviewer_expertise');
		const paper = await underReview(site);
		assert.equal(Object.keys(await assigned(site, paper)).length, 1);
		assert.equal((await one(site, 'select any_subject from public.automatic_invitations')).any_subject, true);
		assert.ok((await rows(site, `select 1 from public.audit_log where action like '%nobody free matches%'`)).length);
	}));

	test('and nobody is, where the journal did not choose that', withSite(async (site) => {
		await journal(site, {...PRESET, subject_fallback: false});
		await site.db.query('delete from public.reviewer_expertise');
		const paper = await underReview(site);
		assert.deepEqual(await assigned(site, paper), {});
	}));
});
