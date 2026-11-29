-- A preprint stream, kept apart from what the journal certifies. Authors ask, for
-- each version, with recorded consent; an editor releases or declines it; nothing
-- is posted by a program. What a visitor reads is only what was released: a
-- separate record, never an article, an issue or an index deposit of the journal.

-- Off until a manager switches it on. Preprints already posted stay public.
alter table public.journals add column preprints boolean not null default false;

create function public.set_preprints(p_journal uuid, p_on boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true or p_on is null then
    perform app.deny();
  end if;
  update public.journals set preprints = p_on where id = p_journal;
  perform app.log(p_journal, null,
    'preprint stream switched ' || case when p_on then 'on' else 'off' end);
end $$;

-- The three fixed lists. app/preprints.js keeps the same ones.
create function app.preprint_licences() returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'CC BY-ND 4.0',
    'CC BY-NC-ND 4.0', 'CC0 1.0']
$$;

-- What the releasing editor confirms, every item, before anything is posted
create function app.preprint_screening(p_anonymous boolean) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array['report', 'scope', 'complete', 'ethics', 'identifiable', 'harm', 'file']
    || case when p_anonymous then array['names'] else '{}' end
$$;

-- The only statements a preprint page can carry about what was looked at. One by
-- a "program" needs the record, or a passed check in the kept report, that it
-- speaks of. None rests on the report's checks of ethics and integrity (copied
-- text, retractions, wording typical of AI, registration) or on a model's reading.
create function app.preprint_statements() returns jsonb
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select '{
    "roles": {"group": "authorship", "by": "program", "record": "roles"},
    "orcid_format": {"group": "authorship", "by": "program", "check": "orcid"},
    "authors_read": {"group": "authorship", "by": "editor"},
    "ethics_recorded": {"group": "ethics", "by": "program", "record": "ethics_statement"},
    "interests_recorded": {"group": "ethics", "by": "program", "record": "competing_interests"},
    "funding_recorded": {"group": "ethics", "by": "program", "record": "funding"},
    "ethics_read": {"group": "ethics", "by": "editor"},
    "identifiable": {"group": "ethics", "by": "editor"},
    "file_read": {"group": "integrity", "by": "editor"},
    "numbers": {"group": "integrity", "by": "program", "check": "numbers.arithmetic"},
    "citations": {"group": "integrity", "by": "program", "check": "refs.cited"},
    "registry_opened": {"group": "integrity", "by": "editor"},
    "data_recorded": {"group": "open", "by": "program", "record": "data_availability"},
    "data_opened": {"group": "open", "by": "editor"},
    "code_opened": {"group": "open", "by": "editor"}
  }'::jsonb
$$;

-- The public record. One row for each preprint; its key says nothing about the
-- manuscript it came from.
create table public.preprints (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  first_posted_at timestamptz not null default clock_timestamp(),
  withdrawn_at timestamptz,
  withdrawal_reason text check (withdrawal_reason is null
    or (app.typed(to_jsonb(withdrawal_reason), 2000) and not app.blank(withdrawal_reason))),
  -- Set when the manuscript it came from is published as an article
  article_id uuid references public.articles (submission_id),
  check ((withdrawn_at is null) = (withdrawal_reason is null))
);

-- Each released version, as the authors sent it
create table public.preprint_versions (
  preprint_id uuid not null references public.preprints (id),
  number integer not null check (number > 0),
  id uuid not null unique default gen_random_uuid(),
  title text not null,
  abstract text not null default '',
  authors text[] not null,
  author_details jsonb not null default '[]',
  language text,
  translations jsonb not null default '[]',
  keywords text[] not null default '{}',
  licence text not null check (licence = any (app.preprint_licences())),
  ethics_statement text,
  data_availability text,
  ai_use text,
  trial jsonb,
  acknowledgements text,
  funders jsonb not null default '[]',
  funding text,
  competing_interests text,
  corresponding jsonb,
  -- Empty once the preprint is withdrawn
  file_path text,
  file_extension text check (file_extension = 'pdf'),
  file_sha256 text,
  -- [{key, group, by, source}], only from app.preprint_statements
  badges jsonb not null default '[]' check (jsonb_typeof(badges) = 'array'),
  posted_at timestamptz not null default clock_timestamp(),
  doi text check (length(doi) <= 300 and doi ~ '^10\.[0-9]{4,9}/[!-~]+$'),
  primary key (preprint_id, number)
);

