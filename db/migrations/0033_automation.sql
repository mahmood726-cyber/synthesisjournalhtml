-- The near-automatic journal, first part (docs/automation.md): switches a
-- manager sets, the screening engine's unfinished work and reports, automatic
-- return of failing papers, a reviewers' pledge and automatic invitations.
--
-- Everything is off until switched on, and it can be switched on only where the
-- self-contained server, which runs the checks, has announced itself.
--
-- Functions named app.system_* are for that server alone. No visitor, nobody
-- signed in and no hosted service may run them, and each also refuses where a
-- person is named or a person's database role is in force. Each can be run again
-- after a restart without doing anything twice. Nothing here rejects a paper.

-- --- Switches ---------------------------------------------------------------------

create table public.automation (
  journal_id uuid primary key references public.journals (id),
  active boolean not null default false,
  auto_return boolean not null default false,
  auto_invite boolean not null default false,
  -- Send a rule problem back at once, without waiting for the model
  return_early boolean not null default false,
  -- Whether a model's points may send a manuscript back by themselves
  model_returns boolean not null default false,
  -- PDF text is not read, so with automation on a Word or text file is asked for
  require_readable boolean not null default true,
  reviewers integer not null default 2 check (reviewers between 1 and 6),
  replace_days integer not null default 7 check (replace_days between 1 and 90),
  review_days integer not null default 21 check (review_days between 3 and 180),
  -- Most invitations and reviews one person may have open when asked again
  open_limit integer not null default 2 check (open_limit between 1 and 20)
);
revoke all on public.automation from public, anon, authenticated;
alter table public.automation enable row level security;
grant select on public.automation to authenticated;
-- Nothing secret: authors have to know what will happen to what they send
create policy read_automation on public.automation for select to authenticated using (true);

-- What the server last said about itself. No row: no server that screens.
create table app.screening_service (
  only_row boolean primary key default true check (only_row),
  model_set boolean not null,
  model text,
  retraction boolean not null,
  -- Whether the model answered when last tried; null where not known
  reachable boolean,
  why text,
  seen_at timestamptz not null default clock_timestamp()
);

-- --- The engine's unfinished and finished work -------------------------------------

-- Kept by the server alone (server/screening-store.mjs). While a manuscript is
-- being read its text is here; afterwards the reports are. No app user reads it.
create table app.screening_jobs (
  id text primary key check (id ~ '^(screen|review|revision)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,4}$'),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  kind text not null check (kind in ('screen', 'review', 'revision')),
  round integer not null check (round > 0),
  -- Held as text: a manuscript or a model may use characters jsonb refuses
  job text not null,
  prepared text,
  set_aside boolean not null default false,
  saved_at timestamptz not null default clock_timestamp()
);
create table app.screening_answers (
  job_id text not null references app.screening_jobs (id) on delete cascade,
  name text not null,
  answer text not null,
  primary key (job_id, name)
);

-- --- Where each version stands -------------------------------------------------------

-- One for each version sent while automation is on. Authors and the paper's
-- editors read it; it says nothing about why.
create table public.screening_states (
  submission_id uuid not null references public.submissions (id),
  round integer not null check (round > 0),
  state text not null default 'reading'
    check (state in ('reading', 'returned', 'passed', 'held')),
  -- False once an editor has set it
  automatic boolean not null default true,
  disputed boolean not null default false,
  -- Whether the report of the checks has arrived
  reported boolean not null default false,
  attempt integer not null default 1,
  -- Still being read, and the model is not answering
  waiting boolean not null default false,
  since timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);

-- The authors' report. Authors see it only once it is released to them.
create table public.author_reports (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  report jsonb not null check (jsonb_typeof(report) = 'object'),
  released boolean not null default false,
  made_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);

-- The editors' report. Read only through public.screening_report, which names an
-- unpublished manuscript only to somebody who may open it. The report itself
-- holds no title of another manuscript: "others" says which each marker means.
create table app.editor_reports (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  outcome text not null,
  report jsonb not null,
  others jsonb not null default '{}',
  early boolean not null default false,
  made_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);

-- Points an author says do not apply. Editors read them once sent.
create table public.screening_disputes (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  key text not null,
  title text not null,
  why text not null check (app.typed(to_jsonb(why), 500) and not app.blank(why)),
  sent boolean not null default false,
  -- True where it went with a new version, which therefore goes to an editor
  forward boolean not null default false,
  disputed_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round, key)
);

-- Whether the copy reviewers would see names an author: found by the server, or
-- settled by an editor who read it. Bound to the file's contents.
create table public.copy_checks (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  sha256 text not null,
  ok boolean not null,
  found jsonb not null default '[]' check (jsonb_typeof(found) = 'array'),
  confirmed_by uuid references auth.users (id),
  checked_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round, sha256)
);

create table public.automatic_invitations (
  assignment_id uuid primary key references public.review_assignments (id),
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  invited_at timestamptz not null,
  expired_at timestamptz
);

-- Why a paper that passed has not got its reviewers
create table public.invitation_gaps (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  missing integer not null check (missing > 0),
  reason text not null check (reason in ('nobody', 'names', 'unread', 'no_copy')),
  since timestamptz not null default clock_timestamp(),
  -- When it was last tried, so that a standing gap is not looked into all the time
  tried_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);

-- So that each notice to editors goes once for each version
create table app.screening_told (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  kind text not null,
  primary key (submission_id, round, kind)
);

revoke all on public.screening_states, public.author_reports, public.screening_disputes,
  public.copy_checks, public.automatic_invitations, public.invitation_gaps,
  app.screening_service, app.screening_jobs, app.screening_answers, app.editor_reports,
  app.screening_told from public, anon, authenticated;
alter table public.screening_states enable row level security;
alter table public.author_reports enable row level security;
alter table public.screening_disputes enable row level security;
alter table public.copy_checks enable row level security;
alter table public.automatic_invitations enable row level security;
alter table public.invitation_gaps enable row level security;
grant select on public.screening_states, public.author_reports, public.screening_disputes,
  public.copy_checks, public.automatic_invitations, public.invitation_gaps to authenticated;
create policy read_screening_states on public.screening_states for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id)));
create policy read_author_reports on public.author_reports for select to authenticated
  using ((released and app.is_author(submission_id))
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id)));
create policy read_disputes on public.screening_disputes for select to authenticated
  using (app.is_author(submission_id) or (sent and app.can_edit(submission_id)));
create policy read_copy_checks on public.copy_checks for select to authenticated
  using (app.can_edit(submission_id));
create policy read_automatic_invitations on public.automatic_invitations for select to authenticated
  using (app.can_edit(submission_id));
create policy read_invitation_gaps on public.invitation_gaps for select to authenticated
  using (app.can_edit(submission_id));

-- --- The reviewers' pledge ------------------------------------------------------------

-- The screens show these words and send them back, so that what is recorded is
-- what was read. app/statements.js holds the same.
create function app.pledge_wording() returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select 'I agree to review at least four other manuscripts for this journal and to join its '
    || 'reviewer list. I may decline one I should not review, and I can pause or leave the list '
    || 'on my own page.'
$$;

create table public.review_pledges (
  submission_id uuid not null references public.submissions (id),
  user_id uuid not null references auth.users (id),
  journal_id uuid not null references public.journals (id),
  wording text not null,
  papers integer not null default 4,
  subjects text[] not null default '{}',
  agreed_at timestamptz not null default clock_timestamp(),
  -- Set when the manuscript is sent, which is when the person joins the list
  joined_at timestamptz,
  primary key (submission_id, user_id)
);

create table public.reviewer_standing (
  journal_id uuid not null references public.journals (id),
  user_id uuid not null references auth.users (id),
  standing text not null check (standing in ('active', 'paused', 'left')),
  changed_at timestamptz not null default clock_timestamp(),
  primary key (journal_id, user_id)
);

