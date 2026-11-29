-- The production stage. After acceptance the editor sends the authors a proof of
-- the article; the author who answers for them approves it or lists corrections.
-- Publishing without an approval of the article as it stands takes a typed
-- reason. And competing interests, until now asked only by the screens, are
-- asked by the database for every version that is sent.

create table public.proofs (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  number integer not null check (number > 0),
  round integer not null,
  -- The article as publication would have recorded it when the proof was sent,
  -- without what is settled only at publication
  content jsonb not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  -- Where the file and the pictures of that content were
  file_path text,
  file_extension text,
  figures jsonb not null default '{}',
  note text not null default '' check (app.typed(to_jsonb(note), 5000)),
  due_date date not null,
  -- The one author account that may answer
  answerer uuid not null references auth.users (id),
  sent_at timestamptz not null default clock_timestamp(),
  answer text check (answer in ('approved', 'corrections')),
  corrections text check (app.typed(to_jsonb(corrections), 20000)),
  answered_at timestamptz,
  -- Set when it can no longer be answered or counted: the decision was taken
  -- back, or the article has been published
  closed_at timestamptz,
  -- The paper's version after it was sent or answered, so that lists can tell a
  -- paper changed since then without building the article again
  paper_version integer not null,
  reminders integer not null default 0,
  reminded_at timestamptz,
  unique (submission_id, number),
  check ((answer is null) = (answered_at is null)),
  check ((answer is not distinct from 'corrections') = (corrections is not null))
);
revoke all on public.proofs from public, anon, authenticated;
alter table public.proofs enable row level security;
grant select on public.proofs to authenticated;
-- The authors of the manuscript, and its editors. Reviewers never.
create policy read_proofs on public.proofs for select to authenticated
  using (app.is_author(submission_id) or app.can_edit(submission_id));

-- The pictures a proof shows may be opened by the authors it was sent to
create function app.in_proof(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.proofs p
    where app.is_author(p.submission_id)
      and p_path in (select x.value from jsonb_each_text(p.figures) x))
$$;
create policy read_proof_figures on public.full_text_figures for select to authenticated
  using (app.is_author(submission_id) and app.in_proof(storage_path));

-- What publication would record now. It is found by recording the article and
-- taking it straight back, so that a proof and the published article are made by
-- the same steps, including those that later rules add to publication. The
-- caller holds the lock on the submission.
create function app.preview_article(p_submission uuid, p_licence text default null)
returns public.articles
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  f public.files;
  made public.articles;
begin
  select * into s from public.submissions where id = p_submission;
  select x.* into f from public.files x join app.uploads u on u.file_id = x.id
    where x.submission_id = s.id and x.kind = 'published' and x.round = s.round
      and u.stored_at is not null;
  begin
    -- As app.publish_record does it
    insert into public.articles (submission_id, journal_id, title, abstract, authors,
        licence, file_path, file_extension, author_details, received_on, accepted_on,
        competing_interests, funding)
      select s.id, s.journal_id, s.title, s.abstract,
             array_agg(a.full_name order by a.position),
             coalesce(nullif(trim(p_licence), ''), 'CC BY 4.0'),
             f.storage_path, f.extension,
             jsonb_agg(jsonb_build_object('name', a.full_name, 'affiliation', a.affiliation,
                                          'orcid', a.orcid) order by a.position),
             s.submitted_at::date,
             (select max(x.decided_at)::date from public.decisions x
                where x.submission_id = s.id and x.decision = 'accept' and x.withdrawn_at is null),
             coalesce((select t.competing_interests from public.statements t where t.submission_id = s.id), ''),
             coalesce((select t.funding from public.statements t where t.submission_id = s.id), '')
      from public.submission_authors a where a.submission_id = s.id
      returning * into made;
    -- Undoes the insert and everything its triggers did; "made" keeps the row
    raise exception using errcode = 'PJ001';
  exception when sqlstate 'PJ001' then
    null;
  end;
  return made;
end $$;

-- The part of an article's record that a proof shows and an approval covers. Left
-- out: what is settled only at publication (date, DOI, volume, issue, pages).
-- The places of the file and pictures give way to fingerprints of their contents.
create function app.proof_content(a public.articles) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select (to_jsonb(a) - array['published_at', 'doi', 'volume', 'issue', 'first_page',
      'last_page', 'file_path', 'file_extension', 'figure_places', 'old_addresses', 'imported'])
    || jsonb_build_object(
      'file', case when a.file_path is not null then jsonb_build_object(
        'extension', a.file_extension,
        'sha256', (select u.sha256 from public.files f join app.uploads u on u.file_id = f.id
                   where f.storage_path = a.file_path)) end,
      'figures', coalesce((select jsonb_object_agg(p.key, u.sha256)
        from jsonb_each_text(a.figure_places) p
        join app.figure_uploads u on u.storage_path = p.value), '{}'))
