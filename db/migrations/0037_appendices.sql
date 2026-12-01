-- Appendices: files the authors attach to a version beside the manuscript, among
-- them completed reporting checklists. They are published with the article.
--
-- Who may change them follows the manuscript's own files: its authors while it is
-- a draft or being revised, and an editor of an accepted, unpublished paper. A
-- version has its own; nothing is carried over. Under double-anonymous review a
-- reviewer sees one only after an editor has released it, because nobody has
-- checked it for names. A section may require a completed checklist.

create table public.appendices (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  title text not null check (length(title) <= 300 and title ~ '[^[:space:]]'
    and title !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  -- Set where the file is a completed reporting checklist, naming its guideline
  checklist text check (checklist in ('consort', 'prisma', 'strobe', 'care')),
  extension text not null check (extension in ('pdf', 'docx', 'xlsx', 'csv', 'txt', 'png', 'jpg')),
  storage_path text not null unique,
  released boolean not null default false,
  stored boolean not null default false,
  bytes integer,
  added_at timestamptz not null default clock_timestamp(),
  check (storage_path ~ ('^' || submission_id::text || '/[0-9a-f-]{36}$'))
);
create index appendices_of_version on public.appendices (submission_id, round);

-- Who may fill each place, and what arrived. Not readable by app users.
create table app.appendix_uploads (
  storage_path text primary key references public.appendices (storage_path) on delete cascade,
  registered_by uuid not null references auth.users (id),
  bytes integer,
  sha256 text,
  stored_at timestamptz
);

revoke all on public.appendices, app.appendix_uploads from public, anon, authenticated;
alter table public.appendices enable row level security;
grant select on public.appendices to authenticated;
-- As the manuscript's files: editors never see a revision not yet sent
create policy read_appendices on public.appendices for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id))
         or (round <= app.reviewer_round(submission_id)
             and (released or app.review_model(submission_id) <> 'double_anonymous')));

create function app.on_appendix_removed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into app.removed_files (path) values (old.storage_path) on conflict do nothing;
  return old;
end $$;
create trigger on_appendix_removed after delete on public.appendices
  for each row execute function app.on_appendix_removed();

-- The version whose appendices the person asking may change now, or null
create function app.appendix_round(s public.submissions) returns integer
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case
    when app.is_published(s.id) or app.verified(auth.uid()) is not true then null
    when app.is_author(s.id) and s.status = 'draft' then s.round
    when app.is_author(s.id) and s.status = 'revisions_requested' then s.round + 1
    when app.can_edit(s.id) and s.status = 'accepted' then s.round
  end
$$;

-- Registers an appendix and returns the place its contents are then uploaded to
create function public.add_appendix(
  p_submission uuid, p_title text, p_extension text, p_checklist text default null) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  version_round integer := app.appendix_round(s);
  title_ text := btrim(coalesce(p_title, ''));
  place text := p_submission::text || '/' || gen_random_uuid()::text;
begin
  if version_round is null then perform app.deny(); end if;
  if title_ !~ '[^[:space:]]' then raise exception 'give the appendix a title'; end if;
  if length(title_) > 300 then raise exception 'the title of an appendix is at most 300 characters'; end if;
  if p_extension is null or p_extension not in ('pdf', 'docx', 'xlsx', 'csv', 'txt', 'png', 'jpg') then
    raise exception 'an appendix is a PDF, Word, Excel, CSV, text, PNG or JPEG file';
  end if;
  if (select count(*) from public.appendices a
      where a.submission_id = s.id and a.round = version_round) >= 10 then
    raise exception 'a version may have at most ten appendices';
  end if;
  insert into public.appendices (submission_id, round, title, checklist, extension, storage_path)
    values (s.id, version_round, title_, nullif(p_checklist, ''), p_extension, place);
  insert into app.appendix_uploads (storage_path, registered_by) values (place, auth.uid());
  -- What a colleague is about to publish has changed
  if s.status = 'accepted' then
    update public.submissions set version = version + 1 where id = s.id;
  end if;
  perform app.log(s.journal_id, s.id, 'appendix added');
  return place;
end $$;

