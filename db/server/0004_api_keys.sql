-- API keys: a way for a program, or a page somebody has written, to act as one
-- person without their password. A key may do what that person may do and no
-- more. Like sessions, only the server reads these records, and only a
-- fingerprint of each key is kept.
create table local.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  name text not null check (length(name) between 1 and 100),
  token_sha text not null unique,
  -- The last characters, so that a person can tell their keys apart
  hint text not null,
  read_only boolean not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index on local.api_keys (user_id);
