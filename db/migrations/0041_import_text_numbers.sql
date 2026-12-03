-- What the test with 25 real articles showed was missing:
--  * an imported article could not be given its full text, pictures, keywords,
--    section or statements afterwards;
--  * an article had no article number (only first and last page);
--  * a journal had one ISSN only, with no print or linking ISSN.

alter table public.articles
  add column elocation_id text
    check (elocation_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$');

-- The check digit of an ISSN: the first seven digits weighted 8 to 2, the sum
-- taken from the next multiple of 11
create function app.issn_ok(p_issn text) returns boolean
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  digits text;
  total integer := 0;
  expected integer;
  last text;
begin
  if p_issn is null or p_issn !~ '^[0-9]{4}-[0-9]{3}[0-9X]$' then return false; end if;
  digits := replace(left(p_issn, 9), '-', '');
  for i in 1..7 loop
    total := total + substr(digits, i, 1)::integer * (9 - i);
  end loop;
  expected := (11 - total % 11) % 11;
  last := right(p_issn, 1);
  return last = case when expected = 10 then 'X' else expected::text end;
end $$;

alter table public.journals
  add column issn_print text check (issn_print is null or app.issn_ok(issn_print)),
  add column issn_linking text check (issn_linking is null or app.issn_ok(issn_linking));

-- A manager records the print and linking ISSN; the electronic one is the
-- journal's ISSN as before
create function public.set_issns(p_journal uuid, p_print text, p_linking text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  one text := nullif(upper(trim(coalesce(p_print, ''))), '');
  link text := nullif(upper(trim(coalesce(p_linking, ''))), '');
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if one is not null and app.issn_ok(one) is not true then
    raise exception 'the print ISSN is not valid: check its digits and its last character';
  end if;
  if link is not null and app.issn_ok(link) is not true then
    raise exception 'the linking ISSN is not valid: check its digits and its last character';
  end if;
  update public.journals set issn_print = one, issn_linking = link where id = p_journal;
  perform app.log(p_journal, null, 'print and linking ISSN recorded');
end $$;
revoke execute on function public.set_issns(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_issns(uuid, text, text) to authenticated;
revoke execute on function app.issn_ok(text) from public, anon, authenticated;

-- A picture of an imported article's full text may be filled while the article
-- has no full text yet and its manager is adding it
create or replace function app.may_fill_figure(p_path text, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.full_text_figures g
    join public.full_texts t on t.submission_id = g.submission_id
    join public.submissions s on s.id = g.submission_id
    where g.storage_path = p_path and s.status = 'accepted' and t.round = s.round
      and (not app.is_published(s.id) or exists (
        select 1 from public.articles a
        where a.submission_id = s.id and a.imported and a.full_text is null))
      and app.eligible(s.id, p_user) and not app.user_conflicted(s.id, p_user))
  and app.verified(p_user)
$$;
revoke execute on function app.may_fill_figure(text, uuid) from public, anon, authenticated;

-- Step one of adding the missing parts to an imported article. p_details holds
-- full_text (required), and any of keywords, section, elocation_id,
-- competing_interests, funding, data_availability, ethics_statement,
-- acknowledgements. Returns {picture name: place} for the pictures to upload.
create function public.add_imported_text(p_submission uuid, p_details jsonb) returns jsonb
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
      'elocation_id', 'competing_interests', 'funding', 'data_availability', 'ethics_statement', 'acknowledgements'))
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

-- Step two, once the pictures have arrived: the article carries the full text
create function public.finish_imported_text(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  made jsonb;
begin
  select * into a from public.articles x where x.submission_id = s.id;
  if not found or app.has_role(a.journal_id, array['manager']) is not true then perform app.deny(); end if;
  if a.imported is not true or a.full_text is not null then
    raise exception 'there is no added full text waiting to be finished';
  end if;
  select t.body into made from public.full_texts t where t.submission_id = s.id;
  if made is null then raise exception 'add the full text first'; end if;
  if exists (select 1 from public.full_text_figures g where g.submission_id = s.id and not g.stored) then
    raise exception 'a picture of the full text has not arrived yet';
  end if;
  update public.articles set full_text = made,
    figure_places = coalesce((select jsonb_object_agg(g.name, g.storage_path)
      from public.full_text_figures g where g.submission_id = s.id), '{}')
    where submission_id = s.id;
  perform app.log(a.journal_id, s.id, 'full text of an imported article published');
end $$;

revoke execute on function public.add_imported_text(uuid, jsonb), public.finish_imported_text(uuid)
  from public, anon, authenticated;
grant execute on function public.add_imported_text(uuid, jsonb), public.finish_imported_text(uuid) to authenticated;
