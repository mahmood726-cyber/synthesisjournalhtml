-- The clock: thirty days to review from the moment a manuscript first passes the
-- checks, ten more to correct and publish; reminders, replacements and backups.
-- Nothing here rejects, accepts or publishes anything because it is late.

create table public.clocks (
  submission_id uuid primary key references public.submissions (id),
  -- Set once: when a version first passed the checks
  started_at timestamptz,
  -- The version the authors are asked to correct, and by when
  author_round integer,
  author_due date
);
revoke all on public.clocks from public, anon, authenticated;
alter table public.clocks enable row level security;
grant select on public.clocks to authenticated;
create policy read_clocks on public.clocks for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id));

create function app.clock_on(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.automation a
    join public.submissions s on s.journal_id = a.journal_id
    where s.id = p_submission and a.active and a.clock)
$$;

create function app.start_clock() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.state = 'passed' and app.clock_on(new.submission_id) then
    insert into public.clocks (submission_id, started_at) values (new.submission_id, clock_timestamp())
      on conflict (submission_id) do update
        set started_at = coalesce(public.clocks.started_at, excluded.started_at);
  end if;
  return new;
end $$;
-- Before "reports_changed", by name
create trigger a_start_clock after update of state on public.screening_states
  for each row execute function app.start_clock();

-- A month to correct what the checks send back before review; a week after
create function app.author_deadline() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.status = 'revisions_requested' and old.status <> 'revisions_requested'
     and app.clock_on(new.id) then
    insert into public.clocks (submission_id, author_round, author_due)
      values (new.id, new.round, current_date + 30)
      on conflict (submission_id) do update set author_round = excluded.author_round,
        author_due = current_date + case when public.clocks.started_at is null then 30 else 7 end;
  end if;
  return new;
end $$;
create trigger author_deadline after update of status on public.submissions
  for each row execute function app.author_deadline();

-- No review is due after the thirtieth day, and a second look takes three days.
-- Someone asked very late still gets three days: the paper then shows as at risk.
create function app.cap_due_date() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare began date;
begin
  if not app.clock_on(new.submission_id) then return new; end if;
  select c.started_at::date into began from public.clocks c where c.submission_id = new.submission_id;
  if began is null then return new; end if;
  if exists (select 1 from public.review_assignments r join public.reviews v on v.assignment_id = r.id
      where r.submission_id = new.submission_id and r.round < new.round) then
    new.due_date := least(new.due_date, current_date + 3);
  else
    new.due_date := least(new.due_date, greatest(began + 30, current_date + 3));
  end if;
  return new;
end $$;
create trigger cap_due_date before insert or update of due_date on public.review_assignments
  for each row execute function app.cap_due_date();

alter table public.automatic_invitations add column any_subject boolean not null default false;

-- How well a person's subjects match: nothing means they were asked only
-- because nobody who matches could be
create function app.subject_score(p_submission uuid, p_user uuid) returns integer
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(sum(case when app.plain(k) = any (array(select app.plain(w) from unnest(s.keywords) w)) then 2
      when length(btrim(app.plain(k))) > 2 and strpos(app.plain(s.title || ' ' || s.abstract), app.plain(k)) > 0 then 1
      else 0 end), 0)::integer
  from public.submissions s
  join public.reviewer_expertise e on e.journal_id = s.journal_id and e.user_id = p_user
  cross join lateral unnest(e.keywords) k
  where s.id = p_submission
$$;

create function app.invite_automatically(p_submission uuid, p_user uuid, p_days integer) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  new_id uuid;
  at_ timestamptz;
  other boolean;
