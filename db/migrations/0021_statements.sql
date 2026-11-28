-- What PubMed Central and publishers expect an article to state: ethics approval
-- and consent, data availability, use of AI, trial registration, funders and
-- grant numbers, thanks, who readers write to, and what each author did (CRediT).
-- Authors state it for each version they send. Reviewers never read it: much of it
-- names the authors or their institutions.

-- The fourteen CRediT roles (NISO Z39.104), in the order they are listed
create function app.credit_roles() returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array['conceptualization', 'data-curation', 'formal-analysis', 'funding-acquisition',
    'investigation', 'methodology', 'project-administration', 'resources', 'software',
    'supervision', 'validation', 'visualization', 'writing-original-draft', 'writing-review-editing']
$$;

-- Absent, or words without hidden control or direction-changing characters
create function app.typed(p_value jsonb, p_most integer, p_one_line boolean default false)
returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(p_value is null
    or (jsonb_typeof(p_value) = 'string' and length(p_value #>> '{}') <= p_most
      and (p_value #>> '{}') !~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩￾￿]'
      and (not p_one_line or (p_value #>> '{}') !~ '[[:cntrl:]]')), false)
$$;

create function app.blank(p_value text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(p_value, '') !~ '[^[:space:]​-‏⁠﻿]'
$$;

-- One answer: absent, or {choice, text, ...} with a choice that is offered
create function app.answer_ok(p_value jsonb, p_choices text[], p_more text[] default '{}')
returns boolean
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if p_value is null then return true; end if;
  if jsonb_typeof(p_value) <> 'object' then return false; end if;
  if exists (select 1 from jsonb_object_keys(p_value) k
             where k <> all (array['choice', 'text'] || p_more)) then return false; end if;
  if p_value ? 'choice' and (jsonb_typeof(p_value -> 'choice') <> 'string'
      or (p_value ->> 'choice') <> all (p_choices || array[''])) then return false; end if;
  return app.typed(p_value -> 'text', 5000);
end $$;

-- What is wrong with the shape of a set of statements, or null. Parts may be
-- left out: a draft is saved as far as it has been filled in.
create function app.statements_problem(p jsonb) returns text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  f jsonb;
  one record;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'the statements are not understood'; end if;
  if octet_length(p::text) > 500000 then return 'the statements are too long'; end if;
  if exists (select 1 from jsonb_object_keys(p) k where k <> all (array['ethics', 'data', 'ai',
      'trial', 'funding', 'acknowledgements', 'corresponding', 'publish_email', 'contributions',
      'checklist'])) then
    return 'the statements hold something unknown';
  end if;
  if coalesce(jsonb_typeof(p -> 'publish_email'), 'boolean') <> 'boolean' then
    return 'say yes or no to printing the e-mail address';
  end if;
  if not app.answer_ok(p -> 'ethics', array['approved', 'not_required']) then
    return 'the ethics statement is not understood or too long';
  end if;
  if not app.answer_ok(p -> 'data',
      array['in_article', 'repository', 'on_request', 'not_shared', 'no_data']) then
    return 'the statement about data is not understood or too long';
  end if;
  if not app.answer_ok(p -> 'ai', array['none', 'used']) then
    return 'the statement about AI tools is not understood or too long';
  end if;
  if not app.answer_ok(p -> 'trial', array['not_a_trial', 'registered', 'not_registered'],
      array['registry', 'number'])
     or not app.typed(p #> '{trial,registry}', 200, true)
     or not app.typed(p #> '{trial,number}', 100, true) then
    return 'the trial registration is not understood or too long';
  end if;
  f := p -> 'funding';
  if f is not null then
    if jsonb_typeof(f) <> 'object' then return 'the funding is not understood'; end if;
    if exists (select 1 from jsonb_object_keys(f) k where k not in ('choice', 'funders'))
       or coalesce(f ->> 'choice', '') not in ('', 'none', 'funded')
       or coalesce(jsonb_typeof(f -> 'funders'), 'array') <> 'array' then
      return 'the funding is not understood';
    end if;
    if jsonb_array_length(coalesce(f -> 'funders', '[]')) > 30 then
      return 'list at most 30 funders';
    end if;
    for one in select x.value as v from jsonb_array_elements(coalesce(f -> 'funders', '[]')) x loop
      if jsonb_typeof(one.v) <> 'object' then return 'a funder is not understood'; end if;
      if exists (select 1 from jsonb_object_keys(one.v) k where k not in ('name', 'grants'))
         or not app.typed(one.v -> 'name', 300, true)
         or coalesce(jsonb_typeof(one.v -> 'grants'), 'array') <> 'array' then
        return 'a funder’s name or grant numbers are not understood or too long';
      end if;
      if jsonb_array_length(coalesce(one.v -> 'grants', '[]')) > 30
         or exists (select 1 from jsonb_array_elements(coalesce(one.v -> 'grants', '[]')) g
                    where not app.typed(g.value, 100, true)) then
        return 'a funder’s grant numbers are too many or too long';
      end if;
    end loop;
  end if;
  if not app.typed(p -> 'acknowledgements', 5000) then
    return 'the acknowledgements are too long or hold characters that cannot be used';
  end if;
  if not app.typed(p -> 'corresponding', 254, true) then
    return 'the corresponding author is not understood';
  end if;
  f := p -> 'contributions';
  if f is not null then
    if jsonb_typeof(f) <> 'object' then return 'the contributions are not understood'; end if;
    -- More than the 100 a manuscript may list: older ones keep longer lists
    if (select count(*) from jsonb_object_keys(f)) > 1000 then
      return 'contributions are listed for too many people';
    end if;
    for one in select x.key as k, x.value as v from jsonb_each(f) x loop
      if length(one.k) > 254 or jsonb_typeof(one.v) <> 'array' then
        return 'the contributions are not understood';
      end if;
      if jsonb_array_length(one.v) > 14 or exists (
          select 1 from jsonb_array_elements(one.v) r
          where jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') <> all (app.credit_roles())) then
        return 'a contribution is not one of the fourteen CRediT roles';
      end if;
    end loop;
  end if;
  f := p -> 'checklist';
  if f is not null then
    if jsonb_typeof(f) <> 'array' then return 'the checklist is not understood'; end if;
    if jsonb_array_length(f) > 10 or exists (select 1 from jsonb_array_elements(f) c
        where jsonb_typeof(c.value) <> 'string'
          or (c.value #>> '{}') not in ('original', 'approved', 'anonymised')) then
      return 'the checklist is not understood';
    end if;
  end if;
  return null;
end $$;

-- One set for each version of a manuscript
create table public.declarations (
  submission_id uuid not null references public.submissions (id),
  round integer not null check (round > 0),
  body jsonb not null check (app.statements_problem(body) is null),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);
revoke all on public.declarations from public, anon, authenticated;
alter table public.declarations enable row level security;
grant select on public.declarations to authenticated;
-- Authors and the paper's editors only; editors never see the statements of a
-- revision the authors have not sent yet.
create policy read_declarations on public.declarations for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id)));

-- Saved for a draft, or for the revised version the authors are preparing.
create function public.declare_statements(p_submission uuid, p_statements jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  body_ jsonb := p_statements;
  problem text;
begin
  if (app.is_author(s.id) and s.status in ('draft', 'revisions_requested')
      and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  problem := app.statements_problem(body_);
  if problem is not null then raise exception '%', problem; end if;
  -- Addresses are compared as the author list keeps them
  if body_ ? 'corresponding' then
    body_ := jsonb_set(body_, '{corresponding}', to_jsonb(lower(trim(body_ ->> 'corresponding'))));
  end if;
  if body_ ? 'contributions' then
    body_ := jsonb_set(body_, '{contributions}', coalesce(
      (select jsonb_object_agg(lower(trim(x.key)), x.value) from jsonb_each(body_ -> 'contributions') x),
      '{}'));
  end if;
  insert into public.declarations (submission_id, round, body)
    values (s.id, case when s.status = 'draft' then s.round else s.round + 1 end, body_)
    on conflict (submission_id, round)
    do update set body = excluded.body, saved_at = clock_timestamp();
  perform app.log(s.journal_id, s.id, 'statements saved');
end $$;

-- What still has to be stated before this version can be sent, or null
create function app.statements_missing(p_submission uuid, p jsonb, p_first boolean) returns text
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  answer text;
  words text;
  who text;
begin
  if p is null then
    return 'fill in the statements on ethics, data, funding and contributions before sending';
  end if;
  answer := coalesce(p #>> '{ethics,choice}', '');
  words := p #>> '{ethics,text}';
  if answer = '' then
    return 'say whether an ethics committee approved the work, or why approval was not needed';
  end if;
  if app.blank(words) then
    return case answer when 'approved'
      then 'name the ethics committee and its reference number, and say how consent was obtained'
      else 'say why ethics approval was not needed' end;
  end if;
  answer := coalesce(p #>> '{data,choice}', '');
  if answer = '' then return 'say where the data can be found, or why there are none to share'; end if;
  if answer in ('repository', 'on_request', 'not_shared') and app.blank(p #>> '{data,text}') then
    return 'say where the data are, how to ask for them, or why they cannot be shared';
  end if;
  answer := coalesce(p #>> '{ai,choice}', '');
  if answer = '' then return 'say whether AI tools were used'; end if;
  if answer = 'used' and app.blank(p #>> '{ai,text}') then
    return 'say which AI tool was used, for what, and how the result was checked';
  end if;
  answer := coalesce(p #>> '{trial,choice}', '');
  if answer = '' then
    return 'say whether this is a clinical trial and, if so, where it is registered';
  end if;
  if answer = 'registered' and (app.blank(p #>> '{trial,registry}') or app.blank(p #>> '{trial,number}')) then
    return 'give the trial registry and the registration number';
  end if;
  if answer = 'not_registered' and app.blank(p #>> '{trial,text}') then
    return 'say why the trial was not registered';
  end if;
  answer := coalesce(p #>> '{funding,choice}', '');
  if answer = '' then return 'say who funded the work, or that it had no specific funding'; end if;
  if answer = 'funded' then
    if jsonb_array_length(coalesce(p #> '{funding,funders}', '[]')) = 0 then
      return 'name at least one funder, or choose that there was no specific funding';
    end if;
    if exists (select 1 from jsonb_array_elements(p #> '{funding,funders}') f
               where app.blank(f.value ->> 'name')) then
      return 'name each funder';
    end if;
  end if;
  if not exists (select 1 from public.submission_authors a
      where a.submission_id = p_submission and a.email = p ->> 'corresponding') then
    return 'choose the corresponding author from the people listed';
  end if;
  select a.full_name into who from public.submission_authors a
    where a.submission_id = p_submission and a.email is not null
      and jsonb_array_length(coalesce(p -> 'contributions' -> a.email, '[]')) = 0
    order by a.position limit 1;
  if found then return 'choose at least one contribution for ' || who; end if;
  if p_first then
    if not coalesce(p -> 'checklist', '[]') ?& (case app.review_model(p_submission)
        when 'double_anonymous' then array['original', 'approved', 'anonymised']
        else array['original', 'approved'] end) then
      return 'tick each item of the checklist before sending';
    end if;
  end if;
  return null;
end $$;

-- Nothing is sent without its statements. A revision for which nothing new was
-- saved carries the statements of the version before.
create function app.require_statements() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  sent jsonb;
  problem text;
begin
  if (old.status = 'draft' and new.status = 'submitted') or new.round > old.round then
    select d.body into sent from public.declarations d
      where d.submission_id = new.id and d.round = new.round;
    if not found and new.round > old.round then
      insert into public.declarations (submission_id, round, body)
        select d.submission_id, new.round, d.body from public.declarations d
          where d.submission_id = new.id and d.round = old.round
        returning body into sent;
    end if;
    problem := app.statements_missing(new.id, sent, old.status = 'draft');
    if problem is not null then raise exception '%', problem; end if;
  end if;
  return new;
end $$;
create trigger require_statements before update of status, round on public.submissions
  for each row execute function app.require_statements();

-- The public record. Empty where nothing was stated, as for imported articles.
alter table public.articles
  add column copyright_holder text check (length(copyright_holder) <= 2000),
  add column ethics_statement text,
  add column data_availability text,
  add column ai_use text,
  -- {registry, number} for a registered trial, {statement} for one that was not
  add column trial jsonb,
  add column acknowledgements text,
  -- [{name, grants: []}]
  add column funders jsonb not null default '[]',
  -- {name}, and {email} only where the authors asked for it to be printed
  add column corresponding jsonb;

-- Copied at publication by a trigger, so that publishing need not know of it.
create function app.attach_statements() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  d jsonb;
  holder text;
  listed text;
begin
  -- An imported article keeps what its earlier system said, and nothing is added
  if new.imported then return new; end if;
  -- The journal's setting; "{authors}" stands for this article's authors
  select app.clean(j.about ->> 'copyright_holder', 300) into holder
    from public.journals j where j.id = new.journal_id;
  if holder is not null then
    new.copyright_holder := left(replace(holder, '{authors}', array_to_string(new.authors, ', ')), 2000);
  end if;

  select x.body into d from public.declarations x
    join public.submissions s on s.id = x.submission_id and s.round = x.round
    where x.submission_id = new.submission_id;
  if not found then return new; end if;

  new.ethics_statement := case d #>> '{ethics,choice}'
    when 'approved' then trim(d #>> '{ethics,text}')
    when 'not_required' then 'Ethics approval was not required. ' || trim(d #>> '{ethics,text}') end;
  new.data_availability := case d #>> '{data,choice}'
    when 'in_article' then 'The data supporting this article are included in the article and its supplementary files.'
    when 'repository' then 'The data are available in a repository.'
    when 'on_request' then 'The data are available on request.'
    when 'not_shared' then 'The data are not publicly available.'
    when 'no_data' then 'Not applicable: no new data were created or analysed.' end;
  if new.data_availability is not null and not app.blank(d #>> '{data,text}') then
    new.data_availability := new.data_availability || ' ' || trim(d #>> '{data,text}');
  end if;
  new.ai_use := case d #>> '{ai,choice}'
    when 'none' then 'The authors state that no artificial intelligence tools were used in preparing this work.'
    when 'used' then trim(d #>> '{ai,text}') end;
  new.trial := case d #>> '{trial,choice}'
    when 'registered' then jsonb_build_object('registry', trim(d #>> '{trial,registry}'),
                                              'number', trim(d #>> '{trial,number}'))
    when 'not_registered' then jsonb_build_object('statement',
      'This trial was not registered. ' || trim(d #>> '{trial,text}')) end;
  if not app.blank(d ->> 'acknowledgements') then
    new.acknowledgements := trim(d ->> 'acknowledgements');
  end if;

  if d #>> '{funding,choice}' = 'funded' then
    select coalesce(jsonb_agg(jsonb_build_object('name', trim(f.value ->> 'name'), 'grants',
             coalesce((select jsonb_agg(trim(g.value #>> '{}') order by g.n)
               from jsonb_array_elements(f.value -> 'grants') with ordinality g (value, n)
               where not app.blank(g.value #>> '{}')), '[]')) order by f.n), '[]')
      into new.funders
      from jsonb_array_elements(d #> '{funding,funders}') with ordinality f (value, n)
      where not app.blank(f.value ->> 'name');
    select string_agg((f.value ->> 'name') || coalesce(' (grant ' || (
             select string_agg(g.value, ', ' order by g.n)
             from jsonb_array_elements_text(f.value -> 'grants') with ordinality g (value, n)) || ')', ''),
           '; ' order by f.n)
      into listed from jsonb_array_elements(new.funders) with ordinality f (value, n);
    -- What the authors added in their own words follows the funders
    new.funding := concat_ws(' ', 'This work was funded by ' || listed || '.',
                             nullif(trim(new.funding), ''));
  elsif d #>> '{funding,choice}' = 'none' and app.blank(new.funding) then
    new.funding := 'This work received no specific funding.';
  end if;

  select jsonb_build_object('name', a.full_name) || case when d -> 'publish_email' = 'true'::jsonb
      then jsonb_build_object('email', a.email) else '{}'::jsonb end into new.corresponding
    from public.submission_authors a
    where a.submission_id = new.submission_id and a.email = d ->> 'corresponding';

  -- Each author's roles, matched by place and name as the name parts are
  new.author_details := coalesce((
    select jsonb_agg(e.entry || case when a.n is null then '{}'::jsonb else jsonb_build_object(
             'roles', coalesce((select jsonb_agg(r.role order by r.place)
               from unnest(app.credit_roles()) with ordinality r (role, place)
               where d -> 'contributions' -> a.email ? r.role), '[]'),
             'corresponding', a.email is not distinct from (d ->> 'corresponding')) end order by e.n)
    from jsonb_array_elements(new.author_details) with ordinality as e (entry, n)
    left join (
      select x.full_name, x.email, row_number() over (order by x.position) as n
      from public.submission_authors x where x.submission_id = new.submission_id) a
      on a.n = e.n and a.full_name = e.entry ->> 'name'
  ), new.author_details);
  return new;
end $$;
-- Triggers run in the order of their names: after the one that adds name parts
create trigger statements_on_article before insert on public.articles
  for each row execute function app.attach_statements();

revoke execute on function
  app.credit_roles(), app.typed(jsonb, integer, boolean), app.blank(text),
  app.answer_ok(jsonb, text[], text[]), app.statements_problem(jsonb),
  public.declare_statements(uuid, jsonb), app.statements_missing(uuid, jsonb, boolean),
  app.require_statements(), app.attach_statements()
  from public, anon, authenticated;
grant execute on function public.declare_statements(uuid, jsonb) to authenticated;
