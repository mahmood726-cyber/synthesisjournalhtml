-- Every change an app user can make. Each function locks what it changes, checks
-- permission with "is not true" (so NULL never passes), and writes to the log.

create function app.deny() returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  raise exception 'not allowed' using errcode = '42501';
end $$;

create function app.log(p_journal uuid, p_submission uuid, p_action text) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.audit_log (actor, journal_id, submission_id, action)
  values (auth.uid(), p_journal, p_submission, p_action)
$$;

-- Serialises all changes to one submission and returns its current row.
create function app.lock_submission(p_submission uuid) returns public.submissions
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions;
begin
  select * into s from public.submissions where id = p_submission for update;
  if not found then perform app.deny(); end if;
  perform 1 from public.journals j where j.id = s.journal_id for share;
  return s;
end $$;

-- All authors are saved together: if one entry is refused, nothing is saved, so
-- no co-author (and no conflict of interest) can be silently dropped.
create function public.create_submission(
  p_journal uuid, p_title text, p_abstract text, p_author_name text,
  p_coauthors jsonb default '[]') returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare new_id uuid;
begin
  if app.verified(auth.uid()) is not true then perform app.deny(); end if;
  insert into public.submissions (journal_id, title, abstract)
    values (p_journal, p_title, coalesce(p_abstract, '')) returning id into new_id;
  insert into public.submission_authors (submission_id, position, user_id, full_name, email)
    values (new_id, 1, auth.uid(), p_author_name, app.email());
  insert into public.submission_authors (submission_id, position, full_name, email)
    select new_id, 1 + x.n, x.entry ->> 'name', lower(trim(x.entry ->> 'email'))
    from jsonb_array_elements(coalesce(p_coauthors, '[]')) with ordinality as x(entry, n);
  perform app.log(p_journal, new_id, 'submission created');
  return new_id;
end $$;

