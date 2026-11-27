-- Moving already-published articles in from another system. Only a journal's
-- manager can do it, and the public record says each such article was imported,
-- so an import can never pass for an article that was reviewed here.

-- Old exports often lack addresses. No placeholder is invented: the address stays
-- empty, and only an imported article may have an author without one.
alter table public.submission_authors alter column email drop not null;

alter table public.articles
  alter column file_path drop not null,
  alter column file_extension drop not null,
  alter column licence drop not null,
  alter column licence drop default,
  drop constraint articles_licence_check,
  add constraint articles_licence_check check (length(licence) between 1 and 200),
  add constraint articles_file_check check ((file_path is null) = (file_extension is null)),
  add column imported boolean not null default false,
  -- Where the article used to live, so that old links can be sent on
  add column old_addresses text[] not null default '{}';

-- One row per article of the old system, so that running an import twice is safe.
create table app.imports (
  journal_id uuid not null references public.journals (id),
  source_id text not null check (source_id ~ '^[A-Za-z0-9._-]{1,100}$'),
  submission_id uuid not null unique default gen_random_uuid(),
  file_id uuid not null default gen_random_uuid(),
  extension text check (extension in ('pdf', 'docx', 'odt', 'rtf', 'txt')),
  registered_by uuid not null references auth.users (id),
  bytes integer,
  sha256 text,
  stored_at timestamptz,
  done_at timestamptz,
  primary key (journal_id, source_id)
);

create function app.require_email() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.email is null and not exists (
    select 1 from app.imports i
    where i.submission_id = new.submission_id and i.done_at is not null)
  then raise exception 'every author needs an e-mail address'; end if;
  return new;
end $$;
create trigger require_email before insert or update on public.submission_authors
  for each row execute function app.require_email();

-- Registers one article about to arrive. Returns where to put its file, if any.
create function public.import_prepare(p_journal uuid, p_source_id text, p_extension text)
returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare i app.imports;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  perform 1 from public.journals where id = p_journal for update;
  if exists (select 1 from app.imports x where x.journal_id = p_journal
             and x.source_id = p_source_id and x.done_at is not null) then
    raise exception 'this article has already been imported';
  end if;
  -- An attempt that stopped half way starts again with a new place for the file
  delete from app.imports where journal_id = p_journal and source_id = p_source_id;
  insert into app.imports (journal_id, source_id, extension, registered_by)
    values (p_journal, p_source_id, p_extension, auth.uid()) returning * into i;
  return case when i.extension is not null
    then i.submission_id::text || '/' || i.file_id::text end;
end $$;

create function app.may_upload_import(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from app.imports i
    where i.submission_id::text || '/' || i.file_id::text = p_path
      and i.extension is not null and i.registered_by = auth.uid()
      and i.stored_at is null and i.done_at is null
      and app.has_role(i.journal_id, array['manager']))
$$;

