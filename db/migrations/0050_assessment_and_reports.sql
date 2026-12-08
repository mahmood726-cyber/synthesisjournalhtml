-- The editor-in-chief's assessment, and the reports going back to authors.
--
-- The standing reviewer is never a reviewer in the record: they stay an editor,
-- and no rule about conflicts or anonymity is loosened for them. Their
-- assessment is kept apart, other reports stay hidden from them until it is
-- saved, and authors read it under its own name.

create function app.chief(p_journal uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select s.user_id from public.standing_reviewers s
  join public.automation a on a.journal_id = s.journal_id and a.active
  where s.journal_id = p_journal
$$;

-- Whether the editor-in-chief may take part in this manuscript at all
create function app.chief_free(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select app.eligible(s.id, app.chief(s.journal_id))
      and not app.user_conflicted(s.id, app.chief(s.journal_id))
    from public.submissions s where s.id = p_submission), false)
$$;

create table public.assessments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  editor_id uuid not null references auth.users (id),
  -- Written by the editor-in-chief, or by another editor standing in
  as_chief boolean not null,
  recommendation text not null
    check (recommendation in ('accept', 'minor_revisions', 'major_revisions', 'reject')),
  comments_to_author text not null check (length(comments_to_author) <= 50000
    and comments_to_author ~ '[[:alnum:]]'),
  -- An editor sees the authors' names: kept so that nobody can say otherwise
  knew_authors boolean not null default true,
  saved_at timestamptz not null default clock_timestamp(),
  unique (submission_id, round)
);
revoke all on public.assessments from public, anon, authenticated;
alter table public.assessments enable row level security;
grant select on public.assessments to authenticated;
create policy read_assessments on public.assessments for select to authenticated
  using (app.can_edit(submission_id));

alter table public.decisions add column decider_assessed boolean not null default false;
create function app.mark_decider() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  new.decider_assessed := exists (select 1 from public.assessments x
    where x.submission_id = new.submission_id and x.editor_id = new.decided_by);
  return new;
end $$;
create trigger mark_decider before insert on public.decisions
  for each row execute function app.mark_decider();

-- Whether this version still waits for an assessment: none for it, and no
-- earlier one that was content
create function app.assessment_wanted(p_submission uuid, p_round integer) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select not exists (select 1 from public.assessments x where x.submission_id = p_submission
    and (x.round >= p_round or x.recommendation = 'accept'))
$$;

-- Whether the person asking is the editor-in-chief who has yet to assess the
-- version a report is on: until then the report is not shown to them
create function app.report_hidden(p_assignment uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.review_assignments r
    join public.submissions s on s.id = r.submission_id
    where r.id = p_assignment and r.reviewer_id is distinct from auth.uid()
      and app.chief(s.journal_id) = auth.uid()
      and app.chief_free(s.id)
      and app.assessment_wanted(s.id, r.round)
      and s.status in ('submitted', 'under_review', 'revisions_requested')
      and not exists (select 1 from public.decisions d where d.submission_id = s.id
        and d.round >= r.round and d.decided_by is not null and d.withdrawn_at is null))
$$;
revoke execute on function app.report_hidden(uuid) from public, anon, authenticated;
grant execute on function app.report_hidden(uuid) to authenticated;
create policy hidden_until_assessed on public.reviews as restrictive for select to authenticated
  using (not app.report_hidden(assignment_id));