-- Which manuscript a preprint came from: for its authors and editors only
create table public.preprint_links (
  submission_id uuid primary key references public.submissions (id),
  preprint_id uuid not null unique references public.preprints (id)
);

-- The authors' request for one version, with what they agreed to and, once the
-- version is sent, exactly what would be posted
create table public.preprint_requests (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  round integer not null check (round > 0),
  requested_by uuid not null references auth.users (id),
  requested_at timestamptz not null default clock_timestamp(),
  licence text not null check (licence = any (app.preprint_licences())),
  -- The boxes ticked, and which wording of them was shown
  consent jsonb not null,
  wording integer not null default 1,
  content jsonb,
  content_at timestamptz,
  cancelled_at timestamptz
);
create unique index preprint_one_request on public.preprint_requests (submission_id, round)
  where cancelled_at is null;

create table public.preprint_decisions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  request_id uuid not null references public.preprint_requests (id),
  round integer not null,
  decision text not null check (decision in ('released', 'declined')),
  reason text check (app.typed(to_jsonb(reason), 5000)),
  confirmed text[] not null default '{}',
  badges jsonb not null default '[]',
  report_id uuid references public.check_reports (id),
  number integer,
  decided_by uuid not null references auth.users (id),
  decided_at timestamptz not null default clock_timestamp(),
  check ((decision = 'declined') = (reason is not null)),
  check ((decision = 'released') = (number is not null))
);
create index on public.preprint_decisions (submission_id, round, decided_at);

-- One appeal for each refusal, and an editor's answer to it
create table public.preprint_appeals (
  decision_id uuid primary key references public.preprint_decisions (id),
  submission_id uuid not null references public.submissions (id),
  body text not null check (app.typed(to_jsonb(body), 5000) and not app.blank(body)),
  appealed_by uuid not null references auth.users (id),
  appealed_at timestamptz not null default clock_timestamp(),
  outcome text check (outcome in ('upheld', 'reconsider')),
  answer text check (app.typed(to_jsonb(answer), 5000)),
  answered_by uuid references auth.users (id),
  answered_at timestamptz,
  check ((outcome is null) = (answered_at is null) and (outcome is null) = (answer is null))
);

-- What a withdrawn preprint held. Nobody reads it through the program.
create table app.preprint_withdrawn (
  preprint_id uuid not null,
  number integer not null,
  held jsonb not null,
  primary key (preprint_id, number)
);

revoke all on public.preprints, public.preprint_versions, public.preprint_links,
  public.preprint_requests, public.preprint_decisions, public.preprint_appeals,
  app.preprint_withdrawn from public, anon, authenticated;
alter table public.preprints enable row level security;
alter table public.preprint_versions enable row level security;
alter table public.preprint_links enable row level security;
alter table public.preprint_requests enable row level security;
alter table public.preprint_decisions enable row level security;
alter table public.preprint_appeals enable row level security;
-- Everything in these two has been released by an editor
grant select on public.preprints, public.preprint_versions to anon, authenticated;
create policy read_preprints on public.preprints for select to anon, authenticated using (true);
create policy read_preprint_versions on public.preprint_versions for select to anon, authenticated
  using (true);
-- The rest is for the authors and the paper's editors. Reviewers never.
grant select on public.preprint_links, public.preprint_requests, public.preprint_decisions,
  public.preprint_appeals to authenticated;
