-- One action for a manager that switches the whole pipeline on, and a list of
-- what is still missing.

alter table app.screening_service
  add column mail boolean not null default false,
  add column converter boolean not null default false;

-- What the server has to work with
create function app.system_means(p_mail boolean, p_converter boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform app.system_only();
  update app.screening_service set mail = coalesce(p_mail, false), converter = coalesce(p_converter, false);
end $$;
revoke all on function app.system_means(boolean, boolean) from public, anon, authenticated, service_role;

create function public.pipeline_missing(p_journal uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  x app.screening_service;
  a public.automation;
  j public.journals;
  said text[] := '{}';
begin
  if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
  select * into x from app.screening_service;
  select * into a from public.automation y where y.journal_id = p_journal;
  select * into j from public.journals y where y.id = p_journal;
  if not coalesce(x.mail, false) then
    said := said || 'Outgoing e-mail is not set up on the server: nothing is sent, and named reviewers must be invited by hand under People.'::text;
  elsif j.mail_since is null then
    said := said || 'Automatic e-mail is switched off.'::text;
  end if;
  if not coalesce(x.model_set, false) then
    said := said || 'No language model is set up: the checks are the rules alone.'::text;
  elsif x.reachable is false then
    said := said || 'The language model does not answer.'::text;
  end if;
  if not coalesce(x.retraction, false) then
    said := said || 'There is no Retraction Watch file: references are not checked for retraction.'::text;
  end if;
  if not exists (select 1 from public.standing_reviewers s where s.journal_id = p_journal) then
    said := said || 'No editor-in-chief is named to assess every manuscript.'::text;
  end if;
  if a.licence is null then
    said := said || 'No licence is set for articles: no proof is sent automatically.'::text;
  end if;
  if a.first_year is null then
    said := said || 'The year of the first volume is not set: the volume must be typed.'::text;
  end if;
  if not coalesce(x.converter, false) then
    said := said || 'LibreOffice and Ghostscript are not both installed: PDFs for readers must be uploaded by hand.'::text;
  end if;
  return to_jsonb(said);
end $$;

create function public.apply_preset(p_journal uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  -- save_automation refuses anyone but a manager free to change it
  perform public.save_automation(p_journal, jsonb_build_object(
    'active', true, 'auto_return', true, 'auto_invite', true, 'notices', true, 'release_reviews', true,
    'clock', true, 'subject_fallback', true, 'nominees', true, 'prepare', true,
    'reviewers', 1, 'replace_days', 3, 'review_days', 30));
  if exists (select 1 from app.screening_service x where x.mail) then
    perform public.set_automatic_mail(p_journal, true);
  end if;
  return public.pipeline_missing(p_journal);
end $$;

revoke execute on function public.pipeline_missing(uuid), public.apply_preset(uuid) from public, anon, authenticated;
grant execute on function public.pipeline_missing(uuid), public.apply_preset(uuid) to authenticated;
