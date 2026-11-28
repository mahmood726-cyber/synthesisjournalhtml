-- A number people can read and quote for each manuscript, such as PILOT-2026-0007:
-- the journal's abbreviation, the year it was sent and its place in that year. It
-- is given when a draft is first sent, so drafts use none and show nothing.
-- Reviewers are not given it. Authors and editors can tell from it roughly how
-- many manuscripts the journal has received that year.
-- And the journal's own wording for decision letters.

alter table public.submissions add column manuscript_number text;
create unique index submissions_number on public.submissions (journal_id, manuscript_number);

create table app.manuscript_counters (
  journal_id uuid not null references public.journals (id),
  year integer not null,
  last integer not null,
  primary key (journal_id, year)
);

-- The journal's setting, or else its short name; capitals and figures only
create function app.abbreviation(p_journal uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(
    nullif(left(regexp_replace(upper(coalesce(j.about ->> 'abbreviation', '')), '[^A-Z0-9]', '', 'g'), 12), ''),
    nullif(left(regexp_replace(upper(j.slug), '[^A-Z0-9]', '', 'g'), 12), ''), 'MS')
  from public.journals j where j.id = p_journal
$$;

-- Counted per journal and year; two sent at once take turns on the counter. A
-- number already used, after a change of abbreviation back and forth, is passed.
create function app.next_number(p_journal uuid, p_when timestamptz) returns text
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  y integer := extract(year from p_when at time zone 'UTC');
  n integer;
  made text;
begin
  loop
    insert into app.manuscript_counters as c (journal_id, year, last) values (p_journal, y, 1)
      on conflict (journal_id, year) do update set last = c.last + 1
      returning last into n;
    made := app.abbreviation(p_journal) || '-' || y || '-'
      || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
    exit when not exists (select 1 from public.submissions s
      where s.journal_id = p_journal and s.manuscript_number = made);
  end loop;
  return made;
end $$;

create function app.number_manuscript() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'draft' and new.status = 'submitted' and new.manuscript_number is null then
    new.manuscript_number := app.next_number(new.journal_id, clock_timestamp());
  end if;
  return new;
end $$;
-- Last, once every check on sending has passed
create trigger zz_number_manuscript before update of status on public.submissions
  for each row execute function app.number_manuscript();

-- Manuscripts already sent in are numbered in the order they were sent
do $$
declare paper record;
begin
  for paper in
    select s.id, s.journal_id, coalesce(s.submitted_at, s.created_at) as sent
    from public.submissions s
    where s.status <> 'draft' and not exists (select 1 from app.imports i
      where i.submission_id = s.id and i.done_at is not null)
    order by coalesce(s.submitted_at, s.created_at), s.id
  loop
    update public.submissions set manuscript_number = app.next_number(paper.journal_id, paper.sent)
      where id = paper.id;
  end loop;
end $$;

-- One letter for each decision, in the journal's words
create table public.decision_templates (
  journal_id uuid not null references public.journals (id),
  decision text not null check (decision in ('accept', 'revisions', 'reject')),
  body text not null check (length(body) <= 20000 and body ~ '[^[:space:]]'),
  primary key (journal_id, decision)
);
revoke all on public.decision_templates from public, anon, authenticated;
alter table public.decision_templates enable row level security;
grant select on public.decision_templates to authenticated;
create policy read_decision_templates on public.decision_templates for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

-- Empty words bring back the standard letter. As with e-mail wording, a manager
-- with a conflicting paper open leaves it to another.
create function public.save_decision_template(p_journal uuid, p_decision text, p_body text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change decision letters while you have a conflicting paper open';
  end if;
  if coalesce(trim(p_body), '') = '' then
    delete from public.decision_templates where journal_id = p_journal and decision = p_decision;
  else
    insert into public.decision_templates values (p_journal, p_decision, p_body)
      on conflict (journal_id, decision) do update set body = excluded.body;
  end if;
  perform app.log(p_journal, null, 'decision letter wording changed');
end $$;

revoke all on app.manuscript_counters from public, anon, authenticated;
revoke execute on function
  app.abbreviation(uuid), app.next_number(uuid, timestamptz), app.number_manuscript(),
  public.save_decision_template(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.save_decision_template(uuid, text, text) to authenticated;
