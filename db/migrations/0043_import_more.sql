-- Imported articles can also be given their dates of receipt and acceptance, the
-- corresponding author and their funders, with the full text and the other parts.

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
      'elocation_id', 'competing_interests', 'funding', 'data_availability', 'ethics_statement', 'acknowledgements', 'received_on', 'accepted_on', 'corresponding', 'funders'))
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
