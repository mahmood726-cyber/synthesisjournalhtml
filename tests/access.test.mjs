// Each test tries to get something it should not.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {
	JOURNAL, OTHER_JOURNAL, people, freshSite, submitted, reviewed, tomorrow, versionOf, denied,
	reviewsOf, decide, publishPaper,
} from './harness.mjs';

const withSite = (fn, options) => async () => {
	const site = await freshSite(options);
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const PRIVATE = ['handling', 'messages', 'journal_roles', 'submissions', 'submission_authors', 'conflicts',
	'review_assignments', 'reviews', 'decisions', 'files', 'audit_log'];

describe('visitors and strangers', () => {
	test('a visitor reads journal names and nothing else', withSite(async (site) => {
		await reviewed(site);
		assert.equal(await site.count(null, 'journals'), 2);
		assert.equal(await site.count(null, 'articles'), 0);
		for (const table of [...PRIVATE, 'reviewer_pool']) await denied(site.count(null, table));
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
		await denied(site.call('otherEditor', 'record_decision', paper, 2, 'reject', 'No', [], []));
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
			['editor', `delete from public.conflicts`],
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
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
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
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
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
		await denied(site.call('author', 'add_file', paper, 'manuscript', 'pdf'));
	}));

	test('cannot decide on or assign reviewers to their own paper', withSite(async (site) => {
		const paper = await submitted(site);
		await denied(site.call('author', 'invite_reviewer', paper, people.reviewer1, tomorrow()));
		await denied(site.call('author', 'record_decision', paper, 2, 'accept', 'Yes', [], []));
	}));

	test('an account whose e-mail merely matches a co-author gains no access', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'Draft', '', 'Ada');
		await site.call('author', 'add_coauthor', paper, 'Sam', site.email('stranger'));
		assert.equal(await site.count('stranger', 'submissions'), 0);
		await denied(site.call('stranger', 'update_submission', paper, 1, 'Mine now', ''));
	}));

	test('a double-anonymous submission needs an anonymised file', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada');
		await site.addFile('author', paper, 'manuscript');
		await assert.rejects(site.call('author', 'submit_submission', paper), /names removed/);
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
		assert.equal(await site.count('reviewer1', 'rounds'), 1);
		assert.equal(await site.count('reviewer1', 'submissions'), 0);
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
			assert.equal(await site.count(who, 'rounds'), 0);
			assert.equal(await site.count(who, 'files'), 0);
		}
		await denied(site.call('reviewer2', 'submit_review', two, 'x', '', 'accept'));
	}));

	test('cannot add a review after the decision', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await decide(site, 'editor', paper, 'reject', 'No.');
		await denied(site.call('reviewer1', 'submit_review', mine, 'late', '', 'accept'));
	}));

	test('lose access on declaring a conflict', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await site.call('reviewer1', 'declare_conflict', paper);
		assert.equal(await site.count('reviewer1', 'rounds'), 0);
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
			await denied(decide(site, who, paper, 'accept', 'Yes'));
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
			await assert.rejects(site.call('manager', 'record_decision', paper, stale, 'accept', 'Yes', [], []), /reload/);
		}
	}));

	test('missing or unknown identifiers never pass a check', withSite(async (site) => {
		const unknown = '00000000-0000-4000-8000-999999999999';
		for (const target of [null, unknown]) {
			await denied(site.call('editor', 'record_decision', target, 1, 'accept', 'Yes', [], []));
			await denied(site.call('editor', 'invite_reviewer', target, people.reviewer1, tomorrow()));
			await denied(site.call('reviewer1', 'respond_to_invitation', target, true));
			await denied(site.call('author', 'submit_submission', target));
			await denied(site.run('author', 'select * from public.author_feedback($1)', [target]));
		}
	}));

	test('changes are logged with who made them', withSite(async (site) => {
		const {paper} = await reviewed(site);
		const rows = await site.run('manager',
			`select actor, action from public.audit_log where submission_id = $1 order by at`, [paper]);
		assert.ok(rows.some((r) => r.action === 'review submitted' && r.actor === people.reviewer2));
		assert.ok(rows.some((r) => r.action === 'reviewer invited' && r.actor === people.editor));
	}));
});

