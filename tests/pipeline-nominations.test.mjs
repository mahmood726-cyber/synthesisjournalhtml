// Reviewers named by authors: who counts, whom they may never review, and what is
// forgotten. Everyone is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {denied, tomorrow, people, JOURNAL} from './harness.mjs';
import {rows, one, save, withSite, journal, drafted, sent, check, invite, underReview, assigned, person}
	from './pipeline-helpers.mjs';
import {automation} from '../server/automation.mjs';

const PRESET = {reviewers: 1, nominees: true};
const FOUR = [1, 2, 3, 4].map((n) => ({name: `Dr Named ${n}`, email: `named${n}@place${n}.example`}));
const name4 = (site, paper, who = 'author', list = FOUR) =>
	site.call(who, 'save_nominations', paper, JSON.stringify(list));
async function sentNaming(site, list = FOUR, given = {}) {
	const paper = await drafted(site, given);
	await name4(site, paper, given.who ?? 'author', list);
	await site.call(given.who ?? 'author', 'submit_submission', paper);
	return paper;
}
const listed = async (site, userId) =>
	(await rows(site, 'select 1 from public.reviewer_pool where user_id = $1', [userId])).length;
const wanted = (site) => rows(site, 'select * from app.system_nominations() order by email');
const mailOn = (site) => site.call('manager', 'set_automatic_mail', JOURNAL, true);
const candidates = async (site, paper) => (await rows(site, 'select id from app.candidates($1) as c (id)', [paper]))
	.map((r) => r.id);

describe('naming', () => {
	test('four are needed before sending, none of them an author', withSite(async (site) => {
		await journal(site, PRESET);
		const paper = await drafted(site);
		await assert.rejects(site.call('author', 'submit_submission', paper), /name four people/);
		for (const who of ['stranger', 'editor', 'rhea', null]) await denied(name4(site, paper, who));
		await assert.rejects(name4(site, paper, 'author', FOUR.slice(1)), /four people/);
		await assert.rejects(name4(site, paper, 'author', [...FOUR.slice(1), FOUR[1]]), /different/);
		await assert.rejects(name4(site, paper, 'author',
			[...FOUR.slice(1), {name: 'Me', email: 'author@example.org'}]), /other than the authors/);
		await assert.rejects(name4(site, paper, 'author', [...FOUR.slice(1), {name: 'Bad', email: 'nobody'}]));
		await name4(site, paper);
		await site.call('author', 'submit_submission', paper);
		await denied(name4(site, paper));
		assert.equal(await site.count('stranger', 'nominations'), 0);
		assert.equal(await site.count('rhea', 'nominations'), 0);
		assert.equal(await site.count('author', 'nominations'), 4);
	}));

	test('is not asked where it is off', withSite(async (site) => {
		await journal(site, {...PRESET, nominees: false});
		const paper = await drafted(site);
		await denied(name4(site, paper));
		await site.call('author', 'submit_submission', paper);
	}));
});

describe('joining', () => {
	test('a named person counts only after joining with their own account', withSite(async (site) => {
		await journal(site, PRESET);
		await sentNaming(site);
		const named = await person(site, 'named1', {email: 'named1@place1.example', listed: false, knows: null});
		assert.equal(await listed(site, named), 0);
		assert.equal(await site.call('named1', 'my_nomination', JOURNAL), true);
		await denied(site.call('stranger', 'answer_nomination', JOURNAL, true));
		await site.call('named1', 'answer_nomination', JOURNAL, true);
		assert.equal(await listed(site, named), 1);
		assert.deepEqual((await one(site, 'select keywords from public.reviewer_expertise where user_id = $1', [named])).keywords,
			['sleep']);
	}));

	test('saying no removes the name', withSite(async (site) => {
		await journal(site, PRESET);
		await sentNaming(site);
		const named = await person(site, 'named2', {email: 'named2@place2.example', listed: false, knows: null});
		await site.call('named2', 'answer_nomination', JOURNAL, false);
		assert.equal(await listed(site, named), 0);
		assert.equal((await rows(site, 'select 1 from public.nominations where email = $1', ['named2@place2.example'])).length, 0);
	}));

	test('one invitation and at most one reminder; unanswered names are deleted', withSite(async (site) => {
		await journal(site, PRESET);
		await sentNaming(site);
		assert.deepEqual(await wanted(site), [], 'nothing while automatic e-mail is off');
		await mailOn(site);
		assert.equal((await wanted(site)).length, 4);
		const done = (reminder) => site.db.query('select app.system_nomination_sent($1, $2)', [FOUR[0].email, reminder]);
		await done(false);
		assert.equal((await wanted(site)).length, 3);
		await site.db.query(`update public.nominations set invited_at = invited_at - interval '8 days'`);
		const again = (await wanted(site)).find((n) => n.email === FOUR[0].email);
		assert.equal(again.reminder, true);
		await done(true);
		await site.db.query(`update public.nominations set invited_at = invited_at - interval '20 days',
			reminded_at = reminded_at - interval '20 days'`);
		assert.ok(!(await wanted(site)).some((n) => n.email === FOUR[0].email));
		await site.db.query(`update public.nominations set created_at = created_at - interval '31 days'`);
		await wanted(site);
		assert.equal((await rows(site, 'select 1 from public.nominations')).length, 0);
		await assert.rejects(site.run('manager', 'select * from app.system_nominations()'));
	}));
});

