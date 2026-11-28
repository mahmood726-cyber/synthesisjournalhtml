-- Who each waiting message is for, checked again when it is sent; a limit on the
-- authors of a manuscript; and no submitter's title in mail to an address that no
-- account has confirmed. (Security review of 2026-11-28: M1, M2 and the request
-- that was still sent after the reviewer's address changed.)

alter table public.messages
  -- The account written to. Empty for authors, who are written to as listed.
  add column to_user uuid references auth.users (id),
  -- For the editor who handles the paper, and only while they still do
  add column to_staff boolean not null default false;

-- Messages already waiting. One to an editor is any notice, and any manuscript
-- message to an address that is not a listed author's.
update public.messages m set to_staff = true
  where m.kind in ('revision', 'withdrawal')
     or (m.kind = 'discussion' and not exists (
          select 1 from public.submission_authors a
          where a.submission_id = m.submission_id and a.email = m.to_email));

-- Where the account cannot be told, it stays empty and the message is not sent
update public.messages m set to_user = h.editor_id
  from public.handling h, auth.users u
  where m.to_staff and m.sent_at is null and h.submission_id = m.submission_id
    and u.id = h.editor_id and u.email = m.to_email;

update public.messages m set to_user = a.reviewer_id
  from public.review_assignments a, auth.users u
  where m.sent_at is null and m.kind in ('invitation', 'reminder')
    and a.submission_id = m.submission_id and a.status in ('invited', 'accepted')
    and u.id = a.reviewer_id and u.email = m.to_email;

-- A waiting request that matches no open one may be a cancelled one. It can be
-- prepared again; a sent one cannot be taken back.
delete from public.messages m
  where m.sent_at is null and m.kind in ('invitation', 'reminder') and m.to_user is null;

alter table public.messages
  add constraint messages_staff_check
    check (kind not in ('revision', 'withdrawal') or to_staff);

-- Whether the message's reader is still the editor who handles the paper
create function app.staff_mail_ok(p_submission uuid, p_user uuid, p_email text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.handles(p_submission, p_email) and exists (
    select 1 from public.handling h
    where h.submission_id = p_submission and h.editor_id = p_user)
$$;

-- The same, for the read rule: it answers only the paper's editors
create function app.sees_staff_mail(p_submission uuid, p_user uuid, p_email text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.can_edit(p_submission) and app.staff_mail_ok(p_submission, p_user, p_email)
$$;

-- Messages are also sent by hand from this list, so one that must no longer go to
-- its reader is not offered. What was sent stays on record.
drop policy read_messages on public.messages;
create policy read_messages on public.messages for select to authenticated
  using (app.can_edit(submission_id)
         and (not to_staff or sent_at is not null
              or app.sees_staff_mail(submission_id, to_user, to_email)));

create or replace function app.queue(p_submission uuid, p_to uuid, p_kind text, p_due date) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, to_user, kind, subject, body)
  select s.id, u.email, u.id, p_kind,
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

create or replace function app.on_invitation() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.status = 'invited' and (tg_op = 'INSERT' or old.status <> 'invited') then
    perform app.queue(new.submission_id, new.reviewer_id, 'invitation', new.due_date);
  elsif new.status not in ('invited', 'accepted') then
    -- Never leave a request waiting to be sent after it has ended, even if the
    -- reviewer's address has changed since it was prepared
    delete from public.messages m using auth.users u
      where u.id = new.reviewer_id and m.submission_id = new.submission_id
        and (m.to_user = u.id or m.to_email = u.email)
        and m.kind in ('invitation', 'reminder') and m.sent_at is null;
  end if;
  return new;
end $$;

create or replace function app.queue_due_reminders() returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, to_user, kind, subject, body)
  select a.submission_id, u.email, u.id, 'reminder',
    'Reminder: your review for ' || j.name,
    case
      when a.due_date < current_date then
        'Your review of "' || s.title || '" was due on ' || to_char(a.due_date, 'FMDD Mon YYYY')
        || '. Please sign in to send it, or tell us if you cannot.'
      when a.status = 'invited' then
        'We have not heard from you about reviewing "' || s.title || '", due on '
        || to_char(a.due_date, 'FMDD Mon YYYY') || '. Please sign in to accept or decline.'
      else
        'Your review of "' || s.title || '" is due on ' || to_char(a.due_date, 'FMDD Mon YYYY') || '.'
    end
  from public.review_assignments a
  join public.submissions s on s.id = a.submission_id
  join public.journals j on j.id = s.journal_id
  join auth.users u on u.id = a.reviewer_id
  where j.mail_since is not null and u.email is not null
    and s.status in ('submitted', 'under_review') and a.round = s.round
    and not app.user_conflicted(s.id, a.reviewer_id)
    and (
      (a.status in ('invited', 'accepted') and a.due_date < current_date)
      or (a.status = 'invited' and a.invited_at < now() - interval '5 days' and a.due_date >= current_date)
      or (a.status = 'accepted' and a.due_date between current_date and current_date + 3))
    and not exists (select 1 from public.messages m
      where m.submission_id = s.id and m.to_email = u.email
        and m.kind in ('invitation', 'reminder')
        and m.created_at > now() - case when a.due_date < current_date
          then interval '7 days' else interval '4 days' end)
    and (select count(*) from public.messages m
      where m.submission_id = s.id and m.to_email = u.email and m.kind = 'reminder') < 4
$$;

create or replace function app.on_author_change() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare what text;
begin
  if new.status = 'withdrawn' and old.status <> 'withdrawn' then what := 'withdrawal';
  elsif new.round > old.round then what := 'revision';
  else return new;
  end if;
  insert into public.messages (submission_id, to_email, to_user, to_staff, kind, subject, body)
    select new.id, u.email, u.id, true, what,
      case what when 'revision' then 'Revised version received for ' || j.name
                else 'Manuscript withdrawn from ' || j.name end,
      case what
        when 'revision' then 'The authors sent a revised version of "' || new.title
          || '". Please sign in to read it.'
        else 'The authors withdrew "' || new.title || '". No further work is needed.' end
    from public.handling h
    join auth.users u on u.id = h.editor_id
    join public.journals j on j.id = new.journal_id
    where h.submission_id = new.id and app.handles(new.id, u.email);
  return new;
end $$;

create or replace function public.store_claim_mail(p_limit integer)
returns table (id uuid, to_email text, subject text, body text, journal text, reply_to text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select app.queue_due_reminders();

  -- Permission is checked again for everything meant for an editor: a conflict, a
  -- lost role, a review request or a new handling editor all end it
  update public.messages m
    set failed = true, problem = 'this person no longer handles the manuscript'
    where m.sent_at is null and not m.failed and m.to_staff
      and not app.staff_mail_ok(m.submission_id, m.to_user, m.to_email);

  with due as (
    select m.id from public.messages m
    join public.submissions s on s.id = m.submission_id
    join public.journals j on j.id = s.journal_id
    where m.sent_at is null and not m.failed
      and m.created_at >= j.mail_since
      and m.send_after <= clock_timestamp()
      and (m.tried_at is null or m.tried_at < clock_timestamp() - interval '10 minutes')
    order by m.send_after, m.id
    limit least(greatest(p_limit, 0), 50)
    for update of m skip locked),
  claimed as (
    update public.messages m set tried_at = clock_timestamp(), attempts = m.attempts + 1
    from due where m.id = due.id
    returning m.id, m.submission_id, m.to_email, m.subject, m.body, m.send_after)
  select c.id, c.to_email, c.subject, c.body, j.name, j.contact_email
  from claimed c
  join public.submissions s on s.id = c.submission_id
  join public.journals j on j.id = s.journal_id
  order by c.send_after, c.id
$$;

-- A manuscript's title is typed by whoever submits it, and so are the addresses of
-- the co-authors. Until an address is known to belong to an account, mail to it
-- carries nothing the submitter wrote.
create function app.title_for(p_title text, p_email text) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select p_title where exists (
    select 1 from auth.users u
    where lower(trim(u.email)) = lower(trim(p_email)) and u.email_confirmed_at is not null)
$$;

create or replace function app.on_decision() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into public.messages (submission_id, to_email, kind, subject, body)
    select s.id, a.email, 'decision', 'Decision on your manuscript',
      'A decision has been made on '
      || coalesce('"' || app.title_for(s.title, a.email) || '"', 'a manuscript that lists you as an author')
      || '.' || chr(10) || chr(10)
      || new.letter_to_author || chr(10) || chr(10) || 'Sign in to read any reviewer comments.'
    from public.submissions s
    join public.submission_authors a on a.submission_id = s.id
    where s.id = new.submission_id;
  return new;
end $$;

create or replace function public.post_message(p_submission uuid, p_body text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  side text;
  j public.journals;
begin
  if app.verified(auth.uid()) is not true or s.status = 'draft' then perform app.deny(); end if;
  if app.is_author(s.id) then side := 'authors';
  elsif app.can_edit(s.id) then side := 'editors';
  else perform app.deny();
  end if;
  if (select count(*) from public.discussion d where d.submission_id = s.id and d.from_side = side
      and d.created_at > clock_timestamp() - interval '1 hour') >= 20 then
    raise exception 'too many messages in one hour; please wait';
  end if;
  insert into public.discussion (submission_id, from_side, sender, body)
    values (s.id, side, auth.uid(), p_body);
  select * into j from public.journals x where x.id = s.journal_id;
  if side = 'authors' then
    insert into public.messages (submission_id, to_email, to_user, to_staff, kind, subject, body)
      select s.id, u.email, u.id, true, 'discussion', 'The authors sent a message to ' || j.name,
        'About "' || s.title || '":' || chr(10) || chr(10) || p_body || chr(10) || chr(10) || 'Please sign in to reply.'
      from public.handling h join auth.users u on u.id = h.editor_id
      where h.submission_id = s.id and app.handles(s.id, u.email);
  else
    insert into public.messages (submission_id, to_email, kind, subject, body)
      select s.id, a.email, 'discussion', 'A message from the editors of ' || j.name,
        'About '
        || coalesce('"' || app.title_for(s.title, a.email) || '"', 'a manuscript that lists you as an author')
        || ':' || chr(10) || chr(10) || p_body || chr(10) || chr(10) || 'Please sign in to reply.'
      from public.submission_authors a where a.submission_id = s.id and a.email is not null;
  end if;
  perform app.log(s.journal_id, s.id, 'message sent by the ' || side);
end $$;

-- As before, but {title} follows the same rule as the standard wording
create or replace function app.apply_template() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  t public.message_templates;
  journal_name text;
  paper_title text;
  wording text;
begin
  select m.* into t from public.message_templates m
    join public.submissions s on s.journal_id = m.journal_id
    where s.id = new.submission_id and m.kind = new.kind;
  if not found then return new; end if;
  select j.name, coalesce(app.title_for(s.title, new.to_email), 'a manuscript that lists you as an author')
    into journal_name, paper_title from public.submissions s
    join public.journals j on j.id = s.journal_id where s.id = new.submission_id;
  if t.subject <> '' then
    new.subject := left(regexp_replace(
      replace(replace(t.subject, '{journal}', journal_name), '{title}', paper_title),
      '[[:cntrl:]]+', ' ', 'g'), 300);
  end if;
  if trim(t.body) <> '' then
    wording := case when strpos(t.body, '{message}') > 0 then t.body
                    else t.body || chr(10) || chr(10) || '{message}' end;
    -- The message goes in last, so nothing inside it is filled in again
    wording := replace(wording, '{message}', chr(1));
    wording := replace(replace(wording, '{journal}', journal_name), '{title}', paper_title);
    new.body := replace(wording, chr(1), new.body);
  end if;
  return new;
end $$;

-- Every co-author is written to, so a list without end would let one submission
-- send mail to any number of strangers. Imported articles, which are already
-- public and are never written about, keep every name.
create function app.limit_authors() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (select count(*) from public.submission_authors a where a.submission_id = new.submission_id) >= 100
     and not exists (select 1 from app.imports i
                     where i.submission_id = new.submission_id and i.done_at is not null)
  then
    raise exception 'a manuscript can list at most 100 authors; name the group and list those who answer for it';
  end if;
  return new;
end $$;
create trigger limit_authors before insert on public.submission_authors
  for each row execute function app.limit_authors();

-- A draft made before the limit is brought within it before it is sent
create function app.check_author_count() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'draft' and new.status = 'submitted'
     and (select count(*) from public.submission_authors a where a.submission_id = new.id) > 100
  then raise exception 'a manuscript can list at most 100 authors'; end if;
  return new;
end $$;
create trigger check_author_count before update of status on public.submissions
  for each row execute function app.check_author_count();

revoke execute on function
  app.staff_mail_ok(uuid, uuid, text), app.sees_staff_mail(uuid, uuid, text),
  app.title_for(text, text), app.limit_authors(), app.check_author_count()
  from public, anon, authenticated;
grant execute on function app.sees_staff_mail(uuid, uuid, text) to authenticated;
