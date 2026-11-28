-- Names in parts, for indexes that ask for a family name. Optional, and never
-- worked out from the full name: what nobody recorded stays empty.

alter table public.submission_authors
  add column given_names text check (length(given_names) <= 200
    and given_names ~ '[^[:space:]​-‏⁠﻿]'
    and given_names !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  add column family_name text check (length(family_name) <= 200
    and family_name ~ '[^[:space:]​-‏⁠﻿]'
    and family_name !~ '[[:cntrl:]‪-‮⁦-⁩]');

-- As before; a part of a name that is not sent stays as it was, and an empty one
-- removes it.
create or replace function app.save_details(
  p_submission uuid, p_authors jsonb, p_competing text, p_funding text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare entry jsonb;
begin
  for entry in select * from jsonb_array_elements(coalesce(p_authors, '[]')) loop
    update public.submission_authors
      set affiliation = nullif(trim(entry ->> 'affiliation'), ''),
          orcid = app.orcid(entry ->> 'orcid'),
          given_names = case when entry ? 'given_names'
            then nullif(trim(entry ->> 'given_names'), '') else given_names end,
          family_name = case when entry ? 'family_name'
            then nullif(trim(entry ->> 'family_name'), '') else family_name end
      where submission_id = p_submission and email = lower(trim(entry ->> 'email'));
    if not found then raise exception 'that author is not listed'; end if;
  end loop;
  insert into public.statements
    values (p_submission, trim(coalesce(p_competing, '')), trim(coalesce(p_funding, '')))
    on conflict (submission_id) do update
    set competing_interests = excluded.competing_interests, funding = excluded.funding;
end $$;

-- The published record carries both parts for each author, empty where none was
-- recorded. Publication lists authors in the order of their places, as here.
create function app.name_parts() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  new.author_details := coalesce((
    select jsonb_agg(d.entry || jsonb_build_object(
             'given_names', a.given_names, 'family_name', a.family_name) order by d.n)
    from jsonb_array_elements(new.author_details) with ordinality as d (entry, n)
    left join (
      select x.full_name, x.given_names, x.family_name,
             row_number() over (order by x.position) as n
      from public.submission_authors x where x.submission_id = new.submission_id) a
      on a.n = d.n and a.full_name = d.entry ->> 'name'
  ), new.author_details);
  return new;
end $$;
create trigger name_parts before insert on public.articles
  for each row execute function app.name_parts();

-- An import hands over the parts the old system held before the article itself;
-- they wait here until its authors are saved.
alter table app.imports add column names jsonb;

-- p_authors: [{name, given_names, family_name}] in the order of the authors.
create function public.import_author_names(p_journal uuid, p_source_id text, p_authors jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if jsonb_typeof(p_authors) is distinct from 'array' then
    raise exception 'send the names as a list, one entry for each author';
  end if;
  if jsonb_array_length(p_authors) > 10000 or length(p_authors::text) > 2000000 then
    raise exception 'the list of names is too long';
  end if;
  update app.imports set names = p_authors
    where journal_id = p_journal and source_id = p_source_id and done_at is null
      and registered_by = auth.uid();
  if not found then perform app.deny(); end if;
end $$;

-- Parts are used only where their full name is the one saved in that place.
create function app.import_names() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare entry jsonb;
begin
  select i.names -> (new.position - 1) into entry from app.imports i
    where i.submission_id = new.submission_id and i.names is not null;
  if app.clean(entry ->> 'name', 201) = new.full_name then
    new.given_names := app.clean(entry ->> 'given_names', 200);
    new.family_name := app.clean(entry ->> 'family_name', 200);
  end if;
  return new;
end $$;
create trigger import_names before insert on public.submission_authors
  for each row execute function app.import_names();

revoke execute on function
  app.save_details(uuid, jsonb, text, text), app.name_parts(), app.import_names(),
  public.import_author_names(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_author_names(uuid, text, jsonb) to authenticated;
