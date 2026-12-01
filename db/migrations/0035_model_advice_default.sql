-- A language model's points are now advice unless a manager chooses otherwise: in
-- trials a small model held a sound paper for mostly mistaken points. A journal
-- that has already saved its automatic steps keeps what it has.

alter table public.automation alter column model_advice set default true;

create or replace function public.save_automation(p_journal uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  kept public.automation;
  wanted public.automation;
  one record;
  switches constant text[] := array['active', 'auto_return', 'auto_invite', 'return_early',
    'model_returns', 'model_advice', 'require_readable'];
  numbers constant text[] := array['reviewers', 'replace_days', 'review_days', 'open_limit'];
  said text := '';
begin
  -- Changes take turns, as role changes do
  update public.journals set slug = slug where id = p_journal;
  if app.has_role(p_journal, array['manager']) is not true then perform app.deny(); end if;
  if app.blocks_role_changes(p_journal) then
    raise exception 'another manager must change automation while you have a conflicting paper open';
  end if;
  if jsonb_typeof(p_settings) is distinct from 'object' or octet_length(p_settings::text) > 2000 then
    raise exception 'the settings are not understood';
  end if;
  -- It is one choice kept as two switches: choosing that points return
  -- manuscripts ends their being advice, without that having to be said
  if p_settings -> 'model_returns' = 'true'::jsonb and not p_settings ? 'model_advice' then
    p_settings := p_settings || '{"model_advice": false}'::jsonb;
  end if;
  for one in select x.key as k, x.value as v from jsonb_each(p_settings) x order by x.key loop
    if one.k = any (switches) then
      if jsonb_typeof(one.v) <> 'boolean' then raise exception 'the settings are not understood'; end if;
    elsif one.k = any (numbers) then
      if jsonb_typeof(one.v) <> 'number' or (one.v #>> '{}') !~ '^[0-9]{1,3}$' then
        raise exception 'give each number as a whole number';
      end if;
    else
      raise exception 'the settings are not understood';
    end if;
    said := said || case when said = '' then '' else ', ' end || one.k || ' ' || (one.v #>> '{}');
  end loop;
  select * into kept from public.automation a where a.journal_id = p_journal;
  if not found then
    insert into public.automation (journal_id) values (p_journal) returning * into kept;
  end if;
  wanted := jsonb_populate_record(kept, p_settings);
  if (wanted.reviewers between 1 and 6 and wanted.replace_days between 1 and 90
      and wanted.review_days between 3 and 180 and wanted.open_limit between 1 and 20) is not true then
    raise exception 'reviewers 1 to 6; days before an unanswered invitation is replaced 1 to 90; days for a review 3 to 180; open reviews for one person 1 to 20';
  end if;
  if wanted.model_returns and wanted.model_advice then
    raise exception 'a model''s points cannot be advice only and also return manuscripts';
  end if;
  if wanted.active and not exists (select 1 from app.screening_service) then
    raise exception 'automation needs the self-contained server, which runs the checks; this edition of the journal cannot switch it on';
  end if;
  update public.automation set active = wanted.active, auto_return = wanted.auto_return,
      auto_invite = wanted.auto_invite, return_early = wanted.return_early,
      model_returns = wanted.model_returns, model_advice = wanted.model_advice,
      require_readable = wanted.require_readable,
      reviewers = wanted.reviewers, replace_days = wanted.replace_days,
      review_days = wanted.review_days, open_limit = wanted.open_limit
    where journal_id = p_journal;
  perform app.log(p_journal, null, 'automation settings saved: ' || said);
end $$;