describe('found by independent review', () => {
	const setEmail = (site, who, value) =>
		site.db.query('update auth.users set email = $1 where id = $2', [value, people[who]]);

	test('changing an e-mail address does not lift a conflict', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await setEmail(site, 'emailEditor', 'new-address@example.org');
		assert.equal(await site.count('emailEditor', 'reviews'), 0);
		await denied(decide(site, 'emailEditor', paper, 'accept', 'Yes'));
		await assert.rejects(site.call('editor', 'invite_reviewer', paper, people.emailEditor, tomorrow()),
			/conflict of interest/);
	}));

	test('an account created after being listed stays conflicted after a change', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada');
		await site.call('author', 'add_coauthor', paper, 'Later', 'later@example.org');
		await site.db.query('update auth.users set email = $1 where id = $2',
			['later@example.org', people.stranger]);
		await setEmail(site, 'stranger', 'other@example.org');
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.call('author', 'submit_submission', paper);
		await assert.rejects(site.call('editor', 'invite_reviewer', paper, people.stranger, tomorrow()),
			/conflict of interest/);
	}));

	test('an account without a confirmed address gets no staff or reviewer access', withSite(async (site) => {
		const paper = await submitted(site);
		for (const sql of ['update auth.users set email = null where id = $1',
			`update auth.users set email = 'x@example.org', email_confirmed_at = null where id = $1`]) {
			await site.db.query(sql, [people.editor]);
			assert.equal(await site.count('editor', 'submissions'), 0);
			await assert.rejects(site.call('manager', 'invite_reviewer', paper, people.editor, tomorrow()));
			await assert.rejects(site.call('manager', 'grant_role', JOURNAL, people.editor, 'manager'),
				/confirmed/);
		}
		await site.db.query('update auth.users set email_confirmed_at = null where id = $1', [people.author]);
		await denied(site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada'));
	}));

	test('invisible characters cannot disguise a co-author address', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada');
		for (const odd of ['\t', '\n', '\u00a0', '\u200b']) {
			await assert.rejects(site.call('author', 'add_coauthor', paper, 'X', site.email('editor') + odd),
				/check constraint/);
		}
	}));

	test('managers see nothing about drafts, even in the log', withSite(async (site) => {
		await site.call('author', 'create_submission', JOURNAL, 'Draft', '', 'Ada');
		assert.equal(await site.count('manager', 'audit_log'), 0);
	}));

	test('a conflicted manager cannot change who edits', withSite(async (site) => {
		const paper = await submitted(site);
		await site.call('manager', 'declare_conflict', paper);
		for (const [fn, who] of [['grant_role', 'stranger'], ['revoke_role', 'editor']]) {
			await assert.rejects(site.call('manager', fn, JOURNAL, people[who], 'editor'), /another manager/);
		}
		await decide(site, 'editor', paper, 'reject', 'No.');
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor');
	}));

	test('staff cannot review in a double-anonymous journal, or invite themselves', withSite(async (site) => {
		const paper = await submitted(site);
		await assert.rejects(site.call('manager', 'invite_reviewer', paper, people.editor, tomorrow()), /staff/);
		await assert.rejects(site.call('editor', 'invite_reviewer', paper, people.editor, tomorrow()), /staff/);
	}));

	test('staff cannot be invited to review in any model', withSite(async (site) => {
		const paper = await submitted(site);
		for (const who of ['editor', 'manager']) {
			await assert.rejects(site.call('manager', 'invite_reviewer', paper, people[who], tomorrow()), /staff/);
		}
	}, {model: 'single_anonymous'}));

	test('someone made an editor after accepting a review gains no author names', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await site.call('manager', 'grant_role', JOURNAL, people.reviewer1, 'editor');
		assert.equal(await site.count('reviewer1', 'submission_authors'), 0);
	}));

	test('a review that arrived unseen blocks the decision', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		const seen = await reviewsOf(site, paper);
		const version = await versionOf(site, paper);
		await site.call('reviewer1', 'submit_review', mine, 'Unread', '', 'reject');
		for (const list of [seen, null]) {
			await assert.rejects(
				site.call('editor', 'record_decision', paper, version, 'accept', 'Yes', list, []), /reload/);
		}
	}));

	test('invitations do not change anything authors or reviewers can count', withSite(async (site) => {
		const paper = await submitted(site);
		const before = await versionOf(site, paper);
		for (const who of ['reviewer1', 'reviewer2']) {
			await site.call('editor', 'invite_reviewer', paper, people[who], tomorrow());
		}
		assert.equal(await versionOf(site, paper), before);
	}));

	test('the log records only real role changes with real role names', withSite(async (site) => {
		await assert.rejects(site.call('manager', 'revoke_role', JOURNAL, people.stranger,
			'editor\ndecision recorded'), /unknown role/);
		await site.call('manager', 'revoke_role', JOURNAL, people.stranger, 'editor');
		await site.call('manager', 'grant_role', JOURNAL, people.editor, 'editor');
		assert.equal(await site.count('manager', 'audit_log'), 0);
	}));

	test('managers are told when staff are shut out of a paper', withSite(async (site) => {
		const paper = await submitted(site);
		const rows = await site.run('manager', 'select * from public.withheld_submissions($1)', [JOURNAL]);
		assert.deepEqual(rows, [{submission_id: paper, staff_excluded: 2, staff_available: 2}]);
		for (const who of ['editor', 'author', 'otherEditor']) {
			await denied(site.run(who, 'select * from public.withheld_submissions($1)', [JOURNAL]));
		}
	}));
});

describe('publication and the reviewer list', () => {
	const pool = async (site, ...names) => {
		await site.db.query('delete from public.reviewer_pool');
		for (const who of names) {
			await site.db.query('insert into public.reviewer_pool values ($1, $2, $3)', [JOURNAL, people[who], who]);
		}
	};
	const publish = async (site, who, paper) =>
		site.call(who, 'publish', paper, await versionOf(site, paper));

	test('nothing is public until an editor publishes an accepted paper', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await denied(publish(site, 'editor', paper));
		await decide(site, 'editor', paper, 'accept', 'Yes');
		assert.equal(await site.count(null, 'articles'), 0);
		for (const who of ['author', 'reviewer1', 'otherEditor', 'editorAuthor', 'emailEditor']) {
			await denied(publish(site, who, paper));
		}
		await assert.rejects(site.call('editor', 'publish', paper, 1), /reload/);
		await assert.rejects(publish(site, 'editor', paper), /upload the file/);
		await publishPaper(site, 'editor', paper);
		const [article] = await site.run(null, 'select * from public.articles');
		assert.deepEqual(article.authors, ['Ada Author', 'Eli Editor-Author', 'Mo Email']);
		assert.ok(!JSON.stringify(article).includes('@'));
		await assert.rejects(publish(site, 'editor', paper), /already published/);
		await denied(site.call('editor', 'add_file', paper, 'published', 'pdf'));
	}));

	test('a rejected paper cannot be published', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'reject', 'No');
		await denied(publish(site, 'editor', paper));
	}));

	test('only an editor of the paper sees who could review it, and why not', withSite(async (site) => {
		const paper = await submitted(site);
		await pool(site, 'reviewer1', 'reviewer2', 'emailEditor', 'editor', 'stranger');
		await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		const rows = await site.run('manager', 'select * from public.reviewer_choices($1)', [paper]);
		assert.deepEqual(Object.fromEntries(rows.map((r) => [r.full_name, r.problem])), {
			editor: 'journal staff', emailEditor: 'conflict of interest', reviewer1: null,
			reviewer2: 'already invited', stranger: null,
		});
		for (const who of ['author', 'reviewer1', 'otherEditor', 'emailEditor', 'stranger']) {
			await denied(site.run(who, 'select * from public.reviewer_choices($1)', [paper]));
		}
		await denied(site.count('manager', 'reviewer_pool'));
	}));
});