create policy read_preprint_links on public.preprint_links for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id));
create policy read_preprint_requests on public.preprint_requests for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id)));
-- These name the editor who decided, so authors read them through preprint_history
create policy read_preprint_decisions on public.preprint_decisions for select to authenticated
  using (app.can_edit(submission_id));
create policy read_preprint_appeals on public.preprint_appeals for select to authenticated
  using (app.can_edit(submission_id));

-- Anyone may take the file of a released version
create policy pj_read_preprints on storage.objects for select to anon, authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.preprint_versions v where v.file_path = objects.name));

-- A file that is posted is not removed from under its page
create function app.keep_posted_file() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from public.preprint_versions v where v.file_path = old.storage_path) then
    raise exception 'this file is posted as a preprint';
  end if;
  return old;
end $$;
create trigger keep_posted_file before delete on public.files
  for each row execute function app.keep_posted_file();

-- What would be posted for the version now current: the record as publication
-- would make it, with the manuscript file that names the authors. The caller
-- holds the lock on the submission.
create function app.preprint_content(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  a public.articles := app.preview_article(p_submission);
  file record;
begin
  select f.storage_path, f.extension, u.sha256 into file
    from public.files f
    join app.uploads u on u.file_id = f.id
    join public.submissions s on s.id = f.submission_id and s.round = f.round
    where f.submission_id = p_submission and f.kind = 'manuscript' and u.stored_at is not null;
  return jsonb_build_object(
    'title', a.title, 'abstract', a.abstract, 'authors', to_jsonb(a.authors),
    'author_details', a.author_details, 'language', a.language, 'translations', a.translations,
    'keywords', to_jsonb(a.keywords), 'ethics_statement', a.ethics_statement,
    'data_availability', a.data_availability, 'ai_use', a.ai_use, 'trial', a.trial,
    'acknowledgements', a.acknowledgements, 'funders', a.funders, 'funding', a.funding,
    'competing_interests', a.competing_interests, 'corresponding', a.corresponding,
    'file_path', file.storage_path, 'file_extension', file.extension, 'file_sha256', file.sha256);
end $$;

-- A request made while the authors were still preparing a version takes what they
-- send, at the moment they send it
create function app.freeze_preprint() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (old.status = 'draft' and new.status = 'submitted') or new.round > old.round then
    if exists (select 1 from public.preprint_requests q where q.submission_id = new.id
               and q.round = new.round and q.cancelled_at is null) then
      update public.preprint_requests
        set content = app.preprint_content(new.id), content_at = clock_timestamp()
        where submission_id = new.id and round = new.round and cancelled_at is null;
    end if;
  end if;
  return new;
end $$;
-- After the languages of the version before have been carried over
create trigger zz_freeze_preprint after update of status, round on public.submissions
  for each row execute function app.freeze_preprint();

-- The authors ask for the version they are preparing, or the one under review
create function public.request_preprint(p_submission uuid, p_consent jsonb) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  wanted integer;
  anonymous boolean;
  held jsonb;
  made uuid;
begin
  if (app.is_author(s.id) and app.verified(auth.uid())
      and s.status in ('draft', 'revisions_requested', 'submitted', 'under_review')) is not true
     or app.is_published(s.id)
  then perform app.deny(); end if;
  if not exists (select 1 from public.journals j where j.id = s.journal_id and j.preprints) then
    raise exception 'this journal does not take preprints';
  end if;
  if exists (select 1 from public.preprint_links l join public.preprints p on p.id = l.preprint_id
             where l.submission_id = s.id and p.withdrawn_at is not null) then
    raise exception 'the preprint of this work was withdrawn; no further version can be posted';
  end if;
  if jsonb_typeof(p_consent) is distinct from 'object' or octet_length(p_consent::text) > 1000 then
    raise exception 'the consent to a preprint is not understood';
  end if;
  if exists (select 1 from jsonb_object_keys(p_consent) k
             where k not in ('licence', 'authors', 'permanent', 'ethics', 'names')) then
    raise exception 'the consent to a preprint is not understood';
  end if;
  if (p_consent ->> 'licence' = any (app.preprint_licences())) is not true then
    raise exception 'choose a licence for the preprint';
  end if;
  if p_consent -> 'authors' is distinct from 'true'::jsonb then
    raise exception 'confirm that every author agrees to the preprint';
  end if;
  if p_consent -> 'permanent' is distinct from 'true'::jsonb then
    raise exception 'confirm that you understand a preprint stays public and citable, and can only be withdrawn with a public notice';
  end if;
  if p_consent -> 'ethics' is distinct from 'true'::jsonb then
    raise exception 'confirm that research with people was approved or exempt, and that nothing in the preprint identifies a patient';
  end if;
  anonymous := app.review_model(s.id) = 'double_anonymous';
  if anonymous and p_consent -> 'names' is distinct from 'true'::jsonb then
    raise exception 'confirm that you understand the preprint shows the authors’ names while the review is anonymous';
  end if;
  wanted := case when s.status = 'revisions_requested' then s.round + 1 else s.round end;
  if exists (select 1 from public.preprint_decisions d
             where d.submission_id = s.id and d.round = wanted and d.decision = 'released') then
    raise exception 'this version is already posted as a preprint';
  end if;
  if s.status in ('submitted', 'under_review') then
    held := app.preprint_content(s.id);
    if held ->> 'file_extension' is distinct from 'pdf' then
      raise exception 'a preprint is posted as a PDF, and the manuscript of this version is another kind of file';
    end if;
  end if;
  update public.preprint_requests set cancelled_at = clock_timestamp()
    where submission_id = s.id and round = wanted and cancelled_at is null;
  insert into public.preprint_requests (submission_id, round, requested_by, licence, consent,
      content, content_at)
    values (s.id, wanted, auth.uid(), p_consent ->> 'licence',
      p_consent || jsonb_build_object('anonymous_review', anonymous), held,
      case when held is not null then clock_timestamp() end)
    returning id into made;
  perform app.log(s.journal_id, s.id, 'preprint requested for version ' || wanted
    || case when anonymous then
      ', with the authors’ acknowledgement that it names them during anonymous review' else '' end);
  return made;
end $$;

-- Taken back by an author before it is released
create function public.cancel_preprint_request(p_submission uuid, p_round integer) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and app.verified(auth.uid())) is not true then perform app.deny(); end if;
  update public.preprint_requests q set cancelled_at = clock_timestamp()
    where q.submission_id = s.id and q.round = p_round and q.cancelled_at is null
      and not exists (select 1 from public.preprint_decisions d
        where d.submission_id = s.id and d.round = p_round and d.decision = 'released');
  if not found then
    raise exception 'there is no request to take back; a posted version can only be withdrawn with a public notice';
  end if;
  perform app.log(s.journal_id, s.id, 'preprint request for version ' || p_round || ' taken back');
