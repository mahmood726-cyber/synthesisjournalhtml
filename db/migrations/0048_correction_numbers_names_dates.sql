-- Three faults in technical corrections (0039), found in review.
--
-- An article number could not be corrected, and pages given to an article that
-- had a number were stored beside it and then ignored in its files. A change of
-- volume or issue renamed the article's files, so that PubMed Central would not
-- know a revision as one. And nothing public said an article had changed, so
-- harvesters never fetched the corrected record.

alter table public.articles
  -- The volume and issue its files are named after, once either has been corrected
  add column named_as jsonb check (jsonb_typeof(named_as) = 'object'),
  add column corrected_at timestamptz;

-- Corrections already made: from the log, which keeps what stood before
update public.articles a set corrected_at = (
  select max(c.made_at) from public.technical_corrections c where c.submission_id = a.submission_id);
update public.articles a set named_as = jsonb_build_object(
  'volume', coalesce((select c.before -> 'volume' from public.technical_corrections c
     where c.submission_id = a.submission_id and c.before ? 'volume' order by c.revision limit 1), to_jsonb(a.volume)),
  'issue', coalesce((select c.before -> 'issue' from public.technical_corrections c
     where c.submission_id = a.submission_id and c.before ? 'issue' order by c.revision limit 1), to_jsonb(a.issue)))
where exists (select 1 from public.technical_corrections c
  where c.submission_id = a.submission_id and c.fields && array['volume', 'issue']);

create or replace function public.correct_published(p_submission uuid, p_reason text, p_changes jsonb)
returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  reason text := app.clean(p_reason, 1000);
  k text;
  got text;
  fields text[] := '{}';
  was jsonb := '{}';
  words text[];
  problem text;
  fig text;
  made integer;