describe('never reviewing across a nomination', () => {
	test('not the one who named them, nor that person’s co-authors, nor the other way round', withSite(async (site) => {
		await journal(site, {...PRESET, auto_invite: true});
		// "author" names rhea, who is already listed
		const rhea = {name: 'Dr rhea', email: 'rhea@rhea.example'};
		const colleague = await person(site, 'colleague', {listed: false, knows: null});
		await sentNaming(site, [rhea, ...FOUR.slice(1)],
			{coauthors: [{name: 'Cy Colleague', email: 'colleague@colleague.example'}]});
		const own = await sentNaming(site, FOUR, {title: 'An invented second study of sleep'});
		assert.ok(!(await candidates(site, own)).includes(people.rhea));
		await assert.rejects(site.call('editor', 'invite_reviewer', own, people.rhea, tomorrow()), /nomination links/);
		// A paper by the colleague alone
		const theirs = await sentNaming(site, FOUR, {who: 'colleague', title: 'An invented third study of sleep'});
		assert.ok(!(await candidates(site, theirs)).includes(people.rhea));
		// The one who named her never reviews what she writes
		const hers = await sentNaming(site, FOUR, {who: 'rhea', title: 'An invented study of sleep by Rhea'});
		await assert.rejects(site.call('editor', 'invite_reviewer', hers, people.author, tomorrow()), /nomination links/);
		assert.ok(colleague);
	}));
});

describe('an editor’s look at new reviewers', () => {
	test('is off unless chosen; chosen, nobody new is asked until approved', withSite(async (site) => {
		await journal(site, {...PRESET, nominees: false, approve_reviewers: true});
		const paper = await underReview(site);
		assert.deepEqual(await assigned(site, paper), {});
		for (const who of ['author', 'rhea', 'otherEditor', null]) {
			await denied(site.call(who, 'approve_reviewer', JOURNAL, people.rhea));
		}
		await site.call('editor', 'approve_reviewer', JOURNAL, people.rhea);
		assert.deepEqual(await candidates(site, paper), [people.rhea]);
	}));
});

describe('the server’s part', () => {
	test('asks each named person once, and records it before sending', withSite(async (site) => {
		await journal(site, PRESET);
		await mailOn(site);
		await sentNaming(site);
		const sentTo = [];
		const faults = [];
		const program = automation({
			data: {dataDir: '.', own: async (sql, params) => (await site.db.query(sql, params)).rows},
			engine: {service: () => ({model: null, retraction: null, unanswered: false}), unfinished: () => [],
				request: async () => ({state: 'none'}), drop: async () => {}},
			found: async () => ({}),
			log: (line) => faults.push(line),
			nominate: async (named) => {
				sentTo.push(named.email);
				if (sentTo.length === 1) throw new Error('the mail server did not answer');
			},
		});
		await program.kick();
		await program.kick();
		await program.kick();
		await program.close();
		assert.deepEqual([...sentTo].sort(), [...new Set(sentTo)].sort(), 'nobody twice');
		assert.equal((await rows(site, 'select 1 from public.nominations where invited_at is not null')).length, sentTo.length);
		assert.equal(sentTo.length, 4, faults.join(' '));
	}));
});
