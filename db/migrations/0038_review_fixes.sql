-- From the review of 1 December.
--
-- An editor may always take back a reviewer's sight of an appendix: a name noticed
-- after the decision, or after the next version arrived, must not stay open.
-- Showing one still needs the version to be with the reviewers.
create or replace function public.release_appendix(p_appendix uuid, p_released boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions;
  a public.appendices;
begin
  select * into a from public.appendices x where x.id = p_appendix;
  if not found then perform app.deny(); end if;
  s := app.lock_submission(a.submission_id);
  if (app.can_edit(s.id) and (p_released is not true
      or (s.status in ('submitted', 'under_review') and a.round = s.round))) is not true
  then perform app.deny(); end if;
  update public.appendices set released = coalesce(p_released, false) where id = a.id;
  perform app.log(s.journal_id, s.id, case when p_released
    then 'appendix released to reviewers' else 'appendix withheld from reviewers' end);
end $$;

-- The title of a draft, which its authors may still correct.
create function public.save_title(p_submission uuid, p_title text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if (app.is_author(s.id) and s.status = 'draft' and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  if s.title is distinct from p_title then
    update public.submissions set title = p_title, version = version + 1 where id = s.id;
    perform app.log(s.journal_id, s.id, 'title changed');
  end if;
end $$;

revoke execute on function public.save_title(uuid, text) from public, anon, authenticated;
grant execute on function public.save_title(uuid, text) to authenticated;