begin
  select * into s from public.submissions x where x.id = p_submission;
  insert into public.review_assignments (submission_id, reviewer_id, due_date, round)
    values (s.id, p_user, current_date + p_days, s.round)
    on conflict (submission_id, reviewer_id, round) do nothing
    returning id, invited_at into new_id, at_;
  if new_id is null then return false; end if;
  other := app.subject_score(s.id, p_user) = 0
    and not exists (select 1 from public.review_assignments r join public.reviews v on v.assignment_id = r.id
      where r.submission_id = s.id and r.reviewer_id = p_user);
  insert into public.automatic_invitations (assignment_id, submission_id, round, invited_at, any_subject)
    values (new_id, s.id, s.round, at_, other);
  perform app.log(s.journal_id, s.id, 'automatic: reviewer invited'
    || case when other then ' from the whole list, as nobody free matches the subject' else '' end);
  return true;
end $$;

create or replace function app.system_invitable() returns setof uuid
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
              and r.status in ('invited', 'accepted', 'submitted'))
          + (select count(*) from app.signed_off(s.id, s.round)) < a.reviewers
          or (a.release_reviews and exists (select 1 from app.owed_a_second_look(s.id, s.round)))
        else g.tried_at < clock_timestamp() - interval '1 minute' end
      and not app.editors_matter(s.id, s.round)
    order by st.since, s.id;
end $$;

create or replace function app.system_invite(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.automation;
  c public.copy_checks;
  held record;
  missing integer;
  made integer := 0;
  again boolean;
  who uuid;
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
  again := a.release_reviews and exists (select 1 from app.owed_a_second_look(s.id, s.round));
  select a.reviewers - count(*) - (select count(*) from app.signed_off(s.id, s.round)) into missing
    from public.review_assignments r
    where r.submission_id = s.id and r.round = s.round
      and r.status in ('invited', 'accepted', 'submitted');
  if missing <= 0 and not again then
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
    -- Those who asked for changes look at what was changed
    if again then
      for who in select x.id from app.owed_a_second_look(s.id, s.round) x (id) loop
        if app.invite_automatically(s.id, who, case when a.clock then 3 else a.review_days end) then
          made := made + 1;
          missing := missing - 1;
        end if;
      end loop;
    end if;
    if missing > 0 then
      for who in select x.id from app.candidates(s.id) x (id) limit missing loop
        if app.invite_automatically(s.id, who, a.review_days) then
          made := made + 1;
          missing := missing - 1;
        end if;
      end loop;
      if missing > 0 then short := 'nobody'; end if;
    end if;
  end if;
  if short is null then
    delete from public.invitation_gaps where submission_id = s.id;
  else
    insert into public.invitation_gaps (submission_id, round, missing, reason)
      values (s.id, s.round, greatest(missing, 1), short)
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

-- A message to a reviewer about a request that has ended
create function app.tell_reviewer(p_submission uuid, p_user uuid, p_kind text, p_subject text, p_words text)
returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, to_user, kind, subject, body)
    select s.id, u.email, u.id, p_kind, p_subject || ' for ' || j.name,
      replace(p_words, '%s', coalesce('"' || app.title_for(s.title, u.email) || '"', 'a manuscript'))
    from public.submissions s
    join public.journals j on j.id = s.journal_id
    join auth.users u on u.id = p_user
    where s.id = p_submission and u.email is not null
$$;

create or replace function app.system_expire() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  one record;
  s public.submissions;
  n integer := 0;
begin
  perform app.system_only();
  for one in
    select r.id, r.submission_id, r.reviewer_id, a.replace_days, a.clock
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
      if one.clock then
        perform app.tell_reviewer(s.id, one.reviewer_id, 'invitation_lapsed', 'An invitation has ended',
          'The invitation to review %s was not answered within ' || one.replace_days
          || ' days, so somebody else is being asked. Nothing more is needed from you.');
      end if;
      perform app.log(s.journal_id, s.id, 'automatic: invitation ended, unanswered after '
        || one.replace_days || ' days');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create table app.backups (
  assignment_id uuid primary key references public.review_assignments (id),
  at timestamptz not null default clock_timestamp()
);
revoke all on app.backups from public, anon, authenticated;

