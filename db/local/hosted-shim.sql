-- Stands in for what a hosted Postgres service (Supabase style) provides before
-- our migrations run, including its generous default grants. For tests and the
-- in-browser demo only; a hosted project must never run this file.
create role anon nologin;
create role authenticated nologin;

create schema auth;
-- As loose as the hosted service: the address may be missing or repeated.
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

grant usage on schema auth, public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