describe('found by the second review round', () => {
	const draft = (site, ...coauthors) => site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada',
		JSON.stringify(coauthors.map(([name, email]) => ({name, email}))));

	test('one refused co-author saves nothing at all', withSite(async (site) => {
		await assert.rejects(draft(site, ['Me again', site.email('author')], ['Ed', site.email('editor')]),
			/unique/);
		assert.equal(await site.count('author', 'submissions'), 0);
		const paper = await draft(site, ['Ed', site.email('editor')]);
		assert.equal(await site.count('author', 'submission_authors', 'submission_id = $1', [paper]), 2);
	}));

	test('a mistaken co-author can be removed from a draft, with the conflict', withSite(async (site) => {
		const paper = await draft(site, ['Wrong person', site.email('editor')]);
		await denied(site.call('stranger', 'remove_coauthor', paper, site.email('editor')));
		await assert.rejects(site.call('author', 'remove_coauthor', paper, site.email('author')), /cannot be removed/);
		await site.call('author', 'remove_coauthor', paper, site.email('editor'));
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.call('author', 'submit_submission', paper);
		assert.equal(await site.count('editor', 'submissions'), 1);
		await denied(site.call('author', 'remove_coauthor', paper, site.email('editor')));
	}));

	test('files cannot be supplied or swapped after submission', withSite(async (site) => {
		const paper = await draft(site);
		const empty = await site.call('author', 'add_file', paper, 'manuscript', 'pdf');
		await site.call('author', 'add_file', paper, 'anonymised_manuscript', 'pdf');
		await assert.rejects(site.call('author', 'submit_submission', paper), /upload/);
		await assert.rejects(site.upload('author', empty, ''));
		await denied(site.upload('stranger', empty, 'x'));
		await site.upload('author', empty, 'first');
		await denied(site.upload('author', empty, 'second'));
		const late = await site.addFile('author', paper, 'anonymised_manuscript', 'blind');
		await site.call('author', 'submit_submission', paper);
		await denied(site.call('author', 'add_file', paper, 'manuscript', 'pdf'));
		await denied(site.upload('author', late, 'swap'));
		const cleaned = await site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'pdf');
		await denied(site.upload('author', cleaned, 'posing as the editor'));
		await site.upload('editor', cleaned, 'cleaned');
		await denied(site.run('author', `select app.record_upload('${empty}', 1, 'x')`));
		await denied(site.run('author', 'select * from app.uploads'));
	}));

	test('identical files and unknown file types are refused', withSite(async (site) => {
		const paper = await draft(site);
		await site.addFile('author', paper, 'manuscript', 'same');
		await site.addFile('author', paper, 'anonymised_manuscript', 'same');
		await assert.rejects(site.call('author', 'submit_submission', paper), /identical/);
		await assert.rejects(site.call('author', 'add_file', paper, 'manuscript', 'exe'), /check constraint/);
	}));

	test('invisible or reordering names and titles are refused', withSite(async (site) => {
		for (const bad of ['\u200b\u200b', 'abc\u202e', '   ']) {
			await assert.rejects(site.call('author', 'create_submission', JOURNAL, bad, '', 'Ada'), /check/);
			await assert.rejects(site.call('author', 'create_submission', JOURNAL, 'T', '', bad), /check/);
		}
		// Joiners are part of ordinary writing in several scripts
		await site.call('author', 'create_submission', JOURNAL, 'می\u200cشود', '', 'علی');
	}));

	test('someone who declined or was cancelled can be asked again', withSite(async (site) => {
		const paper = await submitted(site);
		const invite = () => site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const mine = await invite();
		await assert.rejects(invite(), /already been invited/);
		await site.call('reviewer1', 'respond_to_invitation', mine, false);
		assert.equal(await invite(), mine);
		await site.call('editor', 'cancel_assignment', mine);
		await invite();
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
	}));

	test('only the paper\u2019s editor can move a due date', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		for (const who of ['reviewer1', 'author', 'otherEditor', 'emailEditor']) {
			await denied(site.call(who, 'change_due_date', mine, tomorrow()));
		}
		await site.call('editor', 'change_due_date', mine, '2099-01-01');
		await assert.rejects(site.call('editor', 'change_due_date', mine, '2000-01-01'), /today or later/);
	}));

	test('only invited people from the reviewer list can be asked', withSite(async (site) => {
		const paper = await submitted(site);
		await site.db.query('delete from public.reviewer_pool where user_id = $1', [people.otherEditor]);
		await assert.rejects(site.call('editor', 'invite_reviewer', paper, people.otherEditor, tomorrow()),
			/reviewer list/);
	}));

	test('a decision closes open requests and the reviewer keeps only the title', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		await decide(site, 'editor', paper, 'reject', 'No.');
		assert.deepEqual(await site.run('reviewer1', 'select status from public.review_assignments'),
			[{status: 'closed'}]);
		assert.equal(await site.count('reviewer1', 'rounds'), 1);
		assert.equal(await site.count('reviewer1', 'submissions'), 0);
		assert.equal(await site.count('reviewer1', 'files'), 0);
	}));

	test('a declared conflict ends the request and withholds the review', withSite(async (site) => {
		const {paper} = await reviewed(site);
		const pending = await site.call('editor', 'invite_reviewer', paper, people.stranger, tomorrow());
		await site.call('stranger', 'declare_conflict', paper);
		await site.call('reviewer1', 'declare_conflict', paper);
		const rows = await site.run('editor', 'select status from public.review_assignments where id = $1', [pending]);
		assert.equal(rows[0].status, 'recused');
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		const feedback = await site.run('author', 'select * from public.author_feedback($1)', [paper]);
		assert.deepEqual(feedback.map((f) => f.body), ['Revise.', 'To authors from B']);
	}));

	test('a decision can be taken back until publication', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'reject', 'Wrong paper.');
		for (const who of ['author', 'reviewer1', 'otherEditor', 'emailEditor']) {
			await denied(site.call(who, 'reopen_decision', paper, await versionOf(site, paper)));
		}
		await assert.rejects(site.call('editor', 'reopen_decision', paper, 1), /reload/);
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		assert.deepEqual(await site.run('author', 'select * from public.author_feedback($1)', [paper]), []);
		await decide(site, 'editor', paper, 'accept', 'Right paper.');
		await publishPaper(site, 'editor', paper);
		await denied(site.call('editor', 'reopen_decision', paper, await versionOf(site, paper)));
	}));

	test('a paper awaiting revisions can be closed, but not accepted', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		await denied(decide(site, 'editor', paper, 'accept', 'Yes'));
		await decide(site, 'editor', paper, 'reject', 'Closed: no reply.');
	}));

	test('accepted text is frozen', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await denied(site.call('editor', 'update_submission', paper, await versionOf(site, paper), 'New', ''));
		await denied(site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'pdf'));
	}));

	test('a conflicted manager stays blocked until publication', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await site.db.query(`insert into public.conflicts values ($1, $2, 'declared')`, [paper, people.manager]);
		await assert.rejects(site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor'), /another manager/);
		const rows = await site.run('manager', 'select * from public.withheld_submissions($1)', [JOURNAL]);
		assert.equal(rows.length, 1);
	}));

	test('a role given by a conflicted manager never opens that paper', withSite(async (site) => {
		// Appointed before the paper existed
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor');
		const paper = await submitted(site);
		await site.db.query(`insert into public.conflicts values ($1, $2, 'author')`, [paper, people.manager]);
		assert.equal(await site.count('stranger', 'submissions'), 0);
		await denied(decide(site, 'stranger', paper, 'accept', 'Yes'));
		assert.equal(await site.count('editor', 'submissions'), 1);
		await decide(site, 'editor', paper, 'reject', 'No');
		assert.equal(await site.count('stranger', 'decisions'), 0);
	}));

	test('a manager\u2019s abandoned draft does not freeze the journal', withSite(async (site) => {
		await site.call('manager', 'create_submission', JOURNAL, 'Idea', '', 'Boss');
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor');
	}));

	test('an unconfirmed address cannot act on an existing request or draft', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const other = await draft(site);
		await site.db.query('update auth.users set email_confirmed_at = null');
		await denied(site.call('reviewer1', 'respond_to_invitation', mine, true));
		await denied(site.call('author', 'add_file', other, 'manuscript', 'pdf'));
		await denied(site.call('author', 'add_coauthor', other, 'X', 'x@example.org'));
		await denied(site.call('author', 'submit_submission', other));
	}));
});

