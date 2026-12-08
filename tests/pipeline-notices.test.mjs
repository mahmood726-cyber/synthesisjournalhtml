// The pipeline's notices, its settings, and the article number that publication
// dropped. Everyone and every manuscript is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {oldSite, submitted, reviewed, decide, publishPaper, versionOf, tomorrow, denied, people, JOURNAL}
	from './harness.mjs';
import {rows, one, mail, save, withSite, announce} from './pipeline-helpers.mjs';

const to = async (site, kind) => (await mail(site, kind)).map((m) => m.to_email.split('@')[0]);
/** Nobody handles it unless a test says so: submitted() adds two editors as authors */
const EDITORS = ['editor', 'manager'];

describe('settings of the pipeline', () => {
	test('are all off for a journal that was there before', async () => {
		const site = await oldSite('0049');
		try {
			await site.db.query('insert into public.automation (journal_id) values ($1)', [JOURNAL]);
			await site.update();
			const kept = await one(site, 'select * from public.automation');
			assert.deepEqual([kept.notices, kept.release_reviews, kept.clock, kept.subject_fallback, kept.nominees,
				kept.prepare, kept.approve_reviewers, kept.licence, kept.first_year],
			[false, false, false, false, false, false, false, null, null]);
			assert.deepEqual((await one(site, 'select pipeline from public.journals where id = $1', [JOURNAL])).pipeline, {});
		} finally {
			await site.close();
		}
	});

	test('only a manager names the standing reviewer, and only one of the staff', withSite(async (site) => {
		await announce(site);
		for (const who of ['editor', 'author', 'reviewer1', null]) {
			await denied(save(site, {standing_reviewer: people.editor}, who));
		}
		for (const bad of [people.author, people.otherEditor, 'nonsense', 7]) {
			await assert.rejects(save(site, {standing_reviewer: bad}), /standing reviewer must be|not understood/);
		}
		await save(site, {standing_reviewer: people.editor});
		assert.equal((await one(site, 'select user_id from public.standing_reviewers')).user_id, people.editor);
		// A name there would tell authors who reviews them
		assert.equal(await site.count('author', 'standing_reviewers'), 0);
		assert.equal(await site.count('manager', 'standing_reviewers'), 1);
		await save(site, {standing_reviewer: ''});
		assert.equal((await rows(site, 'select * from public.standing_reviewers')).length, 0);
	}));

	test('keep the licence and the first volume’s year', withSite(async (site) => {
		await save(site, {licence: ' CC BY 4.0 ', first_year: 2024});
		const kept = await one(site, 'select licence, first_year from public.automation');
		assert.deepEqual(kept, {licence: 'CC BY 4.0', first_year: 2024});
		await save(site, {licence: '', first_year: null});
		assert.deepEqual(await one(site, 'select licence, first_year from public.automation'),
			{licence: null, first_year: null});
		for (const bad of [{first_year: 24}, {first_year: '2024'}, {licence: 4}, {licence: 'x'.repeat(200)}]) {
			await assert.rejects(save(site, bad), undefined, JSON.stringify(bad).slice(0, 40));
		}
	}));
});

describe('notices', () => {
	test('none of them is sent unless switched on', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'accept', 'A letter.');
		await publishPaper(site, 'editor', paper);
		for (const kind of ['received', 'published', 'review_received', 'reviews_in']) {
			assert.deepEqual(await mail(site, kind), [], kind);
		}
	}));

	test('the author learns the manuscript arrived, and of its publication', withSite(async (site) => {
		await save(site, {notices: true});
		const {paper} = await reviewed(site);
		assert.deepEqual(await to(site, 'received'), ['author']);
		await decide(site, 'editor', paper, 'accept', 'A letter.');
		await publishPaper(site, 'editor', paper);
		assert.deepEqual(await to(site, 'published'), ['author', 'emaileditor', 'editorauthor'].sort());
	}));

	test('with no handling editor, every editor who may handle it hears of reviews; no reviewer is named',
		withSite(async (site) => {
			await save(site, {notices: true});
			await reviewed(site);
			// Two reviews, asked for one after the other, so each was for a moment the last
			assert.deepEqual(await to(site, 'review_received'), [...EDITORS, ...EDITORS].sort());
			assert.deepEqual(await to(site, 'reviews_in'), EDITORS);
			for (const m of [...await mail(site, 'review_received'), ...await mail(site, 'reviews_in')]) {
				assert.equal(m.to_staff, true);
				assert.doesNotMatch(m.subject + m.body, /reviewer1|reviewer2|Secret note|To authors from/);
			}
			// The editors who are authors never get them
			assert.equal((await rows(site, `select 1 from public.messages where to_staff
				and to_user in ($1, $2)`, [people.editorAuthor, people.emailEditor])).length, 0);
		}));

	test('with a handling editor only that editor hears; others still outstanding means not all are in',
		withSite(async (site) => {
			await save(site, {notices: true});
			const paper = await submitted(site);
			await site.call('editor', 'assign_editor', paper, people.editor);
			const first = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
			const second = await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
			await site.call('reviewer1', 'respond_to_invitation', first, true);
			await site.call('reviewer1', 'submit_review', first, 'Fine.', '', 'accept');
			assert.deepEqual(await to(site, 'review_received'), ['editor']);
			assert.deepEqual(await mail(site, 'reviews_in'), []);
			// The other invitation is declined: what there is, is all there is
			await site.call('reviewer2', 'respond_to_invitation', second, false);
			assert.deepEqual(await to(site, 'reviews_in'), ['editor']);
		}));

	test('a revised version is told to every editor when nobody handles it', withSite(async (site) => {
		await save(site, {notices: true});
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'revisions', 'A letter.');
		await site.addFile('author', paper, 'manuscript', 'second');
		await site.addFile('author', paper, 'anonymised_manuscript', 'second anonymised');
		await site.call('author', 'submit_revision', paper, 'A made-up trial', 'Abstract', 'Done.', 'None.', '', '[]');
		assert.deepEqual(await to(site, 'revision'), EDITORS);
		assert.deepEqual((await mail(site, 'received')).map((m) => m.subject),
			['Manuscript received for Pilot Journal', 'Revised version received for Pilot Journal']);
		// Still waiting to be sent, they are readable only by their addressee or the paper's editors
		assert.equal(await site.count('author', 'messages', "kind = 'revision'"), 0);
	}));
});

describe('the article number', () => {
	test('is published with the article and used in its DOI', withSite(async (site) => {
		await site.call('manager', 'save_doi_settings', JOURNAL, JSON.stringify(
			{prefix: '10.5555', suffix_pattern: '{journal}.v{volume}.{page}', on_publication: true}));
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'accept', 'A letter.');
		await site.addFile('editor', paper, 'published', 'the published file');
		const details = {volume: '3', elocation_id: 'e12', proof_reason: 'Invented.'};
		await assert.rejects(site.call('editor', 'publish', paper, await versionOf(site, paper),
			JSON.stringify({...details, first_page: '1'})), /not both/);
		await site.call('editor', 'publish', paper, await versionOf(site, paper), JSON.stringify(details));
		const article = await one(site, 'select elocation_id, doi from public.articles where submission_id = $1', [paper]);
		assert.deepEqual(article, {elocation_id: 'e12', doi: '10.5555/pilot.v3.e12'});
	}));
});