$$;

create function app.proof_fingerprint(a public.articles) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select encode(sha256(convert_to(app.proof_content(a)::text, 'UTF8')), 'hex')
$$;

-- Who answers for the authors: the corresponding author where an account is linked
-- to that name; otherwise the first author with an account, which is the one who
-- submitted. An address alone never gives anyone this.
create function app.proof_answerer(p_submission uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select a.user_id from public.submission_authors a
  join public.submissions s on s.id = a.submission_id
  left join public.declarations d on d.submission_id = s.id and d.round = s.round
  where a.submission_id = p_submission and a.user_id is not null
  order by (a.email = d.body ->> 'corresponding') is true desc, a.position
  limit 1
$$;

alter table public.messages
  drop constraint messages_kind_check,
  add constraint messages_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion',
     'proof', 'proof_reminder', 'proof_answer')),
  drop constraint messages_staff_check,
  add constraint messages_staff_check
    check (kind not in ('revision', 'withdrawal', 'proof_answer') or to_staff),
  add column proof_id uuid references public.proofs (id);

alter table public.message_templates
  drop constraint message_templates_kind_check,
  add constraint message_templates_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion',
     'proof', 'proof_reminder', 'proof_answer'));

-- To the author who answers, and to the corresponding author where that is
-- somebody else, each at the address listed on the manuscript. As elsewhere, an
-- address no account has confirmed is not told the title.
create function app.queue_proof(p_proof uuid, p_kind text) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, kind, subject, body, proof_id)
  select s.id, w.address, p_kind,
    case p_kind when 'proof' then 'Proof to check for ' || j.name
                else 'Reminder: proof to check for ' || j.name end,
    case p_kind
      when 'proof' then 'Proof number ' || p.number || ' of '
        || coalesce('"' || app.title_for(s.title, w.address) || '"',
                    'a manuscript that lists you as an author')
        || ' is ready. An answer is due on ' || to_char(p.due_date, 'FMDD Mon YYYY') || '. '
      else 'Proof number ' || p.number || ' of '
        || coalesce('"' || app.title_for(s.title, w.address) || '"',
                    'a manuscript that lists you as an author')
        || ' was due on ' || to_char(p.due_date, 'FMDD Mon YYYY') || ' and has no answer. ' end
    || case when w.answers then 'Please sign in to approve it or to list corrections.'
         else 'The author who submitted the manuscript answers for the authors; please send that person any corrections.' end
    || case when p_kind = 'proof' and p.note <> '' then chr(10) || chr(10) || p.note else '' end,
    p.id
  from public.proofs p
  join public.submissions s on s.id = p.submission_id
  join public.journals j on j.id = s.journal_id
  cross join lateral (
    select distinct on (x.address) x.address, x.answers from (
      select a.email as address, true as answers from public.submission_authors a
        where a.submission_id = p.submission_id and a.user_id = p.answerer
      union all
      select a.email, false from public.submission_authors a
        join public.declarations d on d.submission_id = a.submission_id and d.round = p.round
        where a.submission_id = p.submission_id and a.email = d.body ->> 'corresponding'
          and a.user_id is distinct from p.answerer) x
    where x.address is not null
    order by x.address, x.answers desc) w
  where p.id = p_proof
$$;

-- Where automatic e-mail is on: a reminder once an answer is late, then one a
-- week, at most four, while the paper has not changed since the proof was sent.
create function app.queue_proof_reminders() returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare due record;
begin
  for due in
    update public.proofs p set reminders = p.reminders + 1, reminded_at = clock_timestamp()
    from public.submissions s
    join public.journals j on j.id = s.journal_id
    where s.id = p.submission_id and j.mail_since is not null
      and p.answer is null and p.closed_at is null and p.due_date < current_date
      and s.status = 'accepted' and s.version = p.paper_version
      and p.number = (select max(x.number) from public.proofs x where x.submission_id = s.id)
      and p.reminders < 4
      and (p.reminded_at is null or p.reminded_at < now() - interval '7 days')
    returning p.id
  loop
    perform app.queue_proof(due.id, 'proof_reminder');
  end loop;
end $$;

-- The mail function asks for all reminders by one name, which stays
alter function app.queue_due_reminders() rename to queue_review_reminders;
create function app.queue_due_reminders() returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select app.queue_review_reminders();
  select app.queue_proof_reminders();
$$;

-- Sends a new proof of an accepted paper: the full text made from the accepted
-- version, or else the PDF to be published. Earlier proofs stay on record.
create function public.send_proof(
  p_submission uuid, p_expected_version integer, p_due date, p_note text default '',
  p_licence text default null) returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  words text := trim(coalesce(p_note, ''));
  who uuid;
  made uuid;
  n integer;
  v integer;
