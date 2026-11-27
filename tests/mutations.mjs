// Proves the tests have teeth: weaken one rule at a time; the suite must fail.
import {spawnSync} from 'node:child_process';

const mutations = {
	'conflicts ignored': `create or replace function app.is_conflicted(p_submission uuid) returns boolean
		language sql stable security definer set search_path = '' as 'select false'`,
	'e-mail conflicts ignored': `create or replace function app.is_conflicted(p_submission uuid) returns boolean
		language sql stable security definer set search_path = '' as
		'select app.is_author(p_submission) or exists (select 1 from public.declared_conflicts c
		 where c.submission_id = p_submission and c.user_id = auth.uid())'`,
	'anyone reads authors': 'create policy weak on public.submission_authors for select to authenticated using (true)',
	'reviewers get every file': `create policy weak on public.files for select to authenticated
		using (app.is_reviewer(submission_id, array['invited','accepted','submitted']))`,
	'authors read reviews': `create policy weak on public.reviews for select to authenticated
		using (app.is_author(app.submission_of(assignment_id)))`,
	'assignments unprotected': 'alter table public.review_assignments disable row level security',
	'log readable by conflicted managers': `create policy weak on public.audit_log for select to authenticated
		using (app.has_role(journal_id, array['manager']))`,
	'log editable': 'grant update, delete on public.audit_log to authenticated',
	'drafts visible to editors': `create policy weak on public.submissions for select to authenticated
		using (app.has_role(journal_id, array['manager','editor']))`,
	'anyone manages roles': `create or replace function app.has_role(p_journal uuid, p_roles text[]) returns boolean
		language sql stable security definer set search_path = '' as 'select auth.uid() is not null'`,
	'new function left open': `create function public.leak() returns setof public.reviews
		language sql security definer as 'select * from public.reviews'`,
};

// Pass names as arguments to run only those
const only = process.argv.slice(2);
let survived = 0;
for (const [name, sql] of Object.entries(mutations).filter(([n]) => !only.length || only.includes(n))) {
	const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/access.test.mjs', 'tests/sweep.test.mjs'], {
		env: {...process.env, MUTATION_SQL: sql},
		encoding: 'utf8',
		timeout: 600000,
	});
	const failures = Number(/^# fail (\d+)/m.exec(run.stdout)?.[1] ?? 0);
	// A mutation that breaks setup proves nothing, so count real test failures
	const passes = Number(/^# pass (\d+)/m.exec(run.stdout)?.[1] ?? 0);
	const caught = run.status !== 0 && failures > 0 && passes > 0 && !/syntax error/i.test(run.stdout);
	if (!caught) survived++;
	console.log(`${caught ? 'caught  ' : 'SURVIVED'} ${name} (${failures} failing, ${passes} passing)`);
}
process.exit(survived ? 1 : 0);