-- Why a manuscript is at risk of missing its dates, or null
create function app.risk(p_submission uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select concat_ws(' ',
    case when s.status in ('submitted', 'under_review') and exists (select 1 from public.review_assignments r
        where r.submission_id = s.id and r.round = s.round and r.status in ('invited', 'accepted')
          and r.due_date < current_date) then 'A review is late.' end,
    case when s.status = 'revisions_requested' and c.author_round = s.round and c.author_due < current_date
      then 'The authors are late with their revision.' end,
    case when s.status in ('submitted', 'under_review') and exists (select 1 from public.invitation_gaps g
        where g.submission_id = s.id and g.round = s.round) then 'Reviewers are missing.' end,
    case when c.started_at::date + 30 < current_date and s.status in ('submitted', 'under_review')
        and not exists (select 1 from public.review_assignments r join public.reviews v on v.assignment_id = r.id
          where r.submission_id = s.id) then 'Day 30 has passed without a report.' end,
    case when c.started_at::date + 40 < current_date then 'Day 40 has passed.' end)
  from public.submissions s
  join public.clocks c on c.submission_id = s.id
  where s.id = p_submission and s.status not in ('draft', 'rejected', 'withdrawn')
    and app.clock_on(s.id)
    and not exists (select 1 from public.articles x where x.submission_id = s.id)
$$;

-- For the editors, the editor-in-chief among them
create function public.at_risk(p_journal uuid)
returns table (submission_id uuid, why text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  return query
    select s.id, app.risk(s.id) from public.submissions s
    where s.journal_id = p_journal and app.can_edit(s.id) and app.risk(s.id) <> ''
    order by s.created_at;
end $$;

-- To the editor-in-chief, once for each version and reason; never where they
-- may not take part
create function app.tell_chief(p_submission uuid, p_reason text, p_subject text, p_words text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions;
begin
  select * into s from public.submissions x where x.id = p_submission;
  if app.chief(s.journal_id) is null or not app.chief_free(s.id) then return; end if;
  insert into app.screening_told values (s.id, s.round, p_reason) on conflict do nothing;
  if not found then return; end if;
  perform app.tell_reviewer(s.id, app.chief(s.journal_id), 'standing_notice', p_subject, p_words);
end $$;

create function app.system_clock() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  one record;
  s public.submissions;
  who uuid;
  why text;
  n integer := 0;
begin
  perform app.system_only();

  -- A backup for a review that looks like being missed
  for one in
    select r.id, r.submission_id, a.review_days
    from public.review_assignments r
    join public.submissions q on q.id = r.submission_id and q.round = r.round
      and q.status in ('submitted', 'under_review')
    join public.automation a on a.journal_id = q.journal_id and a.active and a.auto_invite and a.clock
    where r.status = 'accepted'
      and current_date >= r.due_date - case when r.due_date - r.invited_at::date >= 14 then 3 else 0 end
      and not exists (select 1 from app.backups b where b.assignment_id = r.id)
      -- The copy for reviewers was found free of names
      and (app.review_model(q.id) <> 'double_anonymous' or exists (select 1 from public.copy_checks c
        where c.submission_id = q.id and c.round = q.round and c.ok and c.sha256 = app.copy_sha(q.id, q.round)))
  loop
    s := app.lock_submission(one.submission_id);
    perform 1 from public.journals j where j.id = s.journal_id for update;
    select x.id into who from app.candidates(s.id) x (id) limit 1;
    if who is not null and app.invite_automatically(s.id, who, one.review_days) then
      insert into app.backups (assignment_id) values (one.id) on conflict do nothing;
      perform app.log(s.journal_id, s.id, 'automatic: a second reviewer asked, as a review looks like being late');
      n := n + 1;
    end if;
  end loop;

  -- Once enough reports are in, a late one is no longer waited for
  for one in
    select r.id, r.submission_id, r.reviewer_id
    from public.review_assignments r
    join public.submissions q on q.id = r.submission_id and q.round = r.round
      and q.status in ('submitted', 'under_review')
    join public.automation a on a.journal_id = q.journal_id and a.active and a.clock
    join app.backups b on b.assignment_id = r.id
    where r.status = 'accepted' and r.due_date < current_date
      and (select count(*) from public.review_assignments d where d.submission_id = q.id
        and d.round = q.round and d.status = 'submitted')
        + (select count(*) from app.signed_off(q.id, q.round)) >= a.reviewers
  loop
    s := app.lock_submission(one.submission_id);
    update public.review_assignments set status = 'closed' where id = one.id and status = 'accepted';
    if found then
      perform app.tell_reviewer(s.id, one.reviewer_id, 'review_closed', 'A review is no longer needed',
        'The date for your review of %s has passed and another report has arrived. Nothing more is needed from you. Thank you.');
      perform app.log(s.journal_id, s.id, 'automatic: a late review is no longer waited for');
      perform app.after_reports(s.id);
      n := n + 1;
    end if;
  end loop;

  -- Authors are reminded before their date, and once after it
  for one in
    select q.id, c.author_due, current_date > c.author_due as late
    from public.clocks c
    join public.submissions q on q.id = c.submission_id and q.round = c.author_round
      and q.status = 'revisions_requested'
    where app.clock_on(q.id)
      and c.author_due - current_date <= case when c.started_at is null then 7 else 2 end
  loop
    s := app.lock_submission(one.id);
    insert into app.screening_told values (s.id, s.round, case when one.late then 'author_late' else 'author_soon' end)
      on conflict do nothing;
    if found then
      perform app.notify_author(s.id, 'author_reminder', 'Your revision',
        case when one.late then 'The date for your revision of %s has passed (' else 'Your revision of %s is due on (' end
        || to_char(one.author_due, 'YYYY-MM-DD') || '). Nothing is rejected for being late; please send it when you can.');
      n := n + 1;
    end if;
  end loop;

  -- What is at risk is put before the editors, the editor-in-chief among them
  for one in
    select q.id, app.risk(q.id) as why from public.submissions q
    join public.clocks c on c.submission_id = q.id
    where q.status not in ('draft', 'rejected', 'withdrawn') and app.risk(q.id) <> ''
  loop
    s := app.lock_submission(one.id);
    perform app.tell_editors(s.id, 'at_risk', 'A manuscript is at risk of missing its date', 'needs a look. ' || one.why);
    perform app.tell_chief(s.id, 'chief_risk', 'A manuscript is at risk of missing its date', '%s needs a look. ' || one.why);
  end loop;

  -- The editor-in-chief is only ever reminded
  for one in
    select q.id from public.clocks c
    join public.submissions q on q.id = c.submission_id and q.status in ('submitted', 'under_review')
    where app.clock_on(q.id) and app.chief(q.journal_id) is not null
      and app.assessment_wanted(q.id, q.round)
      and exists (select 1 from public.screening_states st where st.submission_id = q.id
        and st.round = q.round and st.state = 'passed')
      and (c.started_at < clock_timestamp() - interval '20 days'
        or exists (select 1 from public.review_assignments r where r.submission_id = q.id
          and r.round = q.round and r.status = 'submitted'))
  loop
    s := app.lock_submission(one.id);
    perform app.tell_chief(s.id, 'chief_assess', 'An assessment is waiting', '%s is waiting for your assessment.');
  end loop;
  return n;
end $$;

revoke execute on function app.clock_on(uuid), app.start_clock(), app.author_deadline(), app.cap_due_date(),
  app.subject_score(uuid, uuid), app.invite_automatically(uuid, uuid, integer),
  app.tell_reviewer(uuid, uuid, text, text, text), app.risk(uuid), public.at_risk(uuid),
  app.tell_chief(uuid, text, text, text)
  from public, anon, authenticated;
revoke all on function app.system_clock() from public, anon, authenticated, service_role;
grant execute on function public.at_risk(uuid) to authenticated;
