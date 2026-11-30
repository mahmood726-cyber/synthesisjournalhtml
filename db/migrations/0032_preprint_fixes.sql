-- Changes to the preprint stream: an undertaking from reviewers where review is
-- double-anonymous; an appeal is answered by somebody other than the editor who
-- declined, where anybody else can; e-mails about preprints; and no program
-- statements about numbers or citations, since the checks cannot read the PDF
-- that is posted.

-- --- Reviewers of a double-anonymous review --------------------------------------

-- A preprint names the authors. Where review is double-anonymous, whoever accepts
-- a review undertakes not to look for one. The screens show these words and send
-- them back, so that what is recorded is what was read.
create function app.undertaking_wording() returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select 'I will not search for or open any preprint or other public version of this manuscript, '
    || 'and I will tell the editor if I come to know who its authors are.'
$$;

create table public.review_undertakings (
  assignment_id uuid not null references public.review_assignments (id),
  submission_id uuid not null references public.submissions (id),
  wording text not null,
  agreed_by uuid not null references auth.users (id),
  agreed_at timestamptz not null default clock_timestamp(),
  primary key (assignment_id, agreed_at)
);
revoke all on public.review_undertakings from public, anon, authenticated;
alter table public.review_undertakings enable row level security;
grant select on public.review_undertakings to authenticated;
-- The reviewer who gave it, and the paper's editors. Authors never.
create policy read_undertakings on public.review_undertakings for select to authenticated
  using (agreed_by = auth.uid() or app.can_edit(submission_id));

-- Whether a review of this manuscript asks for it: double-anonymous review, in a
-- journal that takes preprints, has any posted or holds a request for one. The
-- answer is the same for every manuscript of the journal, so being asked tells a
-- reviewer nothing about whether this one has a preprint.
create function app.needs_undertaking(p_submission uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.submissions s
    join public.journals j on j.id = s.journal_id
    where s.id = p_submission and app.review_model(s.id) = 'double_anonymous'
      and (j.preprints
        or exists (select 1 from public.preprints p where p.journal_id = j.id)
        or exists (select 1 from public.preprint_requests q
                   join public.submissions o on o.id = q.submission_id
                   where o.journal_id = j.id and q.cancelled_at is null)))
$$;

-- Given for the invitation that stands: one from before a person was asked again
-- does not count
create function app.has_undertaken(p_assignment uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.review_undertakings u
    join public.review_assignments a on a.id = u.assignment_id
    where a.id = p_assignment and u.agreed_by = a.reviewer_id and u.agreed_at >= a.invited_at)
$$;

