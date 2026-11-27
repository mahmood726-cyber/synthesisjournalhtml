-- Core records. App users can only ever read these tables (subject to the
-- policies in 0002); every change goes through a function in 0003.

create schema if not exists app;

create table public.journals (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null check (length(trim(name)) between 1 and 200),
  review_model text not null default 'double_anonymous'
    check (review_model in ('single_anonymous', 'double_anonymous', 'open'))
);

create table public.journal_roles (
  journal_id uuid not null references public.journals (id),
  user_id uuid not null references auth.users (id),
  role text not null check (role in ('manager', 'editor')),
  primary key (journal_id, user_id, role)
);

-- Holds nothing that identifies an author: reviewers can read this row.
create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  title text not null check (length(trim(title)) between 1 and 500),
  abstract text not null default '',
  status text not null default 'draft' check (status in
    ('draft', 'submitted', 'under_review', 'revisions_requested', 'accepted', 'rejected')),
  version integer not null default 1,
  created_at timestamptz not null default now()
);

create table public.submission_authors (
  submission_id uuid not null references public.submissions (id),
  position integer not null check (position > 0),
  user_id uuid references auth.users (id),
  full_name text not null check (length(trim(full_name)) between 1 and 200),
  -- Printable ASCII only: a tab or an invisible character must not make two
  -- spellings of one address look different to the conflict check.
  email text not null check (email = lower(email) and email ~ '^[!-~]+@[!-~]+$'),
  primary key (submission_id, position),
  unique (submission_id, email)
);

-- Permanent: once recorded (declared, or an author's account or address), a
-- conflict stays even if the account's e-mail address later changes.
create table public.conflicts (
  submission_id uuid not null references public.submissions (id),
  user_id uuid not null references auth.users (id),
  reason text not null check (reason in ('declared', 'author')),
  recorded_at timestamptz not null default now(),
  primary key (submission_id, user_id)
);

create table public.review_assignments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  reviewer_id uuid not null references auth.users (id),
  status text not null default 'invited'
    check (status in ('invited', 'accepted', 'declined', 'submitted', 'cancelled')),
  due_date date not null,
  unique (submission_id, reviewer_id)
);

create table public.reviews (
  assignment_id uuid primary key references public.review_assignments (id),
  comments_to_author text not null check (length(trim(comments_to_author)) > 0),
  comments_to_editor text not null default '',
  recommendation text not null
    check (recommendation in ('accept', 'minor_revisions', 'major_revisions', 'reject')),
  submitted_at timestamptz not null default clock_timestamp()
);

create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  decided_by uuid not null references auth.users (id),
  decision text not null check (decision in ('accept', 'revisions', 'reject')),
  letter_to_author text not null check (length(trim(letter_to_author)) > 0),
  decided_at timestamptz not null default clock_timestamp()
);

-- No uploader and no original file name: both can identify an author.
create table public.files (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  kind text not null check (kind in ('manuscript', 'anonymised_manuscript')),
  storage_path text not null unique,
  check (storage_path = submission_id::text || '/' || id::text)
);

create table public.audit_log (
  -- Random, so that gaps cannot reveal activity a reader may not see.
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default clock_timestamp(),
  actor uuid not null,
  journal_id uuid not null references public.journals (id),
  submission_id uuid references public.submissions (id),
  action text not null
);

create index on public.submission_authors (user_id);
create index on public.review_assignments (reviewer_id);
create index on public.reviews (submitted_at);
create index on public.audit_log (journal_id, submission_id);

-- Hosted Postgres services grant broad rights on new tables by default.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
