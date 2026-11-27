-- What the public gets: a published file, citation details and later notices.

alter table public.journals
  add column issn text check (issn ~ '^[0-9]{4}-[0-9]{3}[0-9X]$'),
  add column contact_email text check (contact_email ~ '^[!-~]+@[!-~]+$');

alter table public.articles
  add column volume text check (length(volume) <= 20),
  add column issue text check (length(issue) <= 20),
  add column first_page text check (length(first_page) <= 20),
  add column last_page text check (length(last_page) <= 20),
  add column doi text check (doi ~ '^10\.[0-9]{4,9}/[!-~]+$'),
  add column licence text not null default 'CC BY 4.0' check (length(licence) between 1 and 60),
  add column file_path text not null,
  add column file_extension text not null;

create table public.article_notices (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.articles (submission_id),
  kind text not null check (kind in ('correction', 'retraction')),
  body text not null check (length(body) <= 5000 and body ~ '[^[:space:]]'),
  published_at timestamptz not null default clock_timestamp()
);
revoke all on public.article_notices from public, anon, authenticated;
alter table public.article_notices enable row level security;
grant select on public.article_notices to anon, authenticated;
create policy read_notices on public.article_notices for select to anon, authenticated using (true);

drop function public.publish(uuid, integer);

-- p_details may hold volume, issue, first_page, last_page, doi and licence.
create function public.publish(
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
  if exists (select 1 from public.articles a where a.submission_id = s.id) then
    raise exception 'this article is already published';
  end if;
  select x.* into f from public.files x join app.uploads u on u.file_id = x.id
    where x.submission_id = s.id and x.kind = 'published' and x.round = s.round
      and u.stored_at is not null;
  if not found then raise exception 'upload the file readers will download'; end if;
  insert into public.articles (submission_id, journal_id, title, abstract, authors,
      volume, issue, first_page, last_page, doi, licence, file_path, file_extension)
    select s.id, s.journal_id, s.title, s.abstract,
           array_agg(a.full_name order by a.position),
           nullif(trim(d ->> 'volume'), ''), nullif(trim(d ->> 'issue'), ''),
           nullif(trim(d ->> 'first_page'), ''), nullif(trim(d ->> 'last_page'), ''),
           nullif(trim(d ->> 'doi'), ''),
           coalesce(nullif(trim(d ->> 'licence'), ''), 'CC BY 4.0'),
           f.storage_path, f.extension
    from public.submission_authors a where a.submission_id = s.id;
  update public.submissions set version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id, 'published');
end $$;

-- The published record is never edited; corrections and retractions are added.
create function public.post_notice(p_submission uuid, p_kind text, p_body text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true
     or not exists (select 1 from public.articles a where a.submission_id = s.id)
  then perform app.deny(); end if;
  if exists (select 1 from public.article_notices n
             where n.submission_id = s.id and n.kind = 'retraction') then
    raise exception 'this article has been retracted';
  end if;
  insert into public.article_notices (submission_id, kind, body) values (s.id, p_kind, p_body);
  perform app.log(s.journal_id, s.id, p_kind || ' published');
end $$;

create function public.update_journal(
  p_journal uuid, p_name text, p_issn text, p_contact text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  update public.journals
    set name = p_name, issn = nullif(trim(p_issn), ''),
        contact_email = nullif(lower(trim(p_contact)), '')
    where id = p_journal;
  perform app.log(p_journal, null, 'journal details changed');
end $$;

revoke execute on function public.publish(uuid, integer, jsonb),
  public.post_notice(uuid, text, text), public.update_journal(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.publish(uuid, integer, jsonb),
  public.post_notice(uuid, text, text), public.update_journal(uuid, text, text, text)
  to authenticated;
