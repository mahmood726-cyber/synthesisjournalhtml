-- Every author of a version that is sent has a family name, or is said to have
-- only one name. The system never splits a name: PubMed Central's checker refuses
-- names that are not split, and a guess would often be wrong.

-- The first author whose name is not recorded in parts, or nothing. A single
-- name is recorded whole, as the family name (or as the only given name).
create function app.unsplit_author(p_submission uuid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select a.full_name from public.submission_authors a
  where a.submission_id = p_submission and coalesce(
    (a.family_name is not null and a.given_names is not null)
    or (a.given_names is null and app.clean(a.family_name, 200) = app.clean(a.full_name, 200))
    or (a.family_name is null and app.clean(a.given_names, 200) = app.clean(a.full_name, 200)),
    false) is not true
  order by a.position limit 1
$$;

-- Asked when a draft is sent and with every revision. Imported articles arrive
-- already accepted, so they keep whatever their earlier system held.
create function app.require_names() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare who text;
begin
  if (old.status = 'draft' and new.status = 'submitted') or new.round > old.round then
    who := app.unsplit_author(new.id);
    if who is not null then
      raise exception 'give the given names and family name of %, or say that this person has only one name', who;
    end if;
  end if;
  return new;
end $$;
-- After the checks on statements: triggers run in the order of their names
create trigger require_whole_names before update of status, round on public.submissions
  for each row execute function app.require_names();

revoke execute on function app.unsplit_author(uuid), app.require_names()
  from public, anon, authenticated;