describe('revision rounds', () => {
	const revisable = async (site) => {
		const done = await reviewed(site);
		await decide(site, 'editor', done.paper, 'revisions', 'Please revise.');
		return done;
	};
	const send = (site, who, paper, response = 'We changed the methods.') =>
		site.call(who, 'submit_revision', paper, 'A revised trial', 'New abstract', response);
	const newFiles = async (site, paper, tag = 'v2') => {
		await site.addFile('author', paper, 'manuscript', `full ${tag}`);
		await site.addFile('author', paper, 'anonymised_manuscript', `blind ${tag}`);
	};

	test('only an author can send a revision, with new files and a reply', withSite(async (site) => {
		const {paper} = await revisable(site);
		await assert.rejects(send(site, 'author', paper), /upload/);
		await newFiles(site, paper);
		for (const who of ['stranger', 'editor', 'reviewer1', 'otherEditor']) {
			await denied(send(site, who, paper));
		}
		await assert.rejects(send(site, 'author', paper, '  '), /check/);
		await send(site, 'author', paper);
		await denied(send(site, 'author', paper));
		await denied(site.call('author', 'add_file', paper, 'manuscript', 'pdf'));
	}));

	test('unchanged files are refused', withSite(async (site) => {
		const {paper} = await revisable(site);
		await site.addFile('author', paper, 'manuscript', `manuscript of ${paper}`);
		await site.addFile('author', paper, 'anonymised_manuscript', 'blind v2');
		await assert.rejects(send(site, 'author', paper), /previous version/);
	}));

	test('nobody else sees a revision before it is sent', withSite(async (site) => {
		const {paper} = await revisable(site);
		await newFiles(site, paper);
		for (const who of ['editor', 'reviewer1']) {
			assert.equal(await site.count(who, 'files', 'round = 2'), 0, who);
		}
		assert.equal(await site.count('author', 'files', 'submission_id = $1', [paper]), 4);
	}));

	test('a reviewer sees the new version and reply only after agreeing again', withSite(async (site) => {
		const {paper} = await revisable(site);
		await newFiles(site, paper);
		await send(site, 'author', paper);
		const again = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.equal(await site.count('reviewer1', 'files', 'round = 2'), 0);
		assert.equal(await site.count('reviewer1', 'revisions'), 0);
		await site.call('reviewer1', 'respond_to_invitation', again, true);
		assert.deepEqual(await site.run('reviewer1', 'select kind from public.files where round = 2'),
			[{kind: 'anonymised_manuscript'}]);
		assert.equal(await site.count('reviewer1', 'revisions'), 1);
		assert.equal(await site.count('reviewer2', 'files', 'round = 2'), 0);
		assert.equal(await site.count('reviewer1', 'submission_authors'), 0);
	}));

	test('each decision releases only its own round', withSite(async (site) => {
		const {paper} = await revisable(site);
		await newFiles(site, paper);
		await send(site, 'author', paper);
		const again = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', again, true);
		await site.call('reviewer1', 'submit_review', again, 'Second round view', '', 'accept');
		const feedback = () => site.run('author', 'select body from public.author_feedback($1)', [paper]);
		assert.equal((await feedback()).length, 3);
		const version = await versionOf(site, paper);
		await assert.rejects(site.call('editor', 'record_decision', paper, version, 'accept', 'Yes', [], []), /reload/);
		assert.deepEqual(await reviewsOf(site, paper), [again]);
		await site.call('editor', 'record_decision', paper, version, 'accept', 'Yes', [again], []);
		assert.deepEqual((await feedback()).map((f) => f.body), ['Yes', 'Second round view']);
	}));

	test('a colleague\u2019s new invitation blocks a decision made without it', withSite(async (site) => {
		const paper = await submitted(site);
		const version = await versionOf(site, paper);
		await site.call('manager', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await assert.rejects(site.call('editor', 'record_decision', paper, version, 'reject', 'No', [], []),
			/requests have changed/);
	}));

	test('authors see review begin only when someone agrees', withSite(async (site) => {
		const paper = await submitted(site);
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const status = async () => (await site.run('author', 'select status from public.submissions'))[0].status;
		assert.equal(await status(), 'submitted');
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		assert.equal(await status(), 'under_review');
	}));

	test('only an author can withdraw, and only before a final decision', withSite(async (site) => {
		const paper = await submitted(site);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		for (const who of ['editor', 'stranger', 'reviewer1']) {
			await denied(site.call(who, 'withdraw_submission', paper));
		}
		await site.call('author', 'withdraw_submission', paper);
		await denied(decide(site, 'editor', paper, 'accept', 'Yes'));
		assert.equal(await site.count('reviewer1', 'review_assignments', `status = 'closed'`), 1);
		await denied(site.call('author', 'withdraw_submission', paper));
	}));

	test('appointments traced back to a conflicted manager never open the paper', withSite(async (site) => {
		await site.call('manager', 'grant_role', JOURNAL, people.reviewer2, 'manager');
		await site.call('reviewer2', 'grant_role', JOURNAL, people.stranger, 'editor');
		await site.call('manager', 'revoke_role', JOURNAL, people.reviewer2, 'manager');
		const paper = await submitted(site);
		await site.db.query(`insert into public.conflicts values ($1, $2, 'author')`, [paper, people.manager]);
		for (const who of ['stranger', 'reviewer2']) assert.equal(await site.count(who, 'submissions'), 0, who);
		await denied(decide(site, 'stranger', paper, 'accept', 'Yes'));
		await denied(site.run('manager', 'select * from app.grant_history'));
	}));

	test('only a manager free to edit the paper lifts another\u2019s declaration', withSite(async (site) => {
		const paper = await submitted(site);
		await site.call('editor', 'declare_conflict', paper);
		for (const who of ['editor', 'otherEditor', 'author', 'emailEditor']) {
			await denied(site.call(who, 'lift_conflict', paper, people.editor));
		}
		await assert.rejects(site.call('manager', 'lift_conflict', paper, people.emailEditor), /no declared/);
		await site.call('manager', 'lift_conflict', paper, people.editor);
		assert.equal(await site.count('editor', 'submissions'), 1);
	}));
});

describe('publication, corrections and retraction', () => {
	const accepted = async (site) => {
		const done = await reviewed(site);
		await decide(site, 'editor', done.paper, 'accept', 'Yes');
		return done;
	};

	test('only an editor of an accepted paper prepares the published file', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await denied(site.call('editor', 'add_file', paper, 'published', 'pdf'));
		await decide(site, 'editor', paper, 'accept', 'Yes');
		for (const who of ['author', 'reviewer1', 'otherEditor', 'emailEditor']) {
			await denied(site.call(who, 'add_file', paper, 'published', 'pdf'));
		}
		await site.addFile('editor', paper, 'published');
		for (const who of ['reviewer1', 'stranger']) {
			assert.equal(await site.count(who, 'files', `kind = 'published'`), 0, who);
		}
	}, {model: 'single_anonymous'}));

	test('citation details are checked and the public record carries them', withSite(async (site) => {
		const {paper} = await accepted(site);
		await assert.rejects(publishPaper(site, 'editor', paper, {doi: 'not a doi'}), /check/);
		await site.call('editor', 'publish', paper, await versionOf(site, paper),
			JSON.stringify({volume: '2', issue: '1', doi: '10.5555/abc.1'}));
		const [a] = await site.run(null, 'select * from public.articles');
		assert.deepEqual([a.volume, a.issue, a.doi, a.licence], ['2', '1', '10.5555/abc.1', 'CC BY 4.0']);
		await denied(site.count(null, 'files'));
	}));

	test('only the paper\u2019s editors post notices, and retraction is final', withSite(async (site) => {
		const {paper} = await accepted(site);
		await denied(site.call('editor', 'post_notice', paper, 'correction', 'Too early'));
		await publishPaper(site, 'editor', paper);
		for (const who of ['author', 'otherEditor', 'emailEditor', 'reviewer1']) {
			await denied(site.call(who, 'post_notice', paper, 'retraction', 'x'));
		}
		await site.call('editor', 'post_notice', paper, 'correction', 'A table was wrong.');
		await site.call('editor', 'post_notice', paper, 'retraction', 'Data could not be verified.');
		await assert.rejects(site.call('editor', 'post_notice', paper, 'correction', 'y'), /retracted/);
		assert.equal(await site.count(null, 'article_notices'), 2);
		await denied(site.run('editor', 'delete from public.article_notices'));
	}));

	test('only a manager changes journal details', withSite(async (site) => {
		for (const who of ['editor', 'otherEditor', 'stranger']) {
			await denied(site.call(who, 'update_journal', JOURNAL, 'Mine', '', '', '{}'));
		}
		await assert.rejects(site.call('manager', 'update_journal', JOURNAL, 'J', '123', '', '{}'), /check/);
		await site.call('manager', 'update_journal', JOURNAL, 'New name', '1234-567X', 'Desk@Example.org', '{}');
	}));
});

