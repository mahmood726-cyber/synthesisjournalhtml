-- Less is shown to people with no use for it. (Security review of 2026-11-28.)

-- Whether the signed-in person has an unfinished review request in this journal
create function app.has_request(p_journal uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.review_assignments a
    join public.submissions s on s.id = a.submission_id
    where s.journal_id = p_journal and a.reviewer_id = auth.uid()
      and a.status in ('invited', 'accepted') and not app.is_conflicted(s.id))
  and app.verified(auth.uid())
$$;

-- A journal's review questions: its staff read them all, and someone asked to
-- review for it reads those on the form.
drop policy read_questions on public.review_questions;
create policy read_questions on public.review_questions for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor'])
         or (active and app.has_request(journal_id)));

-- Words about an issue are public once something is published in it. Visitors can
-- run no function, so their rule asks the public record directly.
drop policy read_issues on public.issues;
create policy read_issues on public.issues for select to anon, authenticated
  using (exists (select 1 from public.articles a
    where a.journal_id = issues.journal_id and coalesce(a.volume, '') = issues.volume
      and coalesce(a.issue, '') = issues.number));
create policy read_issues_staff on public.issues for select to authenticated
  using (app.has_role(journal_id, array['manager', 'editor']));

-- Drafts are private, so one that uses a section does not stand in the way: its
-- authors choose again before sending it.
create or replace function public.delete_section(p_section uuid) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare owner uuid;
begin
  select journal_id into owner from public.sections where id = p_section for update;
  if app.has_role(owner, array['manager']) is not true then perform app.deny(); end if;
  if exists (select 1 from public.submissions s
             where s.section_id = p_section and s.status <> 'draft') then
    raise exception 'this section has manuscripts; close it instead';
  end if;
  update public.submissions set section_id = null, version = version + 1
    where section_id = p_section and status = 'draft';
  delete from public.sections where id = p_section;
  perform app.log(owner, null, 'section removed');
end $$;

revoke execute on function app.has_request(uuid) from public, anon, authenticated;
grant execute on function app.has_request(uuid) to authenticated;
