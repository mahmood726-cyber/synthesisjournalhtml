-- A file's contents are recorded only if whoever asked for the place may still
-- fill it. (Security review of 2026-11-28.)

-- The one test of who may fill a registered place, used both when permission is
-- asked and when the contents arrive.
create function app.may_fill(p_file uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.files f
    join public.submissions s on s.id = f.submission_id
    cross join lateral (select
      exists (select 1 from public.submission_authors a
              where a.submission_id = s.id and a.user_id = p_user) as author,
      app.eligible(s.id, p_user) and not app.user_conflicted(s.id, p_user) as editor) who
    where f.id = p_file and not app.is_published(s.id)
      and ((who.author and s.status = 'draft' and f.round = s.round)
        or (who.author and s.status = 'revisions_requested' and f.round = s.round + 1)
        or (who.editor and s.status in ('submitted', 'under_review')
            and f.kind = 'anonymised_manuscript' and f.round = s.round)
        or (who.editor and s.status = 'accepted'
            and f.kind = 'published' and f.round = s.round)))
  and app.verified(p_user)
$$;

-- Only the person who registered a file may fill it, once.
create or replace function app.may_upload_paper(p_path text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.files f
    join app.uploads u on u.file_id = f.id
    where f.storage_path = p_path and u.registered_by = auth.uid() and u.stored_at is null
      and app.may_fill(f.id, auth.uid()))
$$;

create or replace function app.record_paper_upload(p_path text, p_bytes integer, p_sha256 text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare paper uuid;
begin
  -- Waits for a decision or a role change in progress, then judges what it left
  select f.submission_id into paper from public.files f where f.storage_path = p_path;
  if not found then perform app.deny(); end if;
  perform app.lock_submission(paper);
  update app.uploads u set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    from public.files f
    where f.id = u.file_id and f.storage_path = p_path and u.stored_at is null and p_bytes > 0
      and app.may_fill(f.id, u.registered_by);
  if not found then perform app.deny(); end if;
end $$;

create or replace function app.record_upload(p_path text, p_bytes integer, p_sha256 text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  -- An imported file: whoever started the import must still be a manager
  perform 1 from public.journals j
    join app.imports i on i.journal_id = j.id
    where i.submission_id::text || '/' || i.file_id::text = p_path
    for share of j;
  update app.imports i set bytes = p_bytes, sha256 = p_sha256, stored_at = clock_timestamp()
    where i.submission_id::text || '/' || i.file_id::text = p_path
      and i.extension is not null and i.stored_at is null and i.done_at is null and p_bytes > 0
      and exists (select 1 from public.journal_roles r
                  where r.journal_id = i.journal_id and r.user_id = i.registered_by
                    and r.role = 'manager')
      and app.verified(i.registered_by);
  if not found then perform app.record_paper_upload(p_path, p_bytes, p_sha256); end if;
end $$;

revoke execute on function app.may_fill(uuid, uuid) from public, anon, authenticated;
