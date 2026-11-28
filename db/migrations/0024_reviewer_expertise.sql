-- What each reviewer knows about, so that editors can find one for a manuscript.
-- The reviewer or the journal's staff write it. Ranking is done on the screen,
-- from records the editor can already read.

create table public.reviewer_expertise (
  journal_id uuid not null,
  user_id uuid not null,
  keywords text[] not null check (cardinality(keywords) between 1 and 30),
  primary key (journal_id, user_id),
  -- Goes with the reviewer's place on the list
  foreign key (journal_id, user_id) references public.reviewer_pool (journal_id, user_id)
    on delete cascade
);
revoke all on public.reviewer_expertise from public, anon, authenticated;
alter table public.reviewer_expertise enable row level security;
grant select on public.reviewer_expertise to authenticated;
create policy read_expertise on public.reviewer_expertise for select to authenticated
  using (user_id = auth.uid() or app.has_role(journal_id, array['manager', 'editor']));

-- Up to thirty keywords; an empty list removes them. Staff change another
-- person's only while they have no conflicting paper open, as with the list itself.
create function public.set_expertise(p_journal uuid, p_user uuid, p_keywords text[]) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  words text[];
  own boolean := p_user is not distinct from auth.uid() and app.verified(auth.uid())
    and exists (select 1 from public.reviewer_pool p
                where p.journal_id = p_journal and p.user_id = auth.uid());
begin
  if own is not true then
    if app.has_role(p_journal, array['manager', 'editor']) is not true then perform app.deny(); end if;
    if app.blocks_role_changes(p_journal) then
      raise exception 'another editor must change this while you have a conflicting paper open';
    end if;
    if not exists (select 1 from public.reviewer_pool p
                   where p.journal_id = p_journal and p.user_id = p_user) then
      raise exception 'this person is not on the journal''s reviewer list';
    end if;
  end if;
  if cardinality(p_keywords) > 200 then raise exception 'give at most thirty keywords'; end if;
  words := app.keywords(p_keywords);
  if cardinality(words) > 30 then raise exception 'give at most thirty keywords'; end if;
  if cardinality(words) = 0 then
    delete from public.reviewer_expertise where journal_id = p_journal and user_id = p_user;
  else
    insert into public.reviewer_expertise values (p_journal, p_user, words)
      on conflict (journal_id, user_id) do update set keywords = excluded.keywords;
  end if;
  perform app.log(p_journal, null, 'reviewer expertise changed: ' || p_user);
end $$;

-- For the signed-in person: their keywords, or nothing at all if they are not on
-- the journal's reviewer list (which they cannot otherwise read).
create function public.my_expertise(p_journal uuid) returns text[]
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select e.keywords from public.reviewer_expertise e
                   where e.journal_id = p.journal_id and e.user_id = p.user_id), '{}')
  from public.reviewer_pool p
  where p.journal_id = p_journal and p.user_id = auth.uid() and app.verified(auth.uid())
$$;

revoke execute on function public.set_expertise(uuid, uuid, text[]), public.my_expertise(uuid)
  from public, anon, authenticated;
grant execute on function public.set_expertise(uuid, uuid, text[]), public.my_expertise(uuid)
  to authenticated;