describe('people, handling editors and messages', () => {
	test('only staff add reviewers and only managers appoint', withSite(async (site) => {
		for (const who of ['stranger', 'author', 'otherEditor']) {
			await denied(site.call(who, 'add_reviewer', JOURNAL, site.email('stranger'), 'S'));
			await denied(site.call(who, 'appoint', JOURNAL, site.email('stranger'), 'editor'));
			await denied(site.run(who, 'select * from public.journal_people($1)', [JOURNAL]));
		}
		await denied(site.call('editor', 'appoint', JOURNAL, site.email('stranger'), 'editor'));
		await site.db.query('delete from public.reviewer_pool where user_id = $1', [people.stranger]);
		await denied(site.call('editor', 'remove_reviewer', JOURNAL, people.reviewer1));
		await assert.rejects(site.call('manager', 'appoint', JOURNAL, 'nobody@example.org', 'editor'), /sign up/);
		await site.call('editor', 'add_reviewer', JOURNAL, ` ${site.email('stranger').toUpperCase()}`, 'S');
		await site.call('manager', 'appoint', JOURNAL, site.email('stranger'), 'editor');
		await site.call('manager', 'remove_reviewer', JOURNAL, people.stranger);
		await denied(site.run('manager', `select app.account('author@example.org')`));
	}));

	test('authors and reviewers cannot learn who handles a paper', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await assert.rejects(site.call('editor', 'assign_editor', paper, people.emailEditor), /conflict/);
		await assert.rejects(site.call('editor', 'assign_editor', paper, people.reviewer1), /staff/);
		for (const who of ['author', 'reviewer1', 'emailEditor']) {
			await denied(site.call(who, 'assign_editor', paper, people.manager));
		}
		await site.call('editor', 'assign_editor', paper, people.manager);
		for (const who of ['author', 'reviewer1', 'emailEditor', 'otherEditor']) {
			assert.equal(await site.count(who, 'handling'), 0, who);
		}
		assert.equal(await site.count('editor', 'handling'), 1);
	}));

	test('messages are queued and seen only by the paper\u2019s editors', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await site.call('editor', 'invite_reviewer', paper, people.stranger, tomorrow());
		assert.equal(await site.count('editor', 'messages', `kind = 'invitation'`), 1);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		assert.equal(await site.count('editor', 'messages', `kind = 'invitation'`), 0);
		assert.equal(await site.count('editor', 'messages', `kind = 'decision'`), 3);
		for (const who of ['author', 'reviewer1', 'editorAuthor', 'emailEditor', 'otherEditor']) {
			assert.equal(await site.count(who, 'messages'), 0, who);
		}
		const [m] = await site.run('editor', 'select id from public.messages limit 1');
		await denied(site.call('author', 'mark_sent', m.id));
		await site.call('editor', 'mark_sent', m.id);
		await denied(site.call('editor', 'mark_sent', m.id));
	}));

	test('late requests get one reminder a week', withSite(async (site) => {
		const paper = await submitted(site);
		const a = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.equal(await site.call('editor', 'queue_reminders', JOURNAL), 0);
		await site.db.query(`update public.review_assignments set due_date = current_date - 2 where id = $1`, [a]);
		assert.equal(await site.call('emailEditor', 'queue_reminders', JOURNAL), 0);
		assert.equal(await site.call('editor', 'queue_reminders', JOURNAL), 1);
		assert.equal(await site.call('editor', 'queue_reminders', JOURNAL), 0);
		await denied(site.call('author', 'queue_reminders', JOURNAL));
	}));
});

