-- Plain-language summary: a few short paragraphs, in the authors' own words, that
-- say what the article is about, what was found and what it means, for a reader
-- with no training in the field. Stated with the other statements for each
-- version (public.declarations.body -> 'plain_language_summary', a text), never
-- shown to reviewers, and copied to the published article when it is published.
-- Imported articles can be given one with add_imported_text.
--
-- Plain text of at most 2,000 characters in at most six paragraphs (separated by
-- blank lines), with no hidden or direction-changing characters and nothing that
-- looks like a tag: the pages and the XML write it out as text, never as markup.
--
-- As for key points (0044): technical corrections (0039) cannot change it, since
-- it is what the authors said the article means, so a change is a correction
-- notice; preprint versions do not hold it, though the content kept for a
-- preprint request does.

-- The paragraphs of a summary: line ends made alike, trimmed, split at blank lines
create function app.summary_paragraphs(p_text text) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(array(select trim(x) from regexp_split_to_table(
      trim(replace(replace(coalesce(p_text, ''), E'\r\n', E'\n'), E'\r', E'\n')),
      E'\n[[:space:]]*\n') x where not app.blank(x)), '{}')
$$;

-- A summary that is there: at most 2,000 characters, six paragraphs, plain text
create function app.summary_ok(p_text text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(p_text is not null
    and not app.blank(p_text)
    and app.typed(to_jsonb(p_text), 2000)
    and p_text !~ '[  ]'
    and p_text !~ '<[A-Za-z/!?]'
    and cardinality(app.summary_paragraphs(p_text)) between 1 and 6, false)
$$;

-- Absent (or only blanks), or a text that is good
create function app.summary_listed(p_value jsonb) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case
    when p_value is null or jsonb_typeof(p_value) = 'null' then true
    when jsonb_typeof(p_value) <> 'string' then false
    when app.blank(p_value #>> '{}') then true
    else app.summary_ok(p_value #>> '{}') end
$$;

-- The summary of a statement as the article holds it: paragraphs divided by one
-- blank line; null if there is none
create function app.summary_text(p_value jsonb) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when jsonb_typeof(p_value) = 'string' and not app.blank(p_value #>> '{}')
    then array_to_string(app.summary_paragraphs(p_value #>> '{}'), E'\n\n') end
$$;

alter table public.articles
  add column plain_language_summary text
    check (plain_language_summary is null or app.summary_ok(plain_language_summary));

-- Copied at publication, beside the other statements. An imported article keeps
-- what it was given.
create function app.attach_summary() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  d jsonb;
begin
  if new.imported then return new; end if;
  select x.body into d from public.declarations x
    join public.submissions s on s.id = x.submission_id and s.round = x.round
    where x.submission_id = new.submission_id;
  if found then new.plain_language_summary := app.summary_text(d -> 'plain_language_summary'); end if;
  return new;
end $$;
create trigger statements_on_article_summary before insert on public.articles
  for each row execute function app.attach_summary();

-- The same checks as for the other statements, with one more key

create or replace function app.statements_problem(p jsonb) returns text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  f jsonb;
  one record;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'the statements are not understood'; end if;
  if octet_length(p::text) > 500000 then return 'the statements are too long'; end if;
  if exists (select 1 from jsonb_object_keys(p) k where k <> all (array['ethics', 'data', 'ai',
      'trial', 'funding', 'acknowledgements', 'corresponding', 'publish_email', 'contributions',
      'checklist', 'key_points', 'plain_language_summary'])) then
    return 'the statements hold something unknown';
  end if;
  if coalesce(jsonb_typeof(p -> 'publish_email'), 'boolean') <> 'boolean' then
    return 'say yes or no to printing the e-mail address';
  end if;
  if not app.answer_ok(p -> 'ethics', array['approved', 'not_required']) then
    return 'the ethics statement is not understood or too long';
  end if;
  if not app.answer_ok(p -> 'data',
      array['in_article', 'repository', 'on_request', 'not_shared', 'no_data']) then
    return 'the statement about data is not understood or too long';
  end if;
  if not app.answer_ok(p -> 'ai', array['none', 'used']) then
    return 'the statement about AI tools is not understood or too long';
  end if;
  if not app.answer_ok(p -> 'trial', array['not_a_trial', 'registered', 'not_registered'],
      array['registry', 'number'])
     or not app.typed(p #> '{trial,registry}', 200, true)
     or not app.typed(p #> '{trial,number}', 100, true) then
    return 'the trial registration is not understood or too long';
  end if;
  f := p -> 'funding';
  if f is not null then
    if jsonb_typeof(f) <> 'object' then return 'the funding is not understood'; end if;
    if exists (select 1 from jsonb_object_keys(f) k where k not in ('choice', 'funders'))
       or coalesce(f ->> 'choice', '') not in ('', 'none', 'funded')
       or coalesce(jsonb_typeof(f -> 'funders'), 'array') <> 'array' then
      return 'the funding is not understood';
    end if;
    if jsonb_array_length(coalesce(f -> 'funders', '[]')) > 30 then
      return 'list at most 30 funders';
    end if;
    for one in select x.value as v from jsonb_array_elements(coalesce(f -> 'funders', '[]')) x loop
      if jsonb_typeof(one.v) <> 'object' then return 'a funder is not understood'; end if;
      if exists (select 1 from jsonb_object_keys(one.v) k where k not in ('name', 'grants'))
         or not app.typed(one.v -> 'name', 300, true)
         or coalesce(jsonb_typeof(one.v -> 'grants'), 'array') <> 'array' then
        return 'a funder’s name or grant numbers are not understood or too long';
      end if;
      if jsonb_array_length(coalesce(one.v -> 'grants', '[]')) > 30
         or exists (select 1 from jsonb_array_elements(coalesce(one.v -> 'grants', '[]')) g
                    where not app.typed(g.value, 100, true)) then
        return 'a funder’s grant numbers are too many or too long';
      end if;
    end loop;
  end if;
  if not app.key_points_listed(p -> 'key_points') then
    return 'the key points are at most five, each of words on one line, at most 200 characters, with no markup';
  end if;
  if not app.summary_listed(p -> 'plain_language_summary') then
    return 'the plain-language summary is at most 2,000 characters in at most six paragraphs, as plain text with no markup';
  end if;
  if not app.typed(p -> 'acknowledgements', 5000) then
    return 'the acknowledgements are too long or hold characters that cannot be used';
  end if;
  if not app.typed(p -> 'corresponding', 254, true) then
    return 'the corresponding author is not understood';
  end if;
  f := p -> 'contributions';
  if f is not null then
    if jsonb_typeof(f) <> 'object' then return 'the contributions are not understood'; end if;
    -- More than the 100 a manuscript may list: older ones keep longer lists
    if (select count(*) from jsonb_object_keys(f)) > 1000 then
      return 'contributions are listed for too many people';
    end if;
    for one in select x.key as k, x.value as v from jsonb_each(f) x loop
      if length(one.k) > 254 or jsonb_typeof(one.v) <> 'array' then
        return 'the contributions are not understood';
      end if;
      if jsonb_array_length(one.v) > 14 or exists (
          select 1 from jsonb_array_elements(one.v) r
          where jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') <> all (app.credit_roles())) then
        return 'a contribution is not one of the fourteen CRediT roles';
      end if;
    end loop;
  end if;
  f := p -> 'checklist';
  if f is not null then
    if jsonb_typeof(f) <> 'array' then return 'the checklist is not understood'; end if;
    if jsonb_array_length(f) > 10 or exists (select 1 from jsonb_array_elements(f) c
        where jsonb_typeof(c.value) <> 'string'
          or (c.value #>> '{}') not in ('original', 'approved', 'anonymised')) then
      return 'the checklist is not understood';
    end if;
  end if;
  return null;
end $$;

-- An imported article can be given its summary with the rest
create or replace function public.add_imported_text(p_submission uuid, p_details jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  d jsonb := coalesce(p_details, '{}');
  problem text;
  figure text;
  place text;
  places jsonb := '{}';
  words text[];
  k text;
begin
  select * into a from public.articles x where x.submission_id = s.id;
  if not found or app.has_role(a.journal_id, array['manager']) is not true then perform app.deny(); end if;
  if a.imported is not true then
    raise exception 'only an imported article can be given its parts this way';
  end if;
  if a.full_text is not null then
    raise exception 'this article already has a full text; correct it as a technical correction';
  end if;
  -- A try that was never finished is started afresh
  delete from public.full_texts where submission_id = s.id;
  if jsonb_typeof(d -> 'full_text') is distinct from 'object' then
    raise exception 'give the full text';
  end if;
  problem := app.full_text_problem(d -> 'full_text');
  if problem is not null then raise exception '%', problem; end if;
  if exists (select 1 from jsonb_object_keys(d) key where key not in ('full_text', 'keywords', 'section',
      'elocation_id', 'competing_interests', 'funding', 'data_availability', 'ethics_statement', 'acknowledgements', 'received_on', 'accepted_on', 'corresponding', 'funders', 'key_points', 'plain_language_summary'))
  then raise exception 'one of the details is not understood'; end if;
  foreach k in array array['section', 'elocation_id', 'competing_interests', 'funding',
      'data_availability', 'ethics_statement', 'acknowledgements'] loop
    if d ? k and jsonb_typeof(d -> k) not in ('string', 'null') then raise exception '% must be text', k; end if;
  end loop;
  if d ? 'keywords' then
    if jsonb_typeof(d -> 'keywords') <> 'array' or jsonb_array_length(d -> 'keywords') > 20 then
      raise exception 'keywords are a list of at most 20';
    end if;
    select coalesce(array_agg(w), '{}') into words from (
      select app.clean(x, 100) as w from jsonb_array_elements_text(d -> 'keywords') x) y where w is not null;
    update public.articles set keywords = words where submission_id = s.id;
  end if;
  -- Dates of receipt and acceptance, which cannot come after publication or before each other
  if d ? 'received_on' or d ? 'accepted_on' then
    declare
      got date := nullif(d ->> 'received_on', '')::date;
      took date := nullif(d ->> 'accepted_on', '')::date;
    begin
      if (got is not null and got > a.published_at::date) or (took is not null and took > a.published_at::date)
         or (got is not null and took is not null and got > took) then
        raise exception 'the dates of receipt and acceptance must not come after publication, or acceptance before receipt';
      end if;
      update public.articles set received_on = got, accepted_on = took where submission_id = s.id;
    end;
  end if;
  if d ? 'corresponding' then
    if jsonb_typeof(d -> 'corresponding') = 'null' then
      update public.articles set corresponding = null where submission_id = s.id;
    else
      if jsonb_typeof(d -> 'corresponding') <> 'object' or app.clean(d -> 'corresponding' ->> 'name', 200) is null
         or exists (select 1 from jsonb_object_keys(d -> 'corresponding') key where key not in ('name', 'email'))
         or (nullif(d -> 'corresponding' ->> 'email', '') is not null
             and lower(d -> 'corresponding' ->> 'email') !~ '^[a-z0-9!#$&''*+/=^_`{|}~.-]+@[a-z0-9.-]+$') then
        raise exception 'the corresponding author is a name and an optional e-mail address';
      end if;
      -- The one who writes must be one of the authors; the XML marks that author
      if not exists (select 1 from jsonb_array_elements(a.author_details) e
          where lower(e ->> 'name') = lower(app.clean(d -> 'corresponding' ->> 'name', 200))) then
        raise exception 'the corresponding author must be one of the authors, named as listed';
      end if;
      update public.articles set author_details = (select jsonb_agg(
          case when lower(e ->> 'name') = lower(app.clean(d -> 'corresponding' ->> 'name', 200))
               then e || '{"corresponding": true}'::jsonb else e - 'corresponding' end order by n)
        from jsonb_array_elements(a.author_details) with ordinality t (e, n)) where submission_id = s.id;
      update public.articles set corresponding = jsonb_strip_nulls(jsonb_build_object(
        'name', app.clean(d -> 'corresponding' ->> 'name', 200),
        'email', nullif(lower(trim(d -> 'corresponding' ->> 'email')), ''))) where submission_id = s.id;
    end if;
  end if;
  if d ? 'funders' then
    if jsonb_typeof(d -> 'funders') <> 'array' or app.funders_ok(d -> 'funders') is not true then
      raise exception 'the funders are not understood: each has a name, and may have grant numbers';
    end if;
    update public.articles set funders = d -> 'funders' where submission_id = s.id;
  end if;
  if d ? 'key_points' then
    if app.key_points_listed(d -> 'key_points') is not true then
      raise exception 'the key points are at most five, each of words on one line, at most 200 characters, with no markup';
    end if;
    update public.articles set key_points = coalesce(app.key_points_text(d -> 'key_points'), '{}') where submission_id = s.id;
  end if;
  if d ? 'plain_language_summary' then
    if app.summary_listed(d -> 'plain_language_summary') is not true then
      raise exception 'the plain-language summary is at most 2,000 characters in at most six paragraphs, as plain text with no markup';
    end if;
    update public.articles set plain_language_summary = app.summary_text(d -> 'plain_language_summary') where submission_id = s.id;
  end if;
  if d ? 'section' then update public.articles set section = app.clean(d ->> 'section', 200) where submission_id = s.id; end if;
  if d ? 'elocation_id' then
    update public.articles set elocation_id = nullif(trim(d ->> 'elocation_id'), '') where submission_id = s.id;
  end if;
  if d ? 'competing_interests' then
    update public.articles set competing_interests = coalesce(left(app.clean(d ->> 'competing_interests', 4000), 4000), '')
      where submission_id = s.id;
  end if;
  if d ? 'funding' then
    update public.articles set funding = coalesce(left(app.clean(d ->> 'funding', 4000), 4000), '') where submission_id = s.id;
  end if;
  foreach k in array array['data_availability', 'ethics_statement', 'acknowledgements'] loop
    if d ? k then
      execute format('update public.articles set %I = $1 where submission_id = $2', k)
        using left(app.clean(d ->> k, 4000), 4000), s.id;
    end if;
  end loop;
  insert into public.full_texts (submission_id, round, body) values (s.id, s.round, d -> 'full_text');
  for figure in
    select b ->> 'file'
    from jsonb_array_elements(d -> 'full_text' -> 'sections') x, jsonb_array_elements(x -> 'blocks') b
    where b ->> 'type' = 'figure' and b ->> 'file' is not null
  loop
    place := s.id::text || '/' || gen_random_uuid()::text;
    insert into public.full_text_figures (submission_id, name, storage_path) values (s.id, figure, place);
    insert into app.figure_uploads (storage_path, registered_by) values (place, auth.uid());
    places := places || jsonb_build_object(figure, place);
  end loop;
  perform app.log(a.journal_id, s.id, 'full text added to an imported article');
  return places;
end $$;

create or replace function app.preprint_content(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  a public.articles := app.preview_article(p_submission);
  file record;
begin
  -- The PDF sent for the purpose, or else the manuscript itself
  select f.storage_path, f.extension, u.sha256 into file
    from public.files f
    join app.uploads u on u.file_id = f.id
    join public.submissions s on s.id = f.submission_id and s.round = f.round
    where f.submission_id = p_submission and f.kind in ('manuscript', 'preprint_pdf') and u.stored_at is not null
    order by (f.kind = 'preprint_pdf') desc
    limit 1;
  return jsonb_build_object(
    'title', a.title, 'abstract', a.abstract, 'authors', to_jsonb(a.authors),
    'author_details', a.author_details, 'language', a.language, 'translations', a.translations,
    'keywords', to_jsonb(a.keywords), 'key_points', to_jsonb(a.key_points), 'plain_language_summary', to_jsonb(a.plain_language_summary), 'ethics_statement', a.ethics_statement,
    'data_availability', a.data_availability, 'ai_use', a.ai_use, 'trial', a.trial,
    'acknowledgements', a.acknowledgements, 'funders', a.funders, 'funding', a.funding,
    'competing_interests', a.competing_interests, 'corresponding', a.corresponding,
    'file_path', file.storage_path, 'file_extension', file.extension, 'file_sha256', file.sha256);
end $$;

-- Nobody calls these directly
revoke execute on function
  app.summary_paragraphs(text), app.summary_ok(text), app.summary_listed(jsonb), app.summary_text(jsonb),
  app.attach_summary(), app.statements_problem(jsonb), app.preprint_content(uuid)
  from public, anon, authenticated;
