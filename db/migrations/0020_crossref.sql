-- DOIs and Crossref: the publisher's prefix and suffix pattern, DOIs that are
-- never changed, the details a correction or retraction needs to be a citable
-- article of its own, funders and reference DOIs for the deposit, and a record of
-- what was sent. No Crossref password is kept in the database.

create table public.doi_settings (
  journal_id uuid primary key references public.journals (id),
  prefix text check (prefix ~ '^10\.[0-9]{4,9}$'),
  -- Only the characters Crossref approves. {id} or {page} keeps DOIs apart, and
  -- a DOI should not end in punctuation.
  suffix_pattern text not null default '{journal}.{id}'
    constraint doi_pattern_check check (length(suffix_pattern) <= 100
      and suffix_pattern ~ '^([a-z0-9._;()/-]|\{(journal|volume|issue|page|year|id)\})+$'
      and suffix_pattern ~ '\{(id|page)\}'
      and suffix_pattern ~ '([a-z0-9]|\{(volume|issue|page|year|id)\})$'),
  on_publication boolean not null default false,
  crossmark_policy text check (length(crossmark_policy) <= 210
    and crossmark_policy ~ '^10\.[0-9]{4,9}/[!-~]+$'),
  depositor_name text check (length(depositor_name) <= 130),
  depositor_email text check (length(depositor_email) between 6 and 200
    and depositor_email ~ '^[!-~]+@[!-~]+$'),
  registrant text check (length(registrant) <= 255),
  lookup_references boolean not null default false,
  constraint doi_prefix_needed check (not on_publication or prefix is not null)
);

-- Every DOI the journal holds, so that no two things can have the same one. In
-- small letters: DOIs do not distinguish case.
create table app.dois (
  doi text primary key,
  submission_id uuid not null,
  notice_id uuid
);
insert into app.dois (doi, submission_id)
  select lower(a.doi), a.submission_id from public.articles a where a.doi is not null
  on conflict do nothing;

-- The people who sign a notice
create function app.signers_ok(p jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare one jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p) > 100 then return false; end if;
  for one in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(one) <> 'object' then return false; end if;
    if jsonb_typeof(one -> 'name') is distinct from 'string'
       or length(one ->> 'name') not between 1 and 200
       or length(coalesce(one ->> 'given_names', '')) > 200
       or length(coalesce(one ->> 'family_name', '')) > 200
       or length(coalesce(one ->> 'affiliation', '')) > 300
       or coalesce(one ->> 'orcid', '0000-0000-0000-0000') !~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$'
    then return false; end if;
  end loop;
  return true;
end $$;

-- A correction or retraction is an article of its own to Crossref and to PubMed
-- Central. Nothing here is required: what is missing is reported by the files.
alter table public.article_notices
  add column doi text check (length(doi) <= 300 and doi ~ '^10\.[0-9]{4,9}/[!-~]+$'),
  add column volume text check (length(volume) <= 20),
  add column issue text check (length(issue) <= 20),
  add column first_page text check (length(first_page) <= 20),
  add column last_page text check (length(last_page) <= 20),
  add column elocation_id text check (length(elocation_id) <= 20),
  add column licence text check (length(licence) <= 200),
  add column author_details jsonb not null default '[]'
    constraint notice_authors_check check (app.signers_ok(author_details)),
  add constraint notice_place_check check (
    (elocation_id is null or (first_page is null and last_page is null))
    and (last_page is null or first_page is not null));
insert into app.dois (doi, submission_id, notice_id)
  select lower(n.doi), n.submission_id, n.id from public.article_notices n where n.doi is not null
  on conflict do nothing;

-- The DOI the journal's pattern gives, from recorded facts only. It refuses,
-- saying why, rather than leave a part out.
create function app.new_doi(p_journal uuid, p_values jsonb) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  c public.doi_settings;
  suffix text;
  token text;
  part text;