describe('details indexes ask for', () => {
	test('only authors describe their draft, and reviewers never read it', withSite(async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada');
		for (const who of ['stranger', 'editor']) {
			await denied(site.call(who, 'describe_submission', paper, '[]', 'x', 'y'));
		}
		const entry = (orcid) => JSON.stringify([{email: site.email('author'), affiliation: 'A University', orcid}]);
		await assert.rejects(site.call('author', 'describe_submission', paper, entry('12'), '', ''), /check/);
		await site.call('author', 'describe_submission', paper, entry('https://orcid.org/0000000218250097'),
			'None', 'The Example Trust');
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.call('author', 'submit_submission', paper);
		await denied(site.call('author', 'describe_submission', paper, '[]', 'changed', ''));
		const mine = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', mine, true);
		assert.equal(await site.count('reviewer1', 'statements'), 0);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await publishPaper(site, 'editor', paper);
		const [a] = await site.run(null, 'select * from public.articles');
		assert.equal(a.funding, 'The Example Trust');
		assert.equal(a.author_details[0].orcid, '0000-0002-1825-0097');
		assert.ok(a.received_on && a.accepted_on);
	}));
});

describe('found by the fourth review', () => {
	const draft = (site, ...coauthors) => site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada',
		JSON.stringify(coauthors.map(([name, email]) => ({name, email}))));
	const send = async (site, paper) => {
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.call('author', 'submit_submission', paper);
	};

	test('removing one co-author cannot lift another\u2019s conflict', withSite(async (site) => {
		const paper = await draft(site, ['Eve', site.email('editor')]);
		await site.db.query('update auth.users set email = $1 where id = $2', ['moved@example.org', people.editor]);
		await site.call('author', 'add_coauthor', paper, 'Temp', 'temp@example.org');
		await site.call('author', 'remove_coauthor', paper, 'temp@example.org');
		await send(site, paper);
		assert.equal(await site.count('editor', 'submissions'), 0);
		await denied(decide(site, 'editor', paper, 'accept', 'Yes'));
	}));

	test('a very long chain of appointments is still traced', withSite(async (site) => {
		let from = 'manager';
		const ids = [];
		for (let i = 0; i < 25; i++) {
			const key = `chain${i}`;
			people[key] = `00000000-0000-4000-8000-0000000009${String(i).padStart(2, '0')}`;
			await site.db.query('insert into auth.users (id, email) values ($1, $2)', [people[key], `${key}@example.org`]);
			await site.call(from, 'grant_role', JOURNAL, people[key], 'manager');
			ids.push(key);
			from = key;
		}
		const paper = await site.call('manager', 'create_submission', JOURNAL, 'Own', '', 'Boss');
		await site.addFile('manager', paper, 'manuscript');
		await site.addFile('manager', paper, 'anonymised_manuscript');
		await site.call('manager', 'submit_submission', paper);
		await denied(decide(site, from, paper, 'accept', 'Yes'));
		ids.forEach((key) => delete people[key]);
	}));

	test('stepping back honestly leaves earlier appointees able to act', withSite(async (site) => {
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor');
		const paper = await submitted(site);
		await site.call('manager', 'declare_conflict', paper);
		assert.equal(await site.count('stranger', 'submissions'), 1);
		await assert.rejects(site.call('manager', 'grant_role', JOURNAL, people.reviewer2, 'editor'), /another manager/);
	}));

	test('the alert shows when nobody can handle a paper', withSite(async (site) => {
		await site.db.query('delete from public.journal_roles where user_id = $1', [people.editor]);
		const paper = await submitted(site);
		await site.call('manager', 'declare_conflict', paper);
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'editor').catch(() => {});
		await site.db.query(`insert into public.journal_roles values ($1, $2, 'manager')`, [JOURNAL, people.reviewer2]);
		await site.db.query(`insert into public.conflicts values ($1, $2, 'declared')`, [paper, people.reviewer2]);
		const [row] = await site.run('manager', 'select * from public.withheld_submissions($1)', [JOURNAL]);
		assert.equal(row.staff_available, 0);
	}));

	test('a version 1 reviewer never sees version 2', withSite(async (site) => {
		const {paper} = await reviewed(site);
		const silent = await site.call('editor', 'invite_reviewer', paper, people.stranger, tomorrow());
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		await site.addFile('author', paper, 'manuscript', 'v2a');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2b');
		await site.call('author', 'submit_revision', paper, 'SECRET NEW TITLE', 'SECRET', 'Reply',
			'New interest', '', '[]');
		assert.deepEqual(await site.run('reviewer1', 'select round, title from public.rounds'),
			[{round: 1, title: 'A made-up trial'}]);
		assert.equal(await site.count('reviewer1', 'submissions'), 0);
		assert.equal(await site.count('stranger', 'rounds'), 0);
		assert.ok(silent);
	}));

	test('released comments do not change afterwards', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		const read = () => site.run('author', 'select body from public.author_feedback($1)', [paper]);
		const before = await read();
		await site.addFile('author', paper, 'manuscript', 'v2a');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2b');
		await site.call('author', 'submit_revision', paper, 'T2', '', 'Reply');
		const again = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'declare_conflict', paper);
		assert.deepEqual(await read(), before);
		await decide(site, 'editor', paper, 'reject', 'No.');
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		assert.deepEqual(await read(), before);
		assert.ok(again);
	}));

	test('ended requests and taken-back decisions leave no message to send', withSite(async (site) => {
		const paper = await submitted(site);
		const a = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('editor', 'cancel_assignment', a);
		assert.equal(await site.count('editor', 'messages'), 0);
		await decide(site, 'editor', paper, 'accept', 'Wrong letter');
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		assert.equal(await site.count('editor', 'messages'), 0);
	}));

	test('a replaced published file blocks a publish made without seeing it', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await site.addFile('editor', paper, 'published', 'one');
		const seen = await versionOf(site, paper);
		await site.addFile('manager', paper, 'published', 'two');
		await assert.rejects(site.call('editor', 'publish', paper, seen, '{}'), /reload/);
	}));

	test('someone appointed by the declarer cannot lift the declaration', withSite(async (site) => {
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'manager');
		const paper = await submitted(site);
		await site.call('manager', 'declare_conflict', paper);
		await assert.rejects(site.call('stranger', 'lift_conflict', paper, people.manager), /did not appoint/);
		assert.equal(await site.count('manager', 'submissions'), 0);
	}));

	test('a manager who is an author learns no recusal counts', withSite(async (site) => {
		const paper = await site.call('manager', 'create_submission', JOURNAL, 'Own', '', 'Boss');
		await site.addFile('manager', paper, 'manuscript');
		await site.addFile('manager', paper, 'anonymised_manuscript');
		await site.db.query(`insert into public.journal_roles values ($1, $2, 'editor')`, [JOURNAL, people.stranger]);
		await site.call('manager', 'submit_submission', paper);
		assert.deepEqual(await site.run('manager', 'select * from public.withheld_submissions($1)', [JOURNAL]), []);
	}));

	test('addresses and titles cannot smuggle extra text', withSite(async (site) => {
		for (const bad of ['a@example.org,b@example.org', 'a@example.org?cc=x', 'a<b>@example.org']) {
			await assert.rejects(draft(site, ['X', bad]), /check/, bad);
		}
		await assert.rejects(site.call('author', 'create_submission', JOURNAL, 'T\n\nSign in here', '', 'Ada'), /check/);
		await assert.rejects(site.call('manager', 'update_journal', JOURNAL, 'J', '', '', '{"fees":{"a":1}}'), /check/);
	}));

	test('an upload permitted earlier cannot land after the paper has moved on', withSite(async (site) => {
		const paper = await submitted(site);
		const path = await site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'pdf');
		await decide(site, 'editor', paper, 'reject', 'No');
		await denied(site.db.query('select app.record_upload($1, 3, $2)', [path, 'x']));
	}));
});

