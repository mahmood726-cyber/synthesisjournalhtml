-- An invitation can carry the part the person will play, so that adding someone
-- is one step. It is given, through the same rules as any appointment and in the
-- inviter's name, when the account is made.
alter table local.links
  add column role text check (role in ('reviewer', 'editor', 'manager')),
  add column name text check (length(name) <= 200),
  add column invited_by uuid references auth.users (id);
