-- Who may read what. Helpers answer only about the signed-in user, never
-- return NULL, and run with the owner's rights so that policies do not recurse.

create function app.email() returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select lower(trim(u.email)) from auth.users u where u.id = auth.uid()
$$;

-- Staff, reviewers and submitting authors need a confirmed address.
create function app.verified(p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user and u.email is not null and u.email_confirmed_at is not null)
$$;

-- Record a conflict whenever an author entry and an account meet, from either
-- side. Conflicts are never removed, so changing an address cannot undo one.
create function app.remember_author() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into app.author_conflicts (submission_id, user_id, email)
    select new.submission_id, u.id, new.email from auth.users u
    where u.id = new.user_id or lower(trim(u.email)) = new.email
    on conflict do nothing;
  insert into public.conflicts (submission_id, user_id, reason)
    select new.submission_id, u.id, 'author' from auth.users u
    where u.id = new.user_id or lower(trim(u.email)) = new.email
    on conflict (submission_id, user_id) do update set reason = 'author';
  return new;
end $$;

create trigger remember_author after insert or update on public.submission_authors
  for each row execute function app.remember_author();

create function app.remember_account() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into app.author_conflicts (submission_id, user_id, email)
    select a.submission_id, new.id, a.email from public.submission_authors a
    where a.email = lower(trim(new.email))
       or (tg_op = 'UPDATE' and a.email = lower(trim(old.email)))
    on conflict do nothing;
  insert into public.conflicts (submission_id, user_id, reason)
    select distinct c.submission_id, c.user_id, 'author' from app.author_conflicts c
    where c.user_id = new.id
    on conflict (submission_id, user_id) do update set reason = 'author';
  return new;
end $$;

create trigger remember_account after insert or update of email on auth.users
  for each row execute function app.remember_account();

create function app.is_author(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.submission_authors a
    where a.submission_id = p_submission and a.user_id = auth.uid())
$$;

-- An author (by account OR by e-mail address) or a recorded conflict.
-- E-mail only ever takes access away; it never grants any.
create function app.user_conflicted(p_submission uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.conflicts c
    where c.submission_id = p_submission and c.user_id = p_user)
  or exists (
    select 1 from public.submission_authors a
    left join auth.users u on u.id = p_user
    where a.submission_id = p_submission
      and (a.user_id = p_user or a.email = lower(trim(u.email))))
$$;

