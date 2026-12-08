-- The editorial pipeline's settings, all off until a manager chooses them; the
-- notices people expect along the way; and the article number, which
-- publication dropped.

alter table public.automation
  add column notices boolean not null default false,
  add column release_reviews boolean not null default false,
  add column clock boolean not null default false,
  add column subject_fallback boolean not null default false,
  add column nominees boolean not null default false,
  add column prepare boolean not null default false,
  -- An editor looks at a new reviewer before their first automatic invitation
  add column approve_reviewers boolean not null default false,
  add column licence text check (length(licence) <= 100 and licence !~ '[[:cntrl:]]'),
  add column first_year integer check (first_year between 1600 and 2200);

-- Who reviews every manuscript and may sign it off. Only staff read it: a name
-- here would tell authors who reviews them.
create table public.standing_reviewers (
  journal_id uuid primary key references public.journals (id),
  user_id uuid not null references auth.users (id)
);
revoke all on public.standing_reviewers from public, anon, authenticated;
alter table public.standing_reviewers enable row level security;
grant select on public.standing_reviewers to authenticated;
create policy read_standing_reviewers on public.standing_reviewers for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

-- What the journal's published policy on peer review has to say about all this
alter table public.journals add column pipeline jsonb not null default '{}';

create or replace function public.save_automation(p_journal uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  kept public.automation;
  wanted public.automation;
  one record;
  switches constant text[] := array['active', 'auto_return', 'auto_invite', 'return_early',
    'model_returns', 'model_advice', 'require_readable', 'notices', 'release_reviews', 'clock',
    'subject_fallback', 'nominees', 'prepare', 'approve_reviewers'];
  numbers constant text[] := array['reviewers', 'replace_days', 'review_days', 'open_limit'];
  said text := '';
  standing text;
  who uuid;
begin
  -- Changes take turns, as role changes do
  update public.journals set slug = slug where id = p_journal;
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change automation while you have a conflicting paper open';
  end if;
  if jsonb_typeof(p_settings) is distinct from 'object' or octet_length(p_settings::text) > 2000 then
    raise exception 'the settings are not understood';
  end if;
  -- It is one choice kept as two switches: choosing that points return
  -- manuscripts ends their being advice, without that having to be said
  if p_settings -> 'model_returns' = 'true'::jsonb and not p_settings ? 'model_advice' then
    p_settings := p_settings || '{"model_advice": false}'::jsonb;
  end if;
  for one in select x.key as k, x.value as v from jsonb_each(p_settings) x order by x.key loop
    if one.k = any (switches) then
      if jsonb_typeof(one.v) <> 'boolean' then raise exception 'the settings are not understood'; end if;
    elsif one.k = any (numbers) then
      if jsonb_typeof(one.v) <> 'number' or (one.v #>> '{}') !~ '^[0-9]{1,3}$' then
        raise exception 'give each number as a whole number';
      end if;
    elsif one.k = 'first_year' then
      if jsonb_typeof(one.v) <> 'null'
         and (jsonb_typeof(one.v) <> 'number' or (one.v #>> '{}') !~ '^[0-9]{4}$') then
        raise exception 'give the year of the first volume as four figures';
      end if;
    elsif one.k in ('licence', 'standing_reviewer') then
      if jsonb_typeof(one.v) not in ('string', 'null') then
        raise exception 'the settings are not understood';
      end if;
    else
      raise exception 'the settings are not understood';
    end if;
    said := said || case when said = '' then '' else ', ' end || one.k
      || ' ' || coalesce(one.v #>> '{}', 'none');
  end loop;
  select * into kept from public.automation a where a.journal_id = p_journal;
  if not found then
    insert into public.automation (journal_id) values (p_journal) returning * into kept;
  end if;
  if p_settings ? 'standing_reviewer' then
    standing := nullif(trim(p_settings ->> 'standing_reviewer'), '');
    if standing is null then
      delete from public.standing_reviewers where journal_id = p_journal;
    else
      select r.user_id into who from public.journal_roles r
        where r.journal_id = p_journal and r.user_id::text = standing and app.verified(r.user_id)
        limit 1;
      if who is null then
        raise exception 'the standing reviewer must be a manager or editor of this journal';
      end if;
      insert into public.standing_reviewers values (p_journal, who)
        on conflict (journal_id) do update set user_id = excluded.user_id;
    end if;
  end if;
  wanted := jsonb_populate_record(kept, p_settings - 'standing_reviewer');
  wanted.licence := nullif(trim(wanted.licence), '');
  if (wanted.reviewers between 1 and 6 and wanted.replace_days between 1 and 90
      and wanted.review_days between 3 and 180 and wanted.open_limit between 1 and 20) is not true then
    raise exception 'reviewers 1 to 6; days before an unanswered invitation is replaced 1 to 90; days for a review 3 to 180; open reviews for one person 1 to 20';
  end if;
  if wanted.model_returns and wanted.model_advice then
    raise exception 'a model''s points cannot be advice only and also return manuscripts';
  end if;
  if wanted.active and not exists (select 1 from app.screening_service) then
    raise exception 'automation needs the self-contained server, which runs the checks; this edition of the journal cannot switch it on';
  end if;
  update public.automation set active = wanted.active, auto_return = wanted.auto_return,
      auto_invite = wanted.auto_invite, return_early = wanted.return_early,
      model_returns = wanted.model_returns, model_advice = wanted.model_advice,
      require_readable = wanted.require_readable,
      reviewers = wanted.reviewers, replace_days = wanted.replace_days,
      review_days = wanted.review_days, open_limit = wanted.open_limit,
      notices = wanted.notices, release_reviews = wanted.release_reviews, clock = wanted.clock,
      subject_fallback = wanted.subject_fallback, nominees = wanted.nominees,
      prepare = wanted.prepare, approve_reviewers = wanted.approve_reviewers,
      licence = wanted.licence, first_year = wanted.first_year
    where journal_id = p_journal;
  update public.journals set pipeline = jsonb_strip_nulls(jsonb_build_object(
      'checks', case when wanted.active then true end,
      'external', case when wanted.active and (wanted.auto_invite or exists (
        select 1 from public.standing_reviewers s where s.journal_id = p_journal)) then wanted.reviewers end,
      'invites', case when wanted.active and wanted.auto_invite then true end,
      'returns', case when wanted.active and wanted.auto_return then true end,
      'assessment', case when wanted.active and exists (
        select 1 from public.standing_reviewers s where s.journal_id = p_journal) then true end,
      'release', case when wanted.active and wanted.release_reviews then true end,
      'nominations', case when wanted.active and wanted.nominees then true end,
      'approval', case when wanted.active and wanted.approve_reviewers then true end))
    where id = p_journal;
  perform app.log(p_journal, null, 'automation settings saved: ' || said);
end $$;

-- --- Notices ------------------------------------------------------------------------------

alter table public.messages
  drop constraint messages_kind_check,
  add constraint messages_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion',
     'proof', 'proof_reminder', 'proof_answer', 'preprint_requested', 'preprint_appealed',
     'preprint_released', 'preprint_declined', 'preprint_answered', 'preprint_withdrawn',
     'returned', 'screening_held', 'reviewer_short',
     'received', 'published', 'review_received', 'reviews_in', 'reviews_held', 'at_risk',
     'author_comments', 'author_reminder', 'invitation_lapsed', 'review_closed',
     'standing_notice')),
  drop constraint messages_staff_check,
  add constraint messages_staff_check
    check (kind not in ('revision', 'withdrawal', 'proof_answer', 'preprint_requested',
      'preprint_appealed', 'screening_held', 'reviewer_short', 'review_received', 'reviews_in',
      'reviews_held', 'at_risk') or to_staff);

-- Editors' notices that go to the handling editor, or, where there is none, to
-- every editor who may handle the manuscript
create function app.every_editor_kind(p_kind text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select p_kind in ('preprint_requested', 'preprint_appealed', 'screening_held', 'reviewer_short',
    'revision', 'review_received', 'reviews_in', 'reviews_held', 'at_risk')
$$;
-- The read rule of messages asks it as the person reading
revoke execute on function app.every_editor_kind(text) from public, anon, authenticated;
grant execute on function app.every_editor_kind(text) to authenticated;

drop policy read_messages on public.messages;
create policy read_messages on public.messages for select to authenticated
  using (app.can_edit(submission_id)
         and (not to_staff or sent_at is not null
              or case when app.every_editor_kind(kind)
                then app.sees_preprint_mail(submission_id, to_user, to_email, preprint_decision_id)
                else app.sees_staff_mail(submission_id, to_user, to_email) end));

create or replace function public.store_claim_mail(p_limit integer)
returns table (id uuid, to_email text, subject text, body text, journal text, reply_to text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select app.queue_due_reminders();

  -- Permission is checked again for everything meant for an editor: a conflict, a
  -- lost role, a review request or a new handling editor all end it
  update public.messages m
    set failed = true, problem = 'this person no longer handles the manuscript'
    where m.sent_at is null and not m.failed and m.to_staff
      and not case when app.every_editor_kind(m.kind)
        then app.preprint_mail_ok(m.submission_id, m.to_user, m.to_email, m.preprint_decision_id)
        else app.staff_mail_ok(m.submission_id, m.to_user, m.to_email) end;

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

-- A notice to the editors, every time it is called
create function app.notify_editors(p_submission uuid, p_kind text, p_subject text, p_words text)
returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, to_user, to_staff, kind, subject, body)
    select s.id, u.email, u.id, true, p_kind, p_subject || ' for ' || j.name,
      '"' || s.title || '" ' || p_words || ' Please sign in to look.'
    from app.preprint_addressees(p_submission, null) e (who)
    join auth.users u on u.id = e.who
    join public.submissions s on s.id = p_submission
    join public.journals j on j.id = s.journal_id
    where u.email is not null
$$;

-- A notice to one author who can sign in: the corresponding author where known.
-- The words stand where %s is the title, or "your manuscript" for an address
-- nobody has confirmed.
create function app.notify_author(p_submission uuid, p_kind text, p_subject text, p_words text)
returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, kind, subject, body)
    select s.id, a.email, p_kind, p_subject || ' for ' || j.name,
      replace(p_words, '%s',
        coalesce('"' || app.title_for(s.title, a.email) || '"', 'a manuscript that lists you as an author'))
    from public.submissions s
    join public.journals j on j.id = s.journal_id
    join public.submission_authors a on a.submission_id = s.id
      and a.user_id = app.proof_answerer(s.id)
    where s.id = p_submission and a.email is not null
    limit 1
$$;

create function app.notices_on(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.automation a
    join public.submissions s on s.journal_id = a.journal_id
    where s.id = p_submission and a.notices)
$$;

create function app.notice_of_version() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not ((old.status = 'draft' and new.status = 'submitted') or new.round > old.round)
     or not app.notices_on(new.id) then
    return new;
  end if;
  perform app.notify_author(new.id, 'received',
    case when new.round > old.round then 'Revised version received' else 'Manuscript received' end,
    case when new.round > old.round then 'The revised version of %s has arrived.'
      else '%s has arrived.' end || ' Sign in to follow it.');
  return new;
end $$;
create trigger notice_of_version after update of status, round on public.submissions
  for each row execute function app.notice_of_version();

-- As before; with notices on, a revised version without a handling editor is
-- told to every editor who may handle it
create or replace function app.on_author_change() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare what text;
begin
  if new.status = 'withdrawn' and old.status <> 'withdrawn' then what := 'withdrawal';
  elsif new.round > old.round then what := 'revision';
  else return new;
  end if;
  if what = 'revision'
     and exists (select 1 from public.automation a
                 where a.journal_id = new.journal_id and a.active and a.auto_invite)
     and exists (select 1 from public.decisions d
                 where d.submission_id = new.id and d.round = old.round and d.automatic
                   and d.withdrawn_at is null)
     -- Once reviews have come in, a later version is the editor's again
     and not exists (select 1 from public.review_assignments r
                     where r.submission_id = new.id and r.status = 'submitted')
  then return new; end if;
  if what = 'revision' and app.notices_on(new.id) then
    perform app.notify_editors(new.id, 'revision', 'Revised version received',
      'has a revised version from its authors.');
    return new;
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

-- Nobody is named: an editor reads who reviewed after signing in
create function app.notice_all_in(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  needed integer;
begin
  if not app.notices_on(p_submission) then return; end if;
  select * into s from public.submissions x where x.id = p_submission;
  if s.status not in ('submitted', 'under_review') then return; end if;
  select coalesce((select a.reviewers from public.automation a
    where a.journal_id = s.journal_id and a.active and a.auto_invite), 1) into needed;
  if exists (select 1 from public.review_assignments r where r.submission_id = s.id
       and r.round = s.round and r.status in ('invited', 'accepted'))
     or (select count(*) from public.review_assignments r where r.submission_id = s.id
       and r.round = s.round and r.status = 'submitted') < needed then
    return;
  end if;
  insert into app.screening_told values (s.id, s.round, 'reviews_in') on conflict do nothing;
  if not found then return; end if;
  perform app.notify_editors(s.id, 'reviews_in', 'All reviews are in',
    'has all the reviews it was waiting for.');
end $$;

create function app.notice_of_review() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare paper uuid := app.submission_of(new.assignment_id);
begin
  if app.notices_on(paper) then
    perform app.notify_editors(paper, 'review_received', 'Review received', 'has a new review.');
    perform app.notice_all_in(paper);
  end if;
  return new;
end $$;
create trigger notice_of_review after insert on public.reviews
  for each row execute function app.notice_of_review();

create function app.notice_of_withdrawn_request() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status in ('invited', 'accepted') and new.status in ('declined', 'cancelled', 'recused') then
    perform app.notice_all_in(new.submission_id);
  end if;
  return new;
end $$;
create trigger notice_of_withdrawn_request after update of status on public.review_assignments
  for each row execute function app.notice_of_withdrawn_request();

create function app.notice_of_publication() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not new.imported and app.notices_on(new.submission_id) then
    insert into public.messages (submission_id, to_email, kind, subject, body)
      select new.submission_id, a.email, 'published', 'Your article is published in ' || j.name,
        '"' || new.title || '" is now published.' || coalesce(' Its DOI is ' || new.doi || '.', '')
      from public.submission_authors a
      join public.journals j on j.id = new.journal_id
      where a.submission_id = new.submission_id and a.email is not null;
  end if;
  return new;
end $$;
create trigger notice_of_publication after insert on public.articles
  for each row execute function app.notice_of_publication();

-- --- The article number -------------------------------------------------------------------

create or replace function app.publish_record(
  p_submission uuid, p_expected_version integer, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  f public.files;
  d jsonb := coalesce(p_details, '{}');
begin
  if app.can_edit(s.id) is not true or s.status <> 'accepted' then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  if app.is_published(s.id) then raise exception 'this article is already published'; end if;
  if nullif(trim(d ->> 'elocation_id'), '') is not null
     and coalesce(nullif(trim(d ->> 'first_page'), ''), nullif(trim(d ->> 'last_page'), '')) is not null then
    raise exception 'give page numbers or an article number, not both';
  end if;
  select x.* into f from public.files x join app.uploads u on u.file_id = x.id
    where x.submission_id = s.id and x.kind = 'published' and x.round = s.round
      and u.stored_at is not null;
  if not found then raise exception 'upload the file readers will download'; end if;
  insert into public.articles (submission_id, journal_id, title, abstract, authors,
      volume, issue, first_page, last_page, elocation_id, doi, licence, file_path, file_extension,
      author_details, received_on, accepted_on, competing_interests, funding)
    select s.id, s.journal_id, s.title, s.abstract,
           array_agg(a.full_name order by a.position),
           nullif(trim(d ->> 'volume'), ''), nullif(trim(d ->> 'issue'), ''),
           nullif(trim(d ->> 'first_page'), ''), nullif(trim(d ->> 'last_page'), ''),
           nullif(trim(d ->> 'elocation_id'), ''),
           nullif(trim(d ->> 'doi'), ''),
           coalesce(nullif(trim(d ->> 'licence'), ''), 'CC BY 4.0'),
           f.storage_path, f.extension,
           jsonb_agg(jsonb_build_object('name', a.full_name, 'affiliation', a.affiliation,
                                        'orcid', a.orcid) order by a.position),
           s.submitted_at::date,
           (select max(x.decided_at)::date from public.decisions x
              where x.submission_id = s.id and x.decision = 'accept' and x.withdrawn_at is null),
           coalesce((select t.competing_interests from public.statements t where t.submission_id = s.id), ''),
           coalesce((select t.funding from public.statements t where t.submission_id = s.id), '')
    from public.submission_authors a where a.submission_id = s.id;
  update public.submissions set version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id, 'published');
end $$;

create or replace function app.article_doi_values(a public.articles) returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('volume', a.volume, 'issue', a.issue,
    'page', coalesce(a.elocation_id, a.first_page),
    'year', to_char(a.published_at at time zone 'UTC', 'YYYY'), 'id', app.short_id(a.submission_id))
$$;

revoke execute on function app.notify_editors(uuid, text, text, text),
  app.notify_author(uuid, text, text, text), app.notices_on(uuid), app.notice_of_version(),
  app.notice_all_in(uuid), app.notice_of_review(), app.notice_of_withdrawn_request(),
  app.notice_of_publication()
  from public, anon, authenticated;
