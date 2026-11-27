-- Managing the people of a journal, who handles each paper, and e-mails waiting
-- to be sent. Nothing here sends e-mail: an editor sends from the list, or a
-- hosted mail function can later read it.

-- Finds a confirmed account by address, for people who may add it to the journal.
create function app.account(p_email text) returns uuid
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare found_ids uuid[];
begin
  select array_agg(u.id) into found_ids from auth.users u
    where lower(trim(u.email)) = lower(trim(p_email)) and u.email_confirmed_at is not null;
  if cardinality(found_ids) > 1 then
    raise exception 'more than one account has that address; ask the person to keep one';
  end if;
  return found_ids[1];
end $$;

create function public.add_reviewer(p_journal uuid, p_email text, p_name text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare who uuid := app.account(p_email);
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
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

create function public.remove_reviewer(p_journal uuid, p_user uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (app.has_role(p_journal, array['manager'])
      and not app.blocks_role_changes(p_journal)) is not true then perform app.deny(); end if;
  delete from public.reviewer_pool where journal_id = p_journal and user_id = p_user;
  if found then perform app.log(p_journal, null, 'reviewer unlisted: ' || p_user); end if;
end $$;

create function public.appoint(p_journal uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare who uuid := app.account(p_email);
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if who is null then
    raise exception 'no confirmed account has that address; ask the person to sign up first';
  end if;
  perform public.grant_role(p_journal, who, p_role);
end $$;

create function public.journal_people(p_journal uuid)
returns table (user_id uuid, name text, email text, role text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  return query
    select r.user_id, p.full_name, u.email::text, r.role
    from public.journal_roles r
    join auth.users u on u.id = r.user_id
    left join public.reviewer_pool p on p.journal_id = r.journal_id and p.user_id = r.user_id
    where r.journal_id = p_journal
    union all
    select p.user_id, p.full_name, u.email::text, 'reviewer'
    from public.reviewer_pool p join auth.users u on u.id = p.user_id
    where p.journal_id = p_journal
    order by 4, 3;
end $$;

-- Kept apart from the paper so that authors and reviewers cannot read it.
create table public.handling (
  submission_id uuid primary key references public.submissions (id),
  editor_id uuid not null references auth.users (id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  to_email text not null,
  kind text not null check (kind in ('invitation', 'reminder', 'decision')),
  subject text not null,
  body text not null,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz
);

revoke all on public.handling, public.messages from public, anon, authenticated;
alter table public.handling enable row level security;
alter table public.messages enable row level security;
grant select on public.handling, public.messages to authenticated;
create policy read_handling on public.handling for select to authenticated
  using (app.can_edit(submission_id));
-- A message names its reader, so only the paper's editors may see it.
create policy read_messages on public.messages for select to authenticated
  using (app.can_edit(submission_id));

create function public.assign_editor(p_submission uuid, p_editor uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  if p_editor is null then
    delete from public.handling where submission_id = s.id;
  elsif (app.eligible(s.id, p_editor) and not app.user_conflicted(s.id, p_editor)) is not true then
    raise exception 'choose a member of staff without a conflict on this paper';
  else
    insert into public.handling values (s.id, p_editor)
      on conflict (submission_id) do update set editor_id = excluded.editor_id;
  end if;
  perform app.log(s.journal_id, s.id, 'handling editor changed');
end $$;

create function app.queue(p_submission uuid, p_to uuid, p_kind text, p_due date) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, kind, subject, body)
  select s.id, u.email, p_kind,
    case p_kind when 'invitation' then 'Invitation to review for ' || j.name
                else 'Reminder: your review for ' || j.name end,
    case p_kind
      when 'invitation' then 'Would you review the manuscript "' || s.title || '"? '
        || 'Please sign in to accept or decline. The review is due on ' || to_char(p_due, 'FMDD Mon YYYY') || '.'
      else 'Your review of "' || s.title || '" was due on ' || to_char(p_due, 'FMDD Mon YYYY')
        || '. Please sign in to send it, or tell us if you cannot.' end
  from public.submissions s
  join public.journals j on j.id = s.journal_id
  join auth.users u on u.id = p_to
  where s.id = p_submission and u.email is not null
$$;

create function app.on_invitation() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.status = 'invited' and (tg_op = 'INSERT' or old.status <> 'invited') then
    perform app.queue(new.submission_id, new.reviewer_id, 'invitation', new.due_date);
  elsif new.status not in ('invited', 'accepted') then
    -- Never leave a request waiting to be sent after it has ended
    delete from public.messages m using auth.users u
      where u.id = new.reviewer_id and m.submission_id = new.submission_id
        and m.to_email = u.email and m.kind in ('invitation', 'reminder') and m.sent_at is null;
  end if;
  return new;
end $$;
create trigger on_invitation after insert or update of status on public.review_assignments
  for each row execute function app.on_invitation();

create function app.on_decision() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into public.messages (submission_id, to_email, kind, subject, body)
    select s.id, a.email, 'decision', 'Decision on your manuscript',
      'A decision has been made on "' || s.title || '".' || chr(10) || chr(10)
      || new.letter_to_author || chr(10) || chr(10) || 'Sign in to read any reviewer comments.'
    from public.submissions s
    join public.submission_authors a on a.submission_id = s.id
    where s.id = new.submission_id;
  return new;
end $$;
create trigger on_decision after insert on public.decisions
  for each row execute function app.on_decision();

-- One reminder per late request per week, for the papers the caller edits.
create function public.queue_reminders(p_journal uuid) returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  r record;
  made integer := 0;
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  perform 1 from public.journals where id = p_journal for update;
  for r in
    select a.submission_id, a.reviewer_id, a.due_date, u.email
    from public.review_assignments a
    join public.submissions s on s.id = a.submission_id
    join auth.users u on u.id = a.reviewer_id
    where s.journal_id = p_journal and s.status in ('submitted', 'under_review')
      and a.status in ('invited', 'accepted') and a.due_date < current_date
      and app.can_edit(s.id)
      and not exists (select 1 from public.messages m
        where m.submission_id = a.submission_id and m.to_email = u.email
          and m.kind = 'reminder' and m.created_at > now() - interval '7 days')
  loop
    perform app.queue(r.submission_id, r.reviewer_id, 'reminder', r.due_date);
    made := made + 1;
  end loop;
  return made;
end $$;

create function public.mark_sent(p_message uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update public.messages set sent_at = clock_timestamp()
    where id = p_message and sent_at is null and app.can_edit(submission_id);
  if not found then perform app.deny(); end if;
end $$;

revoke execute on function
  app.account(text), app.queue(uuid, uuid, text, date), app.on_invitation(), app.on_decision(),
  public.add_reviewer(uuid, text, text), public.remove_reviewer(uuid, uuid),
  public.appoint(uuid, text, text), public.journal_people(uuid), public.assign_editor(uuid, uuid),
  public.queue_reminders(uuid), public.mark_sent(uuid)
  from public, anon, authenticated;
grant execute on function
  public.add_reviewer(uuid, text, text), public.remove_reviewer(uuid, uuid),
  public.appoint(uuid, text, text), public.journal_people(uuid), public.assign_editor(uuid, uuid),
  public.queue_reminders(uuid), public.mark_sent(uuid)
to authenticated;
