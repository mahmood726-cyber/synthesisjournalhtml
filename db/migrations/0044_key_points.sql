-- Key points: up to five short sentences in the authors' own words that say what
-- the article found. They are stated with the other statements for each version
-- (public.declarations.body -> 'key_points', a list of texts), never shown to
-- reviewers, and copied to the published article when it is published. Imported
-- articles can be given them with add_imported_text.
--
-- A point is plain text on one line, at most 200 characters, and holds nothing
-- that looks like a tag: the pages and the XML write it out as text, never as
-- markup.
--
-- Not here: technical corrections (0039) cannot change them. They are what the
-- authors said the article found, so a change is a correction notice. Preprint
-- versions do not hold them either; the content kept for a preprint request does.

-- One point: words on one line, at most 200 characters, no hidden or
-- direction-changing characters, and nothing that looks like a tag
create function app.key_point_ok(p_value text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(p_value is not null
    and not app.blank(p_value)
    and app.typed(to_jsonb(p_value), 200, true)
    and p_value !~ '[  ]'
    and p_value !~ '<[A-Za-z/!?]', false)
$$;

-- Absent, or a list of at most five good points
create function app.key_points_listed(p_value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if p_value is null then return true; end if;
  if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > 5 then return false; end if;
  return not exists (select 1 from jsonb_array_elements(p_value) x
    where jsonb_typeof(x.value) <> 'string' or not app.key_point_ok(x.value #>> '{}'));
end $$;

-- The points of a statement, trimmed, in order; null if there are none
create function app.key_points_text(p_value jsonb) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) > 0
    then array(select trim(x.value #>> '{}') from jsonb_array_elements(p_value) x) end
$$;

-- As the published article holds them
create function app.key_points_ok(p_points text[]) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(cardinality(p_points) <= 5 and not exists (
    select 1 from unnest(p_points) x where x is null or not app.key_point_ok(x)), false)
$$;

alter table public.articles
  add column key_points text[] not null default '{}' check (app.key_points_ok(key_points));

-- Copied at publication, beside the other statements. An imported article keeps
-- what it was given.
create function app.attach_key_points() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  d jsonb;
begin
  if new.imported then return new; end if;
  select x.body into d from public.declarations x
    join public.submissions s on s.id = x.submission_id and s.round = x.round
    where x.submission_id = new.submission_id;
  if found then new.key_points := coalesce(app.key_points_text(d -> 'key_points'), '{}'); end if;
  return new;
end $$;
-- After the trigger that copies the other statements
create trigger statements_on_article_key_points before insert on public.articles
  for each row execute function app.attach_key_points();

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
      'checklist', 'key_points'])) then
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

-- An imported article can be given its key points with the rest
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
      'elocation_id', 'competing_interests', 'funding', 'data_availability', 'ethics_statement', 'acknowledgements', 'received_on', 'accepted_on', 'corresponding', 'funders', 'key_points'))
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
    'keywords', to_jsonb(a.keywords), 'key_points', to_jsonb(a.key_points), 'ethics_statement', a.ethics_statement,
    'data_availability', a.data_availability, 'ai_use', a.ai_use, 'trial', a.trial,
    'acknowledgements', a.acknowledgements, 'funders', a.funders, 'funding', a.funding,
    'competing_interests', a.competing_interests, 'corresponding', a.corresponding,
    'file_path', file.storage_path, 'file_extension', file.extension, 'file_sha256', file.sha256);
end $$;

-- Nobody calls these directly
revoke execute on function
  app.key_point_ok(text), app.key_points_listed(jsonb), app.key_points_text(jsonb),
  app.key_points_ok(text[]), app.attach_key_points(), app.statements_problem(jsonb),
  app.preprint_content(uuid)
  from public, anon, authenticated;
