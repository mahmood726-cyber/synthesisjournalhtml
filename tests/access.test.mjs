// Each test tries to get something it should not.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {
	JOURNAL, OTHER_JOURNAL, people, freshSite, submitted, reviewed, tomorrow, versionOf, denied,
} from './harness.mjs';

const withSite = (fn, options) => async () => {
	const site = await freshSite(options);
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const PRIVATE = ['journal_roles', 'submissions', 'submission_authors', 'declared_conflicts',
	'review_assignments', 'reviews', 'decisions', 'files', 'audit_log'];

describe('visitors and strangers', () => {
	test('a visitor reads journal names and nothing else', withSite(async (site) => {
		await reviewed(site);
		assert.equal(await site.count(null, 'journals'), 2);
		for (const table of PRIVATE) await denied(site.count(null, table));
	}));

	test('a signed-in stranger sees no records', withSite(async (site) => {
		await reviewed(site);
		for (const table of PRIVATE) assert.equal(await site.count('stranger', table), 0, table);
	}));

	test('another journal\'s editor sees nothing and can do nothing', withSite(async (site) => {
		const paper = await submitted(site);
		for (const table of ['submissions', 'submission_authors', 'files']) {
			assert.equal(await site.count('otherEditor', table), 0, table);
		}
		await denied(site.call('otherEditor', 'invite_reviewer', paper, people.reviewer1, tomorrow()));
		await denied(site.call('otherEditor', 'record_decision', paper, 2, 'reject', 'No'));
		await denied(site.call('otherEditor', 'update_submission', paper, 2, 'Hijacked', ''));
	}));

	test('editors do not see unsubmitted drafts', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'Draft', '', 'Ada');
		for (const who of ['editor', 'manager']) assert.equal(await site.count(who, 'submissions'), 0);
		await denied(site.call('editor', 'update_submission', paper, 1, 'Edited', ''));
	}));

	test('nobody can write to a table directly', withSite(async (site) => {
		const {paper} = await reviewed(site);
		const attempts = [
			['stranger', `insert into public.journal_roles values ('${JOURNAL}', '${people.stranger}', 'manager')`],
			['author', `update public.submissions set status = 'accepted' where id = '${paper}'`],
			['author', 'delete from public.reviews'],
			['reviewer1', `update public.reviews set recommendation = 'accept'`],
			['manager', 'delete from public.audit_log'],
			['manager', `update public.audit_log set action = 'nothing happened'`],
			['editor', `delete from public.declared_conflicts`],
			['author', 'truncate public.reviews'],
		];
		for (const [who, sql] of attempts) await denied(site.run(who, sql));
	}));

	test('internal helpers that change data cannot be called', withSite(async (site) => {
		await denied(site.run('stranger', `select app.log('${JOURNAL}', null, 'forged')`));
		await denied(site.run('stranger', `select app.lock_submission('${JOURNAL}')`));
	}));
});

describe('authors', () => {
	test('see their own paper but no reviewer, review or decision rows', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await site.call('editor', 'record_decision', paper, await versionOf(site, paper), 'revisions', 'Please revise.');
		assert.equal(await site.count('author', 'submissions'), 1);
		for (const table of ['review_assignments', 'reviews', 'decisions', 'audit_log']) {
			assert.equal(await site.count('author', table), 0, table);
		}
	}));

	test('get no feedback before a decision', withSite(async (site) => {
		const {paper} = await reviewed(site);
		assert.deepEqual(await site.run('author', 'select * from public.author_feedback($1)', [paper]), []);
	}));

	test('get comments meant for them and no names or private notes', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await site.call('editor', 'record_decision', paper, await versionOf(site, paper), 'revisions', 'Please revise.');
		const rows = await site.run('author', 'select * from public.author_feedback($1)', [paper]);
		assert.deepEqual(rows.map((r) => r.source), ['Decision: revisions', 'Reviewer 1', 'Reviewer 2']);
		assert.deepEqual(rows.slice(1).map((r) => r.body).sort(), ['To authors from A', 'To authors from B']);
		const everything = JSON.stringify(rows);
		for (const secret of ['Secret', 'reviewer1', 'reviewer2', 'major', people.reviewer1, people.reviewer2, people.editor]) {
			assert.ok(!everything.includes(secret), secret);
		}
	}));

	test('cannot ask for feedback on someone else\'s paper', withSite(async (site) => {
		const paper = await submitted(site);
		for (const who of ['stranger', 'reviewer1', 'editor']) {
			await denied(site.run(who, 'select * from public.author_feedback($1)', [paper]));
		}
	}));

	test('cannot change a paper or its authors after submitting', withSite(async (site) => {
		const paper = await submitted(site);
		await denied(site.call('author', 'update_submission', paper, 2, 'Changed', ''));
		await denied(site.call('author', 'add_coauthor', paper, 'Late', 'late@example.org'));
		await denied(site.call('author', 'add_file', paper, 'manuscript'));
	}));

	test('cannot decide on or assign reviewers to their own paper', withSite(async (site) => {
		const paper = await submitted(site);
		await denied(site.call('author', 'invite_reviewer', paper, people.reviewer1, tomorrow()));
		await denied(site.call('author', 'record_decision', paper, 2, 'accept', 'Yes'));
	}));

	test('an account whose e-mail merely matches a co-author gains no access', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'Draft', '', 'Ada');
		await site.call('author', 'add_coauthor', paper, 'Sam', site.email('stranger'));
		assert.equal(await site.count('stranger', 'submissions'), 0);
		await denied(site.call('stranger', 'update_submission', paper, 1, 'Mine now', ''));
	}));

	test('a double-anonymous submission needs an anonymised file', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada');
		await site.call('author', 'add_file', paper, 'manuscript');
		await assert.rejects(site.call('author', 'submit_submission', paper), /anonymised/);
	}));
});