begin
  if (app.can_edit(s.id) and s.status = 'accepted') is not true or app.is_published(s.id)
  then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  if p_due is null or p_due < current_date then
    raise exception 'the due date must be today or later';
  end if;
  if not app.typed(to_jsonb(words), 5000) then
    raise exception 'the note is longer than 5,000 characters or holds characters that cannot be used';
  end if;
  if length(trim(coalesce(p_licence, ''))) > 60 then
    raise exception 'the licence is longer than 60 characters';
  end if;
  if exists (select 1 from public.files f join app.uploads u on u.file_id = f.id
             where f.submission_id = s.id and f.kind = 'published' and f.round = s.round
               and u.stored_at is null) then
    raise exception 'the published file has not arrived; upload it again before sending a proof';
  end if;
  a := app.preview_article(s.id, p_licence);
  if a.full_text is null and a.file_extension is distinct from 'pdf' then
    raise exception 'save the full text, or upload the PDF the authors are to check, before sending a proof';
  end if;
  who := app.proof_answerer(s.id);
  if who is null then
    raise exception 'no author of this manuscript has an account that could answer';
  end if;
  select coalesce(max(x.number), 0) + 1 into n from public.proofs x where x.submission_id = s.id;
  -- A request that is no longer wanted is not sent
  delete from public.messages
    where submission_id = s.id and kind in ('proof', 'proof_reminder') and sent_at is null;
  -- What a colleague is about to act on has changed
  update public.submissions set version = version + 1 where id = s.id returning version into v;
  insert into public.proofs (submission_id, number, round, content, fingerprint, file_path,
      file_extension, figures, note, due_date, answerer, paper_version)
    values (s.id, n, s.round, app.proof_content(a), app.proof_fingerprint(a), a.file_path,
      a.file_extension, a.figure_places, words, p_due, who, v)
    returning id into made;
  perform app.queue_proof(made, 'proof');
  perform app.log(s.journal_id, s.id, 'proof ' || n || ' sent to the authors, answer due '
    || to_char(p_due, 'FMDD Mon YYYY'));
  return n;
end $$;

