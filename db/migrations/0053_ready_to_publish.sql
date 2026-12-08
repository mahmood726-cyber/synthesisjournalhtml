-- One click to publish. When every report is content, the server prepares what it
-- can from what the journal holds and sends the authors a proof; an editor reads
-- one screen and publishes. Whoever clicks is recorded as accepting.

-- An approval covers what the proof showed. The article number, like the pages,
-- is settled at publication.
create or replace function app.proof_content_all(a public.articles) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select (to_jsonb(a) - array['published_at', 'doi', 'volume', 'issue', 'first_page',
      'last_page', 'file_path', 'file_extension', 'figure_places', 'old_addresses', 'imported',
      'appendices'])
    || jsonb_build_object(
      'file', case when a.file_path is not null then jsonb_build_object(
        'extension', a.file_extension,
        'sha256', (select u.sha256 from public.files f join app.uploads u on u.file_id = f.id
                   where f.storage_path = a.file_path)) end,
      'figures', coalesce((select jsonb_object_agg(p.key, u.sha256)
        from jsonb_each_text(a.figure_places) p
        join app.figure_uploads u on u.storage_path = p.value), '{}'))
    || case when jsonb_array_length(a.appendices) = 0 then '{}'::jsonb else
      jsonb_build_object('appendices', (select jsonb_agg(
          (x.item - 'place') || jsonb_build_object('sha256', u.sha256) order by x.n)
        from jsonb_array_elements(a.appendices) with ordinality as x(item, n)
        left join app.appendix_uploads u on u.storage_path = x.item ->> 'place')) end
$$;
create or replace function app.proof_content(a public.articles) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.proof_content_all(a) || jsonb_build_object('elocation_id', null)
$$;

alter table public.proofs
  add column due_at timestamptz,
  add column before_acceptance boolean not null default false;

create table public.preparations (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  -- What could not be prepared, for the editor to do by hand
  notes jsonb not null default '[]',
  made_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);
revoke all on public.preparations from public, anon, authenticated;
alter table public.preparations enable row level security;
grant select on public.preparations to authenticated;
create policy read_preparations on public.preparations for select to authenticated
  using (app.can_edit(submission_id));

create function app.is_ready(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.submissions s
    join public.report_outcomes o on o.submission_id = s.id and o.round = s.round and o.outcome = 'ready'
    where s.id = p_submission and s.status in ('submitted', 'under_review'))
$$;

create or replace function public.answer_proof(
  p_proof uuid, p_approve boolean, p_corrections text default '') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(
    (select x.submission_id from public.proofs x where x.id = p_proof));
  p public.proofs;
  words text := trim(coalesce(p_corrections, ''));
