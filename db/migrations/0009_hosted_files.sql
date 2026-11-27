-- Where file contents live on a hosted service, and the narrow doors the upload
-- function uses. App users can only download from the file store, and only what
-- these rules show them. Everything that goes in passes through that function.

insert into storage.buckets (id, name, public, file_size_limit)
  values ('papers', 'papers', false, 20971520);

create policy pj_read_published on storage.objects for select to anon, authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.articles a where a.file_path = objects.name));

-- The record's own read rules decide: public.files is checked as the caller.
create policy pj_read_files on storage.objects for select to authenticated
  using (bucket_id = 'papers' and exists (
    select 1 from public.files f where f.storage_path = objects.name));

-- "Restrictive": a loose policy added later still cannot open these to writing.
create policy pj_no_insert on storage.objects as restrictive for insert
  to anon, authenticated with check (bucket_id <> 'papers');
create policy pj_no_update on storage.objects as restrictive for update
  to anon, authenticated using (bucket_id <> 'papers') with check (bucket_id <> 'papers');
create policy pj_no_delete on storage.objects as restrictive for delete
  to anon, authenticated using (bucket_id <> 'papers');

-- Asked by the upload function with the person's own sign-in. Returns the kind of
-- file expected at this place, or nothing if they may not fill it.
create function public.upload_slot(p_path text) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case when app.may_upload(p_path) then coalesce(
    (select f.extension from public.files f where f.storage_path = p_path),
    (select i.extension from app.imports i
     where i.submission_id::text || '/' || i.file_id::text = p_path))
  end
$$;

-- The next three are for the upload function alone, using the service's secret key.
create function public.store_record_upload(p_path text, p_bytes integer, p_sha256 text)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (p_sha256 ~ '^[0-9a-f]{64}$') is not true then
    raise exception 'a SHA-256 fingerprint is needed';
  end if;
  perform app.record_upload(p_path, p_bytes, p_sha256);
end $$;

-- Contents whose record has gone, waiting to be deleted from the file store.
create table app.removed_files (
  path text primary key,
  removed_at timestamptz not null default clock_timestamp()
);

create function app.on_file_removed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into app.removed_files (path) values (old.storage_path) on conflict do nothing;
  return old;
end $$;
create trigger on_file_removed after delete on public.files
  for each row execute function app.on_file_removed();

-- An import that stopped half way may have left a file behind.
create function app.on_import_removed() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if old.extension is not null then
    insert into app.removed_files (path)
      values (old.submission_id::text || '/' || old.file_id::text) on conflict do nothing;
  end if;
  return old;
end $$;
create trigger on_import_removed after delete on app.imports
  for each row execute function app.on_import_removed();

create function public.store_removed() returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select r.path from app.removed_files r order by r.removed_at limit 100
$$;

create function public.store_forget(p_paths text[]) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  delete from app.removed_files where path = any (p_paths)
$$;

revoke all on app.removed_files from public, anon, authenticated;
revoke execute on function
  app.on_file_removed(), app.on_import_removed(), public.upload_slot(text),
  public.store_record_upload(text, integer, text), public.store_removed(),
  public.store_forget(text[])
  from public, anon, authenticated;
grant execute on function public.upload_slot(text) to authenticated;
grant execute on function
  public.store_record_upload(text, integer, text), public.store_removed(),
  public.store_forget(text[])
to service_role;
