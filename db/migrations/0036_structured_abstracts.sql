-- A section may ask for an abstract under set headings, and of no more than a
-- number of words. Both are checked when a draft is sent and with every
-- revision; imported and earlier work is not asked, and nothing recorded is
-- changed. Neither is asked until a manager chooses it. app/abstract.js holds the
-- same sets of headings.

alter table public.sections
  add column abstract_form text check (abstract_form in ('imrad', 'objective', 'case')),
  add column abstract_words integer check (abstract_words between 50 and 1000);

create function app.abstract_headings(p_form text) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case p_form
    when 'imrad' then array['Background', 'Methods', 'Results', 'Conclusions']
    when 'objective' then array['Background', 'Objective', 'Methods', 'Results', 'Conclusions']
    when 'case' then array['Background', 'Case presentation', 'Conclusions']
    else '{}'::text[] end
$$;

-- What stops this abstract being sent to a section; null when nothing does.
create function app.abstract_fault(p_abstract text, p_form text, p_words integer) returns text
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  headings text[] := app.abstract_headings(p_form);
  lines text[];
  line text;
  heading text;
  body text := '';
  words integer;
  whole boolean;
begin
  select coalesce(array_agg(x.l order by x.n), '{}') into lines
    from (select regexp_replace(t.l, '^\s+|\s+$', '', 'g') as l, t.n
          from regexp_split_to_table(coalesce(p_abstract, ''), '[\r\n]+') with ordinality as t(l, n)) x
    where x.l <> '';
  whole := cardinality(headings) = 0 or cardinality(lines) = cardinality(headings);
  for i in 1 .. cardinality(lines) loop
    line := lines[i];
    heading := headings[i];
    if heading is not null and lower(left(line, length(heading) + 1)) = lower(heading) || ':' then
      line := substr(line, length(heading) + 2);
      if line !~ '[^\s]' then whole := false; end if;
    elsif cardinality(headings) > 0 then
      whole := false;
    end if;
    body := body || ' ' || line;
  end loop;
  if not whole then
    return 'write something in the abstract under each heading: ' || array_to_string(headings, ', ');
  end if;
  if p_words is not null then
    select count(*) into words from regexp_split_to_table(body, '\s+') as w(word) where w.word <> '';
    if words > p_words then
      return format('the abstract has %s words; this section allows %s', words, p_words);
    end if;
  end if;
  return null;
end $$;

create function public.set_abstract_rules(p_section uuid, p_form text, p_words integer) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare owner uuid;
begin
  select journal_id into owner from public.sections where id = p_section for update;
  if app.has_role(owner, array['manager']) is not true then perform app.deny(); end if;
  if p_form is not null and p_form <> '' and cardinality(app.abstract_headings(p_form)) = 0 then
    raise exception 'that set of abstract headings is not known';
  end if;
  if p_words is not null and p_words not between 50 and 1000 then
    raise exception 'give the most words in an abstract as 50 to 1000, or leave it empty';
  end if;
  update public.sections set abstract_form = nullif(p_form, ''), abstract_words = p_words where id = p_section;
  perform app.log(owner, null, 'abstract rules of a section saved');
end $$;

-- The abstract of a draft, which its authors may still change.
create function public.save_abstract(p_submission uuid, p_abstract text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  if s.abstract is distinct from coalesce(p_abstract, '') then
    update public.submissions set abstract = coalesce(p_abstract, ''), version = version + 1 where id = s.id;
    perform app.log(s.journal_id, s.id, 'abstract changed');
  end if;
end $$;

create function app.require_abstract() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare fault text;
begin
  if (old.status = 'draft' and new.status = 'submitted') or new.round > old.round then
    select app.abstract_fault(new.abstract, x.abstract_form, x.abstract_words) into fault
      from public.sections x where x.id = new.section_id;
    if fault is not null then raise exception '%', fault; end if;
  end if;
  return new;
end $$;
-- After the checks on statements, names and interests: triggers run in the order
-- of their names
create trigger y_require_abstract before update of status, round on public.submissions
  for each row execute function app.require_abstract();

revoke execute on function
  app.abstract_headings(text), app.abstract_fault(text, text, integer), app.require_abstract(),
  public.set_abstract_rules(uuid, text, integer), public.save_abstract(uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.set_abstract_rules(uuid, text, integer), public.save_abstract(uuid, text)
to authenticated;
