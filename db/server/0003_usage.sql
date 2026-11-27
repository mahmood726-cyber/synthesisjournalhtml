-- How often published articles are read, counted by the server itself. Only
-- totals per article and day are kept: nothing about who read them.
create table local.usage (
  day date not null,
  submission_id uuid not null references public.articles (submission_id),
  views integer not null default 0,
  downloads integer not null default 0,
  primary key (day, submission_id)
);