end $$;

-- The badges a release publishes, made from the chosen keys alone
create function app.preprint_badges(
  p_content jsonb, p_report public.check_reports, p_chosen text[]) returns jsonb
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  every jsonb := app.preprint_statements();
  chosen text[] := coalesce(p_chosen, '{}');
  one text;
  rule jsonb;
  source text;
  made jsonb := '[]';
begin
  if cardinality(chosen) > 40 or array_position(chosen, null) is not null
     or exists (select 1 from unnest(chosen) k where not every ? k)
     or (select count(*) <> count(distinct k) from unnest(chosen) k) then
    raise exception 'that statement cannot be published';
  end if;
  foreach one in array chosen loop
    rule := every -> one;
    source := null;
    if rule ? 'check' then
      if not exists (select 1 from jsonb_array_elements(p_report.report -> 'checks') c
          where c ->> 'id' = rule ->> 'check' and c ->> 'result' = 'pass') then
        raise exception 'the kept report does not support the statement "%"', one;
      end if;
      -- What the program was given to read, as the report says
      source := case when rule ->> 'check' = 'orcid' then 'records'
        else case p_report.report ->> 'read'
          when 'Read from the Word file.' then 'file'
          when 'Read from the text file.' then 'file'
          when 'Read from the saved full text.' then 'full_text'
          when 'Read from the pasted text.' then 'pasted'
          when 'This version has no Word or text file to read.' then 'abstract'
          else 'unrecorded' end end;
    elsif rule ? 'record' then
      if (case rule ->> 'record'
          when 'roles' then jsonb_array_length(p_content -> 'author_details') > 0 and not exists (
            select 1 from jsonb_array_elements(p_content -> 'author_details') a
            where jsonb_typeof(a -> 'roles') is distinct from 'array' or a -> 'roles' = '[]'::jsonb)
          else not app.blank(p_content ->> (rule ->> 'record')) end) is not true then
        raise exception 'the record does not support the statement "%"', one;
      end if;
      source := 'records';
    end if;
    made := made || jsonb_build_array(jsonb_build_object(
      'key', one, 'group', rule ->> 'group', 'by', rule ->> 'by', 'source', source));
  end loop;
  return made;