describe('double-anonymous reviewers', () => {
	test('cannot see authors anywhere', withSite(async (site) => {
		const {paper} = await reviewed(site);
		assert.equal(await site.count('reviewer1', 'submission_authors'), 0);
		assert.equal(await site.count('reviewer1', 'audit_log'), 0);
		await denied(site.run('reviewer1', 'select * from public.author_names($1)', [paper]));
		const readable = [];
		for (const table of ['journals', ...PRIVATE]) {
			readable.push(...await site.run('reviewer1', `select * from public.${table}`));
		}
		const text = JSON.stringify(readable);
		for (const clue of [people.author, people.editorAuthor, 'Ada', 'Eli', 'author@example.org']) {
			assert.ok(!text.includes(clue), clue);
		}
	}));

	test('see only the anonymised file, and only after accepting', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.equal(await site.count('reviewer1', 'submissions'), 1);
		assert.equal(await site.count('reviewer1', 'files'), 0);
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		assert.deepEqual(await site.run('reviewer1', 'select kind from public.files'),
			[{kind: 'anonymised_manuscript'}]);
	}));

	test('cannot see each other', withSite(async (site) => {
		await reviewed(site);
		assert.equal(await site.count('reviewer1', 'review_assignments'), 1);
		assert.deepEqual(await site.run('reviewer1', 'select comments_to_editor from public.reviews'),
			[{comments_to_editor: 'Secret note reviewer1'}]);
	}));

	test('cannot act on another reviewer\'s assignment', withSite(async (site) => {
		const paper = await submitted(site);
		const theirs = await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		await denied(site.call('reviewer1', 'respond_to_invitation', theirs, true));
		await denied(site.call('stranger', 'submit_review', theirs, 'x', '', 'accept'));
	}));

	test('cannot submit twice or without accepting', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await denied(site.call('reviewer1', 'submit_review', mine, 'x', '', 'accept'));
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await site.call('reviewer1', 'submit_review', mine, 'x', '', 'accept');
		await denied(site.call('reviewer1', 'submit_review', mine, 'y', '', 'reject'));
	}));

	test('lose access after declining or being cancelled', withSite(async (site) => {
		const paper = await submitted(site);
		const one = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const two = await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', one, false);
		await site.call('reviewer2', 'respond_to_invitation', two, true);
		await site.call('editor', 'cancel_assignment', two);
		for (const who of ['reviewer1', 'reviewer2']) {
			assert.equal(await site.count(who, 'submissions'), 0);
			assert.equal(await site.count(who, 'files'), 0);
		}
		await denied(site.call('reviewer2', 'submit_review', two, 'x', '', 'accept'));
	}));

	test('cannot add a review after the decision', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await site.call('editor', 'record_decision', paper, await versionOf(site, paper), 'reject', 'No.');
		await denied(site.call('reviewer1', 'submit_review', mine, 'late', '', 'accept'));
	}));

	test('lose access on declaring a conflict', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await site.call('reviewer1', 'declare_conflict', paper);
		assert.equal(await site.count('reviewer1', 'submissions'), 0);
		assert.equal(await site.count('reviewer1', 'files'), 0);
		await denied(site.call('reviewer1', 'submit_review', mine, 'x', '', 'accept'));
	}));
});

describe('other review models', () => {
	test('single-anonymous reviewers get names but never e-mail addresses', withSite(async (site) => {
		const paper = await submitted(site);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const rows = await site.run('reviewer1', 'select * from public.author_names($1) as name', [paper]);
		assert.deepEqual(rows.map((r) => r.name), ['Ada Author', 'Eli Editor-Author', 'Mo Email']);
		assert.equal(await site.count('reviewer1', 'submission_authors'), 0);
	}, {model: 'single_anonymous'}));
});

