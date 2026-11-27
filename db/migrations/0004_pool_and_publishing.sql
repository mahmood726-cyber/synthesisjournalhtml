-- People who have agreed to review for a journal, and published articles.

create table public.reviewer_pool (
  journal_id uuid not null references public.journals (id),
  user_id uuid not null references auth.users (id),
  full_name text not null check (length(full_name) <= 200
    and full_name ~ '[^[:space:]\u200B-\u200F\u2060\uFEFF]'
    and full_name !~ '[\u202A-\u202E\u2066-\u2069]'),
  primary key (journal_id, user_id)
);

-- A copy taken at publication: what the public sees never reads private tables.
create table public.articles (
  submission_id uuid primary key references public.submissions (id),
  journal_id uuid not null references public.journals (id),
  title text not null,
  abstract text not null,
  authors text[] not null,
  published_at timestamptz not null default clock_timestamp()
);

revoke all on public.reviewer_pool, public.articles from public, anon, authenticated;
alter table public.reviewer_pool enable row level security;
alter table public.articles enable row level security;
grant select on public.articles to anon, authenticated;
create policy read_articles on public.articles for select to anon, authenticated using (true);

-- For an editor of one paper: the journal's reviewers, and why any cannot be asked.
create function public.reviewer_choices(p_submission uuid)
returns table (user_id uuid, full_name text, problem text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if app.can_edit(p_submission) is not true then perform app.deny(); end if;
  return query
    select p.user_id, p.full_name,
      case
        when exists (select 1 from public.conflicts c
                     where c.submission_id = s.id and c.user_id = p.user_id)
          then 'conflict of interest'
        when exists (select 1 from public.review_assignments a
                     where a.submission_id = s.id and a.reviewer_id = p.user_id
                       and a.round = s.round
                       and a.status in ('invited', 'accepted', 'submitted'))
          then 'already invited'
        when app.verified(p.user_id) is not true then 'e-mail not confirmed'
        when p.user_id = auth.uid() or (j.review_model = 'double_anonymous' and exists (
               select 1 from public.journal_roles r
               where r.journal_id = j.id and r.user_id = p.user_id))
          then 'journal staff'
      end
    from public.submissions s
    join public.journals j on j.id = s.journal_id
    join public.reviewer_pool p on p.journal_id = s.journal_id
    where s.id = p_submission
    order by p.full_name;
end $$;

create function public.publish(p_submission uuid, p_expected_version integer) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare s public.submissions := app.lock_submission(p_submission);
begin
  if app.can_edit(s.id) is not true or s.status <> 'accepted' then perform app.deny(); end if;
  if s.version is distinct from p_expected_version then
    raise exception 'changed by someone else; reload first' using errcode = '40001';
  end if;
  if exists (select 1 from public.articles a where a.submission_id = s.id) then
    raise exception 'this article is already published';
  end if;
  insert into public.articles (submission_id, journal_id, title, abstract, authors)
    select s.id, s.journal_id, s.title, s.abstract,
           array_agg(a.full_name order by a.position)
    from public.submission_authors a where a.submission_id = s.id;
  update public.submissions set version = version + 1 where id = s.id;
  perform app.log(s.journal_id, s.id, 'published');
end $$;

revoke execute on function public.reviewer_choices(uuid), public.publish(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.reviewer_choices(uuid), public.publish(uuid, integer)
  to authenticated;