begin
  select * into a from public.articles x where x.submission_id = s.id;
  if (a.submission_id is not null and app.has_role(s.journal_id, array['manager', 'editor'])
      and app.can_edit(s.id)) is not true then perform app.deny(); end if;
  if app.blank(reason) then raise exception 'say why the article is being corrected'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'nothing is given to correct';
  end if;
  for k in select jsonb_object_keys(p_changes) loop
    if k <> all (array['full_text', 'volume', 'issue', 'first_page', 'last_page', 'elocation_id', 'licence',
                       'copyright_holder', 'funding', 'competing_interests', 'keywords']) then
      raise exception 'a technical correction cannot change %; post a correction notice instead', k;
    end if;
  end loop;

  -- Short texts
  foreach k in array array['volume', 'issue', 'first_page', 'last_page', 'elocation_id'] loop
    if p_changes ? k then
      if jsonb_typeof(p_changes -> k) not in ('string', 'null') then raise exception '% must be text', k; end if;
      got := app.clean(p_changes ->> k, 20);
      if got is distinct from (to_jsonb(a) ->> k) then
        was := was || jsonb_build_object(k, to_jsonb(a) -> k);
        fields := array_append(fields, k);
        execute format('update public.articles set %I = $1 where submission_id = $2', k) using got, s.id;
      end if;
    end if;
  end loop;
  -- As a notice already must: pages or an article number, never both
  if fields && array['first_page', 'last_page', 'elocation_id'] then
    if exists (select 1 from public.articles x where x.submission_id = s.id and x.elocation_id is not null
               and (x.first_page is not null or x.last_page is not null)) then
      raise exception 'an article has pages or an article number, not both; clear the one it should not have';
    end if;
  end if;
  -- Its files keep the names they were first given, or a corrected file looks like another article
  if fields && array['volume', 'issue'] and a.named_as is null then
    update public.articles set named_as = jsonb_build_object('volume', a.volume, 'issue', a.issue)
      where submission_id = s.id;
  end if;
  if p_changes ? 'licence' then
    if jsonb_typeof(p_changes -> 'licence') <> 'string' then raise exception 'the licence must be text'; end if;
    got := app.clean(p_changes ->> 'licence', 200);
    if got is null then raise exception 'a published article keeps a licence'; end if;
    if got is distinct from a.licence then
      was := was || jsonb_build_object('licence', a.licence);
      fields := array_append(fields, 'licence');
      update public.articles set licence = got where submission_id = s.id;
    end if;
  end if;
  if p_changes ? 'copyright_holder' then
    if jsonb_typeof(p_changes -> 'copyright_holder') <> 'string' then raise exception 'the holder must be text'; end if;
    got := app.clean(p_changes ->> 'copyright_holder', 2000);
    if got is null then raise exception 'name who holds copyright in this article'; end if;
    got := left(replace(got, '{authors}', array_to_string(a.authors, ', ')), 2000);
    if got is distinct from a.copyright_holder then
      was := was || jsonb_build_object('copyright_holder', a.copyright_holder);
      fields := array_append(fields, 'copyright_holder');
      update public.articles set copyright_holder = got where submission_id = s.id;
    end if;
  end if;
  foreach k in array array['funding', 'competing_interests'] loop
    if p_changes ? k then
      if jsonb_typeof(p_changes -> k) <> 'string' then raise exception '% must be text', k; end if;
      got := coalesce(left(app.clean(p_changes ->> k, 4000), 4000), '');
      if got is distinct from (to_jsonb(a) ->> k) then
        was := was || jsonb_build_object(k, to_jsonb(a) -> k);
        fields := array_append(fields, k);
        execute format('update public.articles set %I = $1 where submission_id = $2', k) using got, s.id;
      end if;
    end if;
  end loop;
  if p_changes ? 'keywords' then
    if jsonb_typeof(p_changes -> 'keywords') <> 'array' or jsonb_array_length(p_changes -> 'keywords') > 20 then
      raise exception 'keywords are a list of at most 20';
    end if;
    select coalesce(array_agg(w), '{}') into words from (
      select app.clean(x, 100) as w from jsonb_array_elements_text(p_changes -> 'keywords') x) y
      where w is not null;
    if words is distinct from a.keywords then
      was := was || jsonb_build_object('keywords', to_jsonb(a.keywords));
      fields := array_append(fields, 'keywords');
      update public.articles set keywords = words where submission_id = s.id;
    end if;
  end if;

  -- The full text: sound, and with the pictures it had
  if p_changes ? 'full_text' then
    if a.full_text is null then
      raise exception 'this article has no full text to correct; it cannot be added after publication';
    end if;
    problem := app.full_text_problem(p_changes -> 'full_text');
    if problem is not null then raise exception '%', problem; end if;
    for fig in
      select b ->> 'file'
      from jsonb_array_elements(p_changes -> 'full_text' -> 'sections') x, jsonb_array_elements(x -> 'blocks') b
      where b ->> 'type' = 'figure' and b ->> 'file' is not null
    loop
      if not a.figure_places ? fig then
        raise exception 'the picture % is not among those stored with this article; a picture cannot be added afterwards', fig;
      end if;
    end loop;
    if p_changes -> 'full_text' is distinct from a.full_text then
      was := was || jsonb_build_object('full_text', a.full_text);
      fields := array_append(fields, 'full_text');
      update public.articles set full_text = p_changes -> 'full_text' where submission_id = s.id;
    end if;
  end if;

  if cardinality(fields) = 0 then raise exception 'nothing differs from the published article'; end if;
  update public.articles set revision = revision + 1, corrected_at = clock_timestamp() where submission_id = s.id returning revision into made;
  insert into public.technical_corrections (submission_id, journal_id, revision, reason, made_by, fields, before)
    values (s.id, s.journal_id, made, reason, auth.uid(), fields, was);
  perform app.log(s.journal_id, s.id, 'technical correction ' || made || ' (' || array_to_string(fields, ', ') || '): ' || reason);
  return made;
end $$;