create function public.save_assessment(
  p_submission uuid, p_round integer, p_recommendation text, p_comments text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  chief uuid := app.chief(s.journal_id);
begin
  if (app.can_edit(s.id) and chief is not null and (auth.uid() = chief or not app.chief_free(s.id))
      and s.status in ('submitted', 'under_review', 'accepted')) is not true
  then perform app.deny(); end if;
  if app.is_published(s.id) then raise exception 'this article is already published'; end if;
  if p_round is distinct from s.round then
    raise exception 'a newer version has arrived; reload first' using errcode = '40001';
  end if;
  if exists (select 1 from public.screening_states st where st.submission_id = s.id
      and st.round = s.round and st.state <> 'passed') then
    raise exception 'this version has not passed the automated checks';
  end if;
  if exists (select 1 from public.assessments x where x.submission_id = s.id and x.round = s.round) then
    raise exception 'the assessment of this version is already saved, and is not changed';
  end if;
  insert into public.assessments (submission_id, round, editor_id, as_chief, recommendation, comments_to_author)
    values (s.id, s.round, auth.uid(), auth.uid() = chief, p_recommendation, p_comments);
  perform app.log(s.journal_id, s.id, case when auth.uid() = chief then 'editor-in-chief''s' else 'editor''s' end
    || ' assessment saved, by someone who knows the authors'' names');
  perform app.after_reports(s.id);
end $$;

-- --- What the reports add up to ------------------------------------------------------------

-- How many reviewers who were content with an earlier version need not look again
create function app.signed_off(p_submission uuid, p_round integer) returns setof uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select x.reviewer_id from (
    select distinct on (r.reviewer_id) r.reviewer_id, v.recommendation, r.round
    from public.review_assignments r join public.reviews v on v.assignment_id = r.id
    where r.submission_id = p_submission and r.round < p_round
    order by r.reviewer_id, r.round desc) x
  where x.recommendation = 'accept' and not app.user_conflicted(p_submission, x.reviewer_id)
    and not exists (select 1 from public.review_assignments n where n.submission_id = p_submission
      and n.round = p_round and n.reviewer_id = x.reviewer_id)
$$;

-- Reviewers who asked for changes and have not been asked about this version
create function app.owed_a_second_look(p_submission uuid, p_round integer) returns setof uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select x.reviewer_id from (
    select distinct on (r.reviewer_id) r.reviewer_id, v.recommendation
    from public.review_assignments r join public.reviews v on v.assignment_id = r.id
    where r.submission_id = p_submission and r.round < p_round
    order by r.reviewer_id, r.round desc) x
  join public.submissions s on s.id = p_submission
  where x.recommendation <> 'accept' and not app.user_conflicted(p_submission, x.reviewer_id)
    and app.verified(x.reviewer_id) and app.standing(s.journal_id, x.reviewer_id) = 'active'
    and not exists (select 1 from public.review_assignments n where n.submission_id = p_submission
      and n.round = p_round and n.reviewer_id = x.reviewer_id)
$$;

-- "waiting", "ready", "revisions", or "held" with why. Nothing here accepts or
-- rejects anything.
create function app.reports_state(p_submission uuid, out state text, out reason text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.automation;
  mine public.assessments;
  found_ text[];
begin
  state := 'waiting';
  select * into s from public.submissions x where x.id = p_submission;
  select * into a from public.automation x where x.journal_id = s.journal_id and x.active;
  if not found then return; end if;
  if exists (select 1 from public.review_assignments r where r.submission_id = s.id
       and r.round = s.round and r.status in ('invited', 'accepted'))
     or (select count(*) from public.review_assignments r where r.submission_id = s.id
       and r.round = s.round and r.status = 'submitted'
       and not app.user_conflicted(s.id, r.reviewer_id))
       + (select count(*) from app.signed_off(s.id, s.round)) < a.reviewers
     or exists (select 1 from app.owed_a_second_look(s.id, s.round)) then
    return;
  end if;
  if app.chief(s.journal_id) is not null and app.assessment_wanted(s.id, s.round) then
    if not app.chief_free(s.id) then
      state := 'held';
      reason := 'The editor-in-chief cannot take part in this manuscript: another editor must assess it.';
    end if;
    return;
  end if;
  if exists (select 1 from public.reviews v join public.review_assignments r on r.id = v.assignment_id
      where r.submission_id = s.id and r.round = s.round and v.comments_to_editor ~ '[^[:space:]]') then
    state := 'held';
    reason := 'A reviewer wrote to the editor.';
    return;
  end if;
  if exists (select 1 from public.reviews v join public.review_assignments r on r.id = v.assignment_id
      where r.submission_id = s.id and r.round = s.round and v.comments_to_author !~ '[[:alnum:]]') then
    state := 'held';
    reason := 'A report is empty.';
    return;
  end if;
  select * into mine from public.assessments x where x.submission_id = s.id
    order by x.round desc limit 1;
  select array_agg(x.recommendation) into found_ from (
    select v.recommendation from public.reviews v
      join public.review_assignments r on r.id = v.assignment_id
      where r.submission_id = s.id and r.round = s.round and not app.user_conflicted(s.id, r.reviewer_id)
    union all
    select 'accept' from app.signed_off(s.id, s.round)
    union all
    select mine.recommendation where mine.id is not null) x;
  if 'reject' = any (found_) then
    state := 'held';
    reason := 'A report recommends rejection.';
  elsif 'accept' = any (found_) and 'major_revisions' = any (found_) then
    state := 'held';
    reason := 'The reports disagree: one is content and one asks for major revision.';
  elsif 'accept' = all (found_) then
    state := 'ready';
  else
    state := 'revisions';
  end if;
end $$;

-- What was done with each version's reports. Releasing them is this record, not
-- a decision: no editor has decided anything.
create table public.report_outcomes (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  outcome text not null check (outcome in ('revisions', 'ready', 'held')),
  reason text,
  letter text,
  at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);
create table app.released_reports (
  submission_id uuid not null,
  round integer not null,
  assignment_id uuid not null references public.review_assignments (id),
  primary key (submission_id, assignment_id)
);
revoke all on public.report_outcomes, app.released_reports from public, anon, authenticated;
alter table public.report_outcomes enable row level security;
grant select on public.report_outcomes to authenticated;
create policy read_report_outcomes on public.report_outcomes for select to authenticated
  using (app.can_edit(submission_id));

create function app.after_reports(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  said record;
  words text;
begin
  s := app.lock_submission(p_submission);
  if not exists (select 1 from public.automation a where a.journal_id = s.journal_id
        and a.active and a.release_reviews)
     or s.status not in ('submitted', 'under_review')
     or exists (select 1 from public.screening_states st where st.submission_id = s.id
        and st.round = s.round and st.state <> 'passed')
     or exists (select 1 from public.decisions d where d.submission_id = s.id and d.round = s.round
        and d.decided_by is not null)
     or exists (select 1 from public.report_outcomes o where o.submission_id = s.id and o.round = s.round)
  then return; end if;
  select * into said from app.reports_state(s.id);
  if said.state = 'waiting' then return; end if;
  words := case said.state
    when 'revisions' then 'No editor has decided on your manuscript yet. The reports on it are given below. Please answer them and send a revised version.'
    when 'ready' then 'No editor has decided on your manuscript yet. The reports on it ask for no changes; they are given below, and an editor will now look.'
    end;
  insert into public.report_outcomes (submission_id, round, outcome, reason, letter)
    values (s.id, s.round, said.state, said.reason, words);
  if said.state = 'held' then
    perform app.log(s.journal_id, s.id, 'automatic: reports held for an editor. ' || said.reason);
    perform app.notify_editors(s.id, 'reviews_held', 'Reports waiting for an editor',
      'has reports that an editor must read before anything goes to the authors.');
    return;
  end if;
  insert into app.released_reports (submission_id, round, assignment_id)
    select s.id, s.round, r.id from public.review_assignments r
    join public.reviews v on v.assignment_id = r.id
    where r.submission_id = s.id and r.round = s.round and not app.user_conflicted(s.id, r.reviewer_id)
    on conflict do nothing;
  insert into public.messages (submission_id, to_email, kind, subject, body)
    select s.id, a.email, 'author_comments', 'Reports on your manuscript for ' || j.name,
      coalesce('"' || app.title_for(s.title, a.email) || '"', 'A manuscript that lists you as an author')
        || ': ' || words || ' Sign in to read the reports.'
    from public.submission_authors a join public.journals j on j.id = s.journal_id
    where a.submission_id = s.id and a.email is not null;
  if said.state = 'revisions' then
    update public.submissions set status = 'revisions_requested', version = version + 1 where id = s.id;
    perform app.log(s.journal_id, s.id,
      'automatic: reports sent to the authors with a request for revision; no editor has decided');
  else
    perform app.log(s.journal_id, s.id, 'automatic: ready to publish; an editor decides');
    perform app.notify_editors(s.id, 'reviews_in', 'Ready to publish',
      'is ready: every report is content. An editor decides and publishes.');
  end if;
end $$;

create function app.reports_changed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_table_name = 'reviews' then
    perform app.after_reports(app.submission_of(new.assignment_id));
  elsif tg_table_name = 'screening_states' then
    if new.state = 'passed' then perform app.after_reports(new.submission_id); end if;
  elsif old.status in ('invited', 'accepted') and new.status in ('declined', 'cancelled', 'recused') then
    perform app.after_reports(new.submission_id);
  end if;
  return new;
end $$;
-- Named to run after the notices of the same event
create trigger reports_changed after insert on public.reviews
  for each row execute function app.reports_changed();
create trigger reports_changed after update of status on public.review_assignments
  for each row execute function app.reports_changed();
create trigger reports_changed after update of state on public.screening_states
  for each row execute function app.reports_changed();

create or replace function public.author_feedback(p_submission uuid)
returns table (source text, body text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  d public.decisions;
  o public.report_outcomes;
begin
  if app.is_author(p_submission) is not true then perform app.deny(); end if;
  select * into d from public.decisions x
    where x.submission_id = p_submission and x.withdrawn_at is null
    order by x.decided_at desc limit 1;
  if d.id is not null and (d.automatic or d.from_report) then
    return query select 'Decision: returned'::text, d.letter_to_author;
    select * into d from public.decisions x
      where x.submission_id = p_submission and x.withdrawn_at is null
        and not x.automatic and not x.from_report
      order by x.decided_at desc limit 1;
  end if;
  select * into o from public.report_outcomes x
    where x.submission_id = p_submission and x.letter is not null
    order by x.round desc limit 1;
  if o.submission_id is not null and (d.id is null or o.at > d.decided_at) then
    return query select 'Reports: no editor has decided yet'::text, o.letter;
    return query
      select 'Reviewer ' || row_number() over (order by a.id), r.comments_to_author
      from app.released_reports x
      join public.review_assignments a on a.id = x.assignment_id
      join public.reviews r on r.assignment_id = a.id
      where x.submission_id = p_submission and x.round = o.round
      order by a.id;
    return query
      select case when x.as_chief then 'Editor-in-chief’s assessment' else 'Editor’s assessment' end,
        x.comments_to_author
      from public.assessments x
      where x.submission_id = p_submission and x.round = o.round and x.saved_at <= o.at;
    return;
  end if;
  if d.id is null then return; end if;
  return query select 'Decision: ' || d.decision, d.letter_to_author;
  return query
    select 'Reviewer ' || row_number() over (order by a.id), r.comments_to_author
    from app.released x
    join public.review_assignments a on a.id = x.assignment_id
    join public.reviews r on r.assignment_id = a.id
    where x.decision_id = d.id
    order by a.id;
  return query
    select case when x.as_chief then 'Editor-in-chief’s assessment' else 'Editor’s assessment' end,
      x.comments_to_author
    from public.assessments x
    where x.submission_id = p_submission and x.round = d.round and x.saved_at <= d.decided_at;
end $$;

-- --- Nothing is accepted or published without what this journal requires -----------------

create function app.require_reports(p_submission uuid) returns void
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  needed integer;
begin
  select * into s from public.submissions x where x.id = p_submission;
  if app.chief(s.journal_id) is null then return; end if;
  select a.reviewers into needed from public.automation a where a.journal_id = s.journal_id;
  if (select count(distinct r.reviewer_id) from public.review_assignments r
      join public.reviews v on v.assignment_id = r.id
      where r.submission_id = s.id and not app.user_conflicted(s.id, r.reviewer_id)) < needed then
    raise exception 'this journal accepts and publishes nothing without % external report(s)', needed;
  end if;
  if app.assessment_wanted(s.id, s.round) then
    raise exception 'save the editor-in-chief''s assessment of this version first';
  end if;
end $$;

create function app.require_reports_to_accept() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.decision = 'accept' then perform app.require_reports(new.submission_id); end if;
  return new;
end $$;
create trigger require_reports_to_accept before insert on public.decisions
  for each row execute function app.require_reports_to_accept();

alter function app.publish_record(uuid, integer, jsonb) rename to publish_row;
create function app.publish_record(
  p_submission uuid, p_expected_version integer, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.can_edit(p_submission) is not true then perform app.deny(); end if;
  perform app.require_reports(p_submission);
  perform app.publish_row(p_submission, p_expected_version, p_details);
end $$;

-- --- The second round ----------------------------------------------------------------------

-- As before; where reports go back to authors, the revised version they asked for
-- goes on to the reviewers without an editor
create or replace function app.editors_matter(p_submission uuid, p_round integer) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select (exists (select 1 from public.review_assignments r
        where r.submission_id = p_submission and r.round < p_round and r.status = 'submitted')
      and not exists (select 1 from public.submissions s
        join public.automation a on a.journal_id = s.journal_id and a.release_reviews
        where s.id = p_submission and (
          exists (select 1 from public.report_outcomes o where o.submission_id = s.id
            and o.round = p_round - 1 and o.outcome = 'revisions')
          or exists (select 1 from public.decisions d where d.submission_id = s.id
            and d.round = p_round - 1 and d.decision = 'revisions' and d.decided_by is not null
            and d.withdrawn_at is null))))
    or exists (select 1 from public.decisions d
      where d.submission_id = p_submission and d.round = p_round
        and not d.automatic and not d.from_report)
$$;

revoke execute on function app.chief(uuid), app.chief_free(uuid), app.mark_decider(),
  app.assessment_wanted(uuid, integer), public.save_assessment(uuid, integer, text, text),
  app.signed_off(uuid, integer), app.owed_a_second_look(uuid, integer), app.reports_state(uuid),
  app.after_reports(uuid), app.reports_changed(), app.require_reports(uuid),
  app.require_reports_to_accept(), app.publish_record(uuid, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_assessment(uuid, integer, text, text) to authenticated;
