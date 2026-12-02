// Proves the tests have teeth: weaken one rule at a time; the suite must fail.
import {spawn} from 'node:child_process';

/** A function as it stands but for one piece of its text, which must be there */
const without = (signature, piece, instead = '') => `do $weaken$
	declare was text := pg_get_functiondef('${signature}'::regprocedure);
	begin
		if strpos(was, $a$${piece}$a$) = 0 then raise exception 'nothing to weaken'; end if;
		execute replace(was, $a$${piece}$a$, $b$${instead}$b$);
	end $weaken$`;

const mutations = {
	'conflicts ignored': `create or replace function app.user_conflicted(p_submission uuid, p_user uuid)
		returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select false'`,
	'conflicts not remembered': `drop trigger remember_author on public.submission_authors;
		drop trigger remember_account on auth.users`,
	'account changes not watched': 'drop trigger remember_account on auth.users',
	'role changes while conflicted': `create or replace function app.blocks_role_changes(p_journal uuid)
		returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select false'`,
	'reviewing staff keep editor access': `create or replace function app.eligible(p_submission uuid, p_user uuid)
		returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as
		'select exists (select 1 from public.submissions s join public.journal_roles r on r.journal_id = s.journal_id
		 and r.user_id = p_user where s.id = p_submission and s.status <> ''draft'') and app.verified(p_user)'`,
	'unconfirmed accounts trusted': `create or replace function app.verified(p_user uuid) returns boolean
		language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select p_user is not null'`,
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
		language sql stable security definer set search_path = pg_catalog, pg_temp as 'select auth.uid() is not null'`,
	'anyone can upload': `create or replace function app.may_upload(p_path text) returns boolean
		language sql stable security definer set search_path = pg_catalog, pg_temp as 'select true'`,
	'tainted roles honoured': `create or replace function app.role_tainted(p_submission uuid, p_user uuid, p_role text)
		returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select false'`,
	'reviewers see every round': `create policy weak on public.rounds for select to authenticated using (true)`,
	'reviewer list readable': 'grant select on public.reviewer_pool to authenticated',
	'authors can publish': `create or replace function app.can_edit(p_submission uuid) returns boolean
		language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select app.is_author(p_submission) or app.eligible(p_submission, auth.uid())'`,
	'unsent revisions visible': `create policy weak on public.files for select to authenticated
		using (app.can_edit(submission_id))`,
	'messages readable': 'create policy weak on public.messages for select to authenticated using (true)',
	'handling editor readable': 'create policy weak on public.handling for select to authenticated using (true)',
	'statements readable': 'create policy weak on public.statements for select to authenticated using (true)',
	'anyone imports': `create or replace function app.has_role(p_journal uuid, p_roles text[]) returns boolean
		language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select p_roles = array[''manager''] or exists (select 1 from public.journal_roles r where r.journal_id = p_journal
		and r.user_id = auth.uid() and r.role = any (p_roles))'`,
	'addresses optional everywhere': 'drop trigger require_email on public.submission_authors',
	'every stored file readable': 'create policy weak on storage.objects for select to anon, authenticated using (true)',
	'file store writable': `drop policy pj_no_insert on storage.objects;
		create policy weak on storage.objects for insert to authenticated with check (true)`,
	'anyone records uploads': 'grant execute on function public.store_record_upload(text, integer, text) to authenticated',
	'upload slot for anyone': `create or replace function public.upload_slot(p_path text) returns text
		language sql stable security definer set search_path = pg_catalog, pg_temp as 'select ''pdf''::text'`,
	'anyone takes mail': 'grant execute on function public.store_claim_mail(integer) to authenticated',
	'DOIs can be changed': without('app.article_doi()', `raise exception 'a DOI is never changed';`),
	'stated notice details can be changed': without('public.complete_notice(uuid,uuid,jsonb)',
		`raise exception 'what a published notice already states is not changed';`),
	'anyone assigns DOIs': without('public.assign_doi(uuid,uuid)',
		`if (app.has_role(s.journal_id, array['manager']) and app.can_edit(s.id)) is not true`, 'if false'),
	'deposit records forged': `grant execute on function
		app.deposit_started(uuid, uuid, text, text, jsonb, text) to authenticated`,
	'reference DOIs saved while switched off': without('public.confirm_reference_doi(uuid,text,text)',
		`raise exception 'looking up reference DOIs is switched off';`, 'null;'),
	'anyone releases preprints': without('public.release_preprint(uuid,integer,uuid,uuid,text[],text[],text)',
		`if app.can_edit(s.id) is not true then perform app.deny(); end if;`),
	'preprint screening not needed': without('public.release_preprint(uuid,integer,uuid,uuid,text[],text[],text)',
		`raise exception 'confirm every screening item before releasing';`, 'null;'),
	'preprint posted without every author’s agreement': without('public.request_preprint(uuid,jsonb)',
		`raise exception 'confirm that every author agrees to the preprint';`, 'null;'),
	'program statements without support': without('app.preprint_badges(jsonb,public.check_reports,text[])',
		`raise exception 'the kept report does not support the statement "%"', one;`, 'null;'),
	'refused preprints released anyway': `create or replace function app.preprint_open(p_submission uuid,
		p_round integer) returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select true'`,
	'review accepted without the undertaking': without('public.respond_to_invitation(uuid,boolean,text)',
		'perform app.record_undertaking(p_assignment, p_undertaking);', 'null;'),
	'any words taken as the undertaking': without('app.record_undertaking(uuid,text)',
		'if p_words is distinct from app.undertaking_wording() then', 'if false then'),
	'review sent without the undertaking': 'drop trigger require_undertaking on public.reviews',
	'an old undertaking counts': without('app.has_undertaken(uuid)', 'and u.agreed_at >= a.invited_at'),
	'undertakings readable': 'create policy weak on public.review_undertakings for select to authenticated using (true)',
	'only preprinted manuscripts ask': `create or replace function app.needs_undertaking(p_submission uuid)
		returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as
		'select app.review_model(p_submission) = ''double_anonymous'' and exists (select 1 from public.preprint_requests q
		where q.submission_id = p_submission and q.cancelled_at is null)'`,
	'the editor who declined answers the appeal': without('public.answer_preprint_appeal(uuid,boolean,text)',
		"if may = 'another' then", 'if false then'),
	'no record of an appeal answered alone': without('public.answer_preprint_appeal(uuid,boolean,text)',
		"when may = 'alone' then", 'when false then'),
	'preprint notices to conflicted editors': `create or replace function app.preprint_editors(p_submission uuid)
		returns setof uuid language sql stable security definer set search_path = pg_catalog, pg_temp
		as 'select r.user_id from public.submissions s join public.journal_roles r on r.journal_id = s.journal_id
		where s.id = p_submission'`,
	'stale preprint notices sent': `create or replace function app.preprint_mail_ok(p_submission uuid, p_user uuid,
		p_email text, p_decision uuid) returns boolean language sql stable security definer
		set search_path = pg_catalog, pg_temp as 'select true'`,
	'preprint mail to a reviewer': without('app.queue_preprint_authors(uuid,text,text,text,text)',
		'(r.reviewer_id = a.user_id or lower(trim(u.email)) = a.email)', 'false'),
	'unsent preprint notices kept': 'drop trigger drop_preprint_mail on public.submissions',
	'program statements on numbers': `create or replace function app.preprint_statements() returns jsonb
		language sql immutable set search_path = pg_catalog, pg_temp as $f$ select
		'{"numbers": {"group": "integrity", "by": "program", "check": "numbers.arithmetic"}}'::jsonb $f$`,
	'preprint requests readable': 'create policy weak on public.preprint_requests for select to authenticated using (true)',
	'authors see who refused a preprint': `create policy weak on public.preprint_decisions for select to authenticated
		using (app.is_author(submission_id))`,
	'withdrawn preprint files stay public': without('public.withdraw_preprint(uuid,text)',
		'file_path = null, file_extension = null, file_sha256 = null,'),
	'anyone switches mail on': `create or replace function public.set_automatic_mail(p_journal uuid, p_on boolean)
		returns void language sql security definer set search_path = pg_catalog, pg_temp
		as 'update public.journals set mail_since = case when p_on then clock_timestamp() end where id = p_journal'`,
	'old mail sent too': `create function app.backdate() returns trigger language plpgsql security definer
		set search_path = pg_catalog, pg_temp as $f$ begin
		if new.mail_since is not null then new.mail_since := '2000-01-01'; end if; return new; end $f$;
		revoke execute on function app.backdate() from public;
		create trigger backdate before update on public.journals for each row execute function app.backdate()`,
	'decisions not held': 'drop trigger hold_decision on public.messages',
	'notices to anyone': `create or replace function app.handles(p_submission uuid, p_email text) returns boolean
		language sql stable security definer set search_path = pg_catalog, pg_temp as 'select true'`,
	'anyone arranges sections': `create or replace function public.save_section(p_journal uuid, p_section uuid,
		p_name text, p_policy text, p_position integer, p_open boolean) returns uuid language sql security definer
		set search_path = pg_catalog, pg_temp as 'insert into public.sections (journal_id, name) values (p_journal, p_name) returning id'`,
	'anyone classifies': `create or replace function public.classify(p_submission uuid, p_section uuid, p_keywords text[])
		returns void language sql security definer set search_path = pg_catalog, pg_temp
		as 'update public.submissions set section_id = p_section, keywords = p_keywords where id = p_submission'`,
	'sections optional': 'drop trigger require_section on public.submissions',
	'anyone reads messages': `create policy weak on public.discussion for select to authenticated using (true);
		grant select on public.discussion to authenticated`,
	'anyone writes messages': `create or replace function public.post_message(p_submission uuid, p_body text) returns void
		language sql security definer set search_path = pg_catalog, pg_temp
		as 'insert into public.discussion (submission_id, from_side, sender, body) values (p_submission, ''authors'', auth.uid(), p_body)'`,
	'questions optional': `create or replace function public.save_question(p_journal uuid, p_question uuid, p_prompt text,
		p_kind text, p_position integer, p_required boolean, p_active boolean) returns uuid language sql security definer
		set search_path = pg_catalog, pg_temp as 'insert into public.review_questions (journal_id, prompt, kind) values (p_journal, p_prompt, p_kind) returning id'`,
	'standard wording only': 'drop trigger apply_template on public.messages',
	'no automatic reminders': `create or replace function app.queue_due_reminders() returns void language sql security definer
		set search_path = pg_catalog, pg_temp as 'select'`,
	'new function left open': `create function public.leak() returns setof public.reviews
		language sql security definer as 'select * from public.reviews'`,
	'stale staff mail sent': `create or replace function app.staff_mail_ok(p_submission uuid, p_user uuid, p_email text)
		returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as 'select true'`,
	'stale staff mail listed': `create policy weak on public.messages for select to authenticated
		using (app.can_edit(submission_id))`,
	'ended requests still sent': without('app.on_invitation()', 'm.to_user = u.id or '),
	'authors without limit': 'drop trigger limit_authors on public.submission_authors',
	'long drafts sent': 'drop trigger check_author_count on public.submissions',
	'titles to any address': `create or replace function app.title_for(p_title text, p_email text) returns text
		language sql stable security definer set search_path = pg_catalog, pg_temp as 'select p_title'`,
	'classified after the decision': without('public.classify(uuid,uuid,text[])',
		"('submitted', 'under_review')", "('submitted', 'under_review', 'accepted')"),
	'classification unversioned': without('public.classify(uuid,uuid,text[])',
		'set version = version + 1', 'set version = version'),
	'revision cannot reclassify': without(
		'public.submit_revision(uuid,text,text,text,text,text,jsonb,uuid,text[])',
		'if p_section is not null or p_keywords is not null then', 'if false then'),
	'conflicted manager renames': without('public.update_journal(uuid,text,text,text,jsonb)',
		'and app.blocks_role_changes(p_journal) then', 'and false then'),
	'conflicted manager words mail': without('public.save_template(uuid,text,text,text)',
		'if app.blocks_role_changes(p_journal) then', 'if false then'),
	'conflicted manager asks questions': without('public.save_question(uuid,uuid,text,text,integer,boolean,boolean)',
		'if app.blocks_role_changes(p_journal) then', 'if false then'),
	'tainted manager lifts': without('public.lift_conflict(uuid,uuid)',
		"and not app.role_tainted(s.id, auth.uid(), 'manager')"),
	'reviewing manager counts': without('public.withheld_submissions(uuid)',
		'a.reviewer_id = auth.uid()', 'false'),
	'accounts looked up first': without('public.appoint(uuid,text,text)',
		'declare who uuid;', 'declare who uuid := app.account(p_email);'),
	'late files recorded': without('app.record_paper_upload(text,integer,text)',
		'and app.may_fill(f.id, u.registered_by)'),
	'late imports recorded': without('app.record_file_upload(text,integer,text)',
		'r.user_id = i.registered_by', 'true'),
	'questions read by anyone': 'create policy weak on public.review_questions for select to authenticated using (true)',
	'unpublished issues read': 'create policy weak on public.issues for select to anon, authenticated using (true)',
	'drafts hold sections': without('public.delete_section(uuid)', "and s.status <> 'draft') then", ') then'),
	'statements not asked': 'drop trigger require_statements on public.submissions',
	'names not asked': 'drop trigger require_whole_names on public.submissions',
	'statements read by anyone': 'create policy weak on public.declarations for select to authenticated using (true)',
	'reviewers read statements': `create policy weak on public.declarations for select to authenticated
		using (app.reviewer_round(submission_id) >= round)`,
	'unsent statements read': `create policy weak on public.declarations for select to authenticated
		using (app.can_edit(submission_id))`,
	'statements not published': 'drop trigger statements_on_article on public.articles',
	'address printed unasked': without('app.attach_statements()', "when d -> 'publish_email' = 'true'::jsonb",
		'when true'),
	'reviewers read notes': `create policy weak on public.editor_notes for select to authenticated
		using (app.reviewer_round(submission_id) >= round)`,
	'unsent notes read': `create policy weak on public.editor_notes for select to authenticated
		using (app.can_edit(submission_id))`,
	'expertise read by anyone': 'create policy weak on public.reviewer_expertise for select to authenticated using (true)',
	'conflicted staff set expertise': without('public.set_expertise(uuid,uuid,text[])',
		'if app.blocks_role_changes(p_journal) then', 'if false then'),
	'numbers not given': 'drop trigger zz_number_manuscript on public.submissions',
	'conflicted manager words letters': without('public.save_decision_template(uuid,text,text)',
		'if app.blocks_role_changes(p_journal) then', 'if false then'),
	'authors read the desk check': `create policy weak on public.screenings for select to authenticated
		using (app.is_author(submission_id))`,
	'unchecked copy accepted': without('public.record_screening(uuid,text,text,text,text,text)',
		"p_anonymised = 'not_applicable' and", 'false and'),
	'languages read by anyone signed in': `create policy weak on public.manuscript_languages for select to authenticated
		using (true)`,
	'unsent languages read': `create policy weak on public.manuscript_languages for select to authenticated
		using (app.can_edit(submission_id))`,
	'languages not carried to a revision': 'drop trigger carry_languages on public.submissions',
	'languages not published': 'drop trigger languages_on_article on public.articles',
	'published languages corrected': without('public.correct_languages(uuid,integer,text,jsonb)',
		'and not app.is_published(s.id)'),
	'proofs read by anyone': 'create policy weak on public.proofs for select to authenticated using (true)',
	'authors read figures unproofed': `create policy weak on public.full_text_figures for select to authenticated
		using (app.is_author(submission_id))`,
	'any author answers a proof': without('public.answer_proof(uuid,boolean,text)', 'and p.answerer = auth.uid()'),
	'changed article approved': without('public.answer_proof(uuid,boolean,text)',
		`raise exception 'the article has changed since this proof was sent; wait for the editor to send a new one';`,
		'null;'),
	'published without a reason': without('public.publish(uuid,integer,jsonb)', 'if app.blank(reason) then',
		'if false then'),
	'any approval counts': without('public.publish(uuid,integer,jsonb)',
		'and p.fingerprint = app.proof_fingerprint(a)'),
	'proofs survive a decision taken back': 'drop trigger close_proofs on public.submissions',
	'competing interests not asked': 'drop trigger x_require_interests on public.submissions',
	'copyright holder replaced': without('public.record_copyright(uuid,text)',
		`raise exception 'this article already records who holds copyright; that is not changed';`, 'null;'),
	'correction without a reason': without('public.correct_published(uuid,text,jsonb)', 'if app.blank(reason) then', 'if false then'),
	'correction of a title': without('public.correct_published(uuid,text,jsonb)', "'copyright_holder', 'funding',", "'copyright_holder', 'title', 'funding',"),
	'correction adds a picture': without('public.correct_published(uuid,text,jsonb)', 'if not a.figure_places ? fig then', 'if false then'),
	'unpublished covers read': 'create policy weak on public.issue_covers for select to anon, authenticated using (true)',
	'draft announcements read': 'create policy weak on public.announcements for select to anon, authenticated using (true)',
	'anyone fills a cover': `create or replace function app.may_fill_cover(p_path text, p_user uuid) returns boolean
		language sql stable security definer set search_path = pg_catalog, pg_temp as 'select true'`,
	'anyone announces': without('public.save_announcement(uuid,uuid,text,text,text,date,text,boolean)',
		"if app.has_role(p_journal, array['manager', 'editor']) is not true then", 'if false then'),
	'anyone collects articles': without('public.set_collection(uuid[],text)',
		'if (app.can_edit(s.id) and app.is_published(s.id)) is not true then', 'if false then'),
	'program steps open to people': without('app.system_only()', 'then perform app.deny();', 'then null;'),
	'a program decision may reject': 'alter table public.decisions drop constraint decisions_never_rejects',
	'anyone switches automation': without('public.save_automation(uuid,jsonb)',
		"if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;"),
	'editors’ report read by anyone': without('public.screening_report(uuid,integer)',
		'if (app.can_edit(p_submission) and p_round <= app.current_round(p_submission)) is not true then', 'if false then'),
	'hidden titles told': without('public.screening_report(uuid,integer)',
		'where s.id = o.value::uuid and app.can_edit(s.id)', 'where s.id = o.value::uuid'),
	'authors read held reports': `create policy weak on public.author_reports for select to authenticated
		using (app.is_author(submission_id))`,
	'returns without end': without(
		'app.system_screening_result(uuid,integer,integer,boolean,text,jsonb,jsonb,jsonb)', 'and returned < 3'),
	'declared conflicts invited': without('app.candidates(uuid)', 'and not app.user_conflicted(s.id, r.user_id)'),
	'swaps invited': without('app.candidates(uuid)', 'join reviewed r on r.id = t.submission_id',
		'join reviewed r on false'),
	'co-authors invited': without('app.candidates(uuid)', 'join shared c on c.submission_id = t.submission_id',
		'join shared c on false'),
	'opposed reviewers invited': without('app.candidates(uuid)', 'where z.submission_id = p_submission',
		'where false'),
	'no promise needed': without('app.require_automation()', "if a.auto_invite and old.status = 'draft' and",
		'if false and'),
	'names in the copy ignored': without('app.system_invite(uuid)', 'if not c.ok then', 'if false then'),
	'a pause ignored': 'drop trigger respect_standing on public.review_assignments',
	'hidden requests counted': without('public.reviewer_commitments(uuid)', 'and app.can_edit(s.id)'),
};