end $$;

-- A DOI for each version, under the rules for articles: given at release where
-- the journal gives DOIs at publication, held in the one register, never changed.
alter table app.dois add column preprint_number integer;

create function app.preprint_doi() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  journal uuid;
  paper uuid;
begin
  select p.journal_id, l.submission_id into journal, paper
    from public.preprints p join public.preprint_links l on l.preprint_id = p.id
    where p.id = new.preprint_id;
  if tg_op = 'UPDATE' then
    if new.doi is not distinct from old.doi then return new; end if;
    if old.doi is not null then raise exception 'a DOI is never changed'; end if;
  elsif new.doi is null and exists (
      select 1 from public.doi_settings c where c.journal_id = journal and c.on_publication) then
    begin
      new.doi := app.new_doi(journal, jsonb_build_object('id', app.short_id(new.id),
        'year', to_char(new.posted_at at time zone 'UTC', 'YYYY')));
    exception when raise_exception then
      if auth.uid() is not null then
        perform app.log(journal, paper, 'no DOI assigned to the preprint: ' || sqlerrm);
      end if;
    end;
  end if;
  if new.doi is not null then
    begin
      insert into app.dois (doi, submission_id, preprint_number)
        values (lower(new.doi), paper, new.number);
    exception when unique_violation then
      raise exception 'that DOI already belongs to another article or notice';
    end;
  end if;
  return new;
end $$;
create trigger preprint_doi before insert or update on public.preprint_versions
  for each row execute function app.preprint_doi();

create function public.assign_preprint_doi(p_submission uuid, p_number integer) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  v public.preprint_versions;
  made text;
begin
  if (app.has_role(s.journal_id, array['manager']) and app.can_edit(s.id)) is not true
  then perform app.deny(); end if;
  select x.* into v from public.preprint_versions x
    join public.preprint_links l on l.preprint_id = x.preprint_id
    where l.submission_id = s.id and x.number = p_number;
  if not found then perform app.deny(); end if;
  if v.doi is not null then raise exception 'it already has a DOI, which is never changed'; end if;
  made := app.new_doi(s.journal_id, jsonb_build_object('id', app.short_id(v.id),
    'year', to_char(v.posted_at at time zone 'UTC', 'YYYY')));
  update public.preprint_versions set doi = made where id = v.id;
  perform app.log(s.journal_id, s.id, 'DOI assigned to preprint version ' || p_number || ': ' || made);
  return made;
end $$;

-- Whether this version waits for a decision: never decided, or refused and then
-- reopened by the answer to an appeal
create function app.preprint_open(p_submission uuid, p_round integer) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((
    select d.decision = 'declined' and exists (select 1 from public.preprint_appeals a
        where a.decision_id = d.id and a.outcome = 'reconsider')
    from public.preprint_decisions d
    where d.submission_id = p_submission and d.round = p_round
    order by d.decided_at desc limit 1), true)
$$;