create function public.add_coauthor(p_submission uuid, p_name text, p_email text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  insert into public.submission_authors (submission_id, position, full_name, email)
    select s.id, max(a.position) + 1, p_name, lower(trim(p_email))
    from public.submission_authors a where a.submission_id = s.id;
  perform app.log(s.journal_id, s.id, 'co-author added');
end $$;

-- Drafts only, so a mistyped address can be taken back before anyone relies on it.
-- Drafts only, so a mistyped address can be taken back before anyone relies on it.
-- Only the conflicts that came from that address are lifted.
create function public.remove_coauthor(p_submission uuid, p_email text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  delete from public.submission_authors
    where submission_id = s.id and email = p_email and user_id is distinct from auth.uid();
  if not found then raise exception 'that co-author cannot be removed'; end if;
  with gone as (
    delete from app.author_conflicts where submission_id = s.id and email = p_email
    returning user_id)
  delete from public.conflicts c
    where c.submission_id = s.id and c.reason = 'author'
      and c.user_id in (select user_id from gone)
      and not exists (select 1 from app.author_conflicts x
                      where x.submission_id = s.id and x.user_id = c.user_id and x.email <> p_email);
  perform app.log(s.journal_id, s.id, 'co-author removed');
end $$;

-- Registers a file of one kind, replacing any earlier one. The contents are then
-- uploaded to the returned path under app.may_upload().
-- Registers a file of one kind, replacing any earlier one of the same version. The
-- contents are then uploaded to the returned path under app.may_upload().
create function app.is_published(p_submission uuid) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  return exists (select 1 from public.articles a where a.submission_id = p_submission);
end $$;

create function public.add_file(p_submission uuid, p_kind text, p_extension text) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  new_id uuid := gen_random_uuid();
  version_round integer := s.round;
begin
  if app.verified(auth.uid()) is not true then perform app.deny(); end if;
  if p_kind = 'published' then
    -- Only an editor, once accepted. After publication the status is still
    -- "accepted", so the published record is checked too.
    if (app.can_edit(s.id) and s.status = 'accepted') is not true
       or app.is_published(s.id)
    then perform app.deny(); end if;
  elsif app.is_author(s.id) and s.status = 'revisions_requested' then
    version_round := s.round + 1;
  elsif ((app.is_author(s.id) and s.status = 'draft')
      or (app.can_edit(s.id) and s.status in ('submitted', 'under_review')
          and p_kind = 'anonymised_manuscript')) is not true
  then perform app.deny(); end if;
  delete from public.files
    where submission_id = s.id and kind = p_kind and round = version_round;
  insert into public.files (id, submission_id, kind, storage_path, extension, round)
    values (new_id, s.id, p_kind, s.id::text || '/' || new_id::text, p_extension, version_round);
  insert into app.uploads (file_id, registered_by) values (new_id, auth.uid());
  -- A file an editor puts in changes what a colleague is about to act on
  if p_kind = 'published' or (not app.is_author(s.id) and s.status <> 'draft') then
    update public.submissions set version = version + 1 where id = s.id;
  end if;
  perform app.log(s.journal_id, s.id, 'file added');
  return s.id::text || '/' || new_id::text;
end $$;

-- Called by the file store itself when contents arrive; app users cannot run it.
create function app.record_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  -- Checked again here: the paper may have moved on since permission was given
  update app.uploads u set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    from public.files f
    join public.submissions s on s.id = f.submission_id
    where f.id = u.file_id and f.storage_path = p_path and u.stored_at is null and p_bytes > 0
      and not app.is_published(s.id)
      and case f.kind
            when 'published' then s.status = 'accepted'
            else s.status in ('draft', 'revisions_requested', 'submitted', 'under_review')
          end;
  if not found then perform app.deny(); end if;
end $$;

-- Both versions of a manuscript must have arrived, be different from each other
-- and, in a revision, differ from the version before.
create function app.check_files(p_submission uuid, p_round integer) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  needed text[] := case when app.review_model(p_submission) = 'double_anonymous'
    then array['manuscript', 'anonymised_manuscript'] else array['manuscript'] end;
  unchanged text;
begin
  if exists (
      select 1 from unnest(needed) k where not exists (
        select 1 from public.files f join app.uploads u on u.file_id = f.id
        where f.submission_id = p_submission and f.round = p_round and f.kind = k
          and u.stored_at is not null))
  then
    raise exception 'upload the manuscript%', case when cardinality(needed) > 1
      then ' and the copy with names removed' else '' end;
  end if;
  if (select count(*) <> count(distinct u.sha256) from public.files f
      join app.uploads u on u.file_id = f.id
      where f.submission_id = p_submission and f.round = p_round)
  then
    raise exception 'the two files are identical; the second must have all names removed';
  end if;
  select now_file.kind into unchanged from public.files now_file
    join app.uploads a on a.file_id = now_file.id
    join public.files old_file on old_file.submission_id = now_file.submission_id
      and old_file.kind = now_file.kind and old_file.round = p_round - 1
    join app.uploads b on b.file_id = old_file.id
    where now_file.submission_id = p_submission and now_file.round = p_round
      and a.sha256 = b.sha256
    order by now_file.kind desc limit 1;
  if unchanged is not null then
    raise exception '% is the same as in the previous version', case unchanged
      when 'manuscript' then 'the manuscript' else 'the copy with names removed' end;
  end if;
end $$;

create function public.submit_submission(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  perform app.check_files(s.id, s.round);
  insert into public.rounds values (s.id, s.round, s.title, s.abstract);
  update public.submissions set status = 'submitted', version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id, 'submitted');
end $$;

-- Everything that changes with a new version arrives in this one step, so nothing
-- typed can be left behind and nothing changes without a new version.
create function public.submit_revision(
  p_submission uuid, p_title text, p_abstract text, p_response text,
  p_competing text default '', p_funding text default '', p_authors jsonb default '[]')
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'revisions_requested'
      and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  perform app.check_files(s.id, s.round + 1);
  perform app.save_details(s.id, p_authors, p_competing, p_funding);
  insert into public.revisions (submission_id, round, response)
    values (s.id, s.round + 1, p_response);
  insert into public.rounds values (s.id, s.round + 1, p_title, coalesce(p_abstract, ''));
  update public.submissions
    set title = p_title, abstract = coalesce(p_abstract, ''), status = 'submitted',
        round = round + 1, version = version + 1
    where id = s.id;
  perform app.log(s.journal_id, s.id, 'revised version sent');
end $$;

create function public.withdraw_submission(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status in ('submitted', 'under_review', 'revisions_requested')
      and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  update public.submissions set status = 'withdrawn', version = version + 1 where id = s.id;
  update public.review_assignments set status = 'closed'
    where submission_id = s.id and status in ('invited', 'accepted');
  perform app.log(s.journal_id, s.id, 'withdrawn by an author');
end $$;

-- The expected version stops one person silently overwriting another's change.
create function public.update_submission(
  p_submission uuid, p_expected_version integer, p_title text, p_abstract text) returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  -- Text is frozen once decided, so what is published is what was accepted
  if (app.verified(auth.uid())
      and ((app.is_author(s.id) and s.status = 'draft')
        or (app.can_edit(s.id) and s.status in ('submitted', 'under_review')))) is not true
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  update public.submissions
    set title = p_title, abstract = coalesce(p_abstract, ''), version = version + 1
    where id = s.id;
  update public.rounds set title = p_title, abstract = coalesce(p_abstract, '')
    where submission_id = s.id and round = s.round;
  perform app.log(s.journal_id, s.id, 'details updated');
  return s.version + 1;
end $$;

create function public.invite_reviewer(
  p_submission uuid, p_reviewer uuid, p_due date) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  new_id uuid;
  earlier public.review_assignments;
begin
  if app.can_edit(s.id) is not true or s.status not in ('submitted', 'under_review')
  then perform app.deny(); end if;
  if p_due is null or p_due < current_date then
    raise exception 'the due date must be today or later';
  end if;
  if exists (
      select 1 from public.submission_authors a
      left join auth.users u on u.id = p_reviewer
      where a.submission_id = s.id
        and (a.user_id = p_reviewer or a.email = lower(trim(u.email))))
    or exists (
      select 1 from public.conflicts c
      where c.submission_id = s.id and c.user_id = p_reviewer)
  then raise exception 'this person has a conflict of interest'; end if;
  if app.verified(p_reviewer) is not true then
    raise exception 'the reviewer needs a confirmed e-mail address';
  end if;
  if not exists (select 1 from public.reviewer_pool p
                 where p.journal_id = s.journal_id and p.user_id = p_reviewer)
  then raise exception 'this person is not on the journal''s reviewer list'; end if;
  if p_reviewer = auth.uid() or exists (
      select 1 from public.journal_roles r
      where r.journal_id = s.journal_id and r.user_id = p_reviewer)
  then raise exception 'journal staff cannot review this paper'; end if;
  select * into earlier from public.review_assignments
    where submission_id = s.id and reviewer_id = p_reviewer and round = s.round;
  if earlier.status in ('invited', 'accepted', 'submitted') then
    raise exception 'this person has already been invited';
  elsif earlier.id is not null then
    -- Someone who declined, was cancelled or ran out of time can be asked again
    update public.review_assignments
      set status = 'invited', due_date = p_due, invited_at = clock_timestamp()
      where id = earlier.id returning id into new_id;
  else
    insert into public.review_assignments (submission_id, reviewer_id, due_date, round)
      values (s.id, p_reviewer, p_due, s.round) returning id into new_id;
  end if;
  perform app.log(s.journal_id, s.id, 'reviewer invited');
  return new_id;
end $$;

create function public.change_due_date(p_assignment uuid, p_due date) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  if p_due is null or p_due < current_date then
    raise exception 'the due date must be today or later';
  end if;
  update public.review_assignments set due_date = p_due
    where id = p_assignment and status in ('invited', 'accepted');
  if not found then raise exception 'only an open request has a date to change'; end if;
  perform app.log(s.journal_id, s.id, 'due date changed');
end $$;

create function public.respond_to_invitation(p_assignment uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  if p_accept is null then raise exception 'answer yes or no'; end if;
  update public.review_assignments
    set status = case when p_accept then 'accepted' else 'declined' end,
        accepted_at = case when p_accept then clock_timestamp() else accepted_at end
    where id = p_assignment and reviewer_id = auth.uid() and status = 'invited'
      and not (p_accept and app.review_model(s.id) = 'double_anonymous'
               and app.has_role(s.journal_id, array['manager', 'editor']))
      and s.status in ('submitted', 'under_review') and not app.is_conflicted(s.id)
      and app.verified(auth.uid());
  if not found then perform app.deny(); end if;
  -- The authors see "in review" only once somebody has agreed to review
  if p_accept then
    update public.submissions set status = 'under_review' where id = s.id;
  end if;
  perform app.log(s.journal_id, s.id, 'invitation answered');
end $$;

create function public.submit_review(
  p_assignment uuid, p_to_author text, p_to_editor text, p_recommendation text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  update public.review_assignments set status = 'submitted'
    where id = p_assignment and reviewer_id = auth.uid() and status = 'accepted'
      and s.status = 'under_review' and not app.is_conflicted(s.id)
      and not (app.review_model(s.id) = 'double_anonymous'
               and app.has_role(s.journal_id, array['manager', 'editor']))
      and app.verified(auth.uid());
  if not found then perform app.deny(); end if;
  insert into public.reviews (assignment_id, comments_to_author, comments_to_editor, recommendation)
    values (p_assignment, p_to_author, coalesce(p_to_editor, ''), p_recommendation);
  perform app.log(s.journal_id, s.id, 'review submitted');
end $$;

create function public.cancel_assignment(p_assignment uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  update public.review_assignments set status = 'cancelled'
    where id = p_assignment and status in ('invited', 'accepted');
  if not found then raise exception 'only an open assignment can be cancelled'; end if;
  perform app.log(s.journal_id, s.id, 'assignment cancelled');
end $$;

-- The editor names the reviews they have seen; one that arrived since blocks the
-- decision, so nothing is released to authors unread.
-- The editor names the reviews and open requests they have seen; if either changed
-- since (a new review, or a colleague's invitation), the decision is refused.
create function public.record_decision(
  p_submission uuid, p_expected_version integer, p_decision text, p_letter text,
  p_reviews_seen uuid[], p_requests_seen uuid[]) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  made uuid;
begin
  -- A paper waiting for revisions can still be closed
  if app.can_edit(s.id) is not true or (s.status not in ('submitted', 'under_review')
      and not (s.status = 'revisions_requested' and p_decision is not distinct from 'reject'))
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  if (select coalesce(array_agg(r.assignment_id order by r.assignment_id), '{}')
      from public.reviews r
      join public.review_assignments a on a.id = r.assignment_id
      where a.submission_id = s.id and a.round = s.round)
     is distinct from
     (select coalesce(array_agg(x order by x), '{}') from unnest(p_reviews_seen) x)
  then
    raise exception 'the reviews have changed; reload first' using errcode = '40001';
  end if;
  if (select coalesce(array_agg(a.id order by a.id), '{}')
      from public.review_assignments a
      where a.submission_id = s.id and a.status in ('invited', 'accepted'))
     is distinct from
     (select coalesce(array_agg(x order by x), '{}') from unnest(p_requests_seen) x)
  then
    raise exception 'the review requests have changed; reload first' using errcode = '40001';
  end if;
  insert into public.decisions (submission_id, decided_by, decision, letter_to_author, round)
    values (s.id, auth.uid(), p_decision, p_letter, s.round) returning id into made;
  insert into app.released (decision_id, assignment_id)
    select made, a.id from public.review_assignments a
    join public.reviews r on r.assignment_id = a.id
    where a.submission_id = s.id and a.round = s.round
      and not app.user_conflicted(s.id, a.reviewer_id);
  update public.submissions
    set status = case p_decision when 'accept' then 'accepted'
                                 when 'reject' then 'rejected'
                                 else 'revisions_requested' end,
        version = version + 1
    where id = s.id;
  update public.review_assignments set status = 'closed'
    where submission_id = s.id and status in ('invited', 'accepted');
  perform app.log(s.journal_id, s.id, 'decision recorded');
end $$;

-- Takes back a decision on anything not yet published. The old letter is kept.
create function public.reopen_decision(p_submission uuid, p_expected_version integer) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true
     or s.status not in ('accepted', 'rejected', 'revisions_requested')
     or exists (select 1 from public.articles x where x.submission_id = s.id)
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  update public.decisions set withdrawn_at = clock_timestamp()
    where submission_id = s.id and withdrawn_at is null and round = s.round;
  delete from public.messages
    where submission_id = s.id and kind = 'decision' and sent_at is null;
  update public.submissions
    set status = case when exists (select 1 from public.review_assignments r
                                   where r.submission_id = s.id and r.round = s.round
                                     and r.status = 'submitted')
                      then 'under_review' else 'submitted' end,
        version = version + 1
    where id = s.id;
  perform app.log(s.journal_id, s.id, 'decision taken back');
end $$;

-- What an author may see: the decision letter and the comments meant for them,
-- only for reviews that existed when the decision was made. Reviewer numbers
-- follow random identifiers, so they say nothing about invitation order.
-- What an author may see: the latest standing decision letter and the comments
-- that were released with it. Nothing that happens later changes that list.
create function public.author_feedback(p_submission uuid)
returns table (source text, body text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare d public.decisions;
begin
  if app.is_author(p_submission) is not true then perform app.deny(); end if;
  select * into d from public.decisions x
    where x.submission_id = p_submission and x.withdrawn_at is null
    order by x.decided_at desc limit 1;
  if not found then return; end if;
  return query select 'Decision: ' || d.decision, d.letter_to_author;
  return query
    select 'Reviewer ' || row_number() over (order by a.id), r.comments_to_author
    from app.released x
    join public.review_assignments a on a.id = x.assignment_id
    join public.reviews r on r.assignment_id = a.id
    where x.decision_id = d.id
    order by a.id;
end $$;

-- Author names only (no e-mail addresses), for models where reviewers may know.
create function public.author_names(p_submission uuid) returns setof text
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (app.is_author(p_submission) or app.can_edit(p_submission)
      or (app.is_reviewer(p_submission, array['invited', 'accepted', 'submitted'])
          and app.review_model(p_submission) <> 'double_anonymous')) is not true
  then perform app.deny(); end if;
  return query select a.full_name from public.submission_authors a
    where a.submission_id = p_submission order by a.position;
end $$;

-- Permanent in this version: nobody can lift a declared conflict.
create function public.declare_conflict(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.can_edit(s.id)
      or app.is_reviewer(s.id, array['invited', 'accepted', 'submitted', 'closed'])) is not true
  then perform app.deny(); end if;
  perform app.log(s.journal_id, s.id, 'conflict declared');
  insert into public.conflicts (submission_id, user_id, reason)
    values (s.id, auth.uid(), 'declared');
  update public.review_assignments set status = 'recused'
    where submission_id = s.id and reviewer_id = auth.uid() and status in ('invited', 'accepted');
  delete from public.handling where submission_id = s.id and editor_id = auth.uid();
end $$;

-- A manager with an unfinished paper of their own (or one they are conflicted on)
-- could otherwise steer it by choosing who may edit.
-- Conflicted on, or holding only a tainted manager appointment for, a paper that
-- is still undecided or awaiting publication.
create function app.blocks_role_changes(p_journal uuid) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  return exists (
    select 1 from public.submissions s
    where s.journal_id = p_journal and s.status not in ('draft', 'rejected', 'withdrawn')
      and not exists (select 1 from public.articles x where x.submission_id = s.id)
      and (app.is_conflicted(s.id) or app.role_tainted(s.id, auth.uid(), 'manager')));
end $$;

-- Updating the journal row makes concurrent role changes take turns, and fail
-- rather than act on an old view under stricter isolation levels.
create function app.begin_role_change(p_journal uuid, p_role text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update public.journals set slug = slug where id = p_journal;
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if p_role is null or p_role not in ('manager', 'editor') then
    raise exception 'unknown role';
  end if;
  if app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change roles while you have a conflicting paper open';
  end if;
end $$;

create function public.grant_role(p_journal uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.begin_role_change(p_journal, p_role);
  if app.verified(p_user) is not true then
    raise exception 'the person needs a confirmed e-mail address';
  end if;
  insert into public.journal_roles (journal_id, user_id, role, granted_by)
    values (p_journal, p_user, p_role, auth.uid()) on conflict do nothing;
  if found then
    insert into app.grant_history (journal_id, user_id, role, granted_by)
      values (p_journal, p_user, p_role, auth.uid());
    perform app.log(p_journal, null, 'role granted: ' || p_role || ' to ' || p_user);
  end if;
end $$;

create function public.revoke_role(p_journal uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.begin_role_change(p_journal, p_role);
  if p_role = 'manager' and not exists (
      select 1 from public.journal_roles r
      where r.journal_id = p_journal and r.role = 'manager' and r.user_id <> p_user
        and app.verified(r.user_id)
        and not exists (select 1 from public.submissions s
          where s.journal_id = p_journal and s.status not in ('draft', 'rejected', 'withdrawn')
            and not exists (select 1 from public.articles x where x.submission_id = s.id)
            and app.user_conflicted(s.id, r.user_id)))
  then raise exception 'a journal must keep at least one manager without an open conflict'; end if;
  delete from public.journal_roles
    where journal_id = p_journal and user_id = p_user and role = p_role;
  if found then
    perform app.log(p_journal, null, 'role removed: ' || p_role || ' from ' || p_user);
  end if;
end $$;

-- Lets managers notice a paper that some staff may not handle, for instance when
-- an author listed editors as co-authors. Gives counts only.
-- Lets managers notice a paper that some staff may not handle, for instance when
-- an author listed editors as co-authors. Counts only, by the same test that
-- decides access.
create function public.withheld_submissions(p_journal uuid)
returns table (submission_id uuid, staff_excluded integer, staff_available integer)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  return query
    select s.id,
           (count(*) filter (where not app.eligible(s.id, staff.user_id)
                             or app.user_conflicted(s.id, staff.user_id)))::integer,
           (count(*) filter (where app.eligible(s.id, staff.user_id)
                             and not app.user_conflicted(s.id, staff.user_id)))::integer
    from public.submissions s
    cross join (select distinct r.user_id from public.journal_roles r
                where r.journal_id = p_journal) staff
    where s.journal_id = p_journal and s.status not in ('draft', 'rejected', 'withdrawn')
      and not exists (select 1 from public.articles x where x.submission_id = s.id)
    group by s.id
    having count(*) filter (where not app.eligible(s.id, staff.user_id)
                            or app.user_conflicted(s.id, staff.user_id)) > 0
      -- An author learns of their own paper only that nobody can handle it
      and (not app.is_author(s.id)
           or count(*) filter (where app.eligible(s.id, staff.user_id)
                               and not app.user_conflicted(s.id, staff.user_id)) = 0);
end $$;

-- A manager who can edit the paper may undo another person's declaration made in
-- error. Conflicts from authorship cannot be lifted.
create function public.lift_conflict(p_submission uuid, p_user uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.has_role(s.journal_id, array['manager']) and app.can_edit(s.id)
      and p_user is distinct from auth.uid()) is not true
  then perform app.deny(); end if;
  -- Nobody whose manager role came from that person may undo their declaration
  if exists (
    with recursive givers (person) as (
      select h.granted_by from app.grant_history h
        where h.journal_id = s.journal_id and h.user_id = auth.uid() and h.role = 'manager'
      union
      select h.granted_by from givers g
        join app.grant_history h on h.journal_id = s.journal_id and h.user_id = g.person
          and h.role = 'manager')
    select 1 from givers where person = p_user)
  then raise exception 'ask a manager whom this person did not appoint'; end if;
  delete from public.conflicts
    where submission_id = s.id and user_id = p_user and reason = 'declared';
  if not found then raise exception 'there is no declared conflict to lift'; end if;
  perform app.log(s.journal_id, s.id, 'declared conflict lifted for ' || p_user);
end $$;

-- Nobody may run anything unless it is listed here.
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app from public, anon, authenticated;

grant usage on schema app to authenticated;
grant execute on function
  app.email(), app.is_author(uuid), app.is_conflicted(uuid), app.has_role(uuid, text[]),
  app.can_edit(uuid), app.is_reviewer(uuid, text[]), app.review_model(uuid),
  app.verified(uuid),
  app.submission_of(uuid), app.owns_assignment(uuid), app.may_upload(text),
  app.may_see_round(uuid, integer),
  app.current_round(uuid), app.reviewer_round(uuid)
to authenticated;
grant execute on function app.is_published(uuid) to authenticated;

grant execute on function
  public.create_submission(uuid, text, text, text, jsonb),
  public.add_coauthor(uuid, text, text),
  public.remove_coauthor(uuid, text),
  public.add_file(uuid, text, text),
  public.change_due_date(uuid, date),
  public.reopen_decision(uuid, integer),
  public.submit_submission(uuid),
  public.update_submission(uuid, integer, text, text),
  public.invite_reviewer(uuid, uuid, date),
  public.respond_to_invitation(uuid, boolean),
  public.submit_review(uuid, text, text, text),
  public.cancel_assignment(uuid),
  public.record_decision(uuid, integer, text, text, uuid[], uuid[]),
  public.submit_revision(uuid, text, text, text, text, text, jsonb),
  public.withdraw_submission(uuid),
  public.lift_conflict(uuid, uuid),
  public.author_feedback(uuid),
  public.author_names(uuid),
  public.declare_conflict(uuid),
  public.grant_role(uuid, uuid, text),
  public.revoke_role(uuid, uuid, text),
  public.withheld_submissions(uuid)
to authenticated;