create function public.remove_appendix(p_appendix uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.appendices;
begin
  select * into a from public.appendices x where x.id = p_appendix;
  if not found then perform app.deny(); end if;
  s := app.lock_submission(a.submission_id);
  if (a.round = app.appendix_round(s)) is not true then perform app.deny(); end if;
  delete from public.appendices where id = a.id;
  if s.status = 'accepted' then
    update public.submissions set version = version + 1 where id = s.id;
  end if;
  perform app.log(s.journal_id, s.id, 'appendix removed');
end $$;

-- An editor lets the reviewers of a version see an appendix, or takes that back
create function public.release_appendix(p_appendix uuid, p_released boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.appendices;
begin
  select * into a from public.appendices x where x.id = p_appendix;
  if not found then perform app.deny(); end if;
  s := app.lock_submission(a.submission_id);
  if (app.can_edit(s.id) and s.status in ('submitted', 'under_review') and a.round = s.round) is not true
  then perform app.deny(); end if;
  update public.appendices set released = coalesce(p_released, false) where id = a.id;
  perform app.log(s.journal_id, s.id, case when p_released
    then 'appendix released to reviewers' else 'appendix withheld from reviewers' end);
end $$;

-- The one test of who may fill an appendix's place, when permission is asked and
-- again when the contents arrive
create function app.may_fill_appendix(p_path text, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.appendices x
    join public.submissions s on s.id = x.submission_id
    cross join lateral (select
      exists (select 1 from public.submission_authors a
              where a.submission_id = s.id and a.user_id = p_user) as author,
      app.eligible(s.id, p_user) and not app.user_conflicted(s.id, p_user) as editor) who
    where x.storage_path = p_path and not x.stored and not app.is_published(s.id)
      and ((who.author and s.status = 'draft' and x.round = s.round)
        or (who.author and s.status = 'revisions_requested' and x.round = s.round + 1)
        or (who.editor and s.status = 'accepted' and x.round = s.round)))
  and app.verified(p_user)
$$;

create function app.may_upload_appendix(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from app.appendix_uploads u
    where u.storage_path = p_path and u.registered_by = auth.uid() and u.stored_at is null
      and app.may_fill_appendix(p_path, auth.uid()))
$$;

create function app.record_appendix_upload(p_path text, p_bytes integer, p_sha256 text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare paper uuid;
begin
  select submission_id into paper from public.appendices where storage_path = p_path;
  if not found then perform app.deny(); end if;
  -- Waits for a decision or a role change in progress, then judges what it left
  perform app.lock_submission(paper);
  if p_bytes > 5242880 then raise exception 'an appendix may be at most 5 MB'; end if;
  update app.appendix_uploads u set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    where u.storage_path = p_path and u.stored_at is null and p_bytes > 0
      and app.may_fill_appendix(p_path, u.registered_by);
  if not found then perform app.deny(); end if;
  update public.appendices set stored = true, bytes = p_bytes where storage_path = p_path;
end $$;

-- The upload functions learn of appendices without being rewritten
alter function app.may_upload(text) rename to may_upload_before_appendices;
create function app.may_upload(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.may_upload_before_appendices(p_path) or app.may_upload_appendix(p_path)
$$;

alter function app.record_upload(text, integer, text) rename to record_upload_before_appendices;
create function app.record_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from public.appendices x where x.storage_path = p_path) then
    perform app.record_appendix_upload(p_path, p_bytes, p_sha256);
  else
    perform app.record_upload_before_appendices(p_path, p_bytes, p_sha256);
  end if;
end $$;

alter function public.upload_slot(text) rename to upload_slot_before_appendices;
alter function public.upload_slot_before_appendices(text) set schema app;
create function public.upload_slot(p_path text) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(
    (select x.extension from public.appendices x
     where x.storage_path = p_path and app.may_upload_appendix(p_path)),
    app.upload_slot_before_appendices(p_path))
$$;

-- The public record
alter table public.articles
  add column appendices jsonb not null default '[]' check (jsonb_typeof(appendices) = 'array');

-- Publication, and the proof before it, list the appendices of the version being
-- published, in the order they were added. Refused while one has not arrived.
create function app.attach_appendices() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare version_round integer;
begin
  select s.round into version_round from public.submissions s where s.id = new.submission_id;
  if exists (select 1 from public.appendices x where x.submission_id = new.submission_id
             and x.round = version_round and not x.stored) then
    raise exception 'an appendix has not arrived; upload it again or remove it';
  end if;
  new.appendices := coalesce((select jsonb_agg(jsonb_build_object('place', x.storage_path,
        'title', x.title, 'checklist', x.checklist, 'extension', x.extension, 'bytes', x.bytes)
      order by x.added_at, x.id)
    from public.appendices x
    where x.submission_id = new.submission_id and x.round = version_round), '[]');
  return new;
end $$;
create trigger attach_appendices before insert on public.articles
  for each row execute function app.attach_appendices();

-- As before, and an approval also covers the contents of the appendices. Nothing
-- is added for an article without any, so approvals already given still stand.
create or replace function app.proof_content(a public.articles) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select (to_jsonb(a) - array['published_at', 'doi', 'volume', 'issue', 'first_page',
      'last_page', 'file_path', 'file_extension', 'figure_places', 'old_addresses', 'imported',
      'appendices'])
    || jsonb_build_object(
      'file', case when a.file_path is not null then jsonb_build_object(
        'extension', a.file_extension,
        'sha256', (select u.sha256 from public.files f join app.uploads u on u.file_id = f.id
                   where f.storage_path = a.file_path)) end,
      'figures', coalesce((select jsonb_object_agg(p.key, u.sha256)
        from jsonb_each_text(a.figure_places) p
        join app.figure_uploads u on u.storage_path = p.value), '{}'))
    || case when jsonb_array_length(a.appendices) = 0 then '{}'::jsonb else
      jsonb_build_object('appendices', (select jsonb_agg(
          (x.item - 'place') || jsonb_build_object('sha256', u.sha256) order by x.n)
        from jsonb_array_elements(a.appendices) with ordinality as x(item, n)
        left join app.appendix_uploads u on u.storage_path = x.item ->> 'place')) end
$$;

-- A section may require a completed reporting checklist
alter table public.sections
  add column checklist text check (checklist in ('consort', 'prisma', 'strobe', 'care'));

create function public.set_section_checklist(p_section uuid, p_checklist text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare owner uuid;
begin
  select journal_id into owner from public.sections where id = p_section for update;
  if app.has_role(owner, array['manager']) is not true then perform app.deny(); end if;
  if coalesce(p_checklist, '') not in ('', 'consort', 'prisma', 'strobe', 'care') then
    raise exception 'that reporting checklist is not known';
  end if;
  update public.sections set checklist = nullif(p_checklist, '') where id = p_section;
  perform app.log(owner, null, 'reporting checklist of a section saved');
end $$;

-- Asked when a draft is sent and with every revision
create function app.require_appendices() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare needed text;
begin
  if (old.status = 'draft' and new.status = 'submitted') or new.round > old.round then
    if exists (select 1 from public.appendices x where x.submission_id = new.id
               and x.round = new.round and not x.stored) then
      raise exception 'an appendix has not arrived; upload it again or remove it';
    end if;
    select c.checklist into needed from public.sections c where c.id = new.section_id;
    if needed is not null and not exists (select 1 from public.appendices x
        where x.submission_id = new.id and x.round = new.round and x.checklist = needed) then
      raise exception 'attach the completed % reporting checklist', upper(needed);
    end if;
  end if;
  return new;
end $$;
create trigger y_require_appendices before update of status, round on public.submissions
  for each row execute function app.require_appendices();

-- In the file store: those who may read an appendix's record, and anyone once the
-- article that lists it is published
create policy pj_read_appendices on storage.objects for select to authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.appendices a where a.storage_path = objects.name));
create policy pj_read_published_appendices on storage.objects for select to anon, authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.articles a
    where a.submission_id::text = split_part(objects.name, '/', 1)
      and a.appendices @> jsonb_build_array(jsonb_build_object('place', objects.name))));

revoke execute on function
  app.on_appendix_removed(), app.appendix_round(public.submissions),
  app.may_fill_appendix(text, uuid), app.may_upload_appendix(text),
  app.record_appendix_upload(text, integer, text), app.attach_appendices(), app.require_appendices(),
  app.may_upload_before_appendices(text), app.may_upload(text),
  app.record_upload_before_appendices(text, integer, text), app.record_upload(text, integer, text),
  app.upload_slot_before_appendices(text), public.upload_slot(text),
  public.add_appendix(uuid, text, text, text), public.remove_appendix(uuid),
  public.release_appendix(uuid, boolean), public.set_section_checklist(uuid, text)
  from public, anon, authenticated;
grant execute on function
  app.may_upload(text), public.upload_slot(text),
  public.add_appendix(uuid, text, text, text), public.remove_appendix(uuid),
  public.release_appendix(uuid, boolean), public.set_section_checklist(uuid, text)
to authenticated;