describe('conflicts of interest', () => {
	for (const who of ['editorAuthor', 'emailEditor']) {
		test(`${who}: cannot see or steer review of their own paper`, withSite(async (site) => {
			const {paper, assignments} = await reviewed(site);
			for (const table of ['review_assignments', 'reviews', 'decisions']) {
				assert.equal(await site.count(who, table), 0, table);
			}
			await denied(site.call(who, 'invite_reviewer', paper, people.stranger, tomorrow()));
			await denied(site.call(who, 'cancel_assignment', assignments.reviewer1));
			await denied(site.call(who, 'record_decision', paper, await versionOf(site, paper), 'accept', 'Yes'));
			await denied(site.call(who, 'update_submission', paper, await versionOf(site, paper), 'x', ''));
		}));
	}

	test('an e-mail-only co-author editor sees nothing of the paper', withSite(async (site) => {
		await reviewed(site);
		for (const table of ['submissions', 'submission_authors', 'files']) {
			assert.equal(await site.count('emailEditor', table), 0, table);
		}
	}));

	test('a manager who declares a conflict loses sight of reviewers, including in the log', withSite(async (site) => {
		const {paper} = await reviewed(site);
		assert.ok(await site.count('manager', 'audit_log', 'submission_id = $1', [paper]) > 0);
		await site.call('manager', 'declare_conflict', paper);
		for (const table of ['submissions', 'review_assignments', 'reviews', 'files']) {
			assert.equal(await site.count('manager', table), 0, table);
		}
		assert.equal(await site.count('manager', 'audit_log', 'submission_id = $1', [paper]), 0);
	}));

	test('authors and conflicted people cannot be invited to review', withSite(async (site) => {
		const paper = await submitted(site);
		for (const who of ['author', 'editorAuthor', 'emailEditor']) {
			await assert.rejects(site.call('editor', 'invite_reviewer', paper, people[who], tomorrow()),
				/conflict of interest/, who);
		}
	}));
});

describe('roles', () => {
	test('only a manager of that journal can grant or remove roles', withSite(async (site) => {
		for (const who of ['stranger', 'editor', 'otherEditor', 'author']) {
			await denied(site.call(who, 'grant_role', JOURNAL, people.stranger, 'editor'));
			await denied(site.call(who, 'revoke_role', JOURNAL, people.manager, 'manager'));
		}
		await denied(site.call('manager', 'grant_role', OTHER_JOURNAL, people.manager, 'manager'));
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor');
		assert.equal(await site.count('stranger', 'journal_roles'), 1);
	}));

	test('the last manager cannot be removed', withSite(async (site) => {
		await assert.rejects(site.call('manager', 'revoke_role', JOURNAL, people.manager, 'manager'),
			/at least one manager/);
		await site.call('manager', 'grant_role', JOURNAL, people.editor, 'manager');
		await site.call('manager', 'revoke_role', JOURNAL, people.manager, 'manager');
		await denied(site.call('manager', 'grant_role', JOURNAL, people.manager, 'manager'));
	}));

	test('removing an editor removes their access', withSite(async (site) => {
		await reviewed(site);
		assert.equal(await site.count('editor', 'reviews'), 2);
		await site.call('manager', 'revoke_role', JOURNAL, people.editor, 'editor');
		assert.equal(await site.count('editor', 'reviews'), 0);
		assert.equal(await site.count('editor', 'submissions'), 0);
	}));
});

describe('shared editing and bad input', () => {
	test('a stale change or decision is refused', withSite(async (site) => {
		const paper = await submitted(site);
		const seen = await versionOf(site, paper);
		await site.call('editor', 'update_submission', paper, seen, 'First editor', '');
		for (const stale of [seen, null]) {
			await assert.rejects(site.call('manager', 'update_submission', paper, stale, 'Second', ''), /reload/);
			await assert.rejects(site.call('manager', 'record_decision', paper, stale, 'accept', 'Yes'), /reload/);
		}
	}));

	test('missing or unknown identifiers never pass a check', withSite(async (site) => {
		const unknown = '00000000-0000-4000-8000-999999999999';
		for (const target of [null, unknown]) {
			await denied(site.call('editor', 'record_decision', target, 1, 'accept', 'Yes'));
			await denied(site.call('editor', 'invite_reviewer', target, people.reviewer1, tomorrow()));
			await denied(site.call('reviewer1', 'respond_to_invitation', target, true));
			await denied(site.call('author', 'submit_submission', target));
			await denied(site.run('author', 'select * from public.author_feedback($1)', [target]));
		}
	}));

	test('changes are logged with who made them', withSite(async (site) => {
		const {paper} = await reviewed(site);
		const rows = await site.run('manager',
			`select actor, action from public.audit_log where submission_id = $1 order by id`, [paper]);
		assert.ok(rows.some((r) => r.action === 'review submitted' && r.actor === people.reviewer2));
		assert.ok(rows.some((r) => r.action === 'reviewer invited' && r.actor === people.editor));
	}));
});
