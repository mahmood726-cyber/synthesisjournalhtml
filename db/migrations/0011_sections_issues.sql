-- Sections (kinds of article), keywords, and words about each issue.

create table public.sections (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  name text not null check (length(name) <= 100 and name ~ '[^[:space:]]'
    and name !~ '[[:cntrl:]‪-‮⁦-⁩]'),
  policy text not null default '' check (length(policy) <= 5000),
  position integer not null default 0,
  -- A closed section takes no new submissions but keeps its articles
  open boolean not null default true,
  unique (journal_id, name)
);
revoke all on public.sections from public, anon, authenticated;
alter table public.sections enable row level security;
grant select on public.sections to anon, authenticated;
create policy read_sections on public.sections for select to anon, authenticated using (true);

alter table public.submissions
  add column section_id uuid references public.sections (id),
  add column keywords text[] not null default '{}';
alter table public.articles
  add column section text,
  add column keywords text[] not null default '{}';

-- An issue exists because articles carry its numbers; this only describes it.
create table public.issues (
  journal_id uuid not null references public.journals (id),
  volume text not null default '' check (length(volume) <= 20),
  number text not null default '' check (length(number) <= 20),
  title text not null default '' check (length(title) <= 200),
  description text not null default '' check (length(description) <= 5000),
  primary key (journal_id, volume, number)
);
revoke all on public.issues from public, anon, authenticated;
alter table public.issues enable row level security;
grant select on public.issues to anon, authenticated;
create policy read_issues on public.issues for select to anon, authenticated using (true);

create function public.save_section(
  p_journal uuid, p_section uuid, p_name text, p_policy text, p_position integer, p_open boolean)
returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare made uuid;
begin
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if p_section is null then
    insert into public.sections (journal_id, name, policy, position, open)
      values (p_journal, trim(p_name), coalesce(p_policy, ''), coalesce(p_position, 0), coalesce(p_open, true))
      returning id into made;
  else
    update public.sections set name = trim(p_name), policy = coalesce(p_policy, ''),
        position = coalesce(p_position, 0), open = coalesce(p_open, true)
      where id = p_section and journal_id = p_journal returning id into made;
    if made is null then perform app.deny(); end if;
  end if;
  perform app.log(p_journal, null, 'section saved');
  return made;
end $$;

create function public.delete_section(p_section uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare owner uuid;
begin
  select journal_id into owner from public.sections where id = p_section for update;
  if app.has_role(owner, array['manager']) is not true then perform app.deny(); end if;
  if exists (select 1 from public.submissions s where s.section_id = p_section) then
    raise exception 'this section has manuscripts; close it instead';
  end if;
  delete from public.sections where id = p_section;
  perform app.log(owner, null, 'section removed');
end $$;

create function public.save_issue(
  p_journal uuid, p_volume text, p_number text, p_title text, p_description text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v text := coalesce(trim(p_volume), '');
  n text := coalesce(trim(p_number), '');
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  if v = '' and n = '' then raise exception 'give the volume or the issue number'; end if;
  if coalesce(trim(p_title), '') = '' and coalesce(trim(p_description), '') = '' then
    delete from public.issues where journal_id = p_journal and volume = v and number = n;
  else
    insert into public.issues values
      (p_journal, v, n, coalesce(trim(p_title), ''), coalesce(p_description, ''))
      on conflict (journal_id, volume, number)
      do update set title = excluded.title, description = excluded.description;
  end if;
  perform app.log(p_journal, null, 'issue description saved');
end $$;

-- Up to ten distinct keywords, trimmed, without control characters.
create function app.keywords(p_words text[]) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce((
    select array_agg(word order by first) from (
      select app.clean(w, 80) as word, min(n) as first
      from unnest(p_words) with ordinality as x(w, n)
      group by 1) kept
    where word is not null), '{}')
$$;

-- Authors classify their paper while they may change it; its editors until it
-- is published.
create function public.classify(p_submission uuid, p_section uuid, p_keywords text[]) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  as_author boolean := app.is_author(s.id) and s.status in ('draft', 'revisions_requested')
    and app.verified(auth.uid());
  words text[] := app.keywords(p_keywords);
begin
  if (as_author or (app.can_edit(s.id) and s.status in ('submitted', 'under_review', 'accepted')
      and not app.is_published(s.id))) is not true then
    perform app.deny();
  end if;
  if cardinality(words) > 10 then raise exception 'give at most ten keywords'; end if;
  if p_section is not null and not exists (
      select 1 from public.sections x where x.id = p_section and x.journal_id = s.journal_id
        and (x.open or x.id = s.section_id or app.can_edit(s.id))) then
    raise exception 'that section takes no submissions';
  end if;
  update public.submissions set section_id = p_section, keywords = words where id = s.id;
  perform app.log(s.journal_id, s.id, 'section or keywords changed');
end $$;

-- Where a journal has open sections, a submission says which it is for.
create function app.require_section() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.status = 'draft' and new.status = 'submitted' and new.section_id is null
     and exists (select 1 from public.sections x where x.journal_id = new.journal_id and x.open)
  then raise exception 'choose a section for the manuscript'; end if;
  return new;
end $$;
create trigger require_section before update of status on public.submissions
  for each row execute function app.require_section();

-- Publication copies the section's name and the keywords to the public record.
create function app.classify_article() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  select x.name, s.keywords into new.section, new.keywords
    from public.submissions s
    left join public.sections x on x.id = s.section_id
    where s.id = new.submission_id;
  return new;
end $$;
create trigger classify_article before insert on public.articles
  for each row execute function app.classify_article();

revoke execute on function
  public.save_section(uuid, uuid, text, text, integer, boolean), public.delete_section(uuid),
  public.save_issue(uuid, text, text, text, text), app.keywords(text[]),
  public.classify(uuid, uuid, text[]), app.require_section(), app.classify_article()
  from public, anon, authenticated;
grant execute on function
  public.save_section(uuid, uuid, text, text, integer, boolean), public.delete_section(uuid),
  public.save_issue(uuid, text, text, text, text), public.classify(uuid, uuid, text[])
to authenticated;
