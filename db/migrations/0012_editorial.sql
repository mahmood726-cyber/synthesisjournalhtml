-- Messages between authors and editors on a manuscript, the journal's own review
-- questions and e-mail wording, and automatic reminders.

-- No app user reads this table: public.discussion() shows it without saying
-- which person wrote, so authors never learn who their editor is from it.
create table public.discussion (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  from_side text not null check (from_side in ('authors', 'editors')),
  sender uuid not null references auth.users (id),
  body text not null check (length(body) <= 10000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default clock_timestamp()
);
revoke all on public.discussion from public, anon, authenticated;
alter table public.discussion enable row level security;
create index on public.discussion (submission_id, created_at);

alter table public.messages
  drop constraint messages_kind_check,
  add constraint messages_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion'));

create function public.discussion(p_submission uuid)
returns table (from_side text, body text, created_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (app.is_author(p_submission) or app.can_edit(p_submission)) is not true then perform app.deny(); end if;
  return query select d.from_side, d.body, d.created_at, d.sender = auth.uid()
    from public.discussion d where d.submission_id = p_submission order by d.created_at;
end $$;

create function public.post_message(p_submission uuid, p_body text) returns void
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
    insert into public.messages (submission_id, to_email, kind, subject, body)
      select s.id, u.email, 'discussion', 'The authors sent a message to ' || j.name,
        'About "' || s.title || '":' || chr(10) || chr(10) || p_body || chr(10) || chr(10) || 'Please sign in to reply.'
      from public.handling h join auth.users u on u.id = h.editor_id
      where h.submission_id = s.id and app.handles(s.id, u.email);
  else
    insert into public.messages (submission_id, to_email, kind, subject, body)
      select s.id, a.email, 'discussion', 'A message from the editors of ' || j.name,
        'About "' || s.title || '":' || chr(10) || chr(10) || p_body || chr(10) || chr(10) || 'Please sign in to reply.'
      from public.submission_authors a where a.submission_id = s.id and a.email is not null;
  end if;
  perform app.log(s.journal_id, s.id, 'message sent by the ' || side);
end $$;

-- The journal's own questions for reviewers.
create table public.review_questions (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  position integer not null default 0,
  prompt text not null check (length(prompt) <= 500 and prompt ~ '[^[:space:]]'),
  kind text not null check (kind in ('text', 'yesno', 'scale')),
  required boolean not null default true,
  active boolean not null default true
);
revoke all on public.review_questions from public, anon, authenticated;
alter table public.review_questions enable row level security;
grant select on public.review_questions to authenticated;
create policy read_questions on public.review_questions for select to authenticated using (true);

-- Each review keeps the questions as they were asked, so that changing them
-- later cannot change what an answer means.
alter table public.reviews add column answers jsonb not null default '[]';

create function public.save_question(
  p_journal uuid, p_question uuid, p_prompt text, p_kind text, p_position integer,
  p_required boolean, p_active boolean) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare made uuid;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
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

drop function public.submit_review(uuid, text, text, text);

-- p_answers: {question id: answer}. "yesno" takes yes or no; "scale" 1 to 5.
create function public.submit_review(
  p_assignment uuid, p_to_author text, p_to_editor text, p_recommendation text,
  p_answers jsonb default '{}') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
  q public.review_questions;
  given text;
  kept jsonb := '[]';
begin
  update public.review_assignments set status = 'submitted'
    where id = p_assignment and reviewer_id = auth.uid() and status = 'accepted'
      and s.status = 'under_review' and not app.is_conflicted(s.id)
      and not (app.review_model(s.id) = 'double_anonymous'
               and app.has_role(s.journal_id, array['manager', 'editor']))
      and app.verified(auth.uid());
  if not found then perform app.deny(); end if;
  for q in select * from public.review_questions x
      where x.journal_id = s.journal_id and x.active order by x.position, x.id loop
    given := trim(coalesce(p_answers ->> q.id::text, ''));
    if given = '' then
      if q.required then raise exception 'answer every required question'; end if;
      continue;
    end if;
    if (q.kind = 'yesno' and given not in ('yes', 'no'))
       or (q.kind = 'scale' and given !~ '^[1-5]$') or length(given) > 5000 then
      raise exception 'an answer to a question is not in the expected form';
    end if;
    kept := kept || jsonb_build_array(jsonb_build_object('prompt', q.prompt, 'kind', q.kind, 'answer', given));
  end loop;
  insert into public.reviews (assignment_id, comments_to_author, comments_to_editor, recommendation, answers)
    values (p_assignment, p_to_author, coalesce(p_to_editor, ''), p_recommendation, kept);
  perform app.log(s.journal_id, s.id, 'review submitted');
end $$;

-- A journal's own wording for the e-mails it sends.
create table public.message_templates (
  journal_id uuid not null references public.journals (id),
  kind text not null check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion')),
  subject text not null check (length(subject) <= 200 and subject !~ '[[:cntrl:]]'),
  body text not null check (length(body) <= 5000),
  primary key (journal_id, kind)
);
revoke all on public.message_templates from public, anon, authenticated;
alter table public.message_templates enable row level security;
grant select on public.message_templates to authenticated;
create policy read_templates on public.message_templates for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

-- Empty subject and body bring back the standard wording.
create function public.save_template(p_journal uuid, p_kind text, p_subject text, p_body text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  subject_ text := coalesce(trim(p_subject), '');
  body_ text := coalesce(p_body, '');
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if subject_ = '' and trim(body_) = '' then
    delete from public.message_templates where journal_id = p_journal and kind = p_kind;
  else
    insert into public.message_templates values (p_journal, p_kind, subject_, body_)
      on conflict (journal_id, kind) do update set subject = excluded.subject, body = excluded.body;
  end if;
  perform app.log(p_journal, null, 'e-mail wording changed');
end $$;

-- {journal} and {title} are filled in, and {message} is the standard text, which
-- holds the due date or the decision letter. A text without {message} has it
-- added at the end, so that nothing the reader needs is lost.
create function app.apply_template() returns trigger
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
  select j.name, s.title into journal_name, paper_title from public.submissions s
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
create trigger apply_template before insert on public.messages
  for each row execute function app.apply_template();

-- Where automatic e-mail is on: one nudge for an unanswered invitation after five
-- days, one three days before a review is due, and one a week once it is late.
-- Never more than four to one person about one paper.
create function app.queue_due_reminders() returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, kind, subject, body)
  select a.submission_id, u.email, 'reminder',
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

create or replace function public.store_claim_mail(p_limit integer)
returns table (id uuid, to_email text, subject text, body text, journal text, reply_to text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select app.queue_due_reminders();

  -- A notice for someone who no longer handles the paper is not sent
  update public.messages m
    set failed = true, problem = 'this person no longer handles the manuscript'
    where m.sent_at is null and not m.failed and m.kind in ('revision', 'withdrawal')
      and not app.handles(m.submission_id, m.to_email);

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

revoke execute on function
  public.discussion(uuid), public.post_message(uuid, text),
  public.save_question(uuid, uuid, text, text, integer, boolean, boolean),
  public.submit_review(uuid, text, text, text, jsonb),
  public.save_template(uuid, text, text, text), app.apply_template(), app.queue_due_reminders()
  from public, anon, authenticated;
grant execute on function
  public.discussion(uuid), public.post_message(uuid, text),
  public.save_question(uuid, uuid, text, text, integer, boolean, boolean),
  public.submit_review(uuid, text, text, text, jsonb),
  public.save_template(uuid, text, text, text)
to authenticated;
