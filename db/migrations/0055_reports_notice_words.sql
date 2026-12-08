-- The notice to editors said "Ready to publish" as soon as the reports were in,
-- before any file for readers existed. Only those words change: the function is
-- otherwise as in 0050_assessment_and_reports.sql.
create or replace function app.after_reports(p_submission uuid) returns void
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
    perform app.notify_editors(s.id, 'reviews_in', 'Every report is content',
      'has all its reports, and each is content. An editor decides and publishes.');
  end if;
end $$;