begin
  select * into c from public.doi_settings where journal_id = p_journal;
  if c.prefix is null then raise exception 'no DOI prefix is set for the journal'; end if;
  suffix := c.suffix_pattern;
  for token in select m[1] from regexp_matches(c.suffix_pattern, '\{([a-z]+)\}', 'g') as m loop
    part := case when token = 'journal'
      then (select j.slug from public.journals j where j.id = p_journal)
      else p_values ->> token end;
    part := regexp_replace(lower(coalesce(part, '')), '[^a-z0-9._;()/-]+', '', 'g');
    if part = '' then
      raise exception 'the DOI pattern needs the %, which is not recorded',
        case token when 'page' then 'first page or article number' else token end;
    end if;
    suffix := replace(suffix, '{' || token || '}', part);
  end loop;
  if suffix !~ '[a-z0-9]$' or length(suffix) > 200 then
    raise exception 'the DOI pattern gives an ending that is too long or ends in punctuation';
  end if;
  if exists (select 1 from app.dois d where d.doi = lower(c.prefix || '/' || suffix)) then
    raise exception 'the DOI pattern gives a DOI that is already used';
  end if;
  return c.prefix || '/' || suffix;
end $$;

create function app.short_id(p_id uuid) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select left(replace(p_id::text, '-', ''), 8)
$$;

create function app.article_doi_values(a public.articles) returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('volume', a.volume, 'issue', a.issue, 'page', a.first_page,
    'year', to_char(a.published_at at time zone 'UTC', 'YYYY'), 'id', app.short_id(a.submission_id))
$$;

create function app.notice_doi_values(n public.article_notices) returns jsonb
language sql stable set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('volume', n.volume, 'issue', n.issue,
    'page', coalesce(n.elocation_id, n.first_page),
    'year', to_char(n.published_at at time zone 'UTC', 'YYYY'), 'id', app.short_id(n.id))
$$;

-- An article's DOI: given at publication where the journal asks for that, held in
-- the register, and never changed afterwards by anyone. Publication goes ahead
-- if no DOI can be made; the reason is logged.
create function app.article_doi() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    if new.doi is not distinct from old.doi then return new; end if;
    if old.doi is not null then raise exception 'a DOI is never changed'; end if;
  elsif new.doi is null and not new.imported and exists (
      select 1 from public.doi_settings c where c.journal_id = new.journal_id and c.on_publication) then
    begin
      new.doi := app.new_doi(new.journal_id, app.article_doi_values(new));
    exception when raise_exception then
      if auth.uid() is not null then
        perform app.log(new.journal_id, new.submission_id, 'no DOI assigned: ' || sqlerrm);
      end if;
    end;
  end if;
  if new.doi is not null then
    begin
      insert into app.dois (doi, submission_id) values (lower(new.doi), new.submission_id);
    exception when unique_violation then
      raise exception 'that DOI already belongs to another article or notice';
    end;
  end if;
  return new;
end $$;
create trigger article_doi before insert or update on public.articles
  for each row execute function app.article_doi();

create function app.notice_doi() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare journal uuid;
begin
  select a.journal_id into journal from public.articles a where a.submission_id = new.submission_id;
  if tg_op = 'UPDATE' then
    if new.doi is not distinct from old.doi then return new; end if;
    if old.doi is not null then raise exception 'a DOI is never changed'; end if;
  elsif new.doi is null and exists (
      select 1 from public.doi_settings c where c.journal_id = journal and c.on_publication) then
    begin
      new.doi := app.new_doi(journal, app.notice_doi_values(new));
    exception when raise_exception then
      if auth.uid() is not null then
        perform app.log(journal, new.submission_id, 'no DOI assigned to the notice: ' || sqlerrm);
      end if;
    end;
  end if;
  if new.doi is not null then
    begin
      insert into app.dois (doi, submission_id, notice_id)
        values (lower(new.doi), new.submission_id, new.id);
    exception when unique_violation then
      raise exception 'that DOI already belongs to another article or notice';
    end;
  end if;
  return new;
end $$;
create trigger notice_doi before insert or update on public.article_notices
  for each row execute function app.notice_doi();

