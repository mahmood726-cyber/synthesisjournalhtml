-- What the automated checks reported, kept when an editor chooses to keep it.
-- Editors of the manuscript read it; authors and reviewers never do. A report is
-- what a program suggested. It decides nothing and moves nothing.

create table public.check_reports (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  route text not null check (route in ('PASS', 'RETURN', 'HOLD', 'NOT_ENOUGH_INFO')),
  report jsonb not null,
  recorded_by uuid not null references auth.users (id),
  recorded_at timestamptz not null default clock_timestamp()
);
create index on public.check_reports (submission_id, recorded_at);
revoke all on public.check_reports from public, anon, authenticated;
alter table public.check_reports enable row level security;
grant select on public.check_reports to authenticated;
create policy read_check_reports on public.check_reports for select to authenticated
  using (app.can_edit(submission_id));

create function public.record_checks(p_submission uuid, p_round integer, p_route text, p_report jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true or s.status = 'draft' then perform app.deny(); end if;
  -- The report is of the version that was read, which may no longer be the newest
  if p_round is distinct from s.round then
    raise exception 'a newer version has arrived; run the checks on it';
  end if;
  if (p_route in ('PASS', 'RETURN', 'HOLD', 'NOT_ENOUGH_INFO')
      and jsonb_typeof(p_report) = 'object' and jsonb_typeof(p_report -> 'checks') = 'array') is not true then
    raise exception 'this is not a report of checks';
  end if;
  if octet_length(p_report::text) > 600000 then raise exception 'the report is too long to keep'; end if;
  insert into public.check_reports (submission_id, round, route, report, recorded_by)
    values (s.id, s.round, p_route, p_report, auth.uid());
  perform app.log(s.journal_id, s.id,
    'automated checks of version ' || s.round || ' kept: suggested ' || p_route);
end $$;

revoke execute on function public.record_checks(uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_checks(uuid, integer, text, jsonb) to authenticated;
