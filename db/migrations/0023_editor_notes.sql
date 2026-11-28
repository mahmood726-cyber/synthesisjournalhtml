-- What authors tell the editor alone with a version: a cover letter, people they
-- suggest as reviewers and people they ask not to review. Never shown to
-- reviewers and never published.

-- A list of at most ten people: {name, email, reason}
create function app.people_list_ok(p jsonb, p_email_needed boolean) returns boolean
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if jsonb_typeof(p) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p) > 10 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p) x (v)
    where case when jsonb_typeof(x.v) <> 'object' then true else
      exists (select 1 from jsonb_object_keys(x.v) k where k not in ('name', 'email', 'reason'))
      or not app.typed(x.v -> 'name', 200, true) or app.blank(x.v ->> 'name')
      or not app.typed(x.v -> 'reason', 1000)
      or not app.typed(x.v -> 'email', 254, true)
      or case when coalesce(x.v ->> 'email', '') = '' then p_email_needed
              else (x.v ->> 'email') !~ '^[a-z0-9!#$&''*+/=^_`{|}~.-]+@[a-z0-9.-]+$' end
    end);
end $$;

create table public.editor_notes (
  submission_id uuid not null references public.submissions (id),
  round integer not null check (round > 0),
  cover_letter text not null default ''
    check (app.typed(to_jsonb(cover_letter), 20000)),
  suggested jsonb not null default '[]' check (app.people_list_ok(suggested, true)),
  opposed jsonb not null default '[]' check (app.people_list_ok(opposed, false)),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);
revoke all on public.editor_notes from public, anon, authenticated;
alter table public.editor_notes enable row level security;
grant select on public.editor_notes to authenticated;
create policy read_editor_notes on public.editor_notes for select to authenticated
  using (app.is_author(submission_id)
         or (app.can_edit(submission_id) and round <= app.current_round(submission_id)));

-- Saved for a draft, or for the revised version the authors are preparing.
create function public.save_editor_notes(
  p_submission uuid, p_cover_letter text, p_suggested jsonb default '[]', p_opposed jsonb default '[]')
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s public.submissions := app.lock_submission(p_submission);
  letter text := trim(coalesce(p_cover_letter, ''));
  -- Addresses written as the author list keeps them
  lists jsonb[] := array[coalesce(p_suggested, '[]'), coalesce(p_opposed, '[]')];
begin
  if (app.is_author(s.id) and s.status in ('draft', 'revisions_requested')
      and app.verified(auth.uid())) is not true
  then perform app.deny(); end if;
  for i in 1..2 loop
    if jsonb_typeof(lists[i]) = 'array' then
      lists[i] := coalesce((select jsonb_agg(
          case when jsonb_typeof(x.v -> 'email') = 'string'
               then jsonb_set(x.v, '{email}', to_jsonb(lower(trim(x.v ->> 'email'))))
               else x.v end order by x.n)
        from jsonb_array_elements(lists[i]) with ordinality x (v, n)), '[]');
    end if;
  end loop;
  if not app.typed(to_jsonb(letter), 20000) then
    raise exception 'the cover letter is longer than 20,000 characters or holds characters that cannot be used';
  end if;
  if not app.people_list_ok(lists[1], true) then
    raise exception 'each suggested reviewer needs a name and an e-mail address; list at most ten';
  end if;
  if not app.people_list_ok(lists[2], false) then
    raise exception 'each opposed reviewer needs a name, and any e-mail address must be complete; list at most ten';
  end if;
  insert into public.editor_notes (submission_id, round, cover_letter, suggested, opposed)
    values (s.id, case when s.status = 'draft' then s.round else s.round + 1 end, letter, lists[1], lists[2])
    on conflict (submission_id, round) do update set cover_letter = excluded.cover_letter,
      suggested = excluded.suggested, opposed = excluded.opposed, saved_at = clock_timestamp();
  perform app.log(s.journal_id, s.id, 'notes to the editor saved');
end $$;

revoke execute on function
  app.people_list_ok(jsonb, boolean), public.save_editor_notes(uuid, text, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_editor_notes(uuid, text, jsonb, jsonb) to authenticated;