begin
  select * into p from public.proofs x where x.id = p_proof;
  if (app.is_author(s.id) and p.answerer = auth.uid() and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  if p_approve is null then raise exception 'approve the proof or list corrections'; end if;
  if p.closed_at is not null or (s.status <> 'accepted' and not app.is_ready(s.id)) or app.is_published(s.id) then
    raise exception 'this proof is closed';
  end if;
  if p.answer is not null then raise exception 'this proof has already been answered'; end if;
  if exists (select 1 from public.proofs x where x.submission_id = s.id and x.number > p.number) then
    raise exception 'a newer proof has been sent; answer that one';
  end if;
  if p_approve then
    if not app.blank(words) then
      raise exception 'to approve, leave the corrections empty; to ask for changes, send them instead';
    end if;
    if p.round <> s.round or app.proof_fingerprint(
         app.preview_article(s.id, p.content ->> 'licence')) is distinct from p.fingerprint then
      raise exception 'the article has changed since this proof was sent; wait for the editor to send a new one';
    end if;
  else
    if app.blank(words) then raise exception 'list the corrections'; end if;
    if not app.typed(to_jsonb(words), 20000) then
      raise exception 'the corrections are longer than 20,000 characters or hold characters that cannot be used';
    end if;
  end if;
  update public.submissions set version = version + 1 where id = s.id;
  update public.proofs set
      answer = case when p_approve then 'approved' else 'corrections' end,
      corrections = case when not p_approve then words end,
      answered_at = clock_timestamp(),
      -- A paper that was unchanged until now still counts as unchanged
      paper_version = case when s.version = p.paper_version then s.version + 1 else paper_version end
    where id = p.id;
  delete from public.messages where proof_id = p.id and sent_at is null;
  insert into public.messages (submission_id, to_email, to_user, to_staff, kind, subject, body, proof_id)
    select s.id, u.email, u.id, true, 'proof_answer', 'Proof answered for ' || j.name,
      case when p_approve then 'The authors approved proof number ' || p.number || ' of "' || s.title || '".'
        else 'The authors listed corrections to proof number ' || p.number || ' of "' || s.title
          || '". Please sign in to read them.' end,
      p.id
    from public.handling h
    join auth.users u on u.id = h.editor_id
    join public.journals j on j.id = s.journal_id
    where h.submission_id = s.id and app.handles(s.id, u.email);
  perform app.log(s.journal_id, s.id,
    case when p_approve then 'proof ' || p.number || ' approved by the answering author'
      else 'corrections to proof ' || p.number || ' listed by the answering author' end);
end $$;

-- A proof sent before the acceptance carries over to it, if the date of
-- acceptance is all that changed
create function app.carry_proofs() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  p public.proofs;
  a public.articles;
begin
  if new.status = 'accepted' and old.status <> 'accepted' then
    for p in select * from public.proofs x where x.submission_id = new.id and x.round = new.round
        and x.before_acceptance and x.closed_at is null loop
      a := app.preview_article(new.id, p.content ->> 'licence');
      if (app.proof_content(a) - 'accepted_on') = (p.content - 'accepted_on') then
        update public.proofs set content = app.proof_content(a), fingerprint = app.proof_fingerprint(a),
          before_acceptance = false where id = p.id;
      end if;
    end loop;
  elsif old.status in ('submitted', 'under_review') and new.status not in ('submitted', 'under_review', 'accepted') then
    update public.proofs set closed_at = clock_timestamp()
      where submission_id = new.id and before_acceptance and closed_at is null;
    delete from public.messages
      where submission_id = new.id and kind in ('proof', 'proof_reminder') and sent_at is null;
  end if;
  return new;
end $$;
create trigger carry_proofs after update of status on public.submissions
  for each row execute function app.carry_proofs();

-- --- What the server prepares ---------------------------------------------------------------

create function app.preparing(p_submission uuid, p_round integer) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from public.submissions s
    join public.automation a on a.journal_id = s.journal_id and a.active and a.prepare
    where s.id = p_submission and s.round = p_round
      and (app.is_ready(s.id) or s.status = 'accepted')
      and not exists (select 1 from public.articles x where x.submission_id = s.id)
      and not exists (select 1 from public.preparations x where x.submission_id = s.id and x.round = s.round))
$$;

create function app.system_to_prepare()
returns table (submission_id uuid, round integer, path text, extension text, has_text boolean, has_file boolean)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  return query
    select s.id, s.round, f.storage_path, f.extension,
      exists (select 1 from public.full_texts t where t.submission_id = s.id and t.round = s.round),
      exists (select 1 from public.files g where g.submission_id = s.id and g.round = s.round and g.kind = 'published')
    from public.submissions s
    join public.files f on f.submission_id = s.id and f.round = s.round and f.kind = 'manuscript'
    join app.uploads u on u.file_id = f.id and u.stored_at is not null
    where app.preparing(s.id, s.round)
    order by s.created_at;
end $$;

