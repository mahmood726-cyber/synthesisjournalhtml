# plainjournal (working name)

Early work on a journal system: plain HTML in front of a secure hosted store.

**What exists:** the database access rules for submission and peer review, and
tests that try to break them. There are no screens yet, nothing is deployed, and
it has not been run on a hosted service. Do not put real manuscripts in it.

```
npm install
npm test             # access tests, in-memory Postgres (about a minute)
npm run test:teeth   # weakens rules in turn; tests must fail (about 15 minutes)
```

`db/migrations/` holds the rules. `tests/hosted-shim.sql` imitates a Supabase
style service and is for tests only. See `docs/spec.md` for scope and limits.