create function app.is_conflicted(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.user_conflicted(p_submission, auth.uid())
$$;

create function app.has_role(p_journal uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.journal_roles r
    where r.journal_id = p_journal and r.user_id = auth.uid() and r.role = any (p_roles))
  and app.verified(auth.uid())
$$;

-- Editorial access: staff of that journal, never to drafts, never when
-- conflicted, and never while also holding a review of the same paper.
-- Whether this appointment traces back, however far, to someone conflicted on the
-- paper. Authorship taints every appointment; a declaration taints only those
-- made after it, so that stepping back honestly does not strip colleagues.
create function app.role_tainted(p_submission uuid, p_user uuid, p_role text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with recursive givers (person, at) as (
    select h.granted_by, h.granted_at from app.grant_history h
    join public.submissions s on s.journal_id = h.journal_id
    where s.id = p_submission and h.user_id = p_user and h.role = p_role
    union
    select h.granted_by, h.granted_at from givers g
    join public.submissions s on s.id = p_submission
    join app.grant_history h
      on h.journal_id = s.journal_id and h.user_id = g.person and h.role = 'manager')
  select exists (
    select 1 from givers g
    join public.conflicts c on c.submission_id = p_submission and c.user_id = g.person
    where c.reason = 'author' or g.at > c.recorded_at)
$$;

-- Editorial access for any person: staff of that journal with an untainted
-- appointment, never to drafts, never when conflicted, and never after being asked
-- to review the paper (unless they declined or were cancelled before agreeing).
create function app.eligible(p_submission uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.submissions s
    join public.journal_roles r on r.journal_id = s.journal_id and r.user_id = p_user
    where s.id = p_submission and s.status <> 'draft'
      and not app.role_tainted(s.id, p_user, r.role))
  and app.verified(p_user)
  and not exists (
    select 1 from public.review_assignments a
    where a.submission_id = p_submission and a.reviewer_id = p_user
      and (a.status in ('invited', 'accepted', 'submitted', 'recused')
           or a.accepted_at is not null))
$$;

create function app.can_edit(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.eligible(p_submission, auth.uid()) and not app.is_conflicted(p_submission)
$$;

create function app.is_reviewer(p_submission uuid, p_statuses text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.review_assignments r
    where r.submission_id = p_submission and r.reviewer_id = auth.uid()
      and r.status = any (p_statuses))
  and not app.is_conflicted(p_submission)
  and app.verified(auth.uid())
$$;

create function app.review_model(p_submission uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select j.review_model from public.submissions s
  join public.journals j on j.id = s.journal_id
  where s.id = p_submission
$$;

create function app.submission_of(p_assignment uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select r.submission_id from public.review_assignments r where r.id = p_assignment
$$;

create function app.owns_assignment(p_assignment uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.review_assignments r
    where r.id = p_assignment and r.reviewer_id = auth.uid()
      and r.status in ('accepted', 'submitted')
      and not app.is_conflicted(r.submission_id)
      and app.verified(auth.uid()))
$$;

-- For the file store's upload policy: only the person who registered a file may
-- fill it, once, while they are still allowed to change the paper.
create function app.may_upload(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.files f
    join app.uploads u on u.file_id = f.id
    join public.submissions s on s.id = f.submission_id
    where f.storage_path = p_path and u.registered_by = auth.uid() and u.stored_at is null
      and ((app.is_author(s.id) and s.status = 'draft' and f.round = s.round)
        or (app.is_author(s.id) and s.status = 'revisions_requested' and f.round = s.round + 1)
        or (app.can_edit(s.id) and s.status in ('submitted', 'under_review')
            and f.kind = 'anonymised_manuscript' and f.round = s.round)
        or (app.can_edit(s.id) and s.status = 'accepted'
            and f.kind = 'published' and f.round = s.round)))
  and app.verified(auth.uid())
$$;

create function app.current_round(p_submission uuid) returns integer
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select s.round from public.submissions s where s.id = p_submission
$$;

-- The latest round this person has agreed to review, or 0.
create function app.reviewer_round(p_submission uuid) returns integer
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(max(r.round), 0) from public.review_assignments r
  where r.submission_id = p_submission and r.reviewer_id = auth.uid()
    and r.status in ('accepted', 'submitted')
    and not app.is_conflicted(p_submission) and app.verified(auth.uid())
$$;

alter table public.journals enable row level security;
alter table public.journal_roles enable row level security;
alter table public.submissions enable row level security;
alter table public.submission_authors enable row level security;
alter table public.conflicts enable row level security;
alter table public.review_assignments enable row level security;
alter table public.reviews enable row level security;
alter table public.decisions enable row level security;
alter table public.files enable row level security;
alter table public.audit_log enable row level security;

grant select on public.journals to anon, authenticated;
grant select on
  public.journal_roles, public.submissions, public.submission_authors,
  public.conflicts, public.review_assignments, public.reviews,
  public.decisions, public.files, public.audit_log
to authenticated;

create policy read_journals on public.journals for select
  to anon, authenticated using (true);

create policy read_roles on public.journal_roles for select to authenticated
  using (user_id = auth.uid() or app.has_role(journal_id, array['manager']));

create policy read_submissions on public.submissions for select to authenticated
  -- Reviewers read public.rounds instead: this row changes after their round.
  using (app.is_author(id) or app.can_edit(id));

-- Reviewers never read this table; see public.author_names() for open models.
create policy read_authors on public.submission_authors for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id));

create policy read_conflicts on public.conflicts for select to authenticated
  using (user_id = auth.uid() or app.can_edit(submission_id));

create policy read_assignments on public.review_assignments for select to authenticated
  using (reviewer_id = auth.uid() or app.can_edit(submission_id));

-- Authors never read this table; see public.author_feedback().
create policy read_reviews on public.reviews for select to authenticated
  using (app.owns_assignment(assignment_id)
         or app.can_edit(app.submission_of(assignment_id)));

create policy read_decisions on public.decisions for select to authenticated
  using (app.can_edit(submission_id));

-- Reviewers see versions up to the round they agreed to review; editors never see
-- a revision the authors have not sent yet.
create policy read_files on public.files for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id))
         or (round <= app.reviewer_round(submission_id)
             and (kind = 'anonymised_manuscript'
                  or (kind = 'manuscript'
                      and app.review_model(submission_id) <> 'double_anonymous'))));

create function app.may_see_round(p_submission uuid, p_round integer) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.review_assignments a
    where a.submission_id = p_submission and a.round = p_round and a.reviewer_id = auth.uid()
      and (a.status in ('invited', 'accepted', 'submitted')
           or (a.status = 'closed' and a.accepted_at is not null)))
  and not app.is_conflicted(p_submission)
  and app.verified(auth.uid())
$$;

alter table public.rounds enable row level security;
grant select on public.rounds to authenticated;
create policy read_rounds on public.rounds for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id)
         or app.may_see_round(submission_id, round));

alter table public.revisions enable row level security;
grant select on public.revisions to authenticated;
create policy read_revisions on public.revisions for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id)
         or round <= app.reviewer_round(submission_id));

-- Entries about a paper follow editorial access to it, so the log cannot show
-- drafts, or reviewers to a manager who is conflicted or is reviewing it.
create policy read_audit on public.audit_log for select to authenticated
  using (app.has_role(journal_id, array['manager'])
         and (submission_id is null or app.can_edit(submission_id)));