-- In whose name the record of a prepared file is kept
create function app.producer(p_submission uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select r.user_id from public.submissions s
  join public.journal_roles r on r.journal_id = s.journal_id
  where s.id = p_submission and not app.user_conflicted(s.id, r.user_id)
  order by (r.user_id = app.chief(s.journal_id)) is true desc, (r.role = 'manager') desc, r.user_id
  limit 1
$$;

create function app.system_prepared_file(
  p_submission uuid, p_round integer, p_file uuid, p_bytes integer, p_sha256 text) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  place text := p_submission::text || '/' || p_file::text;
begin
  perform app.system_only();
  s := app.lock_submission(p_submission);
  if not app.preparing(s.id, p_round) or app.producer(s.id) is null
     or exists (select 1 from public.files f where f.submission_id = s.id and f.round = s.round
       and f.kind = 'published') then
    return false;
  end if;
  insert into public.files (id, submission_id, kind, storage_path, extension, round)
    values (p_file, s.id, 'published', place, 'pdf', s.round);
  insert into app.uploads (file_id, registered_by, bytes, sha256, stored_at)
    values (p_file, app.producer(s.id), p_bytes, p_sha256, clock_timestamp())
    on conflict (file_id) do update set bytes = excluded.bytes, sha256 = excluded.sha256,
      stored_at = excluded.stored_at;
  insert into storage.objects (bucket_id, name) values ('papers', place) on conflict do nothing;
  perform app.log(s.journal_id, s.id, 'automatic: a file for readers was made from the manuscript');
  return true;
end $$;

-- p_figures: [{name, id, bytes, sha256}], the pictures already kept by the server
create function app.system_prepared_text(
  p_submission uuid, p_round integer, p_full_text jsonb, p_figures jsonb) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  one jsonb;
  place text;
begin
  perform app.system_only();
  s := app.lock_submission(p_submission);
  if not app.preparing(s.id, p_round) or app.producer(s.id) is null
     or app.full_text_problem(p_full_text) is not null
     or exists (select 1 from public.full_texts t where t.submission_id = s.id and t.round = s.round) then
    return false;
  end if;
  delete from public.full_texts where submission_id = s.id;
  insert into public.full_texts (submission_id, round, body) values (s.id, s.round, p_full_text);
  for one in select x.value from jsonb_array_elements(p_figures) x loop
    place := s.id::text || '/' || (one ->> 'id');
    insert into public.full_text_figures (submission_id, name, storage_path, stored)
      values (s.id, one ->> 'name', place, true);
    insert into app.figure_uploads (storage_path, registered_by, bytes, sha256, stored_at)
      values (place, app.producer(s.id), (one ->> 'bytes')::integer, one ->> 'sha256', clock_timestamp());
    insert into storage.objects (bucket_id, name) values ('papers', place) on conflict do nothing;
  end loop;
  perform app.log(s.journal_id, s.id, 'automatic: the full text was read from the manuscript');
  return true;
end $$;

-- Two days to answer. Returns why no proof could be sent, or null.
create function app.system_prepared_proof(p_submission uuid, p_round integer) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.articles;
  who uuid;
  made uuid;
  n integer;
begin
  perform app.system_only();
  s := app.lock_submission(p_submission);
  if not app.preparing(s.id, p_round) then return 'The manuscript has moved on.'; end if;
  if exists (select 1 from public.proofs x where x.submission_id = s.id and x.round = s.round
      and x.closed_at is null) then return null; end if;
  a := app.preview_article(s.id, (select x.licence from public.automation x where x.journal_id = s.journal_id));
  if a.full_text is null and a.file_extension is distinct from 'pdf' then
    return 'No proof was sent: there is neither a full text nor a PDF for the authors to check.';
  end if;
  if (select x.licence from public.automation x where x.journal_id = s.journal_id) is null then
    return 'No proof was sent: the journal has not set its licence.';
  end if;
  who := app.proof_answerer(s.id);
  if who is null then return 'No proof was sent: no author has an account that could answer.'; end if;
  select coalesce(max(x.number), 0) + 1 into n from public.proofs x where x.submission_id = s.id;
  insert into public.proofs (submission_id, number, round, content, fingerprint, file_path,
      file_extension, figures, note, due_date, due_at, before_acceptance, answerer, paper_version)
    values (s.id, n, s.round, app.proof_content(a), app.proof_fingerprint(a), a.file_path,
      a.file_extension, a.figure_places, 'Prepared automatically. Please answer within 48 hours.',
      (clock_timestamp() + interval '48 hours')::date, clock_timestamp() + interval '48 hours',
      s.status <> 'accepted', who, s.version)
    returning id into made;
  perform app.queue_proof(made, 'proof');
  perform app.log(s.journal_id, s.id, 'automatic: proof ' || n || ' sent to the authors, to be answered within 48 hours');
  return null;
end $$;

create function app.system_prepared(p_submission uuid, p_round integer, p_notes jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  insert into public.preparations (submission_id, round, notes) values (p_submission, p_round, p_notes)
    on conflict do nothing;
end $$;

-- One reminder, a day before the answer is due
create function app.system_proof_reminders() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  p public.proofs;
  n integer := 0;
begin
  perform app.system_only();
  for p in select x.* from public.proofs x
      where x.due_at is not null and x.answer is null and x.closed_at is null and x.reminded_at is null
        and x.due_at - interval '24 hours' <= clock_timestamp() loop
    update public.proofs set reminded_at = clock_timestamp(), reminders = reminders + 1 where id = p.id;
    perform app.queue_proof(p.id, 'proof_reminder');
    n := n + 1;
  end loop;
  return n;
end $$;

-- --- The one screen and the one button -------------------------------------------------------

-- What publication would say, and what is still missing. Nothing is made up:
-- what the journal has not recorded is left empty and named.
create function public.ready_details(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.automation;
  j public.journals;
  d public.doi_settings;
  volume_ text;
  issue_ text := extract(month from current_date)::integer::text;
  number_ text;
  doi_ text;
  missing text[] := '{}';
  has_file boolean;
  has_text boolean;
begin
  if app.can_edit(p_submission) is not true then perform app.deny(); end if;
  select * into s from public.submissions x where x.id = p_submission;
  select * into a from public.automation x where x.journal_id = s.journal_id;
  select * into j from public.journals x where x.id = s.journal_id;
  select * into d from public.doi_settings x where x.journal_id = s.journal_id;
  volume_ := case when a.first_year <= extract(year from current_date)::integer
    then (extract(year from current_date)::integer - a.first_year + 1)::text
    else (select x.volume from public.articles x where x.journal_id = s.journal_id and x.volume is not null
      and extract(year from x.published_at) = extract(year from current_date) and not x.imported
      order by x.published_at desc limit 1) end;
  number_ := 'e' || (1 + coalesce((select max(substr(x.elocation_id, 2)::integer) from public.articles x
    where x.journal_id = s.journal_id and x.volume is not distinct from volume_
      and x.elocation_id ~ '^e[0-9]{1,6}$'), 0));
  if d.prefix is not null and not coalesce(d.on_publication, false) then
    begin
      doi_ := app.new_doi(s.journal_id, jsonb_build_object('volume', volume_, 'issue', issue_, 'page', number_,
        'year', to_char(current_date, 'YYYY'), 'id', app.short_id(s.id)));
    exception when raise_exception then doi_ := null;
    end;
  end if;
  has_file := exists (select 1 from public.files f join app.uploads u on u.file_id = f.id
    where f.submission_id = s.id and f.round = s.round and f.kind = 'published' and u.stored_at is not null);
  has_text := exists (select 1 from public.full_texts t where t.submission_id = s.id and t.round = s.round);
  if not has_file then missing := missing || 'the file readers will download'::text; end if;
  if not has_text then missing := missing || 'the full text'::text; end if;
  if a.licence is null then missing := missing || 'the journal’s licence'::text; end if;
  if volume_ is null then missing := missing || 'the volume (set the year of the first volume)'::text; end if;
  if nullif(trim(to_jsonb(j) ->> 'issn'), '') is null then missing := missing || 'an ISSN'::text; end if;
  if nullif(trim(j.about ->> 'publisher'), '') is null then missing := missing || 'the publisher'::text; end if;
  if d.prefix is null then missing := missing || 'a DOI prefix'::text; end if;
  return jsonb_build_object(
    'ready', app.is_ready(s.id), 'status', s.status, 'version', s.version,
    'volume', volume_, 'issue', issue_, 'elocation_id', number_, 'licence', a.licence,
    'doi', doi_, 'doi_on_publication', coalesce(d.on_publication, false) and d.prefix is not null,
    'has_file', has_file, 'has_text', has_text, 'missing', to_jsonb(missing),
    'notes', coalesce((select x.notes from public.preparations x
      where x.submission_id = s.id and x.round = s.round), '[]'));
end $$;

-- Accepts, if that has not been done, and publishes: one act of one editor
create function public.publish_ready(p_submission uuid, p_expected_version integer, p_details jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  v integer := p_expected_version;
begin
  if (app.can_edit(s.id) and (s.status = 'accepted' or app.is_ready(s.id))) is not true
  then perform app.deny(); end if;
  if s.status <> 'accepted' then
    perform public.record_decision(s.id, v, 'accept', 'Your manuscript is accepted for publication.',
      array(select r.assignment_id from public.reviews r
        join public.review_assignments x on x.id = r.assignment_id
        where x.submission_id = s.id and x.round = s.round),
      array(select x.id from public.review_assignments x
        where x.submission_id = s.id and x.status in ('invited', 'accepted')));
    v := v + 1;
  end if;
  perform public.publish(s.id, v, p_details);
end $$;

revoke execute on function app.proof_content_all(public.articles), app.is_ready(uuid), app.carry_proofs(),
  app.preparing(uuid, integer), app.producer(uuid), public.ready_details(uuid),
  public.publish_ready(uuid, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.ready_details(uuid), public.publish_ready(uuid, integer, jsonb) to authenticated;
revoke all on function app.system_to_prepare(), app.system_prepared_file(uuid, integer, uuid, integer, text),
  app.system_prepared_text(uuid, integer, jsonb, jsonb), app.system_prepared_proof(uuid, integer),
  app.system_prepared(uuid, integer, jsonb), app.system_proof_reminders()
  from public, anon, authenticated, service_role;

-- A proof sent before the acceptance can be current too, or its authors could
-- not approve it
create or replace function public.proof_status(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  p public.proofs;
  same boolean := false;
begin
  if (app.is_author(p_submission) or app.can_edit(p_submission)) is not true then
    perform app.deny();
  end if;
  s := app.lock_submission(p_submission);
  select * into p from public.proofs x where x.submission_id = s.id order by x.number desc limit 1;
  if p.id is not null and p.closed_at is null and p.round = s.round
     and (s.status = 'accepted' or app.is_ready(s.id)) and not app.is_published(s.id) then
    begin
      same := app.proof_fingerprint(app.preview_article(s.id, p.content ->> 'licence'))
        = p.fingerprint;
    -- Such as a picture of a newer full text that has not arrived
    exception when raise_exception then
      same := false;
    end;
  end if;
  return jsonb_build_object('number', p.number, 'current', same is true,
    'approved', same is true and p.answer is not distinct from 'approved');
end $$;