create function app.record_undertaking(p_assignment uuid, p_words text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare a public.review_assignments;
begin
  if p_words is distinct from app.undertaking_wording() then
    raise exception 'agree to the undertaking about preprints, as it is worded now; reload the page to read it';
  end if;
  select * into a from public.review_assignments x where x.id = p_assignment;
  insert into public.review_undertakings (assignment_id, submission_id, wording, agreed_by)
    values (a.id, a.submission_id, p_words, auth.uid());
  perform app.log((select s.journal_id from public.submissions s where s.id = a.submission_id),
    a.submission_id, 'reviewer agreed not to look for public versions of the manuscript');
end $$;

-- The words this reviewer is still to agree to, or null
create function public.review_undertaking(p_assignment uuid) returns text
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare a public.review_assignments;
begin
  select * into a from public.review_assignments x
    where x.id = p_assignment and x.reviewer_id = auth.uid()
      and x.status in ('invited', 'accepted');
  if (a.id is not null and not app.is_conflicted(a.submission_id)
      and app.verified(auth.uid())) is not true then perform app.deny(); end if;
  if app.needs_undertaking(a.submission_id) and not app.has_undertaken(a.id) then
    return app.undertaking_wording();
  end if;
  return null;
end $$;

-- For a review accepted before it was asked for
create function public.agree_undertaking(p_assignment uuid, p_words text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  if (exists (select 1 from public.review_assignments a
        where a.id = p_assignment and a.reviewer_id = auth.uid() and a.status = 'accepted')
      and not app.is_conflicted(s.id) and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  if app.needs_undertaking(s.id) is not true or app.has_undertaken(p_assignment) then
    raise exception 'there is no undertaking left to give for this review';
  end if;
  perform app.record_undertaking(p_assignment, p_words);
end $$;

-- An invitation is answered as before, with the undertaking where it is asked
-- for. Whoever may not answer is refused before anything is said about it.
alter function public.respond_to_invitation(uuid, boolean) set schema app;
alter function app.respond_to_invitation(uuid, boolean) rename to answer_invitation;

create function public.respond_to_invitation(
  p_assignment uuid, p_accept boolean, p_undertaking text default null) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(app.submission_of(p_assignment));
begin
  perform app.answer_invitation(p_assignment, p_accept);
  if p_accept and app.needs_undertaking(s.id) then
    perform app.record_undertaking(p_assignment, p_undertaking);
  end if;
end $$;

-- No review is taken without it. That reaches whoever accepted before it was
-- asked for: they keep their access, and agree before they send.
create function app.require_undertaking() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.needs_undertaking(app.submission_of(new.assignment_id))
     and not app.has_undertaken(new.assignment_id) then
    raise exception 'agree to the undertaking about preprints before sending your review';
  end if;
  return new;
end $$;
create trigger require_undertaking before insert on public.reviews
  for each row execute function app.require_undertaking();

-- --- No program statements about numbers or citations ----------------------------

create or replace function app.preprint_statements() returns jsonb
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
    "registry_opened": {"group": "integrity", "by": "editor"},
    "data_recorded": {"group": "open", "by": "program", "record": "data_availability"},
    "data_opened": {"group": "open", "by": "editor"},
    "code_opened": {"group": "open", "by": "editor"}
  }'::jsonb
$$;

-- Those already posted are taken off the public record. What the editor chose at
-- the time stays in public.preprint_decisions and the decision record.
update public.preprint_versions v
  set badges = coalesce((
    select jsonb_agg(b.value order by b.n)
    from jsonb_array_elements(v.badges) with ordinality b (value, n)
    where (b.value ->> 'key' in ('numbers', 'citations')) is not true), '[]')
  where exists (select 1 from jsonb_array_elements(v.badges) b
                where b.value ->> 'key' in ('numbers', 'citations'));

-- --- Who answers an appeal --------------------------------------------------------

-- The editors and managers of the journal who may handle this manuscript: able to
-- open it, and neither an author nor otherwise conflicted
create function app.preprint_editors(p_submission uuid) returns setof uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select distinct r.user_id from public.submissions s
  join public.journal_roles r on r.journal_id = s.journal_id and r.role in ('manager', 'editor')
  where s.id = p_submission and app.eligible(s.id, r.user_id)
    and not app.user_conflicted(s.id, r.user_id)
$$;

-- Whether this editor may answer the appeal against this refusal: "yes"; "another"
-- when they declined it and somebody else can answer; "alone" when they declined
-- it and nobody else can
create function app.preprint_appeal_by(p_decision uuid, p_user uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case
    when d.decided_by is distinct from p_user then 'yes'
    when exists (select 1 from app.preprint_editors(d.submission_id) e (who)
                 where e.who is distinct from p_user) then 'another'
    else 'alone' end
  from public.preprint_decisions d where d.id = p_decision
$$;

-- The same for the screens, about the person asking and nobody else
create function public.preprint_appeal_answerer(p_decision uuid) returns text
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.can_edit((select a.submission_id from public.preprint_appeals a
                   where a.decision_id = p_decision)) is not true then
    perform app.deny();
  end if;
  return app.preprint_appeal_by(p_decision, auth.uid());
end $$;

create or replace function public.answer_preprint_appeal(
  p_decision uuid, p_reconsider boolean, p_answer text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(
    (select x.submission_id from public.preprint_appeals x where x.decision_id = p_decision));
  words text := app.trimmed(p_answer);
  may text;
begin
  if app.can_edit(s.id) is not true then perform app.deny(); end if;
  if p_reconsider is null then raise exception 'say whether the refusal stands'; end if;
  if app.blank(words) then raise exception 'answer the authors’ appeal in words'; end if;
  if not app.typed(to_jsonb(words), 5000) then
    raise exception 'the answer is longer than 5,000 characters or holds characters that cannot be used';
  end if;
  if not exists (select 1 from public.preprint_appeals a
                 where a.decision_id = p_decision and a.outcome is null) then
    raise exception 'this appeal has already been answered';
  end if;
  may := app.preprint_appeal_by(p_decision, auth.uid());
  if may = 'another' then
    raise exception 'you declined this version, so another editor must answer the appeal';
  end if;
  update public.preprint_appeals set
      outcome = case when p_reconsider then 'reconsider' else 'upheld' end,
      answer = words, answered_by = auth.uid(), answered_at = clock_timestamp()
    where decision_id = p_decision and outcome is null;
  -- What the program found comes before the editor's words, which cannot imitate it
  perform app.log(s.journal_id, s.id, 'preprint appeal answered: '
    || case when p_reconsider then 'to be decided again' else 'the refusal stands' end
    || case when may = 'alone' then
      '. No other editor was available, so the editor who declined answered it' else '' end
    || '. Answer: ' || words);
end $$;

-- --- E-mails ------------------------------------------------------------------------

alter table public.messages
  drop constraint messages_kind_check,
  add constraint messages_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion',
     'proof', 'proof_reminder', 'proof_answer',
     'preprint_requested', 'preprint_appealed', 'preprint_released', 'preprint_declined',
     'preprint_answered', 'preprint_withdrawn')),
  drop constraint messages_staff_check,
  add constraint messages_staff_check
    check (kind not in ('revision', 'withdrawal', 'proof_answer', 'preprint_requested',
      'preprint_appealed') or to_staff),
  -- The request or the refusal an editor is written to about
  add column preprint_request_id uuid references public.preprint_requests (id),
  add column preprint_decision_id uuid references public.preprint_decisions (id);

alter table public.message_templates
  drop constraint message_templates_kind_check,
  add constraint message_templates_kind_check check (kind in
    ('invitation', 'reminder', 'decision', 'revision', 'withdrawal', 'discussion',
     'proof', 'proof_reminder', 'proof_answer',
     'preprint_requested', 'preprint_appealed', 'preprint_released', 'preprint_declined',
     'preprint_answered', 'preprint_withdrawn'));

-- Which editors are written to: the handling editor where that is one of those who
-- may act, otherwise all of them. For an appeal (p_decision, the refusal), whoever
-- declined is left out unless nobody else can answer.
create function app.preprint_addressees(p_submission uuid, p_decision uuid) returns setof uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with able as (select e.who from app.preprint_editors(p_submission) e (who)),
  others as (select a.who from able a where a.who is distinct from
    (select d.decided_by from public.preprint_decisions d where d.id = p_decision)),
  pool as (
    select o.who from others o
    union all
    select a.who from able a where not exists (select 1 from others)),
  handler as (
    select p.who from pool p
    join public.handling h on h.editor_id = p.who and h.submission_id = p_submission)
  select h.who from handler h
  union all
  select p.who from pool p where not exists (select 1 from handler)
$$;

-- Asked again when a message is sent or listed: a conflict, a lost role, a review
-- request, a changed address or a new handling editor all end it
create function app.preprint_mail_ok(
  p_submission uuid, p_user uuid, p_email text, p_decision uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from auth.users u where u.id = p_user and u.email = p_email)
    and exists (select 1 from app.preprint_addressees(p_submission, p_decision) e (who)
                where e.who = p_user)
$$;

-- The same, for the read rule: it answers only the paper's editors
create function app.sees_preprint_mail(
  p_submission uuid, p_user uuid, p_email text, p_decision uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select app.can_edit(p_submission)
    and app.preprint_mail_ok(p_submission, p_user, p_email, p_decision)
$$;

drop policy read_messages on public.messages;
create policy read_messages on public.messages for select to authenticated
  using (app.can_edit(submission_id)
         and (not to_staff or sent_at is not null
              or case when kind in ('preprint_requested', 'preprint_appealed')
                then app.sees_preprint_mail(submission_id, to_user, to_email, preprint_decision_id)
                else app.sees_staff_mail(submission_id, to_user, to_email) end));

create or replace function public.store_claim_mail(p_limit integer)
returns table (id uuid, to_email text, subject text, body text, journal text, reply_to text)
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select app.queue_due_reminders();

  -- Permission is checked again for everything meant for an editor: a conflict, a
  -- lost role, a review request or a new handling editor all end it
  update public.messages m
    set failed = true, problem = 'this person no longer handles the manuscript'
    where m.sent_at is null and not m.failed and m.to_staff
      and not case when m.kind in ('preprint_requested', 'preprint_appealed')
        then app.preprint_mail_ok(m.submission_id, m.to_user, m.to_email, m.preprint_decision_id)
        else app.staff_mail_ok(m.submission_id, m.to_user, m.to_email) end;

  with due as (
    select m.id from public.messages m
    join public.submissions s on s.id = m.submission_id
    join public.journals j on j.id = s.journal_id
    where m.sent_at is null and not m.failed
      and m.created_at >= j.mail_since
      and m.send_after <= clock_timestamp()
      and (m.tried_at is null or m.tried_at < clock_timestamp() - interval '10 minutes')
    order by m.send_after, m.id
    limit least(greatest(p_limit, 0), 50)
    for update of m skip locked),
  claimed as (
    update public.messages m set tried_at = clock_timestamp(), attempts = m.attempts + 1
    from due where m.id = due.id
    returning m.id, m.submission_id, m.to_email, m.subject, m.body, m.send_after)
  select c.id, c.to_email, c.subject, c.body, j.name, j.contact_email
  from claimed c
  join public.submissions s on s.id = c.submission_id
  join public.journals j on j.id = s.journal_id
  order by c.send_after, c.id
$$;

-- To the editors, about a request or an appeal. Nobody is named in it. An author
-- who asks again and again does not fill an editor's post: one notice an hour
-- about a request for one version.
create function app.queue_preprint_editors(
  p_submission uuid, p_kind text, p_round integer, p_request uuid, p_decision uuid) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, to_user, to_staff, kind, subject, body,
      preprint_request_id, preprint_decision_id)
  select s.id, u.email, u.id, true, p_kind,
    case p_kind when 'preprint_requested' then 'Preprint to decide for ' || j.name
                else 'Preprint appeal to answer for ' || j.name end,
    case p_kind
      when 'preprint_requested' then 'The authors asked for version ' || p_round || ' of "'
        || s.title || '" to be posted as a preprint. Please sign in to release or decline it.'
      else 'The authors appealed the refusal to post version ' || p_round || ' of "' || s.title
        || '" as a preprint. Please sign in to answer the appeal.' end,
    p_request, p_decision
  from app.preprint_addressees(p_submission, p_decision) e (who)
  join auth.users u on u.id = e.who
  join public.submissions s on s.id = p_submission
  join public.journals j on j.id = s.journal_id
  where u.email is not null
    and not (p_kind = 'preprint_requested' and exists (
      select 1 from public.messages m
      join public.preprint_requests q on q.id = m.preprint_request_id
      where m.submission_id = s.id and m.kind = p_kind and m.to_user = u.id and q.round = p_round
        and m.created_at > clock_timestamp() - interval '1 hour'))
$$;

-- To every listed author, as a decision is sent. An address no account has
-- confirmed is not told the title, and nobody asked to review the manuscript is
-- written to, even if since listed as an author.
create function app.queue_preprint_authors(
  p_submission uuid, p_kind text, p_subject text, p_before text, p_after text) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.messages (submission_id, to_email, kind, subject, body)
  select s.id, a.email, p_kind, p_subject || j.name,
    p_before || coalesce('"' || app.title_for(s.title, a.email) || '"',
                         'a manuscript that lists you as an author') || p_after
  from public.submissions s
  join public.journals j on j.id = s.journal_id
  join public.submission_authors a on a.submission_id = s.id
  where s.id = p_submission and a.email is not null
    and not exists (
      select 1 from public.review_assignments r
      join auth.users u on u.id = r.reviewer_id
      where r.submission_id = s.id
        and (r.reviewer_id = a.user_id or lower(trim(u.email)) = a.email)
        and (r.status in ('invited', 'accepted', 'submitted', 'recused')
             or r.accepted_at is not null))
$$;

-- A request is a matter for an editor once the version has been sent: when asked
-- for a version already sent, or when the version it waited for arrives
create function app.mail_preprint_request() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.cancelled_at is not null then
    delete from public.messages where preprint_request_id = new.id and sent_at is null;
    return new;
  end if;
  if new.content is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.content is not distinct from old.content then return new; end if;
  end if;
  -- Nothing is asked of an editor where nothing can be released
  if not exists (select 1 from public.submissions s
        join public.journals j on j.id = s.journal_id
        where s.id = new.submission_id and s.round = new.round and j.preprints
          and s.status not in ('draft', 'withdrawn'))
     or app.is_published(new.submission_id)
     or app.preprint_open(new.submission_id, new.round) is not true
  then return new; end if;
  delete from public.messages
    where submission_id = new.submission_id and kind = 'preprint_requested' and sent_at is null;
  perform app.queue_preprint_editors(
    new.submission_id, 'preprint_requested', new.round, new.id, null);
  return new;
end $$;
create trigger mail_preprint_request after insert or update of content, cancelled_at
  on public.preprint_requests for each row execute function app.mail_preprint_request();

create function app.mail_preprint_decision() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  delete from public.messages m using public.preprint_requests q
    where q.id = m.preprint_request_id and q.submission_id = new.submission_id
      and q.round = new.round and m.sent_at is null;
  if new.decision = 'released' then
    perform app.queue_preprint_authors(new.submission_id, 'preprint_released',
      'Preprint posted by ',
      'Version ' || new.round || ' of ',
      ' has been posted as preprint version ' || new.number || '. It is public and has not been'
      || ' peer reviewed. This does not change how the journal considers the manuscript.');
  else
    perform app.queue_preprint_authors(new.submission_id, 'preprint_declined',
      'Preprint not posted by ',
      'The request to post version ' || new.round || ' of ',
      ' as a preprint was declined. The reason given:' || chr(10) || chr(10) || new.reason
      || chr(10) || chr(10) || 'An author who signs in can appeal once. This does not change how'
      || ' the journal considers the manuscript.');
  end if;
  return new;
end $$;
create trigger mail_preprint_decision after insert on public.preprint_decisions
  for each row execute function app.mail_preprint_decision();

create function app.mail_preprint_appeal() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare version integer;
begin
  select d.round into version from public.preprint_decisions d where d.id = new.decision_id;
  if tg_op = 'INSERT' then
    perform app.queue_preprint_editors(
      new.submission_id, 'preprint_appealed', version, null, new.decision_id);
  elsif old.outcome is null and new.outcome is not null then
    delete from public.messages
      where preprint_decision_id = new.decision_id and sent_at is null;
    perform app.queue_preprint_authors(new.submission_id, 'preprint_answered',
      'Answer to a preprint appeal from ',
      'The appeal about posting version ' || version || ' of ',
      ' as a preprint has been answered: '
      || case new.outcome when 'upheld' then 'the refusal stands.'
              else 'the version will be decided again.' end
      || chr(10) || chr(10) || new.answer);
  end if;
  return new;
end $$;
create trigger mail_preprint_appeal after insert or update of outcome on public.preprint_appeals
  for each row execute function app.mail_preprint_appeal();

create function app.mail_preprint_withdrawal() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.withdrawn_at is null and new.withdrawn_at is not null then
    perform app.queue_preprint_authors(l.submission_id, 'preprint_withdrawn',
        'Preprint withdrawn by ',
        'The preprint of ',
        ' has been withdrawn with a public notice. The reason readers see:' || chr(10) || chr(10)
        || new.withdrawal_reason)
      from public.preprint_links l where l.preprint_id = new.id;
  end if;
  return new;
end $$;
create trigger mail_preprint_withdrawal after update of withdrawn_at on public.preprints
  for each row execute function app.mail_preprint_withdrawal();

-- A request that can no longer be released is not announced: the manuscript was
-- withdrawn, a newer version replaced it, or the article was published
create function app.drop_preprint_mail() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  delete from public.messages m using public.preprint_requests q
    where q.id = m.preprint_request_id and q.submission_id = new.id and m.sent_at is null
      and (new.status = 'withdrawn' or q.round < new.round);
  return new;
end $$;
create trigger drop_preprint_mail after update of status, round on public.submissions
  for each row execute function app.drop_preprint_mail();

create function app.drop_published_preprint_mail() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  delete from public.messages
    where submission_id = new.submission_id and kind = 'preprint_requested' and sent_at is null;
  return new;
end $$;
create trigger drop_published_preprint_mail after insert on public.articles
  for each row execute function app.drop_published_preprint_mail();

revoke all on function app.answer_invitation(uuid, boolean) from public, anon, authenticated;
revoke execute on function
  app.undertaking_wording(), app.needs_undertaking(uuid), app.has_undertaken(uuid),
  app.record_undertaking(uuid, text), app.require_undertaking(),
  public.review_undertaking(uuid), public.agree_undertaking(uuid, text),
  public.respond_to_invitation(uuid, boolean, text),
  app.preprint_editors(uuid), app.preprint_appeal_by(uuid, uuid),
  public.preprint_appeal_answerer(uuid), app.preprint_addressees(uuid, uuid),
  app.preprint_mail_ok(uuid, uuid, text, uuid), app.sees_preprint_mail(uuid, uuid, text, uuid),
  app.queue_preprint_editors(uuid, text, integer, uuid, uuid),
  app.queue_preprint_authors(uuid, text, text, text, text), app.mail_preprint_request(),
  app.mail_preprint_decision(), app.mail_preprint_appeal(), app.mail_preprint_withdrawal(),
  app.drop_preprint_mail(), app.drop_published_preprint_mail()
  from public, anon, authenticated;
grant execute on function
  public.review_undertaking(uuid), public.agree_undertaking(uuid, text),
  public.respond_to_invitation(uuid, boolean, text),
  public.preprint_appeal_answerer(uuid), app.sees_preprint_mail(uuid, uuid, text, uuid)
to authenticated;
