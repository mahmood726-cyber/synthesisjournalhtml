-- Accounts for the self-contained server. A hosted service brings its own, so it
-- never runs this file. Nothing here can be reached by app users: only the server
-- itself reads and writes it.

-- One account per address
create unique index accounts_one_per_address on auth.users (lower(trim(email)));

create table local.passwords (
  user_id uuid primary key references auth.users (id),
  hash text not null
);

-- Only a fingerprint of each token is kept, so a copy of the data signs nobody in
create table local.sessions (
  token_sha text primary key,
  user_id uuid not null references auth.users (id),
  created_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz not null default clock_timestamp()
);

-- One-time links: to make an account, or to choose a new password
create table local.links (
  token_sha text primary key,
  email text not null,
  purpose text not null check (purpose in ('join', 'reset')),
  expires_at timestamptz not null,
  used_at timestamptz
);
