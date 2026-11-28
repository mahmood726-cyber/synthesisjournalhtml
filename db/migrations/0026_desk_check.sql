-- The editor's check before review (desk screening): in scope, ethics statement
-- present, the copy for reviewers free of names, and a trial registered. Kept for
-- the editors and written into the decision record. Authors and reviewers never
-- read it.

create table public.screenings (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  scope text not null check (scope in ('yes', 'no')),
  ethics text not null check (ethics in ('yes', 'no', 'not_applicable')),
  anonymised text not null check (anonymised in ('yes', 'no', 'not_applicable')),
  registration text not null check (registration in ('yes', 'no', 'not_applicable')),
  note text not null default '' check (app.typed(to_jsonb(note), 5000)),
  recorded_by uuid not null references auth.users (id),
  recorded_at timestamptz not null default clock_timestamp()
);
create index on public.screenings (submission_id, recorded_at);
revoke all on public.screenings from public, anon, authenticated;
alter table public.screenings enable row level security;
grant select on public.screenings to authenticated;
create policy read_screenings on public.screenings for select to authenticated
  using (app.can_edit(submission_id));

-- Each check is kept; the newest for a version is the one that counts.
create function public.record_screening(
  p_submission uuid, p_scope text, p_ethics text, p_anonymised text, p_registration text,
  p_note text default '') returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true or s.status not in ('submitted', 'under_review')
  then perform app.deny(); end if;
  if (p_scope in ('yes', 'no') and p_ethics in ('yes', 'no', 'not_applicable')
      and p_anonymised in ('yes', 'no', 'not_applicable')
      and p_registration in ('yes', 'no', 'not_applicable')) is not true then
    raise exception 'answer each question of the desk check';
  end if;
  -- Where reviewers must not know the authors, the copy has to be checked
  if p_anonymised = 'not_applicable' and app.review_model(s.id) = 'double_anonymous' then
    raise exception 'say whether the copy for reviewers is free of names';
  end if;
  if not app.typed(to_jsonb(coalesce(p_note, '')), 5000) then
    raise exception 'the note is longer than 5,000 characters or holds characters that cannot be used';
  end if;
  insert into public.screenings
      (submission_id, round, scope, ethics, anonymised, registration, note, recorded_by)
    values (s.id, s.round, p_scope, p_ethics, p_anonymised, p_registration,
            trim(coalesce(p_note, '')), auth.uid());
  perform app.log(s.journal_id, s.id,
    'desk check of version ' || s.round || ': in scope ' || p_scope
    || ', ethics statement ' || replace(p_ethics, '_', ' ')
    || ', anonymised copy ' || replace(p_anonymised, '_', ' ')
    || ', trial registration ' || replace(p_registration, '_', ' '));
end $$;

revoke execute on function public.record_screening(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_screening(uuid, text, text, text, text, text) to authenticated;
