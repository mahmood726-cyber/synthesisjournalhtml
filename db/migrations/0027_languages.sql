-- The language a manuscript is written in, and its title, abstract and keywords
-- in further languages. Authors state them for each version they send; reviewers
-- read them with the rest of the manuscript's text; the paper's editors may
-- correct them until it is published. They are copied to the public record.
-- Nothing is guessed: a language nobody stated stays empty.

-- ISO 639-1 codes. app/languages.js keeps the same list.
create function app.language_codes() returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array['af', 'am', 'ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa',
    'fi', 'fr', 'gu', 'ha', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'ig', 'it', 'ja', 'ka', 'kk', 'ko',
    'lt', 'lv', 'ml', 'mr', 'ms', 'nl', 'no', 'pa', 'pl', 'ps', 'pt', 'ro', 'ru', 'si', 'sk', 'sl',
    'so', 'sq', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'xh', 'yo', 'zh',
    'zu']
$$;

create function app.trimmed(p_value text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select regexp_replace(coalesce(p_value, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')
$$;

-- What is wrong with the shape of a list of added languages, or null:
-- [{language, title, abstract, keywords: []}]
create function app.translations_shape(p jsonb) returns text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare one record;
begin
  if p is null or jsonb_typeof(p) <> 'array' then return 'the added languages are not understood'; end if;
  if jsonb_array_length(p) > 20 or octet_length(p::text) > 400000 then
    return 'the added languages are too long';
  end if;
  for one in select x.value as v from jsonb_array_elements(p) x loop
    if jsonb_typeof(one.v) <> 'object' then return 'an added language is not understood'; end if;
    if exists (select 1 from jsonb_object_keys(one.v) k
               where k not in ('language', 'title', 'abstract', 'keywords'))
       or coalesce(jsonb_typeof(one.v -> 'language'), 'string') <> 'string' then
      return 'an added language is not understood';
    end if;
    if not app.typed(one.v -> 'title', 500, true) then
      return 'a title in an added language is longer than 500 characters, runs over several lines or holds characters that cannot be used';
    end if;
    if not app.typed(one.v -> 'abstract', 10000) then
      return 'an abstract in an added language is longer than 10,000 characters or holds characters that cannot be used';
    end if;
    if coalesce(jsonb_typeof(one.v -> 'keywords'), 'array') <> 'array' then
      return 'the keywords in an added language are not understood';
    end if;
    if jsonb_array_length(coalesce(one.v -> 'keywords', '[]')) > 10 then
      return 'give at most ten keywords in each added language';
    end if;
    if exists (select 1 from jsonb_array_elements(coalesce(one.v -> 'keywords', '[]')) k
               where not app.typed(k.value, 80, true)) then
      return 'a keyword in an added language is longer than 80 characters or holds characters that cannot be used';
    end if;
  end loop;
  return null;
end $$;

-- Trimmed, with empty parts and wholly empty entries left out. Only for a list
-- whose shape has been checked.
create function app.translations_tidy(p jsonb) returns jsonb
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(jsonb_agg(t.entry order by t.n) filter (where t.entry <> '{}'::jsonb), '[]')
  from (
    select x.n, jsonb_strip_nulls(jsonb_build_object(
      'language', nullif(lower(app.trimmed(x.v ->> 'language')), ''),
      'title', case when not app.blank(x.v ->> 'title') then app.trimmed(x.v ->> 'title') end,
      'abstract', case when not app.blank(x.v ->> 'abstract') then app.trimmed(x.v ->> 'abstract') end,
      'keywords', (select to_jsonb(k.words) from (
          select app.keywords(array(
            select w.value from jsonb_array_elements_text(coalesce(x.v -> 'keywords', '[]'))
              with ordinality w (value, place) where not app.blank(w.value) order by w.place)) as words) k
        where cardinality(k.words) > 0))) as entry
    from jsonb_array_elements(p) with ordinality x (v, n)) t
$$;

-- What is wrong with a main language and its added ones, or null
create function app.translations_problem(p_language text, p jsonb) returns text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare problem text := app.translations_shape(p);
begin
  if problem is not null then return problem; end if;
  if p_language is not null and p_language <> all (app.language_codes()) then
    return 'the main language is not one of those offered';
  end if;
  if jsonb_array_length(p) = 0 then return null; end if;
  if p_language is null then return 'choose the main language before adding another language'; end if;
  if jsonb_array_length(p) > 5 then return 'add at most five languages'; end if;
  if exists (select 1 from jsonb_array_elements(p) x
             where coalesce(x.value ->> 'language', '') <> all (app.language_codes())) then
    return 'choose which language each added language is, from those offered';
  end if;
  if exists (select 1 from jsonb_array_elements(p) x where x.value ->> 'language' = p_language) then
    return 'an added language is the same as the main language';
  end if;
  if (select count(*) <> count(distinct x.value ->> 'language') from jsonb_array_elements(p) x) then
    return 'a language is added twice';
  end if;
  if exists (select 1 from jsonb_array_elements(p) x
             where app.blank(x.value ->> 'title') and app.blank(x.value ->> 'abstract')
               and not exists (select 1 from jsonb_array_elements_text(
                     coalesce(x.value -> 'keywords', '[]')) k where not app.blank(k.value))) then
    return 'give a title, an abstract or keywords in each added language, or remove it';
  end if;
  return null;
end $$;

-- One record for each version of a manuscript that states a language
create table public.manuscript_languages (
  submission_id uuid not null references public.submissions (id),
  round integer not null check (round > 0),
  language text,
  translations jsonb not null default '[]',
  saved_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round),
  check (app.translations_problem(language, translations) is null)
);
revoke all on public.manuscript_languages from public, anon, authenticated;
alter table public.manuscript_languages enable row level security;
grant select on public.manuscript_languages to authenticated;
-- Read as the manuscript's title and abstract are: by its authors; by its
-- editors, but not for a revision the authors have not sent; and by a reviewer
-- for the version they were asked about.
create policy read_manuscript_languages on public.manuscript_languages for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id))
         or app.may_see_round(submission_id, round));

