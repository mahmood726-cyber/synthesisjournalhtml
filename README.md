# plainjournal (working name)

Early work on a journal system: plain HTML in front of a secure hosted store.

**What exists:** the access rules for submission, peer review, revision and
publication; screens for authors, reviewers, editors, managers and the public;
import of published articles from OJS; an export of the public journal as plain
web pages, with files for DOAJ and Crossref; and a demo that runs the rules
inside your browser. See `docs/benchmark.md` for what OJS and Janeway do that this
does not. Nothing is deployed and it has not been run on a
hosted service. **Do not put real manuscripts in it.**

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
npm test             # access rules, in-memory Postgres (about two minutes)
npm run test:ui      # one manuscript's journey in Edge (set BROWSER_CHANNEL=chrome for Chrome)
npm run test:teeth   # weakens rules in turn; some test must fail for each
```

`db/migrations/` holds the rules. `db/local/hosted-shim.sql` imitates a Supabase
style service for tests and the demo. `app/store.js` is the only part of the
screens that knows where data lives. See `docs/spec.md` for scope and limits.