revoke all on public.review_pledges, public.reviewer_standing from public, anon, authenticated;
alter table public.review_pledges enable row level security;
alter table public.reviewer_standing enable row level security;
grant select on public.review_pledges, public.reviewer_standing to authenticated;
-- A pledge is tied to a manuscript, so only its maker reads it; staff are given
-- counts by public.reviewer_commitments
create policy read_pledges on public.review_pledges for select to authenticated
  using (user_id = auth.uid());
create policy read_standing on public.reviewer_standing for select to authenticated
  using (user_id = auth.uid() or app.has_role(journal_id, array['manager', 'editor']));

create function app.standing(p_journal uuid, p_user uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select x.standing from public.reviewer_standing x
    where x.journal_id = p_journal and x.user_id = p_user), 'active')
$$;

create function public.pledge_review(p_submission uuid, p_words text, p_subjects text[] default '{}')
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  words text[];
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  if not exists (select 1 from public.automation a
      where a.journal_id = s.journal_id and a.active and a.auto_invite) then
    raise exception 'this journal does not ask for a promise to review';
  end if;
  if p_words is distinct from app.pledge_wording() then
    raise exception 'agree to review at least four other manuscripts, as it is worded now; reload the page to read it';
  end if;
  if cardinality(p_subjects) > 200 then raise exception 'give at most thirty subjects'; end if;
  words := app.keywords(coalesce(p_subjects, '{}'));
  if cardinality(words) > 30 then raise exception 'give at most thirty subjects'; end if;
  insert into public.review_pledges (submission_id, user_id, journal_id, wording, subjects)
    values (s.id, auth.uid(), s.journal_id, p_words, words)
    on conflict (submission_id, user_id) do update
      set wording = excluded.wording, subjects = excluded.subjects, agreed_at = clock_timestamp();
  perform app.log(s.journal_id, s.id, 'promise to review agreed: ' || p_words);
end $$;

-- Whether the person may be asked at all
create function app.respect_standing() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.status <> 'invited' then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status = 'invited' then return new; end if;
  end if;
  if exists (select 1 from public.submissions s
      where s.id = new.submission_id and app.standing(s.journal_id, new.reviewer_id) <> 'active') then
    raise exception 'this person has paused or left the reviewer list';
  end if;
  return new;
end $$;
create trigger respect_standing before insert or update of status on public.review_assignments
  for each row execute function app.respect_standing();

