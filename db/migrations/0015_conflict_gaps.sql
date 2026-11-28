-- Ways round a conflict of interest, closed. (Security review of 2026-11-28.)

-- A manager conflicted on an open paper cannot change what its reviewers are
-- sent: the journal's name and reply address, the wording of e-mails and the
-- review questions. Other journal details stay open to them.
create or replace function public.update_journal(
  p_journal uuid, p_name text, p_issn text, p_contact text, p_about jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if exists (select 1 from public.journals j where j.id = p_journal
       and (j.name is distinct from p_name
            or j.contact_email is distinct from nullif(lower(trim(p_contact)), '')))
     and app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change the journal''s name or contact address while you have a conflicting paper open';
  end if;
  update public.journals
    set name = p_name, issn = nullif(trim(p_issn), ''),
        contact_email = nullif(lower(trim(p_contact)), ''), about = coalesce(p_about, '{}')
    where id = p_journal;
  perform app.log(p_journal, null, 'journal details changed');
end $$;

create or replace function public.save_template(p_journal uuid, p_kind text, p_subject text, p_body text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  subject_ text := coalesce(trim(p_subject), '');
  body_ text := coalesce(p_body, '');
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change e-mail wording while you have a conflicting paper open';
  end if;
  if subject_ = '' and trim(body_) = '' then
    delete from public.message_templates where journal_id = p_journal and kind = p_kind;
  else
    insert into public.message_templates values (p_journal, p_kind, subject_, body_)
      on conflict (journal_id, kind) do update set subject = excluded.subject, body = excluded.body;
  end if;
  perform app.log(p_journal, null, 'e-mail wording changed');
end $$;

create or replace function public.save_question(
  p_journal uuid, p_question uuid, p_prompt text, p_kind text, p_position integer,
  p_required boolean, p_active boolean) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare made uuid;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change review questions while you have a conflicting paper open';
  end if;
  if p_question is null then
    if (select count(*) from public.review_questions q where q.journal_id = p_journal and q.active) >= 20 then
      raise exception 'a review form holds at most twenty questions';
    end if;
    insert into public.review_questions (journal_id, prompt, kind, position, required, active)
      values (p_journal, trim(p_prompt), p_kind, coalesce(p_position, 0), coalesce(p_required, true),
        coalesce(p_active, true)) returning id into made;
  else
    update public.review_questions set prompt = trim(p_prompt), kind = p_kind,
        position = coalesce(p_position, 0), required = coalesce(p_required, true),
        active = coalesce(p_active, true)
      where id = p_question and journal_id = p_journal returning id into made;
    if made is null then perform app.deny(); end if;
  end if;
  perform app.log(p_journal, null, 'review question saved');
  return made;
end $$;

-- A manager who can edit the paper may undo another person's declaration made in
-- error. Conflicts from authorship cannot be lifted.
create or replace function public.lift_conflict(p_submission uuid, p_user uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  -- The right to edit may come from an editor's appointment; the manager's
  -- appointment, which this uses, must itself be sound for this paper
  if (app.has_role(s.journal_id, array['manager']) and app.can_edit(s.id)
      and not app.role_tainted(s.id, auth.uid(), 'manager')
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

-- Lets managers notice a paper that some staff may not handle, for instance when
-- an author listed editors as co-authors. Counts only, by the same test that
-- decides access.
create or replace function public.withheld_submissions(p_journal uuid)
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
      -- Nothing about a paper the caller reviews or was reviewing: by appointing
      -- and removing people they could see whom the counts treat as conflicted
      and not exists (select 1 from public.review_assignments a
        where a.submission_id = s.id and a.reviewer_id = auth.uid()
          and (a.status in ('invited', 'accepted', 'submitted', 'recused')
               or a.accepted_at is not null))
    group by s.id
    having count(*) filter (where not app.eligible(s.id, staff.user_id)
                            or app.user_conflicted(s.id, staff.user_id)) > 0
      -- An author learns of their own paper only that nobody can handle it
      and (not app.is_author(s.id)
           or count(*) filter (where app.eligible(s.id, staff.user_id)
                               and not app.user_conflicted(s.id, staff.user_id)) = 0);
end $$;

-- Accounts are looked up only after the caller is known to be allowed to ask
create or replace function public.add_reviewer(p_journal uuid, p_email text, p_name text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare who uuid;
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  who := app.account(p_email);
  if who is null then
    raise exception 'no confirmed account has that address; ask the person to sign up first';
  end if;
  -- Changing an existing entry is for a manager with no open conflict
  if exists (select 1 from public.reviewer_pool p
             where p.journal_id = p_journal and p.user_id = who)
     and (not app.has_role(p_journal, array['manager']) or app.blocks_role_changes(p_journal))
  then raise exception 'this person is already listed'; end if;
  insert into public.reviewer_pool (journal_id, user_id, full_name)
    values (p_journal, who, p_name)
    on conflict (journal_id, user_id) do update set full_name = excluded.full_name;
  perform app.log(p_journal, null, 'reviewer listed: ' || who);
end $$;

create or replace function public.appoint(p_journal uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare who uuid;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  who := app.account(p_email);
  if who is null then
    raise exception 'no confirmed account has that address; ask the person to sign up first';
  end if;
  perform public.grant_role(p_journal, who, p_role);
end $$;
