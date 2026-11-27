-- What indexes such as DOAJ and Google Scholar ask a journal to show.

-- Journal statements (publisher, board, review, licence, fees, archiving), all public.
alter table public.journals
  add column about jsonb not null default '{}'
    check (jsonb_typeof(about) = 'object' and length(about::text) <= 40000);

alter table public.submission_authors
  add column affiliation text check (length(affiliation) <= 300),
  add column orcid text check (orcid ~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$');

alter table public.submissions add column submitted_at timestamptz;

create function app.stamp_submitted() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'draft' and new.status = 'submitted' then
    new.submitted_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger stamp_submitted before update of status on public.submissions
  for each row execute function app.stamp_submitted();

-- Kept apart from the paper: a funder or an interest can identify an author.
create table public.statements (
  submission_id uuid primary key references public.submissions (id),
  competing_interests text not null default '' check (length(competing_interests) <= 5000),
  funding text not null default '' check (length(funding) <= 5000)
);
revoke all on public.statements from public, anon, authenticated;
alter table public.statements enable row level security;
grant select on public.statements to authenticated;
create policy read_statements on public.statements for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id));

alter table public.articles
  add column author_details jsonb not null default '[]',
  add column received_on date,
  add column accepted_on date,
  add column competing_interests text not null default '',
  add column funding text not null default '';

create function app.may_describe(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.submissions s
    where s.id = p_submission and s.status in ('draft', 'revisions_requested'))
  and app.is_author(p_submission) and app.verified(auth.uid())
$$;

create function public.set_statements(
  p_submission uuid, p_competing text, p_funding text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.may_describe(s.id) is not true then perform app.deny(); end if;
  insert into public.statements values (s.id, trim(coalesce(p_competing, '')), trim(coalesce(p_funding, '')))
    on conflict (submission_id) do update
    set competing_interests = excluded.competing_interests, funding = excluded.funding;
  perform app.log(s.journal_id, s.id, 'statements saved');
end $$;

create function public.set_author_details(
  p_submission uuid, p_email text, p_affiliation text, p_orcid text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.may_describe(s.id) is not true then perform app.deny(); end if;
  update public.submission_authors
    set affiliation = nullif(trim(p_affiliation), ''), orcid = nullif(upper(trim(p_orcid)), '')
    where submission_id = s.id and email = lower(trim(p_email));
  if not found then raise exception 'that author is not listed'; end if;
  perform app.log(s.journal_id, s.id, 'author details saved');
end $$;

drop function public.update_journal(uuid, text, text, text);
create function public.update_journal(
  p_journal uuid, p_name text, p_issn text, p_contact text, p_about jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  update public.journals
    set name = p_name, issn = nullif(trim(p_issn), ''),
        contact_email = nullif(lower(trim(p_contact)), ''), about = coalesce(p_about, '{}')
    where id = p_journal;
  perform app.log(p_journal, null, 'journal details changed');
end $$;

-- Publication also copies author details, statements and the dates readers expect.
create or replace function public.publish(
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
  select x.* into f from public.files x join app.uploads u on u.file_id = x.id
    where x.submission_id = s.id and x.kind = 'published' and x.round = s.round
      and u.stored_at is not null;
  if not found then raise exception 'upload the file readers will download'; end if;
  insert into public.articles (submission_id, journal_id, title, abstract, authors,
      volume, issue, first_page, last_page, doi, licence, file_path, file_extension,
      author_details, received_on, accepted_on, competing_interests, funding)
    select s.id, s.journal_id, s.title, s.abstract,
           array_agg(a.full_name order by a.position),
           nullif(trim(d ->> 'volume'), ''), nullif(trim(d ->> 'issue'), ''),
           nullif(trim(d ->> 'first_page'), ''), nullif(trim(d ->> 'last_page'), ''),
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

revoke execute on function app.stamp_submitted(), app.may_describe(uuid),
  public.set_statements(uuid, text, text), public.set_author_details(uuid, text, text, text),
  public.update_journal(uuid, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.set_statements(uuid, text, text), public.set_author_details(uuid, text, text, text),
  public.update_journal(uuid, text, text, text, jsonb)
to authenticated;
