# Putting a journal online

Written 2026-11-27. These steps use Supabase. The same code is tested on a
Supabase service started on a build server (`.github/workflows/hosted.yml`), but
**nobody has yet followed this guide on a real hosted project**, so expect to
correct it. Menu names in the Supabase dashboard may have moved.

Do a trial run with invented people first. Do not put real manuscripts in it
until someone you trust has reviewed the access rules (see `docs/spec.md`).

## What you need

- A Supabase account and a new project. Choose its region with your data
  protection duties in mind, and read the plan's limits and backup terms.
- An e-mail sending service that gives you SMTP details, and a domain it may
  send from. Supabase's built-in sender only delivers to your own project team,
  a few messages an hour.
- A web host for plain files (for example Cloudflare Pages or Netlify).
- Node.js 20 or later on your computer.

## 1. Create the database, file store and upload function

In this folder, replacing `PROJECT_REF` with your project's reference:

```
npm install
npm run hosted:prepare
npx supabase@3.4.0 login
npx supabase@3.4.0 link PROJECT_REF
npx supabase@3.4.0 db push --remote --dry-run
npx supabase@3.4.0 db push --remote
npx supabase@3.4.0 functions deploy upload --no-verify-jwt --use-api
```

`--no-verify-jwt` is intended: the function checks each person itself, by asking
the database as that person. Use a new, empty project; these rules expect it.

## 2. Settings in the dashboard

| Where | Setting |
|---|---|
| Authentication, URL configuration | **Site URL** and the only **redirect URL**: your site's address, ending `/` |
| Authentication, sign-in providers, Email | **Confirm email: on.** Anonymous sign-ins off. No other providers |
| Authentication, email templates | Paste `supabase/templates/sign-in.html` into both "Magic link" and "Confirm signup" |
| Authentication, SMTP | Your e-mail service's details |
| Authentication, rate limits | Raise the e-mail limit to suit the journal |

**Confirm email must stay on.** The rules decide who may see a paper partly by
e-mail address. With it off, anyone could register somebody else's address and
be treated as that person.

## 3. Create the journal and its first manager

Build and publish the site (steps 4 and 5), sign in on it once with the
manager's address, then run this in the dashboard's SQL editor with your own
values:

```sql
insert into public.journals (slug, name, review_model)
values ('myjournal', 'My Journal', 'double_anonymous');
-- or 'single_anonymous', or 'open'

insert into public.journal_roles (journal_id, user_id, role)
select j.id, u.id, 'manager'
from public.journals j, auth.users u
where j.slug = 'myjournal' and u.email = 'manager@your-domain.org'
  and u.email_confirmed_at is not null;
```

The second statement must report one row. The manager adds editors and reviewers
on the **People** page, after each has signed in once.

## 4. Build the site

Use the **publishable** key (`sb_publishable_...`) from Settings, API keys. Never
the secret key; the build refuses it.

```
npm run build -- --url https://PROJECT_REF.supabase.co --key sb_publishable_xxx --journal myjournal --name "My Journal"
```

`--theme` may be `harbour`, `moss`, `plum` or `night`.

## 5. Publish it

Upload the contents of `dist/` to your web host. It must be served over `https`.
The folder includes a `_headers` file that Cloudflare Pages and Netlify read; on
other hosts set the same headers yourself.

## 6. Check it

With invented people and two browsers:

1. Sign in by the link, and by the code.
2. Submit a manuscript; download it back.
3. In a private window, confirm that a visitor cannot see it.
4. Invite a reviewer; confirm they can open only the copy with names removed.
5. Accept, publish, and open the article without signing in.

## 7. Automatic e-mail (optional)

Without this, editors send the prepared messages themselves. With it, invitations,
reminders, decisions and notices to the handling editor are sent for them. It
works with **Resend** or **Postmark**; the tests use a stand-in, and **it has not
been tried with either service's real system**.

1. At the e-mail service, verify your domain and make an API key.
2. Make a long random secret (at least 32 characters), for example with
   `node -e "console.log(crypto.randomUUID() + crypto.randomUUID())"`.
3. Put these in a file called `mail.env` **outside this folder**:

```
MAIL_SERVICE=resend
MAIL_API_KEY=your-api-key
MAIL_FROM=My Journal <journal@your-domain.org>
MAIL_SITE_URL=https://your-site-address/
MAIL_CRON_SECRET=your-long-random-secret
```

4. Give them to the service and deploy the function:

```
npx supabase@3.4.0 secrets set --env-file path/to/mail.env
npx supabase@3.4.0 functions deploy send-mail --no-verify-jwt --use-api
```

Then delete `mail.env`.

5. In the dashboard's SQL editor, run `db/hosted/schedule-mail.sql` after
   replacing `SERVICE_ADDRESS` with `https://PROJECT_REF.supabase.co` and
   `CRON_SECRET` with your secret.
6. Sign in to the journal as a manager and, under **Editorial desk, Messages**,
   choose **Send new messages automatically**.
7. Invite yourself as a reviewer from a test paper and check the e-mail arrives.

How it behaves:

- Only messages prepared after you switch it on are sent.
- A decision waits 15 minutes. Taking the decision back in that time stops it.
- A fault that would affect every message (wrong key, unverified domain, quota)
  leaves them waiting and shows the reason on the Messages page.
- Other failures are tried up to eight times, ten minutes apart. Then the page
  shows **Not sent**, with the reason.
- With Postmark, a connection lost at the wrong moment can send a message twice.
- "Sent" means the e-mail service accepted it, not that it arrived. Watch the
  service's own bounce reports.
- Reminders are still prepared only when an editor asks for them.

## Updating later

```
git pull
npm run hosted:prepare
npx supabase@3.4.0 db push --remote
npx supabase@3.4.0 functions deploy upload --no-verify-jwt --use-api
npx supabase@3.4.0 functions deploy send-mail --no-verify-jwt --use-api   (if used)
npm run build -- (the same options as before)
```

Back up the database and the file store before an update.

## What the hosted service does not do yet

- No automatic reminders, and no notice to anyone of a new submission.
- No second sign-in factor, even for managers.
- No limit on how many files or papers one person may create, beyond the
  service's own limits and 20 MB a file.
- File contents are checked only by their opening bytes. There is no virus scan.
- Replaced files are deleted at the next successful upload, not at once.
- A published file's address stays readable while its article record exists,
  including after a retraction (which is shown beside it).

## If keys leak

Rotate the secret key in the dashboard at once. If you set it by hand for the
functions (`PJ_SECRET_KEY`), update that too. For a leaked e-mail key, replace it
at the e-mail service and set `MAIL_API_KEY` again. For a leaked mail secret, set
a new `MAIL_CRON_SECRET` and update `plainjournal_mail_secret` in the vault. The
publishable key is meant to be public.