-- An editor releases the version now current. The editor names the request and
-- the report of the checks that were on the screen, confirms every screening
-- item, and chooses what the page says was looked at.
create function public.release_preprint(
  p_submission uuid, p_expected_version integer, p_request uuid, p_report_id uuid,
  p_confirmed text[], p_badges text[] default '{}', p_doi text default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  q public.preprint_requests;
  r public.check_reports;
  p public.preprints;
  held jsonb;
  anonymous boolean;
  chosen jsonb;
  n integer;
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  if s.status = 'withdrawn' then
    raise exception 'the authors withdrew this manuscript; its preprint cannot be released';
  end if;
  if not exists (select 1 from public.journals j where j.id = s.journal_id and j.preprints) then
    raise exception 'the preprint stream is switched off';
  end if;
  if app.is_published(s.id) then
    raise exception 'the article is published; a preprint of it can no longer be released';
  end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  select * into q from public.preprint_requests x
    where x.submission_id = s.id and x.round = s.round and x.cancelled_at is null;
  if q.id is null or q.id is distinct from p_request or q.content is null then
    raise exception 'the authors’ request for this version is not the one shown; reload first'
      using errcode = '40001';
  end if;
  select * into p from public.preprints x
    where x.id = (select l.preprint_id from public.preprint_links l where l.submission_id = s.id);
  if p.withdrawn_at is not null then
    raise exception 'the preprint of this work was withdrawn; no further version can be posted';
  end if;
  if app.preprint_open(s.id, s.round) is not true then
    raise exception 'this version has been decided; a refused one can be released only after an appeal reopens it';
  end if;
  held := q.content;
  if held ->> 'file_extension' is distinct from 'pdf' then
    raise exception 'a preprint is posted as a PDF, and the manuscript of this version is another kind of file';
  end if;
  if not exists (select 1 from public.files f join app.uploads u on u.file_id = f.id
      where f.submission_id = s.id and f.storage_path = held ->> 'file_path'
        and u.stored_at is not null and u.sha256 = held ->> 'file_sha256') then
    raise exception 'the file the authors asked to post is no longer there';
  end if;
  select * into r from public.check_reports x
    where x.submission_id = s.id and x.round = s.round order by x.recorded_at desc, x.id limit 1;
  if r.id is null then
    raise exception 'run the automated checks on this version and keep the report first';
  end if;
  if r.id is distinct from p_report_id then
    raise exception 'a newer report of the checks has been kept; reload and read it first'
      using errcode = '40001';
  end if;
  anonymous := app.review_model(s.id) = 'double_anonymous';
  if (select array_agg(x order by x) from unnest(p_confirmed) x) is distinct from
     (select array_agg(x order by x) from unnest(app.preprint_screening(anonymous)) x) then
    raise exception 'confirm every screening item before releasing';
  end if;
  chosen := app.preprint_badges(held, r, p_badges);
  if p.id is null then
    insert into public.preprints (journal_id) values (s.journal_id) returning * into p;
    insert into public.preprint_links (submission_id, preprint_id) values (s.id, p.id);
  end if;
  select coalesce(max(v.number), 0) + 1 into n from public.preprint_versions v
    where v.preprint_id = p.id;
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
      held ->> 'file_sha256', chosen, nullif(trim(p_doi), ''));
  insert into public.preprint_decisions (submission_id, request_id, round, decision, confirmed,
      badges, report_id, number, decided_by)
    values (s.id, q.id, s.round, 'released', p_confirmed, chosen, r.id, n, auth.uid());
  perform app.log(s.journal_id, s.id, 'preprint version ' || n || ' released'
    || case when anonymous then '; it names the authors during anonymous review' else '' end
    || '. Screening confirmed: ' || array_to_string(app.preprint_screening(anonymous), ', ')
    || '. Statements published: ' || coalesce(nullif(array_to_string(p_badges, ', '), ''), 'none'));
  return jsonb_build_object('preprint', p.id, 'number', n);
end $$;

