-- Preprint versions hold the authors' key points and plain-language summary
-- (0044, 0045), exactly as the request for the version held them, so a posted
-- preprint can show them as the published article does. Withdrawing a preprint
-- clears them with the rest of what it showed.
--
-- Both ways of posting a version (the editor's release and the automatic one)
-- are changed in place, from their own current text, so nothing else about them
-- moves; the change stops with an error if either no longer looks as expected.

alter table public.preprint_versions
  add column key_points text[] not null default '{}' check (app.key_points_ok(key_points)),
  add column plain_language_summary text check (plain_language_summary is null or app.summary_ok(plain_language_summary));

do $$
declare
  fn text;
  def text;
  changed text;
  from_columns constant text := 'corresponding, file_path, file_extension, file_sha256, badges, doi)';
  to_columns constant text := 'corresponding, key_points, plain_language_summary, file_path, file_extension, file_sha256, badges, doi)';
  from_values constant text := 'nullif(held -> ''corresponding'', ''null''), held ->> ''file_path''';
  to_values constant text := 'nullif(held -> ''corresponding'', ''null''), '
    || 'array(select jsonb_array_elements_text(coalesce(nullif(held -> ''key_points'', ''null''), ''[]''))), '
    || 'held ->> ''plain_language_summary'', held ->> ''file_path''';
begin
  foreach fn in array array[
    'public.release_preprint(uuid, integer, uuid, uuid, text[], text[], text)',
    'app.release_preprint_automatically(uuid)'] loop
    def := pg_get_functiondef(fn::regprocedure);
    changed := replace(replace(def, from_columns, to_columns), from_values, to_values);
    if changed = def or position(to_columns in changed) = 0 or position(to_values in changed) = 0 then
      raise exception 'cannot add key points to %', fn;
    end if;
    execute changed;
  end loop;
end $$;

-- A withdrawn preprint shows nothing of what it held (redefined from 0031 by
-- adding the two columns to what is cleared)
do $$
declare
  def text := pg_get_functiondef('public.withdraw_preprint(uuid, text)'::regprocedure);
  changed text;
begin
  changed := replace(def, 'abstract = '''', translations = ''[]'', keywords = ''{}'',',
    'abstract = '''', translations = ''[]'', keywords = ''{}'', key_points = ''{}'', plain_language_summary = null,');
  if changed = def then raise exception 'cannot add key points to the withdrawal of a preprint'; end if;
  execute changed;
end $$;