-- The answering author approves the newest proof, or lists corrections. One
-- answer for each proof. An approval is refused if the article is no longer what
-- the proof showed.
create function public.answer_proof(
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
  if p.closed_at is not null or s.status <> 'accepted' or app.is_published(s.id) then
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

-- For a late answer where e-mail is sent by hand, or sooner than the weekly one
create function public.remind_proof(p_submission uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  p public.proofs;
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  select * into p from public.proofs x where x.submission_id = s.id order by x.number desc limit 1;
  if (s.status = 'accepted' and not app.is_published(s.id) and p.answer is null
      and p.closed_at is null and p.due_date < current_date
      and (p.reminded_at is null or p.reminded_at < now() - interval '7 days')) is not true then
    raise exception 'no late proof needs a new reminder';
  end if;
  update public.proofs set reminders = reminders + 1, reminded_at = clock_timestamp()
    where id = p.id;
  perform app.queue_proof(p.id, 'proof_reminder');
  perform app.log(s.journal_id, s.id, 'reminder prepared for proof ' || p.number);
end $$;

-- Where the newest proof stands, for the authors and the paper's editors:
-- {number, current, approved}. "current" says that the article is still what the
-- proof showed. It is worked out by building the article again.
create function public.proof_status(p_submission uuid) returns jsonb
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
  if p.id is not null and p.closed_at is null and p.round = s.round and s.status = 'accepted'
     and not app.is_published(s.id) then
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

-- The article as it would be published now, for the editor's print layout
create function public.article_preview(p_submission uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.can_edit(s.id) and s.status = 'accepted') is not true or app.is_published(s.id)
  then perform app.deny(); end if;
  return to_jsonb(app.preview_article(s.id));
end $$;

-- Publication, with the approval looked at. The publication already there does
-- the work and refuses what it refused before; then, unless the newest proof was
-- approved and showed the article exactly as recorded, a reason is needed
-- (p_details "proof_reason"). Without one, nothing is published.
alter function public.publish(uuid, integer, jsonb) set schema app;
alter function app.publish(uuid, integer, jsonb) rename to publish_record;

create function public.publish(
  p_submission uuid, p_expected_version integer, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  p public.proofs;
  reason text;
begin
  if (app.can_edit(s.id) and s.status = 'accepted') is not true then perform app.deny(); end if;
  perform app.publish_record(p_submission, p_expected_version, p_details);
  select * into a from public.articles x where x.submission_id = s.id;
  select * into p from public.proofs x where x.submission_id = s.id order by x.number desc limit 1;
  if p.answer is not distinct from 'approved' and p.closed_at is null and p.round = s.round
     and p.fingerprint = app.proof_fingerprint(a) then
    perform app.log(s.journal_id, s.id,
      'published with the authors’ approval of proof ' || p.number);
  else
    reason := app.clean(p_details ->> 'proof_reason', 1000);
    if app.blank(reason) then
      raise exception 'the authors have not approved a proof of the article as it now stands; give the reason for publishing without that approval';
    end if;
    perform app.log(s.journal_id, s.id,
      'published without the authors’ approval of a proof of the article as published. Reason given: '
      || reason);
  end if;
  update public.proofs set closed_at = clock_timestamp()
    where submission_id = s.id and closed_at is null;
  delete from public.messages
    where submission_id = s.id and kind in ('proof', 'proof_reminder') and sent_at is null;
end $$;

-- A decision taken back ends every proof that rested on it
create function app.close_proofs() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'accepted' and new.status <> 'accepted' then
    update public.proofs set closed_at = clock_timestamp()
      where submission_id = new.id and closed_at is null;
    delete from public.messages
      where submission_id = new.id and kind in ('proof', 'proof_reminder') and sent_at is null;
  end if;
  return new;
end $$;
create trigger close_proofs after update of status on public.submissions
  for each row execute function app.close_proofs();

-- Competing interests. A revision that says nothing new about them keeps what
-- was said for the version before, as the other statements do.
create function app.keep_interests() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.blank(new.competing_interests) and not app.blank(old.competing_interests)
     and exists (select 1 from public.submissions s
                 where s.id = new.submission_id and s.status = 'revisions_requested') then
    new.competing_interests := old.competing_interests;
  end if;
  return new;
end $$;
create trigger keep_interests before update on public.statements
  for each row execute function app.keep_interests();

-- Asked when a draft is sent and with every revision. Imported and already
-- accepted work is not asked, and nothing recorded earlier is changed.
create function app.require_interests() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (old.status = 'draft' and new.status = 'submitted') or new.round > old.round then
    if not exists (select 1 from public.statements t
                   where t.submission_id = new.id and not app.blank(t.competing_interests)) then
      raise exception 'state the competing interests of the authors, or write "None"';
    end if;
  end if;
  return new;
end $$;
-- After the checks on statements and names: triggers run in the order of their names
create trigger x_require_interests before update of status, round on public.submissions
  for each row execute function app.require_interests();

-- Copyright. The journal's one setting is copied into each article at
-- publication; the article's record is what its page, PDF, EPUB and XML say. An
-- article that records no holder, such as one imported or published before the
-- setting was filled in, can be given its own, once. What is recorded is never
-- changed here.
create function public.record_copyright(p_submission uuid, p_holder text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  a public.articles;
  holder text := app.clean(p_holder, 300);
begin
  select * into a from public.articles x where x.submission_id = s.id;
  if (a.submission_id is not null and app.has_role(s.journal_id, array['manager'])
      and app.can_edit(s.id)) is not true then perform app.deny(); end if;
  if a.copyright_holder is not null then
    raise exception 'this article already records who holds copyright; that is not changed';
  end if;
  if app.blank(holder) then raise exception 'name who holds copyright in this article'; end if;
  holder := left(replace(holder, '{authors}', array_to_string(a.authors, ', ')), 2000);
  update public.articles set copyright_holder = holder where submission_id = s.id;
  perform app.log(s.journal_id, s.id, 'copyright holder recorded for the published article: ' || holder);
end $$;

revoke all on function app.publish_record(uuid, integer, jsonb) from public, anon, authenticated;
revoke execute on function
  app.in_proof(text), app.preview_article(uuid, text), app.proof_content(public.articles),
  app.proof_fingerprint(public.articles), app.proof_answerer(uuid), app.queue_proof(uuid, text),
  app.queue_proof_reminders(), app.queue_due_reminders(), app.close_proofs(), app.keep_interests(),
  app.require_interests(),
  public.send_proof(uuid, integer, date, text, text), public.answer_proof(uuid, boolean, text),
  public.remind_proof(uuid), public.proof_status(uuid), public.article_preview(uuid),
  public.publish(uuid, integer, jsonb), public.record_copyright(uuid, text)
  from public, anon, authenticated;
grant execute on function
  app.in_proof(text),
  public.send_proof(uuid, integer, date, text, text), public.answer_proof(uuid, boolean, text),
  public.remind_proof(uuid), public.proof_status(uuid), public.article_preview(uuid),
  public.publish(uuid, integer, jsonb), public.record_copyright(uuid, text)
to authenticated;