describe('security review of 2026-11-28: authors', () => {
	const many = (n) => JSON.stringify(Array.from({length: n},
		(_, i) => ({name: `Co ${i}`, email: `co${i}@example.net`})));
	const create = (site, coauthors) => site.call('author', 'create_submission', JOURNAL, 'Big study', '', 'Ada',
		many(coauthors));

	test('a manuscript lists at most 100 authors', withSite(async (site) => {
		await assert.rejects(create(site, 100), /at most 100 authors/);
		assert.equal(await site.count('author', 'submissions'), 0);
		const paper = await create(site, 99);
		const add = () => site.call('author', 'add_coauthor', paper, 'One more', 'more@example.net');
		await assert.rejects(add(), /at most 100 authors/);
		// A place freed by removing someone can be used again
		await site.call('author', 'remove_coauthor', paper, 'co0@example.net');
		await add();
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.call('author', 'submit_submission', paper);
		await site.call('author', 'withdraw_submission', paper);
	}));

	test('a longer list made before the limit cannot be sent in', withSite(async (site) => {
		const paper = await create(site, 99);
		await site.db.exec('alter table public.submission_authors disable trigger user');
		await site.db.query(`insert into public.submission_authors (submission_id, position, full_name, email)
			values ($1, 101, 'Old', 'old@example.net')`, [paper]);
		await site.db.exec('alter table public.submission_authors enable trigger user');
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await assert.rejects(site.call('author', 'submit_submission', paper), /at most 100 authors/);
		// Its authors can still bring it within the limit
		await site.call('author', 'remove_coauthor', paper, 'old@example.net');
		await site.call('author', 'submit_submission', paper);
	}));

	test('an imported article may have more', withSite(async (site) => {
		await site.call('manager', 'import_prepare', JOURNAL, 'big', null);
		const id = await site.call('manager', 'import_article', JOURNAL, 'big', JSON.stringify({
			title: 'A consortium', published: '2020-01-02',
			authors: Array.from({length: 150}, (_, i) => ({name: `A ${i}`}))}));
		const [a] = await site.run(null, 'select authors from public.articles where submission_id = $1', [id]);
		assert.equal(a.authors.length, 150);
	}));
});

