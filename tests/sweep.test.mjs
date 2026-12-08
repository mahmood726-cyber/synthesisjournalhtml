// Rules that must hold for every table and function, including future ones.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite} from './harness.mjs';

let site;
before(async () => (site = await freshSite()));
after(() => site.close());

const rows = async (sql) => (await site.db.query(sql)).rows;

test('every table has row-level security on', async () => {
	assert.deepEqual(await rows(`
		select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
		where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`), []);
});

test('app users hold no right to change any table', async () => {
	assert.deepEqual(await rows(`
		select r.rolname, c.relname, p.privilege
		from pg_class c
		join pg_namespace n on n.oid = c.relnamespace and n.nspname in ('public', 'app')
		cross join (values ('anon'), ('authenticated')) r(rolname)
		cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(privilege)
		where c.relkind in ('r', 'v', 'm') and has_table_privilege(r.rolname, c.oid, p.privilege)`), []);
});

test('visitors can read only journals and published articles', async () => {
	assert.deepEqual(await rows(`
		select c.relname from pg_class c
		join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
		where c.relkind in ('r', 'v', 'm') and has_table_privilege('anon', c.oid, 'SELECT')
		order by 1`),
		[{relname: 'announcements'}, {relname: 'article_collections'}, {relname: 'article_notices'},
			{relname: 'articles'}, {relname: 'issue_covers'}, {relname: 'issues'}, {relname: 'journals'},
			{relname: 'preprint_versions'}, {relname: 'preprints'}, {relname: 'sections'}]);
});

test('visitors can run no function', async () => {
	assert.deepEqual(await rows(`
		select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
		where n.nspname in ('public', 'app') and has_function_privilege('anon', p.oid, 'EXECUTE')`), []);
});

test('every function searches temporary objects last', async () => {
	assert.deepEqual(await rows(`
		select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
		where n.nspname in ('public', 'app')
		  and p.proconfig is distinct from array['search_path=pg_catalog, pg_temp']`), []);
});

// A view runs with its owner's rights unless told otherwise; add checks first.
test('there are no views to slip past row-level security', async () => {
	assert.deepEqual(await rows(`
		select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
		where n.nspname in ('public', 'app') and c.relkind in ('v', 'm', 'f')`), []);
});

test('signed-in users can run exactly the listed functions', async () => {
	const names = (await rows(`
		select n.nspname || '.' || p.proname as name from pg_proc p
		join pg_namespace n on n.oid = p.pronamespace
		where n.nspname in ('public', 'app') and has_function_privilege('authenticated', p.oid, 'EXECUTE')
		order by 1`)).map((r) => r.name);
	assert.deepEqual(names, [
		'app.can_edit',
		'app.current_round',
		'app.email',
		'app.every_editor_kind',
		'app.has_request',
		'app.has_role',
		'app.in_proof',
		'app.is_author',
		'app.is_conflicted',
		'app.is_published',
		'app.is_reviewer',
		'app.may_see_round',
		'app.may_upload',
		'app.owns_assignment',
		'app.report_hidden',
		'app.review_model',
		'app.reviewer_round',
		'app.sees_preprint_mail',
		'app.sees_staff_mail',
		'app.submission_of',
		'app.verified',
		'public.add_appendix',
		'public.add_coauthor',
		'public.add_file',
		'public.add_imported_text',
		'public.add_issue_cover',
		'public.add_reviewer',
		'public.agree_undertaking',
		'public.answer_nomination',
		'public.answer_preprint_appeal',
		'public.answer_proof',
		'public.appeal_preprint',
		'public.apply_preset',
		'public.appoint',
		'public.approve_reviewer',
		'public.article_preview',
		'public.assign_doi',
		'public.assign_editor',
		'public.assign_preprint_doi',
		'public.at_risk',
		'public.author_feedback',
		'public.author_names',
		'public.cancel_assignment',
		'public.cancel_preprint_request',
		'public.change_due_date',
		'public.classify',
		'public.complete_notice',
		'public.confirm_anonymised',
		'public.confirm_reference_doi',
		'public.correct_languages',
		'public.correct_published',
		'public.create_submission',
		'public.declare_conflict',
		'public.declare_statements',
		'public.decline_preprint',
		'public.delete_announcement',
		'public.delete_section',
		'public.describe_issue_cover',
		'public.describe_submission',
		'public.discussion',
		'public.dispute_screening',
		'public.finish_imported_text',
		'public.grant_role',
		'public.import_article',
		'public.import_author_names',
		'public.import_languages',
		'public.import_prepare',
		'public.imported_articles',
		'public.invite_reviewer',
		'public.journal_people',
		'public.lift_conflict',
		'public.mark_sent',
		'public.my_expertise',
		'public.my_nomination',
		'public.my_reviewing',
		'public.overrule_screening',
		'public.pipeline_missing',
		'public.pledge_review',
		'public.post_message',
		'public.post_notice',
		'public.preprint_appeal_answerer',
		'public.preprint_history',
		'public.proof_status',
		'public.publish',
		'public.publish_ready',
		'public.queue_reminders',
		'public.ready_details',
		'public.record_checks',
		'public.record_copyright',
		'public.record_decision',
		'public.record_screening',
		'public.release_appendix',
		'public.release_preprint',
		'public.remind_proof',
		'public.remove_appendix',
		'public.remove_coauthor',
		'public.remove_issue_cover',
		'public.remove_reviewer',
		'public.reopen_decision',
		'public.request_preprint',
		'public.respond_to_invitation',
		'public.retry_message',
		'public.review_undertaking',
		'public.reviewer_choices',
		'public.reviewer_commitments',
		'public.revoke_role',
		'public.save_abstract',
		'public.save_announcement',
		'public.save_assessment',
		'public.save_automation',
		'public.save_decision_template',
		'public.save_doi_settings',
		'public.save_editor_notes',
		'public.save_full_text',
		'public.save_funders',
		'public.save_issue',
		'public.save_languages',
		'public.save_nominations',
		'public.save_question',
		'public.save_section',
		'public.save_template',
		'public.save_title',
		'public.screening_report',
		'public.screening_service',
		'public.send_proof',
		'public.set_abstract_rules',
		'public.set_automatic_mail',
		'public.set_collection',
		'public.set_expertise',
		'public.set_issns',
		'public.set_preprints',
		'public.set_preprints_automatic',
		'public.set_reviewer_standing',
		'public.set_section_checklist',
		'public.submit_review',
		'public.submit_revision',
		'public.submit_submission',
		'public.update_journal',
		'public.update_submission',
		'public.upload_slot',
		'public.withdraw_preprint',
		'public.withdraw_submission',
		'public.withheld_submissions',
	]);
});