create or replace function public.reviewer_choices(p_submission uuid)
returns table (user_id uuid, full_name text, problem text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.can_edit(p_submission) is not true then perform app.deny(); end if;
  return query
    select p.user_id, p.full_name,
      case
        when exists (select 1 from public.conflicts c
                     where c.submission_id = s.id and c.user_id = p.user_id)
          then 'conflict of interest'
        when exists (select 1 from public.review_assignments a
                     where a.submission_id = s.id and a.reviewer_id = p.user_id
                       and a.round = s.round
                       and a.status in ('invited', 'accepted', 'submitted'))
          then 'already invited'
        when app.verified(p.user_id) is not true then 'e-mail not confirmed'
        when p.user_id = auth.uid() or exists (
               select 1 from public.journal_roles r
               where r.journal_id = j.id and r.user_id = p.user_id)
          then 'journal staff'
        when app.standing(j.id, p.user_id) = 'paused' then 'has paused reviewing'
        when app.standing(j.id, p.user_id) = 'left' then 'has left the reviewer list'
      end
    from public.submissions s
    join public.journals j on j.id = s.journal_id
    join public.reviewer_pool p on p.journal_id = s.journal_id
    where s.id = p_submission
    order by p.full_name;
end $$;

-- Pause, leave or come back; only the person themselves
create function public.set_reviewer_standing(p_journal uuid, p_standing text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (app.verified(auth.uid()) and exists (select 1 from public.reviewer_pool p
      where p.journal_id = p_journal and p.user_id = auth.uid())) is not true
  then perform app.deny(); end if;
  if (p_standing in ('active', 'paused', 'left')) is not true then
    raise exception 'choose to review, to pause or to leave';
  end if;
  if app.standing(p_journal, auth.uid()) = p_standing then return; end if;
  insert into public.reviewer_standing (journal_id, user_id, standing)
    values (p_journal, auth.uid(), p_standing)
    on conflict (journal_id, user_id) do update
      set standing = excluded.standing, changed_at = clock_timestamp();
  if p_standing = 'left' then
    delete from public.reviewer_expertise where journal_id = p_journal and user_id = auth.uid();
  end if;
  perform app.log(p_journal, null, case p_standing when 'active' then 'reviewer is available again: '
    when 'paused' then 'reviewer paused: ' else 'reviewer left the list: ' end || auth.uid());
end $$;

-- The signed-in person's own place, or null if they have none
create function public.my_reviewing(p_journal uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare since_ timestamptz;
begin
  if app.verified(auth.uid()) is not true then perform app.deny(); end if;
  if not exists (select 1 from public.reviewer_pool p
      where p.journal_id = p_journal and p.user_id = auth.uid()) then
    return null;
  end if;
  select min(x.agreed_at) into since_ from public.review_pledges x
    where x.journal_id = p_journal and x.user_id = auth.uid() and x.joined_at is not null;
  return jsonb_build_object(
    'standing', app.standing(p_journal, auth.uid()),
    'pledged', coalesce((select max(x.papers) from public.review_pledges x
      where x.journal_id = p_journal and x.user_id = auth.uid() and x.joined_at is not null), 0),
    'pledged_on', since_,
    'wording', (select x.wording from public.review_pledges x
      where x.journal_id = p_journal and x.user_id = auth.uid() and x.joined_at is not null
      order by x.agreed_at desc limit 1),
    'done', (select count(*) from public.review_assignments a
      join public.reviews r on r.assignment_id = a.id
      join public.submissions s on s.id = a.submission_id
      where s.journal_id = p_journal and a.reviewer_id = auth.uid()
        and (since_ is null or r.submitted_at >= since_)),
    'open', (select count(*) from public.review_assignments a
      join public.submissions s on s.id = a.submission_id
      where s.journal_id = p_journal and a.reviewer_id = auth.uid()
        and a.status in ('invited', 'accepted')));
end $$;

-- For staff: what each listed reviewer promised, did and has open. Only
-- manuscripts the reader may open are counted, so that a count cannot show who
-- reviews a paper hidden from them.
create function public.reviewer_commitments(p_journal uuid)
returns table (user_id uuid, standing text, pledged integer, agreed_at timestamptz,
  done integer, open_now integer)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  return query
    with listed as (
      select p.user_id as who,
        (select min(x.agreed_at) from public.review_pledges x
          where x.journal_id = p_journal and x.user_id = p.user_id and x.joined_at is not null) as first_,
        coalesce((select max(x.papers) from public.review_pledges x
          where x.journal_id = p_journal and x.user_id = p.user_id and x.joined_at is not null), 0) as promised
      from public.reviewer_pool p where p.journal_id = p_journal),
    seen as materialized (
      select s.id from public.submissions s
      where s.journal_id = p_journal and app.can_edit(s.id))
    select l.who, app.standing(p_journal, l.who), l.promised, l.first_,
      (select count(*)::integer from public.review_assignments a
        join public.reviews r on r.assignment_id = a.id
        join seen on seen.id = a.submission_id
        where a.reviewer_id = l.who and (l.first_ is null or r.submitted_at >= l.first_)),
      (select count(*)::integer from public.review_assignments a
        join seen on seen.id = a.submission_id
        where a.reviewer_id = l.who and a.status in ('invited', 'accepted'))
    from listed l order by l.who;
end $$;

-- --- Settings and the state of the service -----------------------------------------------

create function public.save_automation(p_journal uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  kept public.automation;
  wanted public.automation;
  one record;
  switches constant text[] := array['active', 'auto_return', 'auto_invite', 'return_early',
    'model_returns', 'require_readable'];
  numbers constant text[] := array['reviewers', 'replace_days', 'review_days', 'open_limit'];
  said text := '';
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
  for one in select x.key as k, x.value as v from jsonb_each(p_settings) x order by x.key loop
    if one.k = any (switches) then
      if jsonb_typeof(one.v) <> 'boolean' then raise exception 'the settings are not understood'; end if;
    elsif one.k = any (numbers) then
      if jsonb_typeof(one.v) <> 'number' or (one.v #>> '{}') !~ '^[0-9]{1,3}$' then
        raise exception 'give each number as a whole number';
      end if;
    else
      raise exception 'the settings are not understood';
    end if;
    said := said || case when said = '' then '' else ', ' end || one.k || ' ' || (one.v #>> '{}');
  end loop;
  select * into kept from public.automation a where a.journal_id = p_journal;
  if not found then
    insert into public.automation (journal_id) values (p_journal) returning * into kept;
  end if;
  wanted := jsonb_populate_record(kept, p_settings);
  if (wanted.reviewers between 1 and 6 and wanted.replace_days between 1 and 90
      and wanted.review_days between 3 and 180 and wanted.open_limit between 1 and 20) is not true then
    raise exception 'reviewers 1 to 6; days before an unanswered invitation is replaced 1 to 90; days for a review 3 to 180; open reviews for one person 1 to 20';
  end if;
  if wanted.active and not exists (select 1 from app.screening_service) then
    raise exception 'automation needs the self-contained server, which runs the checks; this edition of the journal cannot switch it on';
  end if;
  update public.automation set active = wanted.active, auto_return = wanted.auto_return,
      auto_invite = wanted.auto_invite, return_early = wanted.return_early,
      model_returns = wanted.model_returns, require_readable = wanted.require_readable,
      reviewers = wanted.reviewers, replace_days = wanted.replace_days,
      review_days = wanted.review_days, open_limit = wanted.open_limit
    where journal_id = p_journal;
  perform app.log(p_journal, null, 'automation settings saved: ' || said);
end $$;

create function public.screening_service(p_journal uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  x app.screening_service;
  here boolean;
begin
  if app.verified(auth.uid()) is not true then perform app.deny(); end if;
  select * into x from app.screening_service;
  here := found;
  return jsonb_build_object(
      'present', here,
      'running', here and x.seen_at > clock_timestamp() - interval '3 minutes',
      'model', case when not here then 'unknown' when not x.model_set then 'none'
        when x.reachable then 'ready' when not x.reachable then 'unreachable' else 'unknown' end)
    || case when app.has_role(p_journal, array['manager', 'editor']) and here then
      jsonb_build_object('why', x.why, 'model_name', x.model, 'retraction', x.retraction)
      else '{}'::jsonb end;
end $$;

-- --- Sending a version -------------------------------------------------------------------

-- Before: what automation asks of a version that is being sent
create function app.require_automation() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare a public.automation;
begin
  if not ((old.status = 'draft' and new.status = 'submitted') or new.round > old.round) then
    return new;
  end if;
  select * into a from public.automation x where x.journal_id = new.journal_id and x.active;
  if not found then return new; end if;
  if a.require_readable and exists (select 1 from public.files f
      where f.submission_id = new.id and f.round = new.round
        and (f.kind = 'manuscript' or (f.kind = 'anonymised_manuscript'
          and app.review_model(new.id) = 'double_anonymous'))
        and f.extension not in ('docx', 'txt')) then
    raise exception 'send the manuscript as a Word (.docx) or plain text file, and the same for the copy without names: the automated checks cannot read the text of a PDF or of other kinds';
  end if;
  if a.auto_invite and old.status = 'draft' and not exists (select 1 from public.review_pledges p
      where p.submission_id = new.id and p.user_id = auth.uid()
        and p.wording = app.pledge_wording()) then
    raise exception 'agree to review at least four other manuscripts before sending; the words are in the list to confirm';
  end if;
  return new;
end $$;
create trigger require_automation before update of status, round on public.submissions
  for each row execute function app.require_automation();

-- After: the version waits to be read; the author who sends it joins the reviewers
create function app.screen_version() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  a public.automation;
  p public.review_pledges;
  words text[];
begin
  if not ((old.status = 'draft' and new.status = 'submitted') or new.round > old.round) then
    return new;
  end if;
  select * into a from public.automation x where x.journal_id = new.journal_id and x.active;
  if not found then return new; end if;
  -- What the authors dispute goes with the version that answers it
  update public.screening_disputes set sent = true, forward = true
    where submission_id = new.id and round < new.round and not sent;
  insert into public.screening_states (submission_id, round) values (new.id, new.round)
    on conflict do nothing;
  if a.auto_invite and old.status = 'draft' then
    select * into p from public.review_pledges x
      where x.submission_id = new.id and x.user_id = auth.uid() and x.joined_at is null;
    if found then
      insert into public.reviewer_pool (journal_id, user_id, full_name)
        select new.journal_id, p.user_id, coalesce(
          (select z.full_name from public.submission_authors z
            where z.submission_id = new.id and z.user_id = p.user_id limit 1),
          (select z.full_name from public.submission_authors z
            where z.submission_id = new.id and z.email = app.email() limit 1),
          left(app.email(), 200))
        on conflict (journal_id, user_id) do nothing;
      -- Agreeing again brings back someone who had left; a pause stays
      update public.reviewer_standing set standing = 'active', changed_at = clock_timestamp()
        where journal_id = new.journal_id and user_id = p.user_id and standing = 'left';
      words := app.keywords(coalesce((select e.keywords from public.reviewer_expertise e
        where e.journal_id = new.journal_id and e.user_id = p.user_id), '{}') || p.subjects);
      if cardinality(words) > 0 then
        insert into public.reviewer_expertise values (new.journal_id, p.user_id, words[1:30])
          on conflict (journal_id, user_id) do update set keywords = excluded.keywords;
      end if;
      update public.review_pledges set joined_at = clock_timestamp()
        where submission_id = new.id and user_id = p.user_id;
      perform app.log(new.journal_id, null, 'reviewer listed after promising to review: ' || p.user_id);
    end if;
  end if;
  return new;
end $$;
create trigger screen_version after update of status, round on public.submissions
  for each row execute function app.screen_version();

-- --- Returns: recorded as decisions, never a rejection ------------------------------------

-- A decision by nobody is the program's, and can only ask for revisions.
-- "from_report": an editor sent the checks' report back with one step.
alter table public.audit_log alter column actor drop not null;
alter table public.decisions
  alter column decided_by drop not null,
  add column automatic boolean not null default false,
  add column from_report boolean not null default false,
  add constraint decisions_automatic check ((decided_by is null) = automatic),
  add constraint decisions_never_rejects
    check (not (automatic or from_report) or decision = 'revisions');

alter table public.messages
  drop constraint messages_kind_check,
  add constraint messages_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion',
     'proof', 'proof_reminder', 'proof_answer',
     'preprint_requested', 'preprint_appealed', 'preprint_released', 'preprint_declined',
     'preprint_answered', 'preprint_withdrawn',
     'returned', 'screening_held', 'reviewer_short')),
  drop constraint messages_staff_check,
  add constraint messages_staff_check
    check (kind not in ('revision', 'withdrawal', 'proof_answer', 'preprint_requested',
      'preprint_appealed', 'screening_held', 'reviewer_short') or to_staff);

drop policy read_messages on public.messages;
create policy read_messages on public.messages for select to authenticated
  using (app.can_edit(submission_id)
         and (not to_staff or sent_at is not null
              or case when kind in ('preprint_requested', 'preprint_appealed', 'screening_held',
                  'reviewer_short')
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
      and not case when m.kind in ('preprint_requested', 'preprint_appealed', 'screening_held',
          'reviewer_short')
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

-- One notice for each version to the editors who may handle it
create function app.tell_editors(p_submission uuid, p_kind text, p_subject text, p_words text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions;
begin
  select * into s from public.submissions x where x.id = p_submission;
  insert into app.screening_told values (s.id, s.round, p_kind) on conflict do nothing;
  if not found then return; end if;
  insert into public.messages (submission_id, to_email, to_user, to_staff, kind, subject, body)
    select s.id, u.email, u.id, true, p_kind, p_subject || ' for ' || j.name,
      '"' || s.title || '" ' || p_words || ' Please sign in to look.'
    from app.preprint_addressees(s.id, null) e (who)
    join auth.users u on u.id = e.who
    join public.journals j on j.id = s.journal_id
    where u.email is not null;
end $$;

-- The report in words, for the letter to the authors. It holds no title.
create function app.report_letter(p_report jsonb) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select left(concat_ws(chr(10) || chr(10),
    coalesce(p_report ->> 'message', 'Please correct the points below.'),
    (select string_agg(n.value, chr(10) order by n.place)
      from jsonb_array_elements_text(coalesce(p_report -> 'notes', '[]')) with ordinality n (value, place)),
    (select string_agg(i.place || '. ' || coalesce(i.value ->> 'title', '') || chr(10)
        || coalesce(i.value ->> 'ask', '')
        || coalesce(chr(10) || (select string_agg(
             '   ' || coalesce(p.value ->> 'where', '') || ': ' || coalesce(p.value ->> 'quote', ''),
             chr(10) order by p.place)
           from jsonb_array_elements(coalesce(i.value -> 'passages', '[]'))
             with ordinality p (value, place)), '')
        || case when i.value ->> 'source' = 'model'
             then chr(10) || '   Suggested by a language model, which can be wrong.' else '' end,
        chr(10) || chr(10) order by i.place)
      from jsonb_array_elements(coalesce(p_report -> 'items', '[]')) with ordinality i (value, place))
  ), 45000)
$$;

-- To every listed author. An address no account has confirmed is told neither the
-- title nor a word of the manuscript, and nobody asked to review it is written to.
create function app.queue_returned(p_submission uuid, p_letter text) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, kind, subject, body)
  select s.id, a.email, 'returned', 'Returned for correction by ' || j.name,
    case when app.title_for(s.title, a.email) is null then
      'A manuscript that lists you as an author was returned for correction. It has not been rejected. Sign in to read why.'
    else 'Your manuscript "' || s.title || '" was returned for correction. It has not been rejected.'
      || chr(10) || chr(10) || p_letter || chr(10) || chr(10)
      || 'Sign in to send a corrected version, or to say that a point does not apply.' end
  from public.submissions s
  join public.journals j on j.id = s.journal_id
  join public.submission_authors a on a.submission_id = s.id
  where s.id = p_submission and a.email is not null
    and not exists (
      select 1 from public.review_assignments r
      join auth.users u on u.id = r.reviewer_id
      where r.submission_id = s.id
        and (r.reviewer_id = a.user_id or lower(trim(u.email)) = a.email)
        and (r.status in ('invited', 'accepted', 'submitted', 'recused')
             or r.accepted_at is not null))
$$;

create or replace function app.on_decision() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.automatic or new.from_report then
    perform app.queue_returned(new.submission_id, new.letter_to_author);
    return new;
  end if;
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

-- A return taken back by any route is no longer sent, and its version waits for
-- the editor
create function app.on_return_withdrawn() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.withdrawn_at is null and new.withdrawn_at is not null
     and (new.automatic or new.from_report) then
    delete from public.messages
      where submission_id = new.submission_id and kind = 'returned' and sent_at is null;
    -- Answers written to it and never sent go with it
    delete from public.screening_disputes
      where submission_id = new.submission_id and round = new.round and not sent;
    update public.screening_states set state = 'held', automatic = false, since = clock_timestamp()
      where submission_id = new.submission_id and round = new.round and state = 'returned';
  end if;
  return new;
end $$;
create trigger on_return_withdrawn after update of withdrawn_at on public.decisions
  for each row execute function app.on_return_withdrawn();

-- A return by the checks does not hide the last decision made by a person, or the
-- reviewers' comments that went with it
create or replace function public.author_feedback(p_submission uuid)
returns table (source text, body text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare d public.decisions;
begin
  if app.is_author(p_submission) is not true then perform app.deny(); end if;
  select * into d from public.decisions x
    where x.submission_id = p_submission and x.withdrawn_at is null
    order by x.decided_at desc limit 1;
  if not found then return; end if;
  if d.automatic or d.from_report then
    return query select 'Decision: returned'::text, d.letter_to_author;
    select * into d from public.decisions x
      where x.submission_id = p_submission and x.withdrawn_at is null
        and not x.automatic and not x.from_report
      order by x.decided_at desc limit 1;
    if not found then return; end if;
  end if;
  return query select 'Decision: ' || d.decision, d.letter_to_author;
  return query
    select 'Reviewer ' || row_number() over (order by a.id), r.comments_to_author
    from app.released x
    join public.review_assignments a on a.id = x.assignment_id
    join public.reviews r on r.assignment_id = a.id
    where x.decision_id = d.id
    order by a.id;
end $$;

-- As before, except that a version answering an automatic return is the checks'
-- business first: the editor is told if it is held, not that it arrived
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

-- An author of a returned paper says that points do not apply. Kept with the
-- next version, or, with p_send, sent to an editor as the paper stands.
create function public.dispute_screening(p_submission uuid, p_points jsonb, p_send boolean default false)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  d public.decisions;
  items jsonb;
  one record;
  words text;
  heading text;
  n integer := 0;
begin
  if (app.is_author(s.id) and s.status = 'revisions_requested' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  select * into d from public.decisions x
    where x.submission_id = s.id and x.round = s.round and x.withdrawn_at is null
    order by x.decided_at desc limit 1;
  select r.report -> 'items' into items from public.author_reports r
    where r.submission_id = s.id and r.round = s.round and r.released;
  if d.id is null or not (d.automatic or d.from_report) or jsonb_typeof(items) is distinct from 'array' then
    raise exception 'only a return made from the automated checks can be answered here';
  end if;
  if jsonb_typeof(p_points) is distinct from 'array' or octet_length(p_points::text) > 100000 then
    raise exception 'the points are not understood';
  end if;
  if jsonb_array_length(p_points) > 100 then raise exception 'the points are not understood'; end if;
  delete from public.screening_disputes
    where submission_id = s.id and round = s.round and not sent;
  for one in select x.value as v from jsonb_array_elements(p_points) x loop
    if jsonb_typeof(one.v) <> 'object' or jsonb_typeof(one.v -> 'key') is distinct from 'string'
       or jsonb_typeof(one.v -> 'why') is distinct from 'string' then
      raise exception 'the points are not understood';
    end if;
    words := app.trimmed(one.v ->> 'why');
    if app.blank(words) or length(words) < 3 or not app.typed(to_jsonb(words), 500) then
      raise exception 'say in a few words, at most 500 characters, why the point does not apply';
    end if;
    select i.value ->> 'title' into heading from jsonb_array_elements(items) i
      where i.value ->> 'key' = one.v ->> 'key' limit 1;
    if not found then raise exception 'that point is not in the report; reload first'; end if;
    insert into public.screening_disputes (submission_id, round, key, title, why)
      values (s.id, s.round, one.v ->> 'key', coalesce(heading, 'A point'), words)
      on conflict (submission_id, round, key) do update
        set why = excluded.why, disputed_at = clock_timestamp();
    n := n + 1;
  end loop;
  if p_send is not true then return; end if;
  if n = 0 then raise exception 'say which point does not apply, and why'; end if;
  -- Marked as sent first: taking the return back removes what was not
  update public.screening_disputes set sent = true where submission_id = s.id and round = s.round;
  update public.decisions set withdrawn_at = clock_timestamp() where id = d.id;
  update public.submissions set status = 'submitted', version = version + 1 where id = s.id;
  update public.screening_states set state = 'held', automatic = true, disputed = true,
      since = clock_timestamp()
    where submission_id = s.id and round = s.round;
  perform app.log(s.journal_id, s.id, 'an author says ' || n
    || ' point(s) of the automated checks do not apply; sent to an editor');
  -- Told again even if this version was held before: an author is now waiting
  delete from app.screening_told
    where submission_id = s.id and round = s.round and kind = 'screening_held';
  perform app.tell_editors(s.id, 'screening_held', 'Manuscript waiting for an editor',
    'was returned after the automated checks, and an author says a point does not apply.');
end $$;

-- --- What editors read and do ------------------------------------------------------------

create function public.screening_report(p_submission uuid, p_round integer) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  r app.editor_reports;
  named jsonb;
  shown jsonb;
begin
  if (app.can_edit(p_submission) and p_round <= app.current_round(p_submission)) is not true then
    perform app.deny();
  end if;
  select * into r from app.editor_reports x where x.submission_id = p_submission and x.round = p_round;
  if not found then return null; end if;
  -- A title only where it is public, or the reader may open that manuscript
  named := coalesce((select jsonb_object_agg(o.key, coalesce(
      (select a.title from public.articles a where a.submission_id = o.value::uuid),
      (select s.title from public.submissions s
        where s.id = o.value::uuid and app.can_edit(s.id))))
    from jsonb_each_text(r.others) o), '{}');
  shown := r.report;
  -- Of a manuscript the reader may not open, not even how alike the titles are
  if jsonb_typeof(shown -> 'checks') = 'array' then
    shown := jsonb_set(shown, '{checks}', coalesce((select jsonb_agg(
        case when named ->> substring(c.value ->> 'id' from '^similarity[.](other-[0-9]+)$') is null
              and c.value ->> 'id' ~ '^similarity[.]other-[0-9]+$'
          then c.value || jsonb_build_object('detail',
            'Wording or the title is close to that of a manuscript you may not open. Ask an editor who may to compare them.')
          else c.value end order by c.place)
      from jsonb_array_elements(shown -> 'checks') with ordinality c (value, place)), '[]'));
  end if;
  return jsonb_build_object('outcome', r.outcome, 'report', shown, 'early', r.early, 'others', named);
end $$;

-- The contents of the copy for reviewers as it now stands
create function app.copy_sha(p_submission uuid, p_round integer) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select u.sha256 from public.files f join app.uploads u on u.file_id = f.id
  where f.submission_id = p_submission and f.round = p_round and f.kind = 'anonymised_manuscript'
    and u.stored_at is not null
$$;

-- One step to overrule any automatic outcome; each is recorded
create function public.overrule_screening(
  p_submission uuid, p_expected_version integer, p_action text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  st public.screening_states;
  d public.decisions;
  found_report jsonb;
begin
  if (app.can_edit(s.id) and s.status in ('submitted', 'under_review', 'revisions_requested')) is not true
  then perform app.deny(); end if;
  if not exists (select 1 from public.automation a where a.journal_id = s.journal_id and a.active) then
    raise exception 'automation is switched off';
  end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  select * into st from public.screening_states x
    where x.submission_id = s.id and x.round = s.round for update;
  if not found then raise exception 'this version was not sent to the automated checks'; end if;
  if (p_action in ('pass', 'hold', 'return', 'again')) is not true then
    raise exception 'choose to pass, hold, return or check again';
  end if;
  if s.status = 'revisions_requested' then
    select * into d from public.decisions x
      where x.submission_id = s.id and x.round = s.round and x.withdrawn_at is null
      order by x.decided_at desc limit 1;
    if p_action <> 'pass' or d.id is null or not (d.automatic or d.from_report) then
      raise exception 'only a return made from the automated checks can be taken back here';
    end if;
    update public.decisions set withdrawn_at = clock_timestamp() where id = d.id;
    update public.submissions set status = 'submitted', version = version + 1 where id = s.id;
  end if;
  if p_action = 'pass' then
    if st.state = 'passed' then raise exception 'it has already passed'; end if;
    update public.screening_states set state = 'passed', automatic = false, waiting = false,
        since = clock_timestamp()
      where submission_id = s.id and round = s.round;
    update public.author_reports set released = coalesce(report ->> 'status' = 'PASS', false)
      where submission_id = s.id and round = s.round;
  elsif p_action = 'hold' then
    if st.state = 'held' and not st.automatic then raise exception 'it is already held'; end if;
    update public.screening_states set state = 'held', automatic = false, waiting = false,
        since = clock_timestamp()
      where submission_id = s.id and round = s.round;
    update public.author_reports set released = false
      where submission_id = s.id and round = s.round;
    delete from public.invitation_gaps where submission_id = s.id;
    -- Invitations the program sent and nobody has answered are taken back
    with taken as (
      update public.review_assignments a set status = 'cancelled'
      from public.automatic_invitations i
      where i.assignment_id = a.id and i.invited_at = a.invited_at and a.submission_id = s.id
        and a.status = 'invited'
      returning a.id)
    update public.automatic_invitations set expired_at = clock_timestamp()
      where assignment_id in (select taken.id from taken);
  elsif p_action = 'return' then
    select r.report into found_report from public.author_reports r
      where r.submission_id = s.id and r.round = s.round;
    if found_report ->> 'status' is distinct from 'RETURN'
       or jsonb_array_length(coalesce(found_report -> 'items', '[]')) = 0 then
      raise exception 'the report of this version holds nothing to send the authors; record a decision with your own letter';
    end if;
    if exists (select 1 from public.review_assignments a
        where a.submission_id = s.id and a.round = s.round and a.status = 'submitted') then
      raise exception 'a review has arrived; record a decision instead';
    end if;
    insert into public.decisions (submission_id, decided_by, decision, letter_to_author, round, from_report)
      values (s.id, auth.uid(), 'revisions', app.report_letter(found_report), s.round, true);
    update public.submissions set status = 'revisions_requested', version = version + 1
      where id = s.id;
    update public.review_assignments set status = 'closed'
      where submission_id = s.id and status in ('invited', 'accepted');
    update public.screening_states set state = 'returned', automatic = false, waiting = false,
        since = clock_timestamp()
      where submission_id = s.id and round = s.round;
    update public.author_reports set released = true
      where submission_id = s.id and round = s.round;
    delete from public.invitation_gaps where submission_id = s.id;
  else
    update public.screening_states set state = 'reading', automatic = true, disputed = false,
        reported = false, waiting = false, attempt = attempt + 1, since = clock_timestamp()
      where submission_id = s.id and round = s.round;
    update public.author_reports set released = false
      where submission_id = s.id and round = s.round;
  end if;
  perform app.log(s.journal_id, s.id, 'automated outcome overruled by an editor (version '
    || s.round || '): ' || case p_action when 'pass' then 'passed for review'
      when 'hold' then 'held' when 'return' then 'returned to the authors with the report'
      else 'to be checked again' end);
end $$;

-- An editor who has read the copy says it is free of names
create function public.confirm_anonymised(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  sha text;
begin
  if (app.can_edit(s.id) and s.status in ('submitted', 'under_review')) is not true
  then perform app.deny(); end if;
  sha := app.copy_sha(s.id, s.round);
  if sha is null then raise exception 'there is no copy with names removed'; end if;
  insert into public.copy_checks (submission_id, round, sha256, ok, confirmed_by)
    values (s.id, s.round, sha, true, auth.uid())
    on conflict (submission_id, round, sha256) do update
      set ok = true, confirmed_by = excluded.confirmed_by, checked_at = clock_timestamp();
  delete from public.invitation_gaps where submission_id = s.id;
  perform app.log(s.journal_id, s.id,
    'an editor confirmed that the copy for reviewers of version ' || s.round || ' is free of names');
end $$;

-- --- The server's own steps ----------------------------------------------------------------

-- Refuses anybody but the program itself
create function app.system_only() returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if auth.uid() is not null
     or coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated', 'service_role')
  then perform app.deny(); end if;
end $$;

create function app.system_service(
  p_model_set boolean, p_model text, p_retraction boolean, p_reachable boolean, p_why text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  insert into app.screening_service (model_set, model, retraction, reachable, why)
    values (p_model_set, left(p_model, 200), p_retraction, p_reachable, left(p_why, 300))
    on conflict (only_row) do update set model_set = excluded.model_set, model = excluded.model,
      retraction = excluded.retraction, reachable = excluded.reachable, why = excluded.why,
      seen_at = clock_timestamp();
end $$;

-- Versions whose report has not arrived, with what to ask the engine
create function app.system_wanted()
returns table (submission_id uuid, round integer, attempt integer, disputed text[],
  model_returns boolean, return_early boolean)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  return query
    select st.submission_id, st.round, st.attempt,
      array(select d.key from public.screening_disputes d
        where d.submission_id = st.submission_id
          and ((d.round = st.round - 1 and d.forward) or (d.round = st.round and d.sent))
        order by d.key),
      a.model_returns, a.return_early and a.auto_return and st.state = 'reading'
    from public.screening_states st
    join public.submissions s on s.id = st.submission_id and s.round = st.round
      and s.status in ('submitted', 'under_review')
    join public.automation a on a.journal_id = s.journal_id and a.active
    where not st.reported
    order by st.since, st.submission_id;
end $$;

-- Whether a version no longer waits for its report: reported, replaced,
-- withdrawn or decided
create function app.system_moved_on(p_submission uuid, p_round integer) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  return not exists (
    select 1 from public.screening_states st
    join public.submissions s on s.id = st.submission_id and s.round = st.round
      and s.status in ('submitted', 'under_review')
    where st.submission_id = p_submission and st.round = p_round and not st.reported);
end $$;

create function app.system_waiting(p_submission uuid, p_round integer, p_waiting boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  update public.screening_states set waiting = p_waiting
    where submission_id = p_submission and round = p_round and state = 'reading'
      and waiting is distinct from p_waiting;
end $$;

-- What follows from a report. p_version: the manuscript as the report saw it.
-- p_early: the rules alone, while the model is still reading; only a return can
-- follow. Answers: passed, returned, held, kept (an editor had acted), wait,
-- done (already recorded), stale or off.
create function app.system_screening_result(
  p_submission uuid, p_round integer, p_version integer, p_early boolean, p_outcome text,
  p_author jsonb, p_editor jsonb, p_others jsonb) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.automation;
  st public.screening_states;
  returned integer;
  may_return boolean;
  why text;
begin
  perform app.system_only();
  s := app.lock_submission(p_submission);
  select * into a from public.automation x where x.journal_id = s.journal_id and x.active;
  if not found then return 'off'; end if;
  select * into st from public.screening_states x
    where x.submission_id = s.id and x.round = p_round for update;
  if not found then return 'stale'; end if;
  if st.reported then return 'done'; end if;
  if p_round is distinct from s.round or s.status not in ('submitted', 'under_review')
     or s.version is distinct from p_version then
    return 'stale';
  end if;
  if (p_outcome in ('PASS', 'RETURN', 'HOLD', 'NOT_ENOUGH_INFO')
      and jsonb_typeof(p_author) = 'object' and jsonb_typeof(p_author -> 'items') = 'array'
      and jsonb_typeof(p_editor) = 'object' and jsonb_typeof(p_others) = 'object') is not true
     or octet_length(p_author::text) > 1000000 or octet_length(p_editor::text) > 4000000
     or exists (select 1 from jsonb_each(p_others) o
        where jsonb_typeof(o.value) <> 'string' or (o.value #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
  then
    raise exception 'that is not a report of the checks';
  end if;
  select count(*) into returned from public.decisions d where d.submission_id = s.id and d.automatic;
  may_return := (p_outcome = 'RETURN' and st.state = 'reading' and a.auto_return
    and p_author ->> 'status' = 'RETURN' and jsonb_array_length(p_author -> 'items') > 0
    and s.status = 'submitted' and returned < 3
    and not exists (select 1 from public.review_assignments r where r.submission_id = s.id
      and r.round = s.round and r.status in ('invited', 'accepted', 'submitted'))
    and not exists (select 1 from public.decisions d where d.submission_id = s.id
      and d.round = s.round and d.withdrawn_at is null)) is true;
  if p_early and not (a.return_early and may_return) then return 'wait'; end if;
  if st.state = 'reading' and not may_return and p_outcome <> 'PASS' then
    why := case
      when p_outcome <> 'RETURN' then null
      when not a.auto_return then 'The checks suggest returning it; automatic return is switched off.'
      when returned >= 3 then 'It has been returned automatically three times.'
      else 'It was not returned automatically: an editor or a reviewer has already acted on it.' end;
  end if;
  insert into app.editor_reports (submission_id, round, outcome, report, others, early)
    values (s.id, s.round, p_outcome,
      p_editor || case when why is null then '{}'::jsonb else jsonb_build_object('held_because', why) end,
      p_others, p_early)
    on conflict (submission_id, round) do update set outcome = excluded.outcome,
      report = excluded.report, others = excluded.others, early = excluded.early,
      made_at = clock_timestamp();
  -- An editor acted while it was being read: the report is kept, nothing follows
  if st.state <> 'reading' then
    update public.screening_states set reported = true, waiting = false
      where submission_id = s.id and round = s.round;
    return 'kept';
  end if;
  insert into public.author_reports (submission_id, round, report, released)
    values (s.id, s.round, p_author, may_return or p_outcome = 'PASS'
      or coalesce(p_author ->> 'status' = 'WITH_EDITOR', false))
    on conflict (submission_id, round) do update set report = excluded.report,
      released = excluded.released, made_at = clock_timestamp();
  update public.screening_states set
      state = case when may_return then 'returned' when p_outcome = 'PASS' then 'passed' else 'held' end,
      reported = true, waiting = false, since = clock_timestamp()
    where submission_id = s.id and round = s.round;
  if may_return then
    insert into public.decisions (submission_id, decided_by, decision, letter_to_author, round, automatic)
      values (s.id, null, 'revisions', app.report_letter(p_author), s.round, true);
    update public.submissions set status = 'revisions_requested', version = version + 1
      where id = s.id;
    perform app.log(s.journal_id, s.id, 'automatic: version ' || s.round
      || ' returned to the authors for correction (return ' || (returned + 1) || ' of at most 3); nothing was rejected');
    return 'returned';
  end if;
  if p_outcome = 'PASS' then
    perform app.log(s.journal_id, s.id,
      'automatic: version ' || s.round || ' passed the automated checks');
    return 'passed';
  end if;
  perform app.log(s.journal_id, s.id, 'automatic: version ' || s.round || ' held for an editor'
    || coalesce('. ' || why, ''));
  perform app.tell_editors(s.id, 'screening_held', 'Manuscript waiting for an editor',
    'was held by the automated checks.');
  return 'held';
end $$;

create function app.system_copy_check(p_submission uuid, p_round integer, p_sha text, p_found jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions;
begin
  perform app.system_only();
  s := app.lock_submission(p_submission);
  if jsonb_typeof(p_found) is distinct from 'array' or octet_length(p_found::text) > 100000 then
    raise exception 'that is not the result of a check for names';
  end if;
  if s.round <> p_round or app.copy_sha(s.id, s.round) is distinct from p_sha then return; end if;
  -- What an editor has settled is not overwritten
  insert into public.copy_checks (submission_id, round, sha256, ok, found)
    values (s.id, s.round, p_sha, jsonb_array_length(p_found) = 0, p_found)
    on conflict do nothing;
end $$;

-- --- Choosing reviewers ------------------------------------------------------------------

-- Words only, without accents, small letters, one space apart and around
create function app.plain(p_text text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select ' ' || btrim(regexp_replace(lower(regexp_replace(
    normalize(coalesce(p_text, ''), NFKD), U&'[\0300-\036F\00AD\200B-\200F\2060\FEFF]', '', 'g')),
    '[^[:alnum:]]+', ' ', 'g')) || ' '
$$;

-- An address without the "+word" some people add to it
create function app.address_key(p_email text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select nullif(regexp_replace(lower(btrim(coalesce(p_email, ''))), '\+[^@]*@', '@'), '')
$$;

-- The domain of an address, unless anyone can have an address there
create function app.work_domain(p_email text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when d.name <> all (array['aol.com', 'gmail.com', 'gmx.com', 'gmx.net',
      'googlemail.com', 'hotmail.com', 'icloud.com', 'live.com', 'mail.com', 'mail.ru', 'me.com',
      'msn.com', 'outlook.com', 'proton.me', 'protonmail.com', 'qq.com', 'rediffmail.com',
      'yahoo.co.uk', 'yahoo.com', 'yandex.com', 'yandex.ru', 'zoho.com', '126.com', '163.com'])
    then nullif(d.name, '') end
  from (select split_part(app.address_key(p_email), '@', 2) as name) d
$$;

-- The parts of an affiliation that name an institution
create function app.institutions(p_affiliation text) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(array_agg(distinct x.name), '{}') from (
    select btrim(app.plain(part.value)) as name
    from regexp_split_to_table(coalesce(p_affiliation, ''), '[,;|/()\n]+') part (value)) x
  where x.name ~ '(universi|institut|hospital|college|polytechnic|academy|laborator|ministry|foundation|centre|center|clinic|school)'
    and x.name !~ '^(department|dept|faculty|division|unit|section|school of|college of|centre for|center for) '
    and x.name <> all (array['university', 'hospital', 'school', 'college', 'clinic', 'centre',
      'center', 'institute', 'laboratory', 'teaching hospital', 'general hospital',
      'university hospital', 'medical school', 'medical college', 'medical center',
      'medical centre'])
$$;

create function app.same_institution(p_one text, p_other text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select length(btrim(app.plain(p_one))) > 2 and length(btrim(app.plain(p_other))) > 2
    and (app.plain(p_one) = app.plain(p_other)
      or app.institutions(p_one) && app.institutions(p_other))
$$;

-- Who may be asked to review this manuscript, best first. Every exclusion here
-- is a rule of docs/automation.md; each errs towards leaving a person out.
create function app.candidates(p_submission uuid) returns setof uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with paper as materialized (
    select s.id, s.journal_id, a.open_limit, app.plain(s.title || ' ' || s.abstract) as words,
      array(select app.plain(w) from unnest(s.keywords) w) as topics
    from public.submissions s
    join public.automation a on a.journal_id = s.journal_id
    where s.id = p_submission),
  authors as materialized (
    select x.user_id, app.address_key(x.email) as address, app.plain(x.full_name) as name,
      x.affiliation, app.work_domain(x.email) as domain
    from public.submission_authors x where x.submission_id = p_submission),
  -- The accounts those authors hold
  accounts as materialized (
    select u.id from auth.users u
    where exists (select 1 from authors w
      where w.user_id = u.id or w.address = app.address_key(u.email))),
  pool as materialized (
    select r.user_id, app.plain(r.full_name) as name, app.address_key(u.email) as address,
      app.work_domain(u.email) as domain
    from paper s
    join public.reviewer_pool r on r.journal_id = s.journal_id
    join auth.users u on u.id = r.user_id
    where app.verified(r.user_id)
      and app.standing(s.journal_id, r.user_id) = 'active'
      and not exists (select 1 from public.journal_roles g
        where g.journal_id = s.journal_id and g.user_id = r.user_id)
      -- An author, a listed co-author or a declared conflict
      and not app.user_conflicted(s.id, r.user_id)
      -- Asked before about this manuscript, whatever came of it
      and not exists (select 1 from public.review_assignments h
        where h.submission_id = s.id and h.reviewer_id = r.user_id)
      and (select count(*) from public.review_assignments o
        join public.submissions q on q.id = o.submission_id
        where q.journal_id = s.journal_id and o.reviewer_id = r.user_id
          and o.status in ('invited', 'accepted')) < s.open_limit),
  -- Everyone listed on a manuscript sent to this journal
  listed as materialized (
    select x.submission_id, x.user_id, app.address_key(x.email) as address,
      app.plain(x.full_name) as name, x.affiliation
    from paper s
    join public.submissions q on q.journal_id = s.journal_id and q.status <> 'draft'
    join public.submission_authors x on x.submission_id = q.id),
  -- The manuscripts that list each person, and how they list them
  theirs as materialized (
    select p.user_id, l.submission_id, l.affiliation, l.name
    from pool p join listed l on l.user_id = p.user_id
    union
    select p.user_id, l.submission_id, l.affiliation, l.name
    from pool p join listed l on l.address = p.address),
  names as materialized (
    select p.user_id, p.name from pool p
    union
    select t.user_id, t.name from theirs t),
  places as materialized (
    select distinct t.user_id, t.affiliation from theirs t
    where t.submission_id <> p_submission and t.affiliation is not null),
  -- Manuscripts on which somebody listed also lists an author of this one
  shared as materialized (
    select distinct l.submission_id from listed l
    join authors w on w.user_id = l.user_id or w.address = l.address
      or (l.address is null and w.name = l.name)
    where l.submission_id <> p_submission),
  -- Current manuscripts that an author of this one is reviewing
  reviewed as materialized (
    select q.id from public.review_assignments back
    join public.submissions q on q.id = back.submission_id
    join paper s on s.journal_id = q.journal_id
    where back.reviewer_id in (select accounts.id from accounts)
      and back.status in ('invited', 'accepted', 'submitted')
      and q.id <> p_submission
      and q.status not in ('draft', 'rejected', 'withdrawn')
      and not exists (select 1 from public.articles done where done.submission_id = q.id))
  select p.user_id
  from pool p
  cross join paper s
  left join public.reviewer_expertise e on e.journal_id = s.journal_id and e.user_id = p.user_id
  cross join lateral (
    -- Subjects that are among the keywords, and others found in title or abstract
    select count(*) filter (where k.word = any (s.topics)) as exact,
      count(*) filter (where k.word <> all (s.topics) and length(btrim(k.word)) > 2
        and strpos(s.words, k.word) > 0) as mentioned
    from (select app.plain(x) as word from unnest(e.keywords) x) k) m
  where 2 * m.exact + m.mentioned > 0
    -- The same address or the same name as an author
    and not exists (select 1 from authors w, names n
      where n.user_id = p.user_id and (w.name = n.name or w.address = p.address))
    -- Has written with an author, in this journal
    and not exists (select 1 from theirs t join shared c on c.submission_id = t.submission_id
      where t.user_id = p.user_id)
    -- The same institution, as far as the affiliations and addresses show it
    and not exists (select 1 from authors w, places l
      where l.user_id = p.user_id and app.same_institution(w.affiliation, l.affiliation))
    and not exists (select 1 from authors w
      where w.domain is not null and p.domain is not null
        and (w.domain = p.domain or right(w.domain, length(p.domain) + 1) = '.' || p.domain
          or right(p.domain, length(w.domain) + 1) = '.' || w.domain))
    -- Somebody the authors ask not to review
    and not exists (
      select 1 from public.editor_notes z
      cross join lateral jsonb_array_elements(z.opposed) o
      where z.submission_id = p_submission
        and (app.address_key(o.value ->> 'email') = p.address
          or exists (select 1 from names n
            where n.user_id = p.user_id and n.name = app.plain(o.value ->> 'name'))))
    -- Two people reviewing each other's current manuscripts
    and not exists (select 1 from theirs t join reviewed r on r.id = t.submission_id
      where t.user_id = p.user_id)
  order by 2 * m.exact + m.mentioned desc,
    (select count(*) from public.review_assignments o
      where o.reviewer_id = p.user_id and o.status in ('invited', 'accepted')),
    (select count(*) from public.review_assignments o where o.reviewer_id = p.user_id),
    md5(p_submission::text || p.user_id::text)
$$;

-- Whether who reviews this version is already an editor's matter: reviews of an
-- earlier version have come in, or a person has decided on this one
create function app.editors_matter(p_submission uuid, p_round integer) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.review_assignments r
      where r.submission_id = p_submission and r.round < p_round and r.status = 'submitted')
    or exists (select 1 from public.decisions d
      where d.submission_id = p_submission and d.round = p_round
        and not d.automatic and not d.from_report)
$$;

-- Papers that passed and wait for their first reviewers
create function app.system_invitable() returns setof uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  return query
    select s.id from public.screening_states st
    join public.submissions s on s.id = st.submission_id and s.round = st.round
      and s.status in ('submitted', 'under_review')
    join public.automation a on a.journal_id = s.journal_id and a.active and a.auto_invite
    left join public.invitation_gaps g on g.submission_id = s.id and g.round = s.round
    where st.state = 'passed'
      -- Somebody is missing; a gap already found is looked into again each minute
      and case when g.submission_id is null then
          (select count(*) from public.review_assignments r
            where r.submission_id = s.id and r.round = s.round
              and r.status in ('invited', 'accepted', 'submitted')) < a.reviewers
        else g.tried_at < clock_timestamp() - interval '1 minute' end
      and not app.editors_matter(s.id, s.round)
    order by st.since, s.id;
end $$;

-- Invites as many as are still missing. Safe to run at any time.
create function app.system_invite(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.automation;
  c public.copy_checks;
  held record;
  missing integer;
  made integer := 0;
  who uuid;
  new_id uuid;
  at_ timestamptz;
  short text;
begin
  perform app.system_only();
  s := app.lock_submission(p_submission);
  -- Invitations for different manuscripts take turns, so that nobody is asked
  -- beyond their limit
  perform 1 from public.journals j where j.id = s.journal_id for update;
  select * into a from public.automation x
    where x.journal_id = s.journal_id and x.active and x.auto_invite;
  if not found then return jsonb_build_object('state', 'off'); end if;
  if s.status not in ('submitted', 'under_review') or not exists (select 1 from public.screening_states st
      where st.submission_id = s.id and st.round = s.round and st.state = 'passed')
     or app.editors_matter(s.id, s.round)
  then return jsonb_build_object('state', 'not_waiting'); end if;
  select a.reviewers - count(*) into missing from public.review_assignments r
    where r.submission_id = s.id and r.round = s.round
      and r.status in ('invited', 'accepted', 'submitted');
  if missing <= 0 then
    delete from public.invitation_gaps where submission_id = s.id;
    return jsonb_build_object('state', 'enough');
  end if;
  if app.review_model(s.id) = 'double_anonymous' then
    select f.storage_path, f.extension, u.sha256 into held
      from public.files f join app.uploads u on u.file_id = f.id
      where f.submission_id = s.id and f.round = s.round and f.kind = 'anonymised_manuscript'
        and u.stored_at is not null;
    if held.sha256 is null then
      short := 'no_copy';
    else
      select * into c from public.copy_checks x
        where x.submission_id = s.id and x.round = s.round and x.sha256 = held.sha256;
      if not found then
        return jsonb_build_object('state', 'check', 'round', s.round, 'path', held.storage_path,
          'extension', held.extension, 'sha256', held.sha256);
      end if;
      if not c.ok then
        short := case when c.found @> '[{"unread": true}]' then 'unread' else 'names' end;
      end if;
    end if;
  end if;
  if short is null then
    for who in select x.id from app.candidates(s.id) x (id) limit missing loop
      insert into public.review_assignments (submission_id, reviewer_id, due_date, round)
        values (s.id, who, current_date + a.review_days, s.round)
        on conflict (submission_id, reviewer_id, round) do nothing
        returning id, invited_at into new_id, at_;
      if new_id is null then continue; end if;
      insert into public.automatic_invitations (assignment_id, submission_id, round, invited_at)
        values (new_id, s.id, s.round, at_);
      perform app.log(s.journal_id, s.id, 'automatic: reviewer invited');
      made := made + 1;
    end loop;
    if made < missing then short := 'nobody'; end if;
  end if;
  if short is null then
    delete from public.invitation_gaps where submission_id = s.id;
  else
    insert into public.invitation_gaps (submission_id, round, missing, reason)
      values (s.id, s.round, missing - made, short)
      on conflict (submission_id, round) do update
        set missing = excluded.missing, reason = excluded.reason, tried_at = clock_timestamp();
    perform app.tell_editors(s.id, 'reviewer_short', 'Reviewers needed', case short
      when 'nobody' then 'passed the automated checks, but the reviewer list holds nobody else who may be asked automatically.'
      when 'names' then 'passed the automated checks, but the copy for reviewers seems to name an author, so nobody has been invited.'
      when 'unread' then 'passed the automated checks, but the copy for reviewers could not be read to check it for names, so nobody has been invited.'
      else 'passed the automated checks, but there is no copy with names removed, so nobody has been invited.' end);
  end if;
  return jsonb_build_object('state', 'done', 'invited', made, 'short', short);
end $$;

-- Invitations the program sent that nobody answered in time are taken back, so
-- that somebody else can be asked
create function app.system_expire() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  one record;
  s public.submissions;
  n integer := 0;
begin
  perform app.system_only();
  for one in
    select r.id, r.submission_id, a.replace_days
    from public.automatic_invitations i
    join public.review_assignments r on r.id = i.assignment_id and r.invited_at = i.invited_at
    join public.submissions q on q.id = r.submission_id and q.round = r.round
      and q.status in ('submitted', 'under_review')
    join public.automation a on a.journal_id = q.journal_id and a.active and a.auto_invite
    where i.expired_at is null and r.status = 'invited'
      and r.invited_at < clock_timestamp() - make_interval(days => a.replace_days)
    order by r.invited_at
  loop
    s := app.lock_submission(one.submission_id);
    update public.review_assignments set status = 'cancelled'
      where id = one.id and status = 'invited';
    if found then
      update public.automatic_invitations set expired_at = clock_timestamp()
        where assignment_id = one.id;
      perform app.log(s.journal_id, s.id, 'automatic: invitation ended, unanswered after '
        || one.replace_days || ' days');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- --- Who may run what -------------------------------------------------------------------

revoke execute on function
  app.pledge_wording(), app.standing(uuid, uuid), public.pledge_review(uuid, text, text[]),
  app.respect_standing(), public.set_reviewer_standing(uuid, text), public.my_reviewing(uuid),
  public.reviewer_commitments(uuid), public.save_automation(uuid, jsonb),
  public.screening_service(uuid), app.require_automation(), app.screen_version(),
  app.tell_editors(uuid, text, text, text), app.report_letter(jsonb),
  app.queue_returned(uuid, text), app.on_return_withdrawn(),
  public.dispute_screening(uuid, jsonb, boolean), public.screening_report(uuid, integer),
  app.copy_sha(uuid, integer), public.overrule_screening(uuid, integer, text),
  public.confirm_anonymised(uuid), app.plain(text), app.address_key(text), app.work_domain(text),
  app.institutions(text), app.same_institution(text, text), app.candidates(uuid),
  app.editors_matter(uuid, integer)
  from public, anon, authenticated;
-- The server's own steps: not even the hosted service's key may run them
revoke all on function
  app.system_only(), app.system_service(boolean, text, boolean, boolean, text),
  app.system_wanted(), app.system_moved_on(uuid, integer),
  app.system_waiting(uuid, integer, boolean),
  app.system_screening_result(uuid, integer, integer, boolean, text, jsonb, jsonb, jsonb),
  app.system_copy_check(uuid, integer, text, jsonb), app.system_invitable(),
  app.system_invite(uuid), app.system_expire()
  from public, anon, authenticated, service_role;
grant execute on function
  public.pledge_review(uuid, text, text[]), public.set_reviewer_standing(uuid, text),
  public.my_reviewing(uuid), public.reviewer_commitments(uuid),
  public.save_automation(uuid, jsonb), public.screening_service(uuid),
  public.dispute_screening(uuid, jsonb, boolean), public.screening_report(uuid, integer),
  public.overrule_screening(uuid, integer, text), public.confirm_anonymised(uuid)
to authenticated;
