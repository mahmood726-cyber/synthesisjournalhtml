-- Sending the prepared messages. Off until a manager switches it on, and then
-- only for messages prepared afterwards, so that old ones never go out at once.
-- Also: the handling editor is told of a revised version or a withdrawal.

alter table public.journals add column mail_since timestamptz;

alter table public.messages
  drop constraint messages_kind_check,
  add constraint messages_kind_check
    check (kind in ('invitation', 'reminder', 'decision', 'revision', 'withdrawal')),
  add column send_after timestamptz not null default clock_timestamp(),
  add column attempts integer not null default 0,
  add column tried_at timestamptz,
  add column failed boolean not null default false,
  add column problem text check (length(problem) <= 300);

-- A decision waits a quarter of an hour: taking it back removes the message.
create function app.hold_decision() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.kind = 'decision' then
    new.send_after := clock_timestamp() + interval '15 minutes';
  end if;
  return new;
end $$;
create trigger hold_decision before insert on public.messages
  for each row execute function app.hold_decision();

-- Whether this address is still the editor who handles the paper and may open it.
create function app.handles(p_submission uuid, p_email text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.handling h
    join auth.users u on u.id = h.editor_id
    where h.submission_id = p_submission and u.email = p_email
      and app.eligible(p_submission, h.editor_id)
      and not app.user_conflicted(p_submission, h.editor_id))
$$;

create function app.on_author_change() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare what text;
begin
  if new.status = 'withdrawn' and old.status <> 'withdrawn' then what := 'withdrawal';
  elsif new.round > old.round then what := 'revision';
  else return new;
  end if;
  insert into public.messages (submission_id, to_email, kind, subject, body)
    select new.id, u.email, what,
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
create trigger on_author_change after update of status, round on public.submissions
  for each row execute function app.on_author_change();

create function public.set_automatic_mail(p_journal uuid, p_on boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true or p_on is null then
    perform app.deny();
  end if;
  update public.journals
    set mail_since = case when p_on then coalesce(mail_since, clock_timestamp()) end
    where id = p_journal;
  perform app.log(p_journal, null,
    'automatic e-mail switched ' || case when p_on then 'on' else 'off' end);
end $$;

-- For a message that could not be sent, once its cause has been put right.
create function public.retry_message(p_message uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update public.messages
    set failed = false, attempts = 0, tried_at = null, problem = null
    where id = p_message and failed and sent_at is null and app.can_edit(submission_id);
  if not found then perform app.deny(); end if;
end $$;

-- The next two are for the mail function alone, using the service's secret key.

-- Hands out messages that are due. Each is set aside for ten minutes, so that two
-- runs at once cannot send the same one.
create function public.store_claim_mail(p_limit integer)
returns table (id uuid, to_email text, subject text, body text, journal text, reply_to text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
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

-- sent: it left. retry: try later, at most eight times. failed: it never will.
-- wait: the service or its setup is at fault, so this attempt does not count.
create function public.store_mail_result(p_message uuid, p_outcome text, p_problem text default null)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (p_outcome in ('sent', 'retry', 'failed', 'wait')) is not true then
    raise exception 'unknown outcome';
  end if;
  update public.messages set
      sent_at = case when p_outcome = 'sent' then clock_timestamp() end,
      attempts = case when p_outcome = 'wait' then greatest(attempts - 1, 0) else attempts end,
      failed = p_outcome = 'failed' or (p_outcome = 'retry' and attempts >= 8),
      problem = case when p_outcome <> 'sent' then left(p_problem, 300) end
    where id = p_message and sent_at is null;
end $$;

revoke execute on function
  app.hold_decision(), app.handles(uuid, text), app.on_author_change(),
  public.set_automatic_mail(uuid, boolean), public.retry_message(uuid),
  public.store_claim_mail(integer), public.store_mail_result(uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.set_automatic_mail(uuid, boolean), public.retry_message(uuid)
to authenticated;
grant execute on function
  public.store_claim_mail(integer), public.store_mail_result(uuid, text, text)
to service_role;
