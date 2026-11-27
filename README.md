# plainjournal (working name)

Early work on a journal system: plain HTML in front of a secure hosted store.

**What exists:** the access rules for submission, peer review, revision and
publication; screens for authors, reviewers, editors, managers and the public;
import of published articles from OJS; an export of the public journal as plain
web pages, with files for DOAJ and Crossref; a connection to Supabase (sign-in by
e-mail, data, file upload and a site build); optional automatic e-mail through
Resend or Postmark; and a demo that runs the rules inside
your browser. See `docs/benchmark.md` for what OJS and Janeway do that this does
not. The connection is tested against a Supabase service started on a build
server. **Nothing is deployed, no real hosted project has been used, and the new
code has had no independent review. Do not put real manuscripts in it.**

To run it on Supabase instead of your own computer, see `docs/hosting.md`.

## Install it on one computer

```
npm install
npm run package      # makes dist-local/plainjournal-windows.zip
```

Unzip that on a Windows computer and double-click "Start plainjournal". It holds
everything: Node, the database, accounts, files, backups and optional e-mail
through any mail account. No outside service is needed. It is reachable from that
computer only. See `docs/install.txt`. From a copy of this folder, `npm run
journal` does the same.

## Try the demo

Double-click `start-demo.cmd`, or run:

```
npm install
npm start            # then open http://127.0.0.1:8000/
```

Use "View as" to switch between invented people. The demo shows how the system
behaves. It does not show that a hosted service would be secure: in the demo,
everything, including the other people's records, is inside your own browser.

## Tests

```
npm test             # rules and adapters, in-memory Postgres (about two minutes)
npm run test:hosted  # needs a local Supabase service; runs on GitHub (needs Docker)
npm run test:ui      # journeys in Edge (set BROWSER_CHANNEL=chrome for Chrome)
npm run test:package # builds the Windows install and runs it
npm run test:teeth   # weakens rules in turn; some test must fail for each
```

`db/migrations/` holds the rules. `db/local/hosted-shim.sql` imitates a Supabase
style service for the tests, the demo and the self-contained server (`server/`). Only
`app/store.js` (demo), `app/server-store.js` (self-contained) and
`app/hosted-store.js` (hosted) know where data lives. See `docs/spec.md` for scope
and limits.
