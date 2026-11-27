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

create function public.create_submission(
  p_journal uuid, p_title text, p_abstract text, p_author_name text) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare new_id uuid;
begin
  if app.verified(auth.uid()) is not true then perform app.deny(); end if;
  insert into public.submissions (journal_id, title, abstract)
    values (p_journal, p_title, coalesce(p_abstract, '')) returning id into new_id;
  insert into public.submission_authors (submission_id, position, user_id, full_name, email)
    values (new_id, 1, auth.uid(), p_author_name, app.email());
  perform app.log(p_journal, new_id, 'submission created');
  return new_id;
end $$;

create function public.add_coauthor(p_submission uuid, p_name text, p_email text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.is_author(s.id) is not true or s.status <> 'draft' then perform app.deny(); end if;
  insert into public.submission_authors (submission_id, position, full_name, email)
    select s.id, max(a.position) + 1, p_name, lower(trim(p_email))
    from public.submission_authors a where a.submission_id = s.id;
  perform app.log(s.journal_id, s.id, 'co-author added');
end $$;

create function public.add_file(p_submission uuid, p_kind text) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  new_id uuid := gen_random_uuid();
begin
  if ((app.is_author(s.id) and s.status = 'draft')
      or (app.can_edit(s.id) and p_kind = 'anonymised_manuscript')) is not true
  then perform app.deny(); end if;
  insert into public.files (id, submission_id, kind, storage_path)
    values (new_id, s.id, p_kind, s.id::text || '/' || new_id::text);
  perform app.log(s.journal_id, s.id, 'file added');
  return s.id::text || '/' || new_id::text;
end $$;

create function public.submit_submission(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.is_author(s.id) is not true or s.status <> 'draft' then perform app.deny(); end if;
  if not exists (select 1 from public.files f where f.submission_id = s.id and f.kind = 'manuscript')
  then raise exception 'a manuscript file is required'; end if;
  if app.review_model(s.id) = 'double_anonymous' and not exists
    (select 1 from public.files f where f.submission_id = s.id and f.kind = 'anonymised_manuscript')
  then raise exception 'an anonymised manuscript file is required'; end if;
  update public.submissions set status = 'submitted', version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id, 'submitted');
end $$;

-- The expected version stops one person silently overwriting another's change.
create function public.update_submission(
  p_submission uuid, p_expected_version integer, p_title text, p_abstract text) returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if ((app.is_author(s.id) and s.status = 'draft') or app.can_edit(s.id)) is not true
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  update public.submissions
    set title = p_title, abstract = coalesce(p_abstract, ''), version = version + 1
    where id = s.id;
  perform app.log(s.journal_id, s.id, 'details updated');
  return s.version + 1;
end $$;

create function public.invite_reviewer(
  p_submission uuid, p_reviewer uuid, p_due date) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  new_id uuid;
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
  if p_reviewer = auth.uid() or (app.review_model(s.id) = 'double_anonymous' and exists (
      select 1 from public.journal_roles r
      where r.journal_id = s.journal_id and r.user_id = p_reviewer))
  then raise exception 'journal staff cannot review this paper'; end if;
  insert into public.review_assignments (submission_id, reviewer_id, due_date)
    values (s.id, p_reviewer, p_due) returning id into new_id;
  update public.submissions set status = 'under_review' where id = s.id;
  perform app.log(s.journal_id, s.id, 'reviewer invited');
  return new_id;
end $$;

create function public.respond_to_invitation(p_assignment uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  if p_accept is null then raise exception 'answer yes or no'; end if;
  update public.review_assignments
    set status = case when p_accept then 'accepted' else 'declined' end
    where id = p_assignment and reviewer_id = auth.uid() and status = 'invited'
      and s.status = 'under_review' and not app.is_conflicted(s.id);
  if not found then perform app.deny(); end if;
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
      and s.status = 'under_review' and not app.is_conflicted(s.id);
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
create function public.record_decision(
  p_submission uuid, p_expected_version integer, p_decision text, p_letter text,
  p_reviews_seen uuid[]) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true or s.status not in ('submitted', 'under_review')
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  if (select coalesce(array_agg(r.assignment_id order by r.assignment_id), '{}')
      from public.reviews r
      join public.review_assignments a on a.id = r.assignment_id
      where a.submission_id = s.id)
     is distinct from
     (select coalesce(array_agg(x order by x), '{}') from unnest(p_reviews_seen) x)
  then
    raise exception 'the reviews have changed; reload first' using errcode = '40001';
  end if;
  insert into public.decisions (submission_id, decided_by, decision, letter_to_author)
    values (s.id, auth.uid(), p_decision, p_letter);
  update public.submissions
    set status = case p_decision when 'accept' then 'accepted'
                                 when 'reject' then 'rejected'
                                 else 'revisions_requested' end,
        version = version + 1
    where id = s.id;
  perform app.log(s.journal_id, s.id, 'decision recorded');
end $$;

-- What an author may see: the decision letter and the comments meant for them,
-- only for reviews that existed when the decision was made. Reviewer numbers
-- follow random identifiers, so they say nothing about invitation order.
create function public.author_feedback(p_submission uuid)
returns table (source text, body text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare d public.decisions;
begin
  if app.is_author(p_submission) is not true then perform app.deny(); end if;
  select * into d from public.decisions x
    where x.submission_id = p_submission order by x.decided_at desc limit 1;
  if not found then return; end if;
  return query select 'Decision: ' || d.decision, d.letter_to_author;
  return query
    select 'Reviewer ' || row_number() over (order by a.id), r.comments_to_author
    from public.reviews r
    join public.review_assignments a on a.id = r.assignment_id
    where a.submission_id = p_submission and r.submitted_at <= d.decided_at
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
      or app.is_reviewer(s.id, array['invited', 'accepted', 'submitted'])) is not true
  then perform app.deny(); end if;
  perform app.log(s.journal_id, s.id, 'conflict declared');
  insert into public.conflicts (submission_id, user_id, reason)
    values (s.id, auth.uid(), 'declared');
end $$;

-- A manager with an unfinished paper of their own (or one they are conflicted on)
-- could otherwise steer it by choosing who may edit.
create function app.blocks_role_changes(p_journal uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.submissions s
    where s.journal_id = p_journal and s.status not in ('accepted', 'rejected')
      and (app.is_author(s.id) or (s.status <> 'draft' and app.is_conflicted(s.id))))
$$;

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
  insert into public.journal_roles (journal_id, user_id, role)
    values (p_journal, p_user, p_role) on conflict do nothing;
  if found then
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
        and app.verified(r.user_id))
  then raise exception 'a journal must keep at least one manager'; end if;
  delete from public.journal_roles
    where journal_id = p_journal and user_id = p_user and role = p_role;
  if found then
    perform app.log(p_journal, null, 'role removed: ' || p_role || ' from ' || p_user);
  end if;
end $$;

-- Lets managers notice a paper that some staff may not handle, for instance when
-- an author listed editors as co-authors. Gives counts only.
create function public.withheld_submissions(p_journal uuid)
returns table (submission_id uuid, staff_excluded integer, staff_available integer)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  return query
    select s.id,
           (count(*) filter (where c.user_id is not null))::integer,
           (count(*) filter (where c.user_id is null))::integer
    from public.submissions s
    cross join (select distinct r.user_id from public.journal_roles r
                where r.journal_id = p_journal) staff
    left join public.conflicts c on c.submission_id = s.id and c.user_id = staff.user_id
    where s.journal_id = p_journal and s.status not in ('draft', 'accepted', 'rejected')
    group by s.id
    having count(*) filter (where c.user_id is not null) > 0;
end $$;

-- Nobody may run anything unless it is listed here.
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app from public, anon, authenticated;

grant usage on schema app to authenticated;
grant execute on function
  app.email(), app.is_author(uuid), app.is_conflicted(uuid), app.has_role(uuid, text[]),
  app.can_edit(uuid), app.is_reviewer(uuid, text[]), app.review_model(uuid),
  app.verified(uuid),
  app.submission_of(uuid), app.owns_assignment(uuid)
to authenticated;

grant execute on function
  public.create_submission(uuid, text, text, text),
  public.add_coauthor(uuid, text, text),
  public.add_file(uuid, text),
  public.submit_submission(uuid),
  public.update_submission(uuid, integer, text, text),
  public.invite_reviewer(uuid, uuid, date),
  public.respond_to_invitation(uuid, boolean),
  public.submit_review(uuid, text, text, text),
  public.cancel_assignment(uuid),
  public.record_decision(uuid, integer, text, text, uuid[]),
  public.author_feedback(uuid),
  public.author_names(uuid),
  public.declare_conflict(uuid),
  public.grant_role(uuid, uuid, text),
  public.revoke_role(uuid, uuid, text),
  public.withheld_submissions(uuid)
to authenticated;
