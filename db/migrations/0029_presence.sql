-- How a journal presents itself: its own cover pictures for issues, its
-- announcements and calls for papers, and special collections of published
-- articles.

-- A cover picture the journal supplies for one issue. It replaces the drawn one
-- once it has arrived. For each issue there is at most one that has arrived and
-- one waiting to arrive, so a failed upload leaves the old picture in place.
create table public.issue_covers (
  storage_path text primary key,
  journal_id uuid not null references public.journals (id),
  volume text not null default '' check (length(volume) <= 20),
  number text not null default '' check (length(number) <= 20),
  extension text not null check (extension in ('png', 'jpg', 'webp')),
  -- Read out in place of the picture
  description text not null check (length(description) <= 300 and description ~ '[^[:space:]]'
    and description !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  credit text not null default '' check (length(credit) <= 200
    and credit !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  stored boolean not null default false,
  unique (journal_id, volume, number, stored),
  check (volume <> '' or number <> ''),
  check (storage_path ~ ('^' || journal_id::text || '/[0-9a-f-]{36}$'))
);

-- Who may fill each place, and what arrived. Not readable by app users.
create table app.cover_uploads (
  storage_path text primary key
    references public.issue_covers (storage_path) on delete cascade,
  registered_by uuid not null references auth.users (id),
  bytes integer,
  sha256 text,
  stored_at timestamptz
);

-- Announcements and calls for papers. Plain text. Without a publication time it
-- is a draft that only the journal's staff read.
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  kind text not null check (kind in ('announcement', 'call')),
  title text not null check (length(title) <= 200 and title ~ '[^[:space:]]'
    and title !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  body text not null check (length(body) <= 10000 and body ~ '[^[:space:]]'
    and body !~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩￾￿]'),
  -- The last day on which it is open, counted in UTC
  closes_on date check (closes_on between date '2000-01-01' and date '2200-01-01'),
  collection text check (length(collection) <= 100 and collection ~ '[^[:space:]]'
    and collection !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  published_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
create index on public.announcements (journal_id);

-- A published article may belong to one named special collection. The published
-- record itself is not changed.
create table public.article_collections (
  submission_id uuid primary key references public.articles (submission_id),
  journal_id uuid not null references public.journals (id),
  name text not null check (length(name) <= 100 and name ~ '[^[:space:]]'
    and name !~ '[[:cntrl:]‪-‮⁦-⁩]')
);

revoke all on public.issue_covers, app.cover_uploads, public.announcements, public.article_collections
  from public, anon, authenticated;
alter table public.issue_covers enable row level security;
alter table public.announcements enable row level security;
alter table public.article_collections enable row level security;
grant select on public.issue_covers, public.announcements, public.article_collections
  to anon, authenticated;

-- A cover is public once it has arrived and something is published in its issue.
-- Visitors can run no function, so their rule asks the public record directly.
create policy read_issue_covers on public.issue_covers for select to anon, authenticated
  using (stored and exists (select 1 from public.articles a
    where a.journal_id = issue_covers.journal_id and coalesce(a.volume, '') = issue_covers.volume
      and coalesce(a.issue, '') = issue_covers.number));
create policy read_issue_covers_staff on public.issue_covers for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

create policy read_announcements on public.announcements for select to anon, authenticated
  using (published_at is not null);
create policy read_announcements_staff on public.announcements for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

-- Only published articles can be listed, so every row is public
create policy read_article_collections on public.article_collections for select to anon, authenticated
  using (true);

-- In the file store the record's own read rules decide, as for other files
create policy pj_read_issue_covers on storage.objects for select to anon, authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.issue_covers c where c.storage_path = objects.name));

-- A picture whose record has gone is deleted from the file store
create function app.on_cover_removed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into app.removed_files (path) values (old.storage_path) on conflict do nothing;
  return old;
end $$;
create trigger on_cover_removed after delete on public.issue_covers
  for each row execute function app.on_cover_removed();

-- Registers a cover picture about to arrive and returns where to put it
create function public.add_issue_cover(
  p_journal uuid, p_volume text, p_number text, p_extension text, p_description text, p_credit text)
returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v text := coalesce(trim(p_volume), '');
  n text := coalesce(trim(p_number), '');
  words text := app.clean(p_description, 301);
  named text := coalesce(app.clean(p_credit, 201), '');
  place text;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  perform 1 from public.journals where id = p_journal for update;
  if v = '' and n = '' then raise exception 'give the volume or the issue number'; end if;
  if (p_extension in ('png', 'jpg', 'webp')) is not true then
    raise exception 'a cover is a PNG, JPEG or WebP picture';
  end if;
  if words is null then raise exception 'describe the picture in a few words'; end if;
  if length(words) > 300 then raise exception 'the description is longer than 300 characters'; end if;
  if length(named) > 200 then raise exception 'the credit is longer than 200 characters'; end if;
  -- An upload that stopped half way gives way to this one
  delete from public.issue_covers
    where journal_id = p_journal and volume = v and number = n and not stored;
  place := p_journal::text || '/' || gen_random_uuid()::text;
  insert into public.issue_covers (storage_path, journal_id, volume, number, extension, description, credit)
    values (place, p_journal, v, n, p_extension, words, named);
  insert into app.cover_uploads (storage_path, registered_by) values (place, auth.uid());
  perform app.log(p_journal, null, 'issue cover chosen');
  return place;
end $$;

-- New words for a cover that is already there
create function public.describe_issue_cover(
  p_journal uuid, p_volume text, p_number text, p_description text, p_credit text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  words text := app.clean(p_description, 301);
  named text := coalesce(app.clean(p_credit, 201), '');
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if words is null then raise exception 'describe the picture in a few words'; end if;
  if length(words) > 300 then raise exception 'the description is longer than 300 characters'; end if;
  if length(named) > 200 then raise exception 'the credit is longer than 200 characters'; end if;
  update public.issue_covers set description = words, credit = named
    where journal_id = p_journal and volume = coalesce(trim(p_volume), '')
      and number = coalesce(trim(p_number), '') and stored;
  if not found then raise exception 'this issue has no picture of its own'; end if;
  perform app.log(p_journal, null, 'issue cover described');
end $$;

-- Brings the drawn cover back
create function public.remove_issue_cover(p_journal uuid, p_volume text, p_number text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  perform 1 from public.journals where id = p_journal for update;
  delete from public.issue_covers
    where journal_id = p_journal and volume = coalesce(trim(p_volume), '')
      and number = coalesce(trim(p_number), '');
  perform app.log(p_journal, null, 'issue cover removed');
end $$;

-- The one test of who may fill a cover's place, when permission is asked and
-- again when the contents arrive
create function app.may_fill_cover(p_path text, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.issue_covers c
    join public.journal_roles r on r.journal_id = c.journal_id
      and r.user_id = p_user and r.role = 'manager'
    where c.storage_path = p_path and not c.stored)
  and app.verified(p_user)
$$;

create function app.may_upload_cover(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from app.cover_uploads u
    where u.storage_path = p_path and u.registered_by = auth.uid() and u.stored_at is null
      and app.may_fill_cover(p_path, auth.uid()))
$$;

create function app.record_cover_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare c public.issue_covers;
begin
  select * into c from public.issue_covers where storage_path = p_path;
  if not found then perform app.deny(); end if;
  -- Waits for a role change in progress, then judges what it left
  perform 1 from public.journals j where j.id = c.journal_id for update;
  if p_bytes > 5242880 then raise exception 'a cover picture may be at most 5 MB'; end if;
  update app.cover_uploads u set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    where u.storage_path = p_path and u.stored_at is null and p_bytes > 0
      and app.may_fill_cover(p_path, u.registered_by);
  if not found then perform app.deny(); end if;
  -- Only now does the new picture take the old one's place
  delete from public.issue_covers
    where journal_id = c.journal_id and volume = c.volume and number = c.number and stored;
  update public.issue_covers set stored = true where storage_path = p_path;
end $$;

-- The upload functions learn of covers without being rewritten: each is renamed
-- and asked for everything that is not a cover.
alter function app.may_upload(text) rename to may_upload_before_covers;
create function app.may_upload(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.may_upload_before_covers(p_path) or app.may_upload_cover(p_path)
$$;

alter function app.record_upload(text, integer, text) rename to record_upload_before_covers;
create function app.record_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from public.issue_covers c where c.storage_path = p_path) then
    perform app.record_cover_upload(p_path, p_bytes, p_sha256);
  else
    perform app.record_upload_before_covers(p_path, p_bytes, p_sha256);
  end if;
end $$;

-- A cover's place answers "cover." and its kind, so that the upload function
-- holds it to the limits for covers
alter function public.upload_slot(text) rename to upload_slot_before_covers;
alter function public.upload_slot_before_covers(text) set schema app;
create function public.upload_slot(p_path text) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(
    (select 'cover.' || c.extension from public.issue_covers c
     where c.storage_path = p_path and app.may_upload_cover(p_path)),
    app.upload_slot_before_covers(p_path))
$$;

-- Writes an announcement, or changes one. Saved without "published", it is a
-- draft again; published again, it counts as new.
create function public.save_announcement(
  p_journal uuid, p_announcement uuid, p_kind text, p_title text, p_body text,
  p_closes_on date, p_collection text, p_published boolean) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  title_ text := coalesce(trim(p_title), '');
  body_ text := coalesce(p_body, '');
  collection_ text := app.clean(p_collection, 101);
  made uuid;
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  if title_ !~ '[^[:space:]]' then raise exception 'give a title'; end if;
  if length(title_) > 200 then raise exception 'the title is longer than 200 characters'; end if;
  if body_ !~ '[^[:space:]]' then raise exception 'write the text'; end if;
  if length(body_) > 10000 then raise exception 'the text is longer than 10,000 characters'; end if;
  if length(collection_) > 100 then raise exception 'the collection name is longer than 100 characters'; end if;
  if p_announcement is null then
    if (select count(*) from public.announcements a where a.journal_id = p_journal) >= 500 then
      raise exception 'remove old announcements before writing more';
    end if;
    insert into public.announcements
        (journal_id, kind, title, body, closes_on, collection, published_at)
      values (p_journal, p_kind, title_, body_, p_closes_on, collection_,
        case when p_published then clock_timestamp() end)
      returning id into made;
  else
    update public.announcements set kind = p_kind, title = title_, body = body_,
        closes_on = p_closes_on, collection = collection_,
        published_at = case when p_published then coalesce(published_at, clock_timestamp()) end,
        updated_at = clock_timestamp()
      where id = p_announcement and journal_id = p_journal returning id into made;
    if made is null then perform app.deny(); end if;
  end if;
  perform app.log(p_journal, null,
    case when p_published then 'announcement published' else 'announcement saved as draft' end);
  return made;
end $$;

create function public.delete_announcement(p_announcement uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare owner uuid;
begin
  select journal_id into owner from public.announcements where id = p_announcement for update;
  if app.has_role(owner, array['manager', 'editor']) is not true then perform app.deny(); end if;
  delete from public.announcements where id = p_announcement;
  perform app.log(owner, null, 'announcement removed');
end $$;

-- Puts published articles into a special collection, or with no name takes them
-- out. Only someone who may edit each paper can do so; all or none change.
create function public.set_collection(p_articles uuid[], p_name text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  name_ text := app.clean(p_name, 101);
  one uuid;
  s public.submissions;
begin
  if (cardinality(p_articles) between 1 and 200) is not true then
    raise exception 'choose between 1 and 200 articles';
  end if;
  if length(name_) > 100 then raise exception 'the collection name is longer than 100 characters'; end if;
  for one in select distinct x from unnest(p_articles) x order by x loop
    s := app.lock_submission(one);
    if (app.can_edit(s.id) and app.is_published(s.id)) is not true then perform app.deny(); end if;
    if name_ is null then
      delete from public.article_collections where submission_id = s.id;
    else
      insert into public.article_collections (submission_id, journal_id, name)
        values (s.id, s.journal_id, name_)
        on conflict (submission_id) do update set name = excluded.name;
    end if;
    perform app.log(s.journal_id, s.id, 'special collection changed');
  end loop;
end $$;

revoke execute on function
  app.on_cover_removed(), app.may_fill_cover(text, uuid), app.may_upload_cover(text),
  app.record_cover_upload(text, integer, text),
  app.may_upload_before_covers(text), app.may_upload(text),
  app.record_upload_before_covers(text, integer, text), app.record_upload(text, integer, text),
  app.upload_slot_before_covers(text), public.upload_slot(text),
  public.add_issue_cover(uuid, text, text, text, text, text),
  public.describe_issue_cover(uuid, text, text, text, text),
  public.remove_issue_cover(uuid, text, text),
  public.save_announcement(uuid, uuid, text, text, text, date, text, boolean),
  public.delete_announcement(uuid), public.set_collection(uuid[], text)
  from public, anon, authenticated;
grant execute on function
  app.may_upload(text), public.upload_slot(text),
  public.add_issue_cover(uuid, text, text, text, text, text),
  public.describe_issue_cover(uuid, text, text, text, text),
  public.remove_issue_cover(uuid, text, text),
  public.save_announcement(uuid, uuid, text, text, text, date, text, boolean),
  public.delete_announcement(uuid), public.set_collection(uuid[], text)
to authenticated;
