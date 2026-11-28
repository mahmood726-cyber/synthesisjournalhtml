-- Section and keywords are part of what is decided on: they are frozen at the
-- decision, a change makes a new version, and authors change them after sending
-- only with a revision. (Security review of 2026-11-28: M3.)

-- Checks and saves a choice for a paper already locked; says whether it differed.
create function app.set_classification(
  p_paper public.submissions, p_section uuid, p_keywords text[]) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare words text[] := app.keywords(p_keywords);
begin
  if cardinality(words) > 10 then raise exception 'give at most ten keywords'; end if;
  if p_section is not null and not exists (
      select 1 from public.sections x where x.id = p_section and x.journal_id = p_paper.journal_id
        and (x.open or x.id = p_paper.section_id or app.can_edit(p_paper.id))) then
    raise exception 'that section takes no submissions';
  end if;
  if p_paper.section_id is not distinct from p_section and p_paper.keywords = words then
    return false;
  end if;
  update public.submissions set section_id = p_section, keywords = words where id = p_paper.id;
  return true;
end $$;

-- Authors classify a draft; its editors until the decision.
create or replace function public.classify(p_submission uuid, p_section uuid, p_keywords text[])
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if ((app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid()))
      or (app.can_edit(s.id) and s.status in ('submitted', 'under_review')
          and not app.is_published(s.id))) is not true then
    perform app.deny();
  end if;
  if app.set_classification(s, p_section, p_keywords) then
    update public.submissions set version = version + 1 where id = s.id;
  end if;
  perform app.log(s.journal_id, s.id, 'section or keywords changed');
end $$;

drop function public.submit_revision(uuid, text, text, text, text, text, jsonb);

-- As before; a section or keywords left out stay as they were, and an empty list
-- of keywords removes them.
create function public.submit_revision(
  p_submission uuid, p_title text, p_abstract text, p_response text,
  p_competing text default '', p_funding text default '', p_authors jsonb default '[]',
  p_section uuid default null, p_keywords text[] default null)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'revisions_requested'
      and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  perform app.check_files(s.id, s.round + 1);
  perform app.save_details(s.id, p_authors, p_competing, p_funding);
  if p_section is not null or p_keywords is not null then
    perform app.set_classification(s, coalesce(p_section, s.section_id),
                                   coalesce(p_keywords, s.keywords));
  end if;
  insert into public.revisions (submission_id, round, response)
    values (s.id, s.round + 1, p_response);
  insert into public.rounds values (s.id, s.round + 1, p_title, coalesce(p_abstract, ''));
  update public.submissions
    set title = p_title, abstract = coalesce(p_abstract, ''), status = 'submitted',
        round = round + 1, version = version + 1
    where id = s.id;
  perform app.log(s.journal_id, s.id, 'revised version sent');
end $$;

revoke execute on function
  app.set_classification(public.submissions, uuid, text[]),
  public.submit_revision(uuid, text, text, text, text, text, jsonb, uuid, text[])
  from public, anon, authenticated;
grant execute on function
  public.submit_revision(uuid, text, text, text, text, text, jsonb, uuid, text[])
to authenticated;