describe('security review of 2026-11-28: conflicts', () => {
	const alsoManager = (site) => site.db.query(
		`insert into public.journal_roles values ($1, $2, 'manager')`, [JOURNAL, people.editorAuthor]);
	const details = (site, who, {name = 'Pilot Journal', issn = '', contact = '', about = {}} = {}) =>
		site.call(who, 'update_journal', JOURNAL, name, issn, contact, JSON.stringify(about));

	test('a conflicted manager cannot change what reaches the paper’s reviewers', withSite(async (site) => {
		await alsoManager(site);
		await details(site, 'manager', {contact: 'desk@example.org'});
		const paper = await submitted(site);
		const mine = {contact: 'desk@example.org'};
		for (const change of [{contact: 'editorauthor@example.org'}, {contact: ''},
			{...mine, name: 'Write to editorauthor'}]) {
			await assert.rejects(details(site, 'editorAuthor', change), /another manager/, JSON.stringify(change));
		}
		await assert.rejects(site.call('editorAuthor', 'save_template', JOURNAL, 'invitation', '',
			'Reply with your name.'), /another manager/);
		await assert.rejects(site.call('editorAuthor', 'save_template', JOURNAL, 'invitation', '', ''),
			/another manager/);
		await assert.rejects(site.call('editorAuthor', 'save_question', JOURNAL, null, 'Who are you?', 'text', 1,
			true, true), /another manager/);
		// What reviewers are never sent can still be changed
		await details(site, 'editorAuthor', {contact: ' Desk@Example.org ', issn: '1234-5678',
			about: {publisher: 'P'}});
		const question = await site.call('manager', 'save_question', JOURNAL, null, 'Sound?', 'yesno', 1, true, true);
		await assert.rejects(site.call('editorAuthor', 'save_question', JOURNAL, question, 'Sound?', 'yesno', 1,
			true, false), /another manager/);
		await site.call('manager', 'save_template', JOURNAL, 'invitation', '', 'Please help.');
		await details(site, 'manager', {contact: 'new@example.org', name: 'Renamed'});
		await decide(site, 'editor', paper, 'reject', 'No.');
		await site.call('editorAuthor', 'save_template', JOURNAL, 'invitation', '', 'Welcome.');
		await site.call('editorAuthor', 'save_question', JOURNAL, question, 'Sound?', 'yesno', 1, true, false);
		await details(site, 'editorAuthor', {contact: 'x@example.org'});
	}));

	test('a manager role traced to an author does not lift a conflict', withSite(async (site) => {
		await alsoManager(site);
		await site.call('editorAuthor', 'grant_role', JOURNAL, people.editor, 'manager');
		const paper = await site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada',
			JSON.stringify([{name: 'Eli', email: site.email('editorAuthor')}]));
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.call('author', 'submit_submission', paper);
		await site.call('emailEditor', 'declare_conflict', paper);
		// Still an editor of the paper by the older appointment
		assert.equal(await site.count('editor', 'submissions'), 1);
		await denied(site.call('editor', 'lift_conflict', paper, people.emailEditor));
		await site.call('manager', 'lift_conflict', paper, people.emailEditor);
	}));

	test('a reviewer made manager learns nothing about who is conflicted', withSite(async (site) => {
		const reviewing = await submitted(site);
		const asked = await site.call('editor', 'invite_reviewer', reviewing, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', asked, true);
		const other = await submitted(site);
		await site.call('manager', 'grant_role', JOURNAL, people.reviewer1, 'manager');
		const report = async (who) => (await site.run(who,
			'select submission_id from public.withheld_submissions($1)', [JOURNAL])).map((r) => r.submission_id).sort();
		assert.deepEqual(await report('reviewer1'), [other]);
		assert.deepEqual(await report('manager'), [reviewing, other].sort());
		await site.call('reviewer1', 'declare_conflict', reviewing);
		assert.deepEqual(await report('reviewer1'), [other]);
		// Even when nobody at all can handle it: appointing people would show who may
		await site.db.query('delete from public.journal_roles where user_id <> $1', [people.reviewer1]);
		assert.deepEqual(await report('reviewer1'), []);
	}));

	test('only people allowed to add someone learn about accounts', withSite(async (site) => {
		await site.db.query(`insert into auth.users (id, email)
			values (gen_random_uuid(), 'reviewer1@example.org')`);
		for (const who of ['stranger', 'author', 'otherEditor']) {
			for (const address of [site.email('reviewer1'), site.email('reviewer2'), 'nobody@example.org']) {
				await denied(site.call(who, 'appoint', JOURNAL, address, 'editor'));
				await denied(site.call(who, 'add_reviewer', JOURNAL, address, 'x'));
			}
		}
		await denied(site.call('editor', 'appoint', JOURNAL, site.email('reviewer1'), 'editor'));
		for (const [fn, last] of [['appoint', 'editor'], ['add_reviewer', 'x']]) {
			await assert.rejects(site.call('manager', fn, JOURNAL, site.email('reviewer1'), last), /more than one/);
		}
	}));
});

describe('security review of 2026-11-28: files arriving late', () => {
	const asService = (site, path) => site.db.transaction(async (tx) => {
		await tx.exec('set local role service_role');
		await tx.query(`select public.store_record_upload($1, 5, repeat('a', 64))`, [path]);
	});
	const draft = (site) => site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada');

	test('an editor’s file cannot land after a request for revisions', withSite(async (site) => {
		const {paper} = await reviewed(site);
		const path = await site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'pdf');
		await decide(site, 'manager', paper, 'revisions', 'Revise.');
		await denied(asService(site, path));
	}));

	test('an author’s revision cannot land after the request for it was taken back', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await decide(site, 'editor', paper, 'revisions', 'Revise.');
		const path = await site.call('author', 'add_file', paper, 'manuscript', 'pdf');
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		await denied(asService(site, path));
	}));

	const gone = {
		'lost the role': (site) => site.call('manager', 'revoke_role', JOURNAL, people.editor, 'editor'),
		'declared a conflict': (site, paper) => site.call('editor', 'declare_conflict', paper),
		'lost a confirmed address': (site) => site.db.query(
			'update auth.users set email_confirmed_at = null where id = $1', [people.editor]),
	};
	for (const [what, change] of Object.entries(gone)) {
		test(`nor from someone who has ${what} since asking for the place`, withSite(async (site) => {
			const paper = await submitted(site);
			const path = await site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'pdf');
			await change(site, paper);
			await denied(asService(site, path));
		}));
	}

	test('nor an imported file from someone no longer a manager', withSite(async (site) => {
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'manager');
		const path = await site.call('stranger', 'import_prepare', JOURNAL, 'a1', 'pdf');
		await site.call('manager', 'revoke_role', JOURNAL, people.stranger, 'manager');
		await denied(asService(site, path));
	}));

	test('files that are still wanted arrive as before', withSite(async (site) => {
		const paper = await submitted(site);
		await asService(site, await site.call('editor', 'add_file', paper, 'anonymised_manuscript', 'pdf'));
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await asService(site, await site.call('editor', 'add_file', paper, 'published', 'pdf'));
		await asService(site, await site.call('manager', 'import_prepare', JOURNAL, 'a2', 'pdf'));
		const other = await draft(site);
		await asService(site, await site.call('author', 'add_file', other, 'manuscript', 'pdf'));
	}));
});
