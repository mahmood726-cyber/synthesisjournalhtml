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
  -- Empty only for roles created when the journal is set up
  granted_by uuid references auth.users (id),
  primary key (journal_id, user_id, role)
);

-- Holds nothing that identifies an author: reviewers can read this row.
create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.journals (id),
  title text not null check (length(title) <= 500
    and title ~ '[^[:space:]\u200B-\u200F\u2060\uFEFF]'
    and title !~ '[[:cntrl:]\u202A-\u202E\u2066-\u2069]'),
  abstract text not null default '' check (length(abstract) <= 10000),
  status text not null default 'draft' check (status in
    ('draft', 'submitted', 'under_review', 'revisions_requested', 'accepted', 'rejected',
     'withdrawn')),
  round integer not null default 1,
  version integer not null default 1,
  created_at timestamptz not null default now()
);

create table public.submission_authors (
  submission_id uuid not null references public.submissions (id),
  position integer not null check (position > 0),
  user_id uuid references auth.users (id),
  full_name text not null check (length(full_name) <= 200
    and full_name ~ '[^[:space:]\u200B-\u200F\u2060\uFEFF]'
    and full_name !~ '[\u202A-\u202E\u2066-\u2069]'),
  -- Printable ASCII only: a tab or an invisible character must not make two
  -- spellings of one address look different to the conflict check.
  -- One plain address: no commas or other characters a mail link could split on.
  email text not null check (email = lower(email)
    and email ~ '^[a-z0-9!#$&''*+/=^_`{|}~.-]+@[a-z0-9.-]+$'),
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
    -- recused: declared a conflict; closed: the editor decided first
    check (status in ('invited', 'accepted', 'declined', 'submitted', 'cancelled', 'recused', 'closed')),
  due_date date not null,
  round integer not null default 1,
  invited_at timestamptz not null default clock_timestamp(),
  accepted_at timestamptz,
  unique (submission_id, reviewer_id, round)
);

create table public.reviews (
  assignment_id uuid primary key references public.review_assignments (id),
  comments_to_author text not null check (length(comments_to_author) <= 50000
    and comments_to_author ~ '[^[:space:]]'),
  comments_to_editor text not null default '' check (length(comments_to_editor) <= 50000),
  recommendation text not null
    check (recommendation in ('accept', 'minor_revisions', 'major_revisions', 'reject')),
  submitted_at timestamptz not null default clock_timestamp()
);

create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  decided_by uuid not null references auth.users (id),
  decision text not null check (decision in ('accept', 'revisions', 'reject')),
  letter_to_author text not null check (length(letter_to_author) <= 50000
    and letter_to_author ~ '[^[:space:]]'),
  decided_at timestamptz not null default clock_timestamp(),
  withdrawn_at timestamptz,
  round integer not null default 1
);

-- The authors' reply that came with each revised version.
create table public.revisions (
  submission_id uuid not null references public.submissions (id),
  round integer not null check (round > 1),
  response text not null check (length(response) <= 50000 and response ~ '[^[:space:]]'),
  submitted_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, round)
);

-- No uploader and no original file name: both can identify an author.
create table public.files (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id),
  kind text not null check (kind in ('manuscript', 'anonymised_manuscript', 'published')),
  storage_path text not null unique,
  -- The type only. The person's own file name could identify them.
  extension text not null check (extension in ('pdf', 'docx', 'odt', 'rtf', 'txt')),
  round integer not null default 1,
  unique (submission_id, kind, round),
  check (storage_path = submission_id::text || '/' || id::text)
);

-- Every appointment ever made, so that removing someone cannot hide who they
-- in turn appointed. Not readable by app users.
create table app.grant_history (
  journal_id uuid not null references public.journals (id),
  user_id uuid not null references auth.users (id),
  role text not null,
  granted_by uuid not null references auth.users (id),
  granted_at timestamptz not null default clock_timestamp()
);

-- Which listed address made each authorship conflict, so that removing one
-- co-author cannot lift a conflict that came from another.
create table app.author_conflicts (
  submission_id uuid not null references public.submissions (id),
  user_id uuid not null references auth.users (id),
  email text not null,
  primary key (submission_id, user_id, email)
);

-- The reviews each decision passed to the authors, fixed at that moment.
create table app.released (
  decision_id uuid not null references public.decisions (id),
  assignment_id uuid not null references public.review_assignments (id),
  primary key (decision_id, assignment_id)
);

-- The title and abstract as each round sent them. Reviewers read only their own.
create table public.rounds (
  submission_id uuid not null references public.submissions (id),
  round integer not null,
  title text not null,
  abstract text not null,
  primary key (submission_id, round)
);

-- Who may fill each file, and what actually arrived. Not readable by app users.
create table app.uploads (
  file_id uuid primary key references public.files (id) on delete cascade,
  registered_by uuid not null references auth.users (id),
  bytes integer,
  sha256 text,
  stored_at timestamptz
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