-- On request: gives a published article, or one of its notices, a DOI it lacks.
create function public.assign_doi(p_submission uuid, p_notice uuid default null) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  n public.article_notices;
  made text;
begin
  if (app.has_role(s.journal_id, array['manager']) and app.can_edit(s.id)) is not true
  then perform app.deny(); end if;
  select * into a from public.articles where submission_id = s.id;
  if not found then perform app.deny(); end if;
  if p_notice is null then
    if a.doi is not null then raise exception 'it already has a DOI, which is never changed'; end if;
    made := app.new_doi(s.journal_id, app.article_doi_values(a));
    update public.articles set doi = made where submission_id = s.id;
  else
    select * into n from public.article_notices where id = p_notice and submission_id = s.id;
    if not found then perform app.deny(); end if;
    if n.doi is not null then raise exception 'it already has a DOI, which is never changed'; end if;
    made := app.new_doi(s.journal_id, app.notice_doi_values(n));
    update public.article_notices set doi = made where id = n.id;
  end if;
  perform app.log(s.journal_id, s.id, 'DOI assigned: ' || made);
  return made;
end $$;

-- p_settings: prefix, suffix_pattern, on_publication, crossmark_policy,
-- depositor_name, depositor_email, registrant, lookup_references. All are saved
-- together; what is left out is emptied. DOIs already given stay as they are.
create function public.save_doi_settings(p_journal uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare d jsonb := p_settings;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text) > 5000 then
    raise exception 'the DOI settings are not understood';
  end if;
  delete from public.doi_settings where journal_id = p_journal;
  insert into public.doi_settings (journal_id, prefix, suffix_pattern, on_publication,
      crossmark_policy, depositor_name, depositor_email, registrant, lookup_references)
    values (p_journal, nullif(trim(d ->> 'prefix'), ''),
      coalesce(nullif(trim(d ->> 'suffix_pattern'), ''), '{journal}.{id}'),
      coalesce((d ->> 'on_publication')::boolean, false),
      nullif(trim(d ->> 'crossmark_policy'), ''),
      app.clean(d ->> 'depositor_name', 131), nullif(trim(d ->> 'depositor_email'), ''),
      app.clean(d ->> 'registrant', 256),
      coalesce((d ->> 'lookup_references')::boolean, false));
  perform app.log(p_journal, null, 'DOI settings changed');
end $$;

-- What a person typed about a notice, made safe. "authors" is the word
-- "article", for the article's own authors, or a list of people. Nothing is
-- taken from the article unless asked for.
create function app.notice_details(p_submission uuid, p_details jsonb)
returns public.article_notices
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  d jsonb := coalesce(p_details, '{}');
  n public.article_notices;
  signers jsonb;
begin
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text) > 100000 then
    raise exception 'the details of the notice are not understood';
  end if;
  if exists (select 1 from jsonb_object_keys(d) k where k not in
      ('doi', 'volume', 'issue', 'first_page', 'last_page', 'elocation_id', 'licence', 'authors')) then
    raise exception 'the details of the notice are not understood';
  end if;
  n.doi := nullif(trim(d ->> 'doi'), '');
  n.volume := app.clean(d ->> 'volume', 21);
  n.issue := app.clean(d ->> 'issue', 21);
  n.first_page := app.clean(d ->> 'first_page', 21);
  n.last_page := app.clean(d ->> 'last_page', 21);
  n.elocation_id := app.clean(d ->> 'elocation_id', 21);
  n.licence := app.clean(d ->> 'licence', 201);
  signers := coalesce(d -> 'authors', '[]');
  if signers = '"article"'::jsonb then
    select a.author_details into signers from public.articles a where a.submission_id = p_submission;
    n.author_details := coalesce(signers, '[]');
  elsif jsonb_typeof(signers) <> 'array' then
    raise exception 'give each author of the notice a name';
  else
    if jsonb_array_length(signers) > 100 then raise exception 'a notice lists at most 100 authors'; end if;
    if exists (select 1 from jsonb_array_elements(signers) e
        where jsonb_typeof(e) <> 'object' or app.clean(e ->> 'name', 201) is null) then
      raise exception 'give each author of the notice a name';
    end if;
    n.author_details := coalesce((select jsonb_agg(jsonb_build_object(
        'name', app.clean(x.e ->> 'name', 201),
        'given_names', app.clean(x.e ->> 'given_names', 201),
        'family_name', app.clean(x.e ->> 'family_name', 201),
        'affiliation', app.clean(x.e ->> 'affiliation', 301),
        'orcid', app.orcid(x.e ->> 'orcid')) order by x.i)
      from jsonb_array_elements(signers) with ordinality as x (e, i)), '[]');
  end if;
  return n;
