-- Reviewers named by authors. A name is only a suggestion until the person makes
-- their own account and chooses to join; unanswered names are deleted.

create table public.nominations (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  submission_id uuid not null references public.submissions (id),
  -- Who named whom is kept
  nominator uuid not null references auth.users (id),
  full_name text not null check (length(full_name) <= 200 and full_name ~ '[[:alnum:]]'
    and full_name !~ '[[:cntrl:]]'),
  email text not null check (email = lower(email) and length(email) <= 254
    and email ~ '^[a-z0-9!#$&''*+/=^_`{|}~.-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  created_at timestamptz not null default clock_timestamp(),
  invited_at timestamptz,
  reminded_at timestamptz,
  joined_user uuid references auth.users (id),
  joined_at timestamptz,
  unique (submission_id, email)
);
create index on public.nominations (journal_id, email);
revoke all on public.nominations from public, anon, authenticated;
alter table public.nominations enable row level security;
grant select on public.nominations to authenticated;
create policy read_nominations on public.nominations for select to authenticated
  using (nominator = auth.uid() or app.can_edit(submission_id));

create table public.reviewer_approvals (
  journal_id uuid not null references public.journals (id),
  user_id uuid not null references auth.users (id),
  approved_by uuid not null references auth.users (id),
  approved_at timestamptz not null default clock_timestamp(),
  primary key (journal_id, user_id)
);
revoke all on public.reviewer_approvals from public, anon, authenticated;
alter table public.reviewer_approvals enable row level security;
grant select on public.reviewer_approvals to authenticated;
create policy read_approvals on public.reviewer_approvals for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

create function public.approve_reviewer(p_journal uuid, p_user uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true or p_user = auth.uid()
     or not exists (select 1 from public.reviewer_pool r where r.journal_id = p_journal and r.user_id = p_user)
  then perform app.deny(); end if;
  insert into public.reviewer_approvals (journal_id, user_id, approved_by) values (p_journal, p_user, auth.uid())
    on conflict do nothing;
  perform app.log(p_journal, null, 'new reviewer approved for automatic invitations: ' || p_user);
end $$;

create function public.save_nominations(p_submission uuid, p_nominees jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  one jsonb;
  address text;
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())
      and exists (select 1 from public.automation a where a.journal_id = s.journal_id
        and a.active and a.nominees)) is not true
  then perform app.deny(); end if;
  if jsonb_typeof(p_nominees) is distinct from 'array' or jsonb_array_length(p_nominees) <> 4
     or octet_length(p_nominees::text) > 3000 then
    raise exception 'name four people, each with a name and an e-mail address';
  end if;
  delete from public.nominations where submission_id = s.id and nominator = auth.uid();
  for one in select x.value from jsonb_array_elements(p_nominees) x loop
    address := lower(trim(coalesce(one ->> 'email', '')));
    if address = '' or trim(coalesce(one ->> 'name', '')) = '' then
      raise exception 'name four people, each with a name and an e-mail address';
    end if;
    if exists (select 1 from public.submission_authors w where w.submission_id = s.id
          and app.address_key(w.email) = app.address_key(address))
       or app.address_key(address) = app.address_key(app.email()) then
      raise exception 'name people other than the authors of this manuscript';
    end if;
    if exists (select 1 from public.nominations n where n.submission_id = s.id
        and app.address_key(n.email) = app.address_key(address)) then
      raise exception 'name four different people';
    end if;
    insert into public.nominations (journal_id, submission_id, nominator, full_name, email)
      values (s.journal_id, s.id, auth.uid(), trim(one ->> 'name'), address);
  end loop;
end $$;

create function app.require_nominations() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'draft' and new.status = 'submitted'
     and exists (select 1 from public.automation a where a.journal_id = new.journal_id
       and a.active and a.nominees)
     and (select count(*) from public.nominations n where n.submission_id = new.id) < 4 then
    raise exception 'name four people who could review other manuscripts before sending';
  end if;
  return new;
end $$;
create trigger require_nominations before update of status on public.submissions
  for each row execute function app.require_nominations();

-- Someone already on the reviewers' list needs no invitation
create function app.note_listed_nominees() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'draft' and new.status = 'submitted' then
    update public.nominations n set joined_user = r.user_id, joined_at = clock_timestamp()
      from public.reviewer_pool r join auth.users u on u.id = r.user_id
      where n.submission_id = new.id and r.journal_id = n.journal_id
        and app.address_key(u.email) = app.address_key(n.email) and app.verified(r.user_id);
  end if;
  return new;
end $$;
create trigger note_listed_nominees after update of status on public.submissions
  for each row execute function app.note_listed_nominees();

-- Whether a nomination stands between this person and this manuscript, either
-- way round: they were named by one of its authors or by a colleague of theirs,
-- or they named one of its authors
create function app.nomination_linked(p_submission uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with paper as (select s.journal_id from public.submissions s where s.id = p_submission),
  authors as materialized (
    select w.user_id, app.address_key(w.email) as address from public.submission_authors w
    where w.submission_id = p_submission),
  me as (select app.address_key(u.email) as address from auth.users u where u.id = p_user),
  named_me as (
    select n.nominator, app.address_key(u.email) as address from public.nominations n
    join paper p on p.journal_id = n.journal_id
    join auth.users u on u.id = n.nominator
    where n.joined_user = p_user or app.address_key(n.email) = (select address from me)),
  -- The nominator, and everyone listed on a manuscript with them
  circle as (
    select x.nominator as user_id, x.address from named_me x
    union
    select w.user_id, app.address_key(w.email) from named_me x
    join public.submission_authors mine on mine.user_id = x.nominator or app.address_key(mine.email) = x.address
    join public.submissions q on q.id = mine.submission_id and q.journal_id = (select journal_id from paper)
    join public.submission_authors w on w.submission_id = q.id)
  select exists (select 1 from circle c join authors a on a.user_id = c.user_id or a.address = c.address)
    or exists (select 1 from public.nominations n join paper p on p.journal_id = n.journal_id
      join authors a on a.address = app.address_key(n.email) or a.user_id = n.joined_user
      where n.nominator = p_user)
$$;

create function app.refuse_nomination_link() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.nomination_linked(new.submission_id, new.reviewer_id) then
    raise exception 'this person cannot review this manuscript: a nomination links them with its authors';
  end if;
  return new;
end $$;
create trigger refuse_nomination_link before insert on public.review_assignments
  for each row execute function app.refuse_nomination_link();

create or replace function app.candidates(p_submission uuid) returns setof uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with paper as materialized (
    select s.id, s.journal_id, a.open_limit, a.subject_fallback, a.approve_reviewers, app.plain(s.title || ' ' || s.abstract) as words,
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
      -- Where an editor looks at new reviewers first
      and (not s.approve_reviewers
        or exists (select 1 from public.reviewer_approvals v
          where v.journal_id = s.journal_id and v.user_id = r.user_id)
        or exists (select 1 from public.review_assignments h
          join public.submissions q on q.id = h.submission_id
          where q.journal_id = s.journal_id and h.reviewer_id = r.user_id
            and h.accepted_at is not null))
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
  -- Without a match, anyone free where the journal allows it, after those who match
  where (2 * m.exact + m.mentioned > 0 or s.subject_fallback)
    -- Nobody who named an author as a reviewer, or whom an author or a colleague named
    and not app.nomination_linked(p_submission, p.user_id)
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

-- --- Joining -------------------------------------------------------------------------------

create function public.my_nomination(p_journal uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.verified(auth.uid()) and exists (select 1 from public.nominations n
    join public.submissions s on s.id = n.submission_id and s.status <> 'draft'
    where n.journal_id = p_journal and n.joined_at is null
      and app.address_key(n.email) = app.address_key(app.email()))
$$;

-- Only the person themselves, signed in with the address that was named
create function public.answer_nomination(p_journal uuid, p_join boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  named text;
  words text[];
begin
  if public.my_nomination(p_journal) is not true or p_join is null then perform app.deny(); end if;
  if not p_join then
    delete from public.nominations where journal_id = p_journal and joined_at is null
      and app.address_key(email) = app.address_key(app.email());
    return;
  end if;
  select n.full_name into named from public.nominations n
    where n.journal_id = p_journal and app.address_key(n.email) = app.address_key(app.email())
    order by n.created_at limit 1;
  insert into public.reviewer_pool (journal_id, user_id, full_name) values (p_journal, auth.uid(), named)
    on conflict (journal_id, user_id) do nothing;
  update public.reviewer_standing set standing = 'active', changed_at = clock_timestamp()
    where journal_id = p_journal and user_id = auth.uid() and standing = 'left';
  -- Their subjects are the keywords of the manuscripts they were named with
  words := app.keywords(coalesce((select e.keywords from public.reviewer_expertise e
      where e.journal_id = p_journal and e.user_id = auth.uid()), '{}')
    || array(select k from public.nominations n join public.submissions s on s.id = n.submission_id
        cross join lateral unnest(s.keywords) k
        where n.journal_id = p_journal and app.address_key(n.email) = app.address_key(app.email())));
  if cardinality(words) > 0 then
    insert into public.reviewer_expertise values (p_journal, auth.uid(), words[1:30])
      on conflict (journal_id, user_id) do update set keywords = excluded.keywords;
  end if;
  update public.nominations set joined_user = auth.uid(), joined_at = clock_timestamp()
    where journal_id = p_journal and joined_at is null
      and app.address_key(email) = app.address_key(app.email());
  perform app.log(p_journal, null, 'reviewer listed after being named and choosing to join: ' || auth.uid());
end $$;

-- --- The invitations the server sends: one, and at most one reminder -----------------------

create function app.system_nominations()
returns table (email text, full_name text, journal text, reminder boolean, has_account boolean)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  -- Names nobody answered are not kept
  delete from public.nominations n where n.joined_at is null
    and n.created_at < clock_timestamp() - interval '30 days';
  return query
    select n.email, min(n.full_name), j.name, bool_or(n.invited_at is not null),
      exists (select 1 from auth.users u where lower(trim(u.email)) = n.email)
    from public.nominations n
    join public.submissions s on s.id = n.submission_id and s.status <> 'draft'
    join public.journals j on j.id = n.journal_id and j.mail_since is not null
    join public.automation a on a.journal_id = j.id and a.active and a.nominees
    where n.joined_at is null
      and not exists (select 1 from public.nominations done where done.journal_id = n.journal_id
        and done.email = n.email and (done.joined_at is not null or done.reminded_at is not null))
    group by n.email, j.id, j.name
    having max(n.invited_at) is null or max(n.invited_at) < clock_timestamp() - interval '7 days';
end $$;

-- Recorded before it is sent, so that a fault can never repeat it
create function app.system_nomination_sent(p_email text, p_reminder boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  update public.nominations set invited_at = coalesce(invited_at, clock_timestamp()),
      reminded_at = case when p_reminder then clock_timestamp() end
    where email = p_email and joined_at is null;
end $$;

revoke execute on function public.approve_reviewer(uuid, uuid), public.save_nominations(uuid, jsonb),
  app.require_nominations(), app.note_listed_nominees(), app.nomination_linked(uuid, uuid),
  app.refuse_nomination_link(), public.my_nomination(uuid), public.answer_nomination(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.approve_reviewer(uuid, uuid), public.save_nominations(uuid, jsonb),
  public.my_nomination(uuid), public.answer_nomination(uuid, boolean) to authenticated;
revoke all on function app.system_nominations(), app.system_nomination_sent(text, boolean)
  from public, anon, authenticated, service_role;