-- A refusal, with a reason the authors read. It changes nothing about the
-- manuscript the journal is considering.
create function public.decline_preprint(
  p_submission uuid, p_request uuid, p_reason text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  q public.preprint_requests;
  words text := app.trimmed(p_reason);
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  select * into q from public.preprint_requests x
    where x.submission_id = s.id and x.round = s.round and x.cancelled_at is null;
  if q.id is null or q.id is distinct from p_request or q.content is null then
    raise exception 'the authors’ request for this version is not the one shown; reload first'
      using errcode = '40001';
  end if;
  if app.preprint_open(s.id, s.round) is not true then
    raise exception 'this version has already been decided';
  end if;
  if app.blank(words) then raise exception 'give the authors the reason'; end if;
  if not app.typed(to_jsonb(words), 5000) then
    raise exception 'the reason is longer than 5,000 characters or holds characters that cannot be used';
  end if;
  insert into public.preprint_decisions (submission_id, request_id, round, decision, reason,
      report_id, decided_by)
    values (s.id, q.id, s.round, 'declined', words,
      (select x.id from public.check_reports x where x.submission_id = s.id and x.round = s.round
         order by x.recorded_at desc, x.id limit 1), auth.uid());
  perform app.log(s.journal_id, s.id,
    'preprint of version ' || s.round || ' declined. Reason given: ' || words);
end $$;

create function public.appeal_preprint(p_decision uuid, p_body text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(
    (select x.submission_id from public.preprint_decisions x where x.id = p_decision));
  words text := app.trimmed(p_body);
begin
  if (app.is_author(s.id) and app.verified(auth.uid())) is not true then perform app.deny(); end if;
  if not exists (select 1 from public.preprint_decisions d
                 where d.id = p_decision and d.decision = 'declined') then
    raise exception 'only a refusal can be appealed';
  end if;
  if exists (select 1 from public.preprint_appeals a where a.decision_id = p_decision) then
    raise exception 'this decision has already been appealed';
  end if;
  if app.blank(words) then raise exception 'say why the decision should be looked at again'; end if;
  if not app.typed(to_jsonb(words), 5000) then
    raise exception 'the appeal is longer than 5,000 characters or holds characters that cannot be used';
  end if;
  insert into public.preprint_appeals (decision_id, submission_id, body, appealed_by)
    values (p_decision, s.id, words, auth.uid());
  perform app.log(s.journal_id, s.id, 'preprint refusal appealed by an author: ' || words);
end $$;

create function public.answer_preprint_appeal(
  p_decision uuid, p_reconsider boolean, p_answer text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(
    (select x.submission_id from public.preprint_appeals x where x.decision_id = p_decision));
  words text := app.trimmed(p_answer);
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  if p_reconsider is null then raise exception 'say whether the refusal stands'; end if;
  if app.blank(words) then raise exception 'answer the authors’ appeal in words'; end if;
  if not app.typed(to_jsonb(words), 5000) then
    raise exception 'the answer is longer than 5,000 characters or holds characters that cannot be used';
  end if;
  update public.preprint_appeals set
      outcome = case when p_reconsider then 'reconsider' else 'upheld' end,
      answer = words, answered_by = auth.uid(), answered_at = clock_timestamp()
    where decision_id = p_decision and outcome is null;
  if not found then raise exception 'this appeal has already been answered'; end if;
  perform app.log(s.journal_id, s.id, 'preprint appeal answered: '
    || case when p_reconsider then 'to be decided again' else 'the refusal stands' end
    || '. Answer: ' || words);
end $$;

-- Withdrawal leaves the title, authors, dates, identifiers and the reason. The
-- text, statements and file are no longer offered.
create function public.withdraw_preprint(p_submission uuid, p_reason text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  p public.preprints;
  words text := app.trimmed(p_reason);
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  select x.* into p from public.preprints x
    join public.preprint_links l on l.preprint_id = x.id where l.submission_id = s.id;
  if p.id is null then raise exception 'nothing of this manuscript is posted as a preprint'; end if;
  if p.withdrawn_at is not null then raise exception 'this preprint has already been withdrawn'; end if;
  if app.blank(words) then raise exception 'give the reason readers will see'; end if;
  if not app.typed(to_jsonb(words), 2000) then
    raise exception 'the reason is longer than 2,000 characters or holds characters that cannot be used';
  end if;
  insert into app.preprint_withdrawn (preprint_id, number, held)
    select v.preprint_id, v.number, to_jsonb(v) from public.preprint_versions v
    where v.preprint_id = p.id;
  update public.preprint_versions set abstract = '', translations = '[]', keywords = '{}',
      ethics_statement = null, data_availability = null, ai_use = null, trial = null,
      acknowledgements = null, funders = '[]', funding = null, competing_interests = null,
      corresponding = null, file_path = null, file_extension = null, file_sha256 = null,
      badges = '[]'
    where preprint_id = p.id;
  update public.preprints set withdrawn_at = clock_timestamp(), withdrawal_reason = words
    where id = p.id;
  update public.preprint_requests q set cancelled_at = clock_timestamp()
    where q.submission_id = s.id and q.cancelled_at is null
      and not exists (select 1 from public.preprint_decisions d
        where d.request_id = q.id and d.decision = 'released');
  perform app.log(s.journal_id, s.id,
    'preprint withdrawn with a public notice. Reason given: ' || words);
end $$;

-- What the authors are told about their requests, without saying which person
-- decided or answered
create function public.preprint_history(p_submission uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (app.is_author(p_submission) or app.can_edit(p_submission)) is not true then
    perform app.deny();
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'request_id', d.request_id, 'round', d.round, 'decision', d.decision,
      'reason', d.reason, 'decided_at', d.decided_at, 'number', d.number,
      'appeal', (select jsonb_build_object('body', a.body, 'appealed_at', a.appealed_at,
          'outcome', a.outcome, 'answer', a.answer, 'answered_at', a.answered_at)
        from public.preprint_appeals a where a.decision_id = d.id)) order by d.decided_at)
    from public.preprint_decisions d where d.submission_id = p_submission), '[]');
end $$;

-- Publication of the manuscript a preprint came from points the preprint to the
-- article, whichever way it is published
create function app.link_preprint() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update public.preprints p set article_id = new.submission_id
    from public.preprint_links l
    where l.submission_id = new.submission_id and p.id = l.preprint_id;
  return new;
end $$;
create trigger link_preprint after insert on public.articles
  for each row execute function app.link_preprint();

revoke execute on function
  public.set_preprints(uuid, boolean), app.preprint_licences(), app.preprint_screening(boolean),
  app.preprint_statements(), app.keep_posted_file(), app.preprint_content(uuid),
  app.freeze_preprint(), public.request_preprint(uuid, jsonb),
  public.cancel_preprint_request(uuid, integer),
  app.preprint_badges(jsonb, public.check_reports, text[]), app.preprint_doi(),
  public.assign_preprint_doi(uuid, integer), app.preprint_open(uuid, integer),
  public.release_preprint(uuid, integer, uuid, uuid, text[], text[], text),
  public.decline_preprint(uuid, uuid, text), public.appeal_preprint(uuid, text),
  public.answer_preprint_appeal(uuid, boolean, text), public.withdraw_preprint(uuid, text),
  public.preprint_history(uuid), app.link_preprint()
  from public, anon, authenticated;
grant execute on function
  public.set_preprints(uuid, boolean), public.request_preprint(uuid, jsonb),
  public.cancel_preprint_request(uuid, integer), public.assign_preprint_doi(uuid, integer),
  public.release_preprint(uuid, integer, uuid, uuid, text[], text[], text),
  public.decline_preprint(uuid, uuid, text), public.appeal_preprint(uuid, text),
  public.answer_preprint_appeal(uuid, boolean, text), public.withdraw_preprint(uuid, text),
  public.preprint_history(uuid)
to authenticated;