// Pass names as arguments to run only those
const only = process.argv.slice(2);
const FILES = ['tests/editorial.test.mjs', 'tests/access.test.mjs', 'tests/sweep.test.mjs', 'tests/import.test.mjs',
	'tests/hosted.test.mjs', 'tests/mail.test.mjs', 'tests/features.test.mjs', 'tests/crossref.test.mjs',
	'tests/languages.test.mjs', 'tests/production.test.mjs', 'tests/presence.test.mjs', 'tests/merged.test.mjs',
	'tests/preprints.test.mjs', 'tests/automation.test.mjs', 'tests/corrections.test.mjs'];

/** Runs one test file and stops as soon as the answer is known */
const run = (file, sql) => new Promise((resolve) => {
	const child = spawn(process.execPath, ['--test-reporter=tap', file], {
		env: {...process.env, MUTATION_SQL: sql}, stdio: ['ignore', 'pipe', 'ignore']});
	let output = '';
	const timer = setTimeout(() => child.kill(), 900000);
	child.stdout.on('data', (chunk) => {
		output += chunk;
		// A mutation that breaks setup proves nothing: some test must also pass
		if (/^\s*not ok /m.test(output) && /^\s*ok /m.test(output)) child.kill();
	});
	child.on('close', () => {
		clearTimeout(timer);
		resolve(output);
	});
});

let survived = 0;
for (const [name, sql] of Object.entries(mutations).filter(([n]) => !only.length || only.includes(n))) {
	let all = '';
	let noticed = null;
	for (const file of FILES) {
		all += await run(file, sql);
		noticed = /^\s*not ok \d+ - (.*)$/m.exec(all)?.[1] ?? null;
		if (noticed && /^\s*ok /m.test(all)) break;
	}
	const caught = Boolean(noticed) && /^\s*ok /m.test(all) && !/syntax error|nothing to weaken/i.test(all);
	if (!caught) survived++;
	console.log(`${caught ? 'caught  ' : 'SURVIVED'} ${name}${caught ? ` (by: ${noticed})` : ''}`);
}
console.log(`${survived} survived`);
process.exit(survived ? 1 : 0);