end $$;

-- As before, with the notice's own details
drop function public.post_notice(uuid, text, text);
create function public.post_notice(
  p_submission uuid, p_kind text, p_body text, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  n public.article_notices;
begin
  if app.can_edit(s.id) is not true
     or not exists (select 1 from public.articles a where a.submission_id = s.id)
  then perform app.deny(); end if;
  if exists (select 1 from public.article_notices x
             where x.submission_id = s.id and x.kind = 'retraction') then
    raise exception 'this article has been retracted';
  end if;
  n := app.notice_details(s.id, p_details);
  insert into public.article_notices (submission_id, kind, body, doi, volume, issue,
      first_page, last_page, elocation_id, licence, author_details)
    values (s.id, p_kind, p_body, n.doi, n.volume, n.issue,
      n.first_page, n.last_page, n.elocation_id, n.licence, n.author_details);
  perform app.log(s.journal_id, s.id, p_kind || ' published');
end $$;

-- Adds details a published notice lacks. What it already states stays.
create function public.complete_notice(p_submission uuid, p_notice uuid, p_details jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  had public.article_notices;
  n public.article_notices;
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  select * into had from public.article_notices where id = p_notice and submission_id = s.id;
  if not found then perform app.deny(); end if;
  n := app.notice_details(s.id, p_details);
  if (had.doi <> n.doi) or (had.volume <> n.volume) or (had.issue <> n.issue)
     or (had.first_page <> n.first_page) or (had.last_page <> n.last_page)
     or (had.elocation_id <> n.elocation_id) or (had.licence <> n.licence)
     or (had.author_details <> '[]' and n.author_details <> '[]'
         and had.author_details <> n.author_details) then
    raise exception 'what a published notice already states is not changed';
  end if;
  update public.article_notices set
      doi = coalesce(had.doi, n.doi), volume = coalesce(had.volume, n.volume),
      issue = coalesce(had.issue, n.issue), first_page = coalesce(had.first_page, n.first_page),
      last_page = coalesce(had.last_page, n.last_page),
      elocation_id = coalesce(had.elocation_id, n.elocation_id),
      licence = coalesce(had.licence, n.licence),
      author_details = case when had.author_details = '[]' then n.author_details
                            else had.author_details end
    where id = had.id;
  perform app.log(s.journal_id, s.id, 'notice details added');
end $$;

-- Funders as Crossref takes them, apart from the published funding statement:
-- [{name, id, awards}], where id is a ROR or Open Funder Registry address.
create function app.funders_ok(p jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  one jsonb;
  award jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p) not between 1 and 20 then return false; end if;
  for one in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(one) <> 'object' then return false; end if;
    if exists (select 1 from jsonb_object_keys(one) k where k not in ('name', 'id', 'awards'))
       or jsonb_typeof(one -> 'name') is distinct from 'string'
       or length(one ->> 'name') > 300 or (one ->> 'name') !~ '[^[:space:]]'
       or (one ->> 'name') ~ '[[:cntrl:]\u202A-\u202E\u2066-\u2069]'
    then return false; end if;
    if one ? 'id' and (jsonb_typeof(one -> 'id') <> 'string' or (one ->> 'id') !~
         '^https://(ror\.org/0[a-z0-9]{8}|doi\.org/10\.13039/[0-9]{1,20})$')
    then return false; end if;
    if one ? 'awards' then
      if jsonb_typeof(one -> 'awards') <> 'array' then return false; end if;
      if jsonb_array_length(one -> 'awards') > 20 then return false; end if;
      for award in select * from jsonb_array_elements(one -> 'awards') loop
        if jsonb_typeof(award) <> 'string' or length(award #>> '{}') > 100
           or (award #>> '{}') !~ '[^[:space:]]'
           or (award #>> '{}') ~ '[[:cntrl:]\u202A-\u202E\u2066-\u2069]'
        then return false; end if;
      end loop;
    end if;
  end loop;
  return true;
end $$;

create table public.deposit_funders (
  submission_id uuid primary key references public.articles (submission_id),
  funders jsonb not null check (app.funders_ok(funders))
);

-- An empty list removes them.
create function public.save_funders(p_submission uuid, p_funders jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true or not app.is_published(s.id) then perform app.deny(); end if;
  if p_funders = '[]'::jsonb then
    delete from public.deposit_funders where submission_id = s.id;
  else
    if app.funders_ok(p_funders) is not true then
      raise exception 'check the funders: each needs a name, and an identifier must be a ROR or Funder Registry address';
    end if;
    insert into public.deposit_funders (submission_id, funders) values (s.id, p_funders)
      on conflict (submission_id) do update set funders = excluded.funders;
  end if;
  perform app.log(s.journal_id, s.id, 'funders saved');
end $$;

-- DOIs of an article's references that a person looked up and confirmed. The
-- published reference list itself is not edited.
create table public.reference_dois (
  submission_id uuid not null references public.articles (submission_id),
  reference_id text not null check (reference_id ~ '^[a-z][a-z0-9]{0,15}$'),
  doi text not null check (length(doi) <= 210 and doi ~ '^10\.[0-9]{4,9}/[!-~]+$'),
  confirmed_by uuid not null references auth.users (id),
  confirmed_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, reference_id)
);

-- Saves one confirmed DOI; null takes a mistaken one away.
create function public.confirm_reference_doi(p_submission uuid, p_reference text, p_doi text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true or not app.is_published(s.id) then perform app.deny(); end if;
  if p_doi is null then
    delete from public.reference_dois where submission_id = s.id and reference_id = p_reference;
    if not found then raise exception 'no DOI is saved for that reference'; end if;
    perform app.log(s.journal_id, s.id, 'reference DOI removed');
    return;
  end if;
  if not exists (select 1 from public.doi_settings c
                 where c.journal_id = s.journal_id and c.lookup_references) then
    raise exception 'looking up reference DOIs is switched off';
  end if;
  if not exists (select 1 from public.articles a,
       jsonb_array_elements(a.full_text -> 'references') r
       where a.submission_id = s.id and r ->> 'id' = p_reference and r ->> 'doi' is null) then
    raise exception 'there is no reference without a DOI by that name';
  end if;
  if exists (select 1 from public.reference_dois x
             where x.submission_id = s.id and x.reference_id = p_reference) then
    raise exception 'a DOI is already saved for that reference; remove it first';
  end if;
  insert into public.reference_dois (submission_id, reference_id, doi, confirmed_by)
    values (s.id, p_reference, p_doi, auth.uid());
  perform app.log(s.journal_id, s.id, 'reference DOI confirmed');
end $$;

-- Each attempt to send a deposit, and what Crossref answered. Written only by the
-- server's own functions below, so that no app user can add or alter a record.
create table public.crossref_deposits (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  system text not null check (system in ('test', 'live')),
  batch_id text not null unique check (length(batch_id) between 4 and 100),
  items jsonb not null check (jsonb_typeof(items) = 'array' and octet_length(items::text) <= 3000000),
  xml_sha256 text not null check (xml_sha256 ~ '^[0-9a-f]{64}$'),
  sent_by uuid not null references auth.users (id),
  sent_at timestamptz not null default clock_timestamp(),
  -- "sending" stays if the program stopped before an answer could be recorded
  outcome text not null default 'sending'
    check (outcome in ('sending', 'received', 'refused', 'unclear')),
  http_status integer,
  answer text check (length(answer) <= 4000),
  checked_at timestamptz,
  report text check (length(report) <= 20000)
);

create function app.manages(p_journal uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.journal_roles r
    where r.journal_id = p_journal and r.user_id = p_user and r.role = 'manager')
  and app.verified(p_user)
$$;

-- Written before anything is sent, so that no attempt goes unrecorded
create function app.deposit_started(
  p_user uuid, p_journal uuid, p_system text, p_batch text, p_items jsonb, p_sha256 text)
returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare made uuid;
begin
  if app.manages(p_journal, p_user) is not true then perform app.deny(); end if;
  perform 1 from public.journals where id = p_journal for update;
  if exists (select 1 from public.crossref_deposits d where d.journal_id = p_journal
       and d.outcome = 'sending' and d.sent_at > clock_timestamp() - interval '5 minutes') then
    raise exception 'a deposit is being sent; wait for its answer';
  end if;
  insert into public.crossref_deposits (journal_id, system, batch_id, items, xml_sha256, sent_by)
    values (p_journal, p_system, p_batch, p_items, p_sha256, p_user) returning id into made;
  insert into public.audit_log (actor, journal_id, action)
    values (p_user, p_journal, 'Crossref deposit sent (' || p_system || '): ' || p_batch);
  return made;
end $$;

create function app.deposit_answered(p_id uuid, p_outcome text, p_status integer, p_answer text)
returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  update public.crossref_deposits set outcome = p_outcome, http_status = p_status,
    answer = left(p_answer, 4000)
  where id = p_id and outcome = 'sending'
$$;

create function app.deposit_checked(p_user uuid, p_id uuid, p_report text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update public.crossref_deposits d set checked_at = clock_timestamp(), report = left(p_report, 20000)
    where d.id = p_id and app.manages(d.journal_id, p_user);
  if not found then perform app.deny(); end if;
end $$;

revoke all on public.doi_settings, public.deposit_funders, public.reference_dois,
  public.crossref_deposits, app.dois from public, anon, authenticated;
alter table public.doi_settings enable row level security;
alter table public.deposit_funders enable row level security;
alter table public.reference_dois enable row level security;
alter table public.crossref_deposits enable row level security;
grant select on public.doi_settings, public.deposit_funders, public.reference_dois,
  public.crossref_deposits to authenticated;
create policy read_doi_settings on public.doi_settings for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));
create policy read_deposit_funders on public.deposit_funders for select to authenticated
  using (exists (select 1 from public.articles a where a.submission_id = deposit_funders.submission_id
    and app.has_role(a.journal_id, array['manager', 'editor'])));
create policy read_reference_dois on public.reference_dois for select to authenticated
  using (exists (select 1 from public.articles a where a.submission_id = reference_dois.submission_id
    and app.has_role(a.journal_id, array['manager', 'editor'])));
create policy read_crossref_deposits on public.crossref_deposits for select to authenticated
  using (app.has_role(journal_id, array['manager']));

revoke execute on function
  app.signers_ok(jsonb), app.new_doi(uuid, jsonb), app.short_id(uuid),
  app.article_doi_values(public.articles), app.notice_doi_values(public.article_notices),
  app.article_doi(), app.notice_doi(), app.notice_details(uuid, jsonb), app.funders_ok(jsonb),
  app.manages(uuid, uuid), app.deposit_started(uuid, uuid, text, text, jsonb, text),
  app.deposit_answered(uuid, text, integer, text), app.deposit_checked(uuid, uuid, text),
  public.assign_doi(uuid, uuid), public.save_doi_settings(uuid, jsonb),
  public.post_notice(uuid, text, text, jsonb), public.complete_notice(uuid, uuid, jsonb),
  public.save_funders(uuid, jsonb), public.confirm_reference_doi(uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.assign_doi(uuid, uuid), public.save_doi_settings(uuid, jsonb),
  public.post_notice(uuid, text, text, jsonb), public.complete_notice(uuid, uuid, jsonb),
  public.save_funders(uuid, jsonb), public.confirm_reference_doi(uuid, text, text)
to authenticated;