create function app.put_languages(
  p_submission uuid, p_round integer, p_language text, p_translations jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  main text := nullif(lower(app.trimmed(p_language)), '');
  added jsonb := coalesce(p_translations, '[]');
  problem text;
begin
  problem := app.translations_shape(added);
  if problem is not null then raise exception '%', problem; end if;
  added := app.translations_tidy(added);
  problem := app.translations_problem(main, added);
  if problem is not null then raise exception '%', problem; end if;
  insert into public.manuscript_languages (submission_id, round, language, translations)
    values (p_submission, p_round, main, added)
    on conflict (submission_id, round) do update
    set language = excluded.language, translations = excluded.translations,
        saved_at = clock_timestamp();
end $$;

-- Saved by authors for a draft, or for the revised version they are preparing.
create function public.save_languages(
  p_submission uuid, p_language text, p_translations jsonb default '[]') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status in ('draft', 'revisions_requested')
      and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  perform app.put_languages(s.id, case when s.status = 'draft' then s.round else s.round + 1 end,
                            p_language, p_translations);
  perform app.log(s.journal_id, s.id, 'languages saved');
end $$;

-- An editor may correct the version in hand until it is published.
create function public.correct_languages(
  p_submission uuid, p_expected_version integer, p_language text, p_translations jsonb)
returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.can_edit(s.id) and s.status in ('submitted', 'under_review', 'accepted')
      and not app.is_published(s.id)) is not true
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  perform app.put_languages(s.id, s.round, p_language, p_translations);
  -- What a colleague is about to publish has changed
  update public.submissions set version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id, 'languages corrected by an editor');
  return s.version + 1;
end $$;

-- A revision for which nothing new was saved keeps what the version before said.
create function app.carry_languages() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.round > old.round then
    insert into public.manuscript_languages (submission_id, round, language, translations)
      select m.submission_id, new.round, m.language, m.translations
        from public.manuscript_languages m
        where m.submission_id = new.id and m.round = old.round
      on conflict (submission_id, round) do nothing;
  end if;
  return new;
end $$;
create trigger carry_languages after update of round on public.submissions
  for each row execute function app.carry_languages();

-- The public record. Empty where nothing was stated.
alter table public.articles
  add column language text,
  add column translations jsonb not null default '[]',
  add constraint articles_languages_check
    check (app.translations_problem(language, translations) is null);

-- What an earlier system held waits here, as its authors' name parts do.
alter table app.imports add column language text, add column translations jsonb;

create function public.import_languages(
  p_journal uuid, p_source_id text, p_language text, p_translations jsonb default '[]')
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  main text := nullif(lower(app.trimmed(p_language)), '');
  added jsonb := coalesce(p_translations, '[]');
  problem text;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  problem := app.translations_shape(added);
  if problem is not null then raise exception '%', problem; end if;
  added := app.translations_tidy(added);
  problem := app.translations_problem(main, added);
  if problem is not null then raise exception '%', problem; end if;
  update app.imports set language = main, translations = added
    where journal_id = p_journal and source_id = p_source_id and done_at is null
      and registered_by = auth.uid();
  if not found then perform app.deny(); end if;
end $$;

-- Copied at publication by a trigger, so that publishing need not know of it.
create function app.attach_languages() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  main text;
  added jsonb;
begin
  if new.imported then
    select i.language, i.translations into main, added
      from app.imports i where i.submission_id = new.submission_id;
  else
    select m.language, m.translations into main, added
      from public.manuscript_languages m
      join public.submissions s on s.id = m.submission_id and s.round = m.round
      where m.submission_id = new.submission_id;
  end if;
  if found then
    new.language := main;
    new.translations := coalesce(added, '[]');
  end if;
  return new;
end $$;
create trigger languages_on_article before insert on public.articles
  for each row execute function app.attach_languages();

revoke execute on function
  app.language_codes(), app.trimmed(text), app.translations_shape(jsonb),
  app.translations_tidy(jsonb), app.translations_problem(text, jsonb),
  app.put_languages(uuid, integer, text, jsonb), app.carry_languages(), app.attach_languages(),
  public.save_languages(uuid, text, jsonb),
  public.correct_languages(uuid, integer, text, jsonb),
  public.import_languages(uuid, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.save_languages(uuid, text, jsonb),
  public.correct_languages(uuid, integer, text, jsonb),
  public.import_languages(uuid, text, text, jsonb)
to authenticated;
