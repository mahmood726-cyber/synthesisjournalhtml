-- Full text of articles. An editor of a paper saves it between acceptance and
-- publication; publication copies it into the public record, by triggers, so that
-- the publishing functions need not know of it. Its shape is described in
-- docs/fulltext-model.md. app/fulltext/model.js checks it in full; the check here
-- repeats what protects readers and the other programs that use it.

-- What is wrong with a full text, or null
create function app.full_text_problem(p jsonb) returns text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  shown text[];
  cited text[];
  all_ids text[];
begin
  if jsonb_typeof(p) is distinct from 'object' then return 'the full text is not understood'; end if;
  -- Written out with spaces, so a little more than the screens allow
  if octet_length(p::text) > 1200000 then return 'the full text is too long'; end if;
  if not p ?& array['version', 'sections', 'references', 'acknowledgements']
     or (select count(*) from jsonb_object_keys(p)) <> 4 then
    return 'the full text does not have its four parts';
  end if;
  if p -> 'version' <> '1'::jsonb then return 'the full text is of an unknown version'; end if;
  if jsonb_typeof(p -> 'sections') <> 'array' or jsonb_typeof(p -> 'references') <> 'array'
     or jsonb_typeof(p -> 'acknowledgements') not in ('null', 'string') then
    return 'a part of the full text is of the wrong kind';
  end if;
  if jsonb_array_length(p -> 'sections') not between 1 and 300 then
    return 'the full text needs between 1 and 300 sections';
  end if;
  if jsonb_array_length(p -> 'references') > 1000 then return 'there are too many references'; end if;
  if exists (select 1 from jsonb_array_elements(p -> 'sections') s where
       jsonb_typeof(s) <> 'object'
       or jsonb_typeof(s -> 'id') is distinct from 'string'
       or jsonb_typeof(s -> 'title') is distinct from 'string'
       or coalesce(s ->> 'level', '') not in ('1', '2', '3')
       or jsonb_typeof(s -> 'blocks') is distinct from 'array') then
    return 'a section of the full text is not understood';
  end if;
  if (select sum(jsonb_array_length(s -> 'blocks')) from jsonb_array_elements(p -> 'sections') s) > 3000 then
    return 'the full text has too many paragraphs, lists, tables and figures';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'sections') s,
       jsonb_array_elements(s -> 'blocks') b where
       jsonb_typeof(b) <> 'object'
       or case b ->> 'type'
         when 'paragraph' then jsonb_typeof(b -> 'content') is distinct from 'array'
         when 'list' then jsonb_typeof(b -> 'items') is distinct from 'array'
           or jsonb_typeof(b -> 'ordered') is distinct from 'boolean'
           or jsonb_path_exists(b, 'strict $.items[*] ? (@.type() != "array")', silent => true)
         when 'table' then jsonb_typeof(b -> 'id') is distinct from 'string'
           or jsonb_typeof(b -> 'label') is distinct from 'string'
           or jsonb_typeof(b -> 'caption') is distinct from 'array'
           or jsonb_typeof(b -> 'notes') is distinct from 'array'
           or jsonb_typeof(b -> 'head') is distinct from 'array'
           or jsonb_typeof(b -> 'body') is distinct from 'array'
         when 'figure' then jsonb_typeof(b -> 'id') is distinct from 'string'
           or jsonb_typeof(b -> 'label') is distinct from 'string'
           or jsonb_typeof(b -> 'caption') is distinct from 'array'
           or jsonb_typeof(b -> 'alt') is distinct from 'string'
           or coalesce(jsonb_typeof(b -> 'width'), '') not in ('null', 'number')
           or coalesce(jsonb_typeof(b -> 'height'), '') not in ('null', 'number')
           -- A plain name: it becomes part of a web address
           or coalesce(b -> 'file' = 'null'::jsonb or (jsonb_typeof(b -> 'file') = 'string'
             and b ->> 'file' ~ '^[a-z][a-z0-9]{0,15}\.(png|jpg)$'), false) = false
         else true
       end) then
    return 'a paragraph, list, table or figure of the full text is not understood';
  end if;
  -- Table rows are lists of cells with sensible spans
  if exists (select 1 from jsonb_array_elements(p -> 'sections') s,
       jsonb_array_elements(s -> 'blocks') b,
       lateral (select * from jsonb_array_elements(b -> 'head')
                union all select * from jsonb_array_elements(b -> 'body')) as r(cells)
       where b ->> 'type' = 'table' and (jsonb_typeof(r.cells) <> 'array'
         or jsonb_path_exists(r.cells, 'strict $[*] ? (@.type() != "object" || !exists(@.content)
              || !exists(@.colspan) || !exists(@.rowspan))', silent => true)
         or jsonb_path_exists(r.cells, 'strict $[*].content ? (@.type() != "array")', silent => true)
         or jsonb_path_exists(r.cells, 'strict $[*].colspan ? (@.type() != "number" || @ < 1 || @ > 40)', silent => true)
         or jsonb_path_exists(r.cells, 'strict $[*].rowspan ? (@.type() != "number" || @ < 1 || @ > 500)', silent => true))) then
    return 'a table of the full text is not understood';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'references') r where
       jsonb_typeof(r) <> 'object'
       or jsonb_typeof(r -> 'id') is distinct from 'string'
       or jsonb_typeof(r -> 'text') is distinct from 'string'
       or coalesce(r ->> 'text', '') !~ '[^[:space:]]'
       or coalesce(jsonb_typeof(r -> 'doi'), '') not in ('null', 'string')
       or coalesce(r ->> 'doi', '10.1000/x') !~ '^10\.[0-9]{4,9}/[!-~]+$'
       or coalesce(jsonb_typeof(r -> 'pmid'), '') not in ('null', 'string')
       or coalesce(r ->> 'pmid', '1') !~ '^[1-9][0-9]{0,8}$') then
    return 'a reference of the full text is not understood';
  end if;

  select coalesce(array_agg(b ->> 'id'), '{}') into shown
    from jsonb_array_elements(p -> 'sections') s, jsonb_array_elements(s -> 'blocks') b
    where b ->> 'type' in ('table', 'figure');
  select coalesce(array_agg(r ->> 'id'), '{}') into cited
    from jsonb_array_elements(p -> 'references') r;
  select shown || cited || array_agg(s ->> 'id') into all_ids
    from jsonb_array_elements(p -> 'sections') s;
  if exists (select 1 from unnest(all_ids) i where (i ~ '^[a-z][a-z0-9]{0,15}$') is not true)
     or (select count(distinct i) <> count(*) from unnest(all_ids) i) then
    return 'the identifiers in the full text must be simple and all different';
  end if;
  if (select count(*) <> count(distinct b ->> 'file')
      from jsonb_array_elements(p -> 'sections') s, jsonb_array_elements(s -> 'blocks') b
      where b ->> 'type' = 'figure' and b ->> 'file' is not null) then
    return 'two figures of the full text use one picture file';
  end if;
  if (select count(*) from jsonb_array_elements(p -> 'sections') s, jsonb_array_elements(s -> 'blocks') b
      where b ->> 'type' = 'figure') > 50 then
    return 'there are too many figures';
  end if;

  -- Wherever they are: links of three kinds only, and citations and mentions
  -- that point at something present
  if exists (select 1 from jsonb_path_query(p, 'strict $.** ? (exists(@.link)).link', silent => true) l
      where jsonb_typeof(l) <> 'string'
        or (l #>> '{}') !~ '^(https?://|mailto:)[^[:space:][:cntrl:]<>"\\]+$') then
    return 'the full text holds a link that is not a web or e-mail address';
  end if;
  if exists (select 1 from jsonb_path_query(p, 'strict $.** ? (exists(@.cite)).cite', silent => true) c
      where case when jsonb_typeof(c) <> 'array' then true
        else exists (select 1 from jsonb_array_elements(c) one
          where jsonb_typeof(one) <> 'string' or not (one #>> '{}') = any (cited)) end) then
    return 'the full text cites a reference that is not there';
  end if;
  if exists (select 1 from jsonb_path_query(p, 'strict $.** ? (exists(@.ref)).ref', silent => true) m
      where jsonb_typeof(m) <> 'string' or not (m #>> '{}') = any (shown)) then
    return 'the full text mentions a table or figure that is not there';
  end if;
  if exists (select 1 from jsonb_path_query(p, 'strict $.** ? (@.type() == "string")') t
      where (t #>> '{}') ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFFFE\uFFFF]') then
    return 'the full text holds a hidden control or direction-changing character';
  end if;
  return null;
end $$;

-- One for each manuscript that has one, for the version it was made from
create table public.full_texts (
  submission_id uuid primary key references public.submissions (id),
  round integer not null,
  body jsonb not null check (app.full_text_problem(body) is null),
  saved_at timestamptz not null default clock_timestamp()
);

-- Where each figure's picture is kept. "stored" is true once it has arrived.
create table public.full_text_figures (
  submission_id uuid not null references public.full_texts (submission_id) on delete cascade,
  name text not null check (name ~ '^[a-z][a-z0-9]{0,15}\.(png|jpg)$'),
  storage_path text not null unique,
  stored boolean not null default false,
  primary key (submission_id, name),
  check (storage_path ~ ('^' || submission_id::text || '/[0-9a-f-]{36}$'))
);

-- Who may fill each place, and what arrived. Not readable by app users.
create table app.figure_uploads (
  storage_path text primary key
    references public.full_text_figures (storage_path) on delete cascade,
  registered_by uuid not null references auth.users (id),
  bytes integer,
  sha256 text,
  stored_at timestamptz
);

revoke all on public.full_texts, public.full_text_figures, app.figure_uploads
  from public, anon, authenticated;
alter table public.full_texts enable row level security;
alter table public.full_text_figures enable row level security;
grant select on public.full_texts, public.full_text_figures to authenticated;
-- Editors of the paper only; others see the full text once it is published
create policy read_full_texts on public.full_texts for select to authenticated
  using (app.can_edit(submission_id));
create policy read_full_text_figures on public.full_text_figures for select to authenticated
  using (app.can_edit(submission_id));

-- A picture whose record has gone is deleted from the file store
create function app.on_figure_removed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into app.removed_files (path) values (old.storage_path) on conflict do nothing;
  return old;
end $$;
create trigger on_figure_removed after delete on public.full_text_figures
  for each row execute function app.on_figure_removed();

-- Saves the full text of an accepted, unpublished paper, replacing any earlier
-- one; null removes it. Returns {file name: place} for the pictures, which are
-- then uploaded. Every save starts the pictures afresh, so text and pictures
-- always belong together.
create function public.save_full_text(
  p_submission uuid, p_expected_version integer, p_full_text jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  removing boolean := p_full_text is null or p_full_text = 'null'::jsonb;
  problem text;
  figure text;
  place text;
  places jsonb := '{}';
begin
  if (app.can_edit(s.id) and s.status = 'accepted') is not true or app.is_published(s.id)
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  if not removing then
    problem := app.full_text_problem(p_full_text);
    if problem is not null then raise exception '%', problem; end if;
  end if;
  delete from public.full_texts where submission_id = s.id;
  if not removing then
    insert into public.full_texts (submission_id, round, body) values (s.id, s.round, p_full_text);
    for figure in
      select b ->> 'file'
      from jsonb_array_elements(p_full_text -> 'sections') x, jsonb_array_elements(x -> 'blocks') b
      where b ->> 'type' = 'figure' and b ->> 'file' is not null
    loop
      place := s.id::text || '/' || gen_random_uuid()::text;
      insert into public.full_text_figures (submission_id, name, storage_path)
        values (s.id, figure, place);
      insert into app.figure_uploads (storage_path, registered_by) values (place, auth.uid());
      places := places || jsonb_build_object(figure, place);
    end loop;
  end if;
  -- What a colleague is about to publish has changed
  update public.submissions set version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id,
    case when removing then 'full text removed' else 'full text saved' end);
  return places;
end $$;

-- The one test of who may fill a figure's place, when permission is asked and
-- again when the contents arrive
create function app.may_fill_figure(p_path text, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.full_text_figures g
    join public.full_texts t on t.submission_id = g.submission_id
    join public.submissions s on s.id = g.submission_id
    where g.storage_path = p_path and s.status = 'accepted' and t.round = s.round
      and not app.is_published(s.id)
      and app.eligible(s.id, p_user) and not app.user_conflicted(s.id, p_user))
  and app.verified(p_user)
$$;

create function app.may_upload_figure(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from app.figure_uploads u
    where u.storage_path = p_path and u.registered_by = auth.uid() and u.stored_at is null
      and app.may_fill_figure(p_path, auth.uid()))
$$;

create function app.record_figure_upload(p_path text, p_bytes integer, p_sha256 text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare paper uuid;
begin
  select submission_id into paper from public.full_text_figures where storage_path = p_path;
  if not found then perform app.deny(); end if;
  -- Waits for a decision or a role change in progress, then judges what it left
  perform app.lock_submission(paper);
  if p_bytes > 10485760 then raise exception 'a picture may be at most 10 MB'; end if;
  update app.figure_uploads u set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    where u.storage_path = p_path and u.stored_at is null and p_bytes > 0
      and app.may_fill_figure(p_path, u.registered_by);
  if not found then perform app.deny(); end if;
  update public.full_text_figures set stored = true where storage_path = p_path;
end $$;

-- The upload functions learn of figures without being rewritten
alter function app.may_upload(text) rename to may_upload_file;
create function app.may_upload(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.may_upload_file(p_path) or app.may_upload_figure(p_path)
$$;

alter function app.record_upload(text, integer, text) rename to record_file_upload;
create function app.record_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from public.full_text_figures g where g.storage_path = p_path) then
    perform app.record_figure_upload(p_path, p_bytes, p_sha256);
  else
    perform app.record_file_upload(p_path, p_bytes, p_sha256);
  end if;
end $$;

create or replace function public.upload_slot(p_path text) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case when app.may_upload(p_path) then coalesce(
    (select f.extension from public.files f where f.storage_path = p_path),
    (select i.extension from app.imports i
     where i.submission_id::text || '/' || i.file_id::text = p_path),
    (select split_part(g.name, '.', 2) from public.full_text_figures g
     where g.storage_path = p_path))
  end
$$;

-- The public record: the full text, and where each of its pictures is
alter table public.articles
  add column full_text jsonb
    check (full_text is null or app.full_text_problem(full_text) is null),
  add column figure_places jsonb not null default '{}'
    check (jsonb_typeof(figure_places) = 'object');

-- Publication copies the full text made from the version being published. It is
-- refused while a picture is missing, so that readers never meet a gap.
create function app.attach_full_text() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare made jsonb;
begin
  select t.body into made from public.full_texts t
    join public.submissions s on s.id = t.submission_id and s.round = t.round
    where t.submission_id = new.submission_id;
  if not found then return new; end if;
  if exists (select 1 from public.full_text_figures g
             where g.submission_id = new.submission_id and not g.stored) then
    raise exception 'a picture of the full text has not arrived; save the full text again, or remove it, before publishing';
  end if;
  new.full_text := made;
  new.figure_places := coalesce((select jsonb_object_agg(g.name, g.storage_path)
    from public.full_text_figures g where g.submission_id = new.submission_id), '{}');
  return new;
end $$;
create trigger attach_full_text before insert on public.articles
  for each row execute function app.attach_full_text();

-- In the file store: editors read the pictures of papers they edit, and anyone
-- reads those of a published article
create policy pj_read_figures on storage.objects for select to authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.full_text_figures g where g.storage_path = objects.name));
create policy pj_read_published_figures on storage.objects for select to anon, authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.articles a
    where a.submission_id::text = split_part(objects.name, '/', 1)
      and objects.name in (select p.value from jsonb_each_text(a.figure_places) p)));

revoke execute on function
  app.full_text_problem(jsonb), app.on_figure_removed(), app.may_fill_figure(text, uuid),
  app.may_upload_figure(text), app.record_figure_upload(text, integer, text),
  app.may_upload_file(text), app.may_upload(text), app.record_file_upload(text, integer, text),
  app.record_upload(text, integer, text), app.attach_full_text(),
  public.save_full_text(uuid, integer, jsonb)
  from public, anon, authenticated;
grant execute on function app.may_upload(text), public.save_full_text(uuid, integer, jsonb)
  to authenticated;
