# Working in the journal with an API key

Written 30 November 2026. For the self-contained server only: the browser demo
has no server, and the hosted (Supabase) edition has no keys of this kind.

## Make a key

Sign in, open your account page (your address, top right), and under "API keys"
say what the key is for, whether it may only read, and how long it lasts. The key
is shown once. It starts `pjk_`.

## What a key can do

A key acts as the person who made it. The database applies the same rules as for
that person on screen, so a manager's key can do what the manager can do, and an
author's key what the author can do.

| | Key that may do all you can | Key that may only read |
|---|---|---|
| Read records and files | Yes | Yes |
| Change records, upload files, invite people, send to Crossref | Yes | No |
| Change a password, make or revoke keys | No | No |
| Mail settings, backups, restore, updates | No | No |

The last row is done on the server itself (`sudo plainjournal …` and
`settings.json`).

## Asking

Send the key in the `Authorization` header, never in an address. Requests with a
body are `POST` with `Content-Type: application/json`.

| Request | Body | Answer |
|---|---|---|
| `POST /api/functions` | `{}` | `tables`, and each function with its arguments |
| `POST /api/select` | `{"table": "submissions", "where": {}}` | `rows` |
| `POST /api/rpc` | `{"fn": "…", "args": {…}}` | `value` |
| `GET /api/file?path=…` | | the file |
| `PUT /api/file?path=…` | the file's bytes | after `add_file` has given the path |
| `POST /api/invite` | `{"email": "…", "role": "author"}` | a link, or `sent` |
| `POST /api/usage` | `{}` | views and downloads (staff) |
| `POST /api/crossref/status`, `send`, `check`, `lookup` | see `docs/crossref.md` | |
| `POST /api/pmc/status`, `check` | `{}`, or `{"language": "en"}` | whether PubMed Central's checks can run; every published file's result (managers and editors; a key that may only read is enough) |

A refusal has a status of 400 or more and a `message` in plain words. 401 means
the key is unknown, revoked or out of date; 403 that this key or person may not.

### From a command line

```
read -rs PJ_KEY   # paste the key; it is not shown or kept in the history
curl -sS https://journal.example.org/api/select \
  -H @- -H 'Content-Type: application/json' \
  -d '{"table": "journals"}' <<< "Authorization: Bearer $PJ_KEY"
```

### From an HTML page

`app/api.html` with `app/api.js` is a complete example, served by the journal at
`/app/api.html`. It asks for the key and keeps it only while the page is open.

```
const answer = await fetch('/api/select', {method: 'POST', credentials: 'omit',
  headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
  body: JSON.stringify({table: 'journals'})});
const {rows} = await answer.json();
```

**A page on another website, or an HTML file opened from a disk, is refused.**
The journal accepts requests from its own pages and from programs. Allowing named
outside addresses has not been built.

## Keeping keys safe

- **Never write a key into a page, a script that is shared, or a repository.**
  Whoever has it can act as you until it is revoked.
- Give each program its own key, the shortest life that will do, and "only read"
  where that is enough.
- A key of a manager that may change things can appoint other people, including
  managers. Revoking the key does not undo what it did.
- Changing or resetting your password revokes all your keys.
- Making and revoking a key are written in the journal's history. What a key then
  does is recorded under its owner's name, not marked as done by a key.
- Only a fingerprint of each key is kept, so a copy of the data opens nothing.
  A person may hold 20 keys; each lasts at most 365 days.
- There is no separate limit on how fast a key may ask.
- Keys have had no independent security review.