alter function app.may_upload(text) rename to may_upload_paper;
create function app.may_upload(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.may_upload_paper(p_path) or app.may_upload_import(p_path)
$$;

alter function app.record_upload(text, integer, text) rename to record_paper_upload;
create function app.record_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update app.imports i set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    where i.submission_id::text || '/' || i.file_id::text = p_path
      and i.extension is not null and i.stored_at is null and i.done_at is null and p_bytes > 0;
  if not found then perform app.record_paper_upload(p_path, p_bytes, p_sha256); end if;
end $$;

-- Control and direction-changing characters are replaced by a space.
create function app.clean(p_value text, p_length integer) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select nullif(left(trim(regexp_replace(regexp_replace(coalesce(p_value, ''),
    '[[:cntrl:]\u202A-\u202E\u2066-\u2069]+', ' ', 'g'), '\s+', ' ', 'g')), p_length), '')
$$;

-- p_details: title, abstract, published (a date), volume, issue, first_page,
-- last_page, doi, licence, old_addresses, and authors [{name, email,
-- affiliation, orcid}] in order.
create function public.import_article(p_journal uuid, p_source_id text, p_details jsonb)
returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  i app.imports;
  d jsonb := coalesce(p_details, '{}');
  day date;
  old text[];
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  select * into i from app.imports x
    where x.journal_id = p_journal and x.source_id = p_source_id for update;
  if not found or i.registered_by <> auth.uid() then perform app.deny(); end if;
  if i.done_at is not null then raise exception 'this article has already been imported'; end if;
  if i.extension is not null and i.stored_at is null then
    raise exception 'the file has not arrived';
  end if;
  day := (d ->> 'published')::date;
  if day is null or day > current_date then
    raise exception 'an imported article needs a publication date that has passed';
  end if;
  if jsonb_typeof(d -> 'authors') is distinct from 'array'
     or jsonb_array_length(d -> 'authors') = 0 then
    raise exception 'an imported article needs its authors';
  end if;
  old := array(select jsonb_array_elements_text(coalesce(d -> 'old_addresses', '[]')));
  if exists (select 1 from unnest(old) a where a !~
      '^(index\.php/)?([A-Za-z0-9][A-Za-z0-9_-]*/)?article/view/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$')
  then raise exception 'an old address is not an article address'; end if;
  if length(d ->> 'abstract') > 10000 then
    raise exception 'the abstract is longer than 10,000 characters';
  end if;

  -- Marked first: this is what lets an author without an address be saved
  update app.imports set done_at = clock_timestamp()
    where journal_id = p_journal and source_id = p_source_id;
  insert into public.submissions (id, journal_id, title, abstract, status)
    values (i.submission_id, p_journal, coalesce(app.clean(d ->> 'title', 501), ''),
            coalesce(d ->> 'abstract', ''), 'accepted');
  insert into public.submission_authors
      (submission_id, position, full_name, email, affiliation, orcid)
    with listed as (
      select x.n, x.entry,
             case when lower(trim(x.entry ->> 'email'))
                       ~ '^[a-z0-9!#$&''*+/=^_`{|}~.-]+@[a-z0-9.-]+$'
                  then lower(trim(x.entry ->> 'email')) end as address
      from jsonb_array_elements(d -> 'authors') with ordinality as x (entry, n))
    select i.submission_id, l.n, coalesce(app.clean(l.entry ->> 'name', 201), ''),
           -- A shared address is kept for the first author who has it
           case when row_number() over (partition by l.address order by l.n) = 1
                then l.address end,
           app.clean(l.entry ->> 'affiliation', 300), app.orcid(l.entry ->> 'orcid')
    from listed l;
  if i.extension is not null then
    insert into public.files (id, submission_id, kind, storage_path, extension)
      values (i.file_id, i.submission_id, 'published',
              i.submission_id::text || '/' || i.file_id::text, i.extension);
    insert into app.uploads (file_id, registered_by, bytes, sha256, stored_at)
      values (i.file_id, i.registered_by, i.bytes, i.sha256, i.stored_at);
  end if;
  insert into public.articles (submission_id, journal_id, title, abstract, authors,
      published_at, volume, issue, first_page, last_page, doi, licence,
      file_path, file_extension, author_details, imported, old_addresses)
    select s.id, s.journal_id, s.title, s.abstract,
           array_agg(a.full_name order by a.position),
           day::timestamp at time zone 'UTC',
           app.clean(d ->> 'volume', 20), app.clean(d ->> 'issue', 20),
           app.clean(d ->> 'first_page', 20), app.clean(d ->> 'last_page', 20),
           nullif(trim(d ->> 'doi'), ''), app.clean(d ->> 'licence', 200),
           case when i.extension is not null
                then i.submission_id::text || '/' || i.file_id::text end,
           i.extension,
           jsonb_agg(jsonb_build_object('name', a.full_name, 'affiliation', a.affiliation,
                                        'orcid', a.orcid) order by a.position),
           true, old
    from public.submissions s
    join public.submission_authors a on a.submission_id = s.id
    where s.id = i.submission_id
    group by s.id;
  perform app.log(p_journal, i.submission_id, 'imported from an earlier system');
  return i.submission_id;
end $$;

-- What has been imported already, so that a screen can say so before trying.
create function public.imported_articles(p_journal uuid)
returns table (source_id text, title text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  return query
    select i.source_id, a.title from app.imports i
    join public.articles a on a.submission_id = i.submission_id
    where i.journal_id = p_journal and i.done_at is not null;
end $$;

revoke execute on function
  app.require_email(), app.may_upload_import(text), app.may_upload_paper(text),
  app.may_upload(text), app.record_upload(text, integer, text),
  app.record_paper_upload(text, integer, text), app.clean(text, integer),
  public.import_prepare(uuid, text, text), public.import_article(uuid, text, jsonb),
  public.imported_articles(uuid)
  from public, anon, authenticated;
grant execute on function
  app.may_upload(text),
  public.import_prepare(uuid, text, text), public.import_article(uuid, text, jsonb),
  public.imported_articles(uuid)
to authenticated;
