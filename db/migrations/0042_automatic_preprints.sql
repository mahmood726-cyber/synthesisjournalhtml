-- Automatic release of preprints. When a journal switches it on, a version the
-- authors asked to post, with every confirmation ticked, goes public at once
-- if the automated checks have passed it, with no editor step. An editor can
-- still withdraw it, by publishing the reason. The setting is off by default.
-- Nothing already written about the manual release changes.

alter table public.journals add column preprints_auto boolean not null default false;

-- A decision the program made has no person behind it
alter table public.preprint_decisions alter column decided_by drop not null;
alter table public.preprint_decisions add column automatic boolean not null default false;
alter table public.preprint_decisions
  add constraint preprint_decisions_automatic check ((decided_by is null) = automatic);
-- One release for each request, whoever makes it
create unique index preprint_one_release on public.preprint_decisions (request_id)
  where decision = 'released';

create function public.set_preprints_automatic(p_journal uuid, p_on boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true or p_on is null then
    perform app.deny();
  end if;
  if p_on and not exists (select 1 from public.journals j where j.id = p_journal and j.preprints) then
    raise exception 'switch the preprint stream on first';
  end if;
  if p_on and not exists (select 1 from public.automation a where a.journal_id = p_journal and a.active) then
    raise exception 'automatic posting relies on the automated checks: switch them on first';
  end if;
  update public.journals set preprints_auto = p_on where id = p_journal;
  perform app.log(p_journal, null,
    'automatic posting of preprints switched ' || case when p_on then 'on' else 'off' end);
end $$;
revoke execute on function public.set_preprints_automatic(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_preprints_automatic(uuid, boolean) to authenticated;

-- Posts the version now current if everything the manual release needs from the
-- authors and the file is in place, and the automated checks have passed it.
-- Says nothing and does nothing otherwise, so it can be tried at every step.
create function app.release_preprint_automatically(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  q public.preprint_requests;
  p public.preprints;
  held jsonb;
  n integer;
  anonymous boolean;
begin
  select * into s from public.submissions x where x.id = p_submission for update;
  if not found or s.status not in ('submitted', 'under_review') or app.is_published(s.id) then return; end if;
  if not exists (select 1 from public.journals j where j.id = s.journal_id and j.preprints and j.preprints_auto) then
    return;
  end if;
  -- The automated checks have read this version and passed it
  if not exists (select 1 from public.screening_states t
      where t.submission_id = s.id and t.round = s.round and t.state = 'passed' and t.reported) then
    return;
  end if;
  select * into q from public.preprint_requests x
    where x.submission_id = s.id and x.round = s.round and x.cancelled_at is null;
  if q.id is null or q.content is null then return; end if;
  if exists (select 1 from public.preprint_decisions d where d.request_id = q.id) then return; end if;
  select * into p from public.preprints x
    where x.id = (select l.preprint_id from public.preprint_links l where l.submission_id = s.id);
  if p.withdrawn_at is not null or app.preprint_open(s.id, s.round) is not true then return; end if;
  held := q.content;
  if held ->> 'file_extension' is distinct from 'pdf' then return; end if;
  if not exists (select 1 from public.files f join app.uploads u on u.file_id = f.id
      where f.submission_id = s.id and f.storage_path = held ->> 'file_path'
        and u.stored_at is not null and u.sha256 = held ->> 'file_sha256') then
    return;
  end if;
  anonymous := app.review_model(s.id) = 'double_anonymous';
  -- The authors must have ticked everything that was asked of them
  if (q.consent -> 'authors' is distinct from 'true'::jsonb or q.consent -> 'permanent' is distinct from 'true'::jsonb
      or q.consent -> 'ethics' is distinct from 'true'::jsonb
      or (anonymous and q.consent -> 'names' is distinct from 'true'::jsonb)) then
    return;
  end if;
  if p.id is null then
    insert into public.preprints (journal_id) values (s.journal_id) returning * into p;
    insert into public.preprint_links (submission_id, preprint_id) values (s.id, p.id);
  end if;
  select coalesce(max(v.number), 0) + 1 into n from public.preprint_versions v where v.preprint_id = p.id;
  insert into public.preprint_versions (preprint_id, number, title, abstract, authors,
      author_details, language, translations, keywords, licence, ethics_statement,
      data_availability, ai_use, trial, acknowledgements, funders, funding, competing_interests,
      corresponding, file_path, file_extension, file_sha256, badges, doi)
    values (p.id, n, held ->> 'title', coalesce(held ->> 'abstract', ''),
      array(select jsonb_array_elements_text(held -> 'authors')),
      held -> 'author_details', held ->> 'language', coalesce(held -> 'translations', '[]'),
      array(select jsonb_array_elements_text(coalesce(nullif(held -> 'keywords', 'null'), '[]'))),
      q.licence, held ->> 'ethics_statement', held ->> 'data_availability', held ->> 'ai_use',
      nullif(held -> 'trial', 'null'), held ->> 'acknowledgements',
      coalesce(held -> 'funders', '[]'), held ->> 'funding', held ->> 'competing_interests',
      nullif(held -> 'corresponding', 'null'), held ->> 'file_path', held ->> 'file_extension',
      held ->> 'file_sha256', '[]', null);
  -- No statement is made about what was looked at: nothing is listed as checked
  insert into public.preprint_decisions (submission_id, request_id, round, decision, confirmed,
      badges, report_id, number, decided_by, automatic)
    values (s.id, q.id, s.round, 'released', '{}', '[]', null, n, null, true);
  perform app.log(s.journal_id, s.id, 'preprint version ' || n || ' posted automatically: the authors asked for it and'
    || ' confirmed every point, and the automated checks passed it; no person read it first'
    || case when anonymous then '; it names the authors during anonymous review' else '' end);
end $$;
revoke execute on function app.release_preprint_automatically(uuid) from public, anon, authenticated;

-- The two moments when the last condition may come true
create function app.auto_release_after_request() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.content is not null and new.cancelled_at is null then
    perform app.release_preprint_automatically(new.submission_id);
  end if;
  return null;
end $$;
create trigger zz_auto_release_request after insert or update of content on public.preprint_requests
  for each row execute function app.auto_release_after_request();

create function app.auto_release_after_screening() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.release_preprint_automatically(new.submission_id);
  return null;
end $$;
create trigger zz_auto_release_screening after update of state, reported on public.screening_states
  for each row when (new.state = 'passed' and new.reported)
  execute function app.auto_release_after_screening();
revoke execute on function app.auto_release_after_request(), app.auto_release_after_screening()
  from public, anon, authenticated;

-- The PDF the authors post as their preprint, sent beside the Word or text file
-- the automated checks read. Without it a journal that runs the checks could
-- never post a preprint: those checks need a readable manuscript, a preprint
-- needs a PDF. Reviewers never see it (it carries names); the authors answer
-- for it matching the manuscript.
alter table public.files drop constraint files_kind_check;
alter table public.files add constraint files_kind_check
  check (kind in ('manuscript', 'anonymised_manuscript', 'published', 'preprint_pdf'));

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
    'keywords', to_jsonb(a.keywords), 'ethics_statement', a.ethics_statement,
    'data_availability', a.data_availability, 'ai_use', a.ai_use, 'trial', a.trial,
    'acknowledgements', a.acknowledgements, 'funders', a.funders, 'funding', a.funding,
    'competing_interests', a.competing_interests, 'corresponding', a.corresponding,
    'file_path', file.storage_path, 'file_extension', file.extension, 'file_sha256', file.sha256);
end $$;
revoke execute on function app.preprint_content(uuid) from public, anon, authenticated;
