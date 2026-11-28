# Security review of 2026-11-28 (commit 090f8ed)

Three separate AI reviewers each took one part of the code: the web server, the
database rules, and the browser code with the installer and hosted functions.
**No person has reviewed it, and this does not replace an independent review by
one.** Nothing was run on Linux, behind Caddy, on a hosted service, with a real
mail account or with a real domain.

Before the review: `npm test` 217/217 and `npm run test:ui` 28/28.

## Status after the fixes (same day)

The tables below describe the code **as reviewed**. Changes were then made for
every item listed. `npm test` 275/275, `npm run test:ui` 28/28 and
`npm run test:package` 2/2 pass on the merged code, and a journal made with the
reviewed version opened and worked after updating. The attack scripts that could
be re-run against the merged code no longer succeeded: H1, H2, H3 (uploads,
downloads, bad links), M1-M8 and the database items. M9, M10, M11 and the low
browser and installer items rest on new tests; the Linux installer tests ran on
GitHub.

**The fixes have had no independent review**, by a person or otherwise.

What is only partly solved:

- H3: tested on Windows only, with no load test and not behind Caddy. Signed-in
  users can still hold up to 48 MB of large requests, large query answers are
  built in memory, and one determined sender could fill the 2,000-connection
  limit.
- H2: a request already past its sign-in check at the instant of a reset can
  finish. Changing a password from the account page cancels no waiting links; a
  reset by link cancels them all.
- M5: guesses per account can now reach 300 in 15 minutes (was 60). Someone with
  about 90 addresses can still lock the owner out on a new address; an e-mail
  link or `reset-password` still works.
- M6: two addresses can use up the hourly allowance of mail to unknown
  addresses; many addresses knowing 20 or more accounts can use up the one for
  resets.
- Database limits left open are under "Not covered" in `docs/spec.md`.

"Checked" says what was done after the reviewer reported:

- **Re-run**: the reviewer's proof was run again on this Windows PC, on throwaway
  data, and gave the same result.
- **Read**: the code was read again; not run.
- **Reviewer only**: not checked again.

No critical problem was reported, and no way to read or change data directly past
the database access rules.

## High

| No. | Problem | Where | Fix | Checked |
|---|---|---|---|---|
| H1 | One sign-in request with no account freezes the whole server: 1 MB of combining marks stalled it about 4 minutes (320 KB: 19 s). The password is normalised before any length check | `server/accounts.mjs:45,116,128` | Require a string of at most 200 characters before anything else; small body limit on sign-in and link routes | Re-run |
| H2 | A password reset does not remove someone who knows the old password: sign-ins in flight kept 24 live sessions, and a looping password change undid the reset in 5 of 5 tries | `server/accounts.mjs:115-134` | Update the hash only if unchanged, then delete sessions, in one transaction; create sessions only for the hash that was verified | Re-run |
| H3 | Anonymous requests can exhaust memory: peaks of about 1.6 GB (suggested server: 2 GB); pages took 40 s during a flood of bad link requests. 40 parallel uploads to one place by one author reached 1.1 GB | `server/accounts.mjs:161`, `server/http.mjs:33-43`, `server/public-site.mjs:50`, `server/files.mjs:46,81` | Check the token before hashing; limit concurrency; claim the upload place before reading; stream downloads; shorter timeouts | Re-run, except the uploads (reviewer only). A crash for lack of memory was not produced |

## Medium

| No. | Problem | Where | Fix | Checked |
|---|---|---|---|---|
| M1 | Queued authors-to-editor messages still go to an editor who has since declared a conflict, lost the role or become a reviewer; this can break double anonymity | `db/migrations/0012_editorial.sql:259-263`, `0010_mail.sql:96-99` | Mark staff recipients; re-check permission for every staff message at sending | Re-run |
| M2 | No limit on co-authors: one submission with 3,000 addresses queued 3,001 e-mails at rejection, 6,002 after one reply, carrying the submitter's title and link | `db/migrations/0003_actions.sql:40-57`, `0006:154-160`, `0012:57-61` | Cap authors; keep links and titles out of mail to unconfirmed addresses | Re-run |
| M3 | Keywords and section can change after acceptance without changing the version; authors can change them during revisions without sending one | `db/migrations/0011_sections_issues.sql:115-125` | Bump the version; no changes once accepted; take revision changes with the revision | Re-run |
| M4 | The sign-in limiter can be emptied with about 10,000 cheap requests (15 s), reopening blocked accounts | `server/accounts.mjs:60,112-116` | Check types first; never evict a live block; add a limit per address | Re-run |
| M5 | A stranger with 8 addresses can lock the manager out, repeatedly | `server/accounts.mjs:70,113` | Group IPv6 by /64; delay instead of block, or exempt a known device | Re-run |
| M6 | With mail on, strangers can make the journal send about 100 messages an hour to addresses they choose, which then blocks all resets and invitations | `server/http.mjs:54-58,206-208` | Separate allowances for strangers, resets and invitations | Re-run |
| M7 | Asking for an e-mail link replaces a pending invitation with one that has no role | `server/http.mjs:209-210`, `server/accounts.mjs:142` | Reissue with the same role, name and inviter | Re-run |
| M8 | A failed backup leaves its partial copy, and at start-up stops the journal | `server/database.mjs:135-150`, `server/main.mjs:62` | Clean up; do not stop start-up; check free space | Re-run (locked file) |
| M9 | The installer, as root, writes and changes ownership through a path the service user controls, so a taken-over service could change other files | `scripts/install.sh:73-81,166,197` | Do these steps as the service user; refuse links | Read; not run on Linux |
| M10 | A text `port` in the service-writable settings goes unchecked into the web server's configuration | `scripts/install.sh:81,96` | Require a number in range before writing anything | Read (reviewer ran the lines) |
| M11 | The Linux package built on Windows is world-writable; unpacked in a shared folder, another local user could alter what root runs | `scripts/package.mjs:119-125` | Set file modes in the archive and test them; or build on Linux | Re-run (archive listing) |

## Low

Database (all re-run):

- A conflicted manager can still change contact address, mail wording and review
  questions that reach reviewers of that manager's own paper (`0007`, `0010`,
  `0012`).
- A manager role traced to the paper's author can lift a conflict (`0003:602`).
- A reviewer later made manager can learn which staff are conflicted on that paper
  (`0003:571-594`).
- A file can be recorded after the decision has closed it (`0003:130-138`).
- Any signed-in account reads every journal's review questions (`0012:79`).
- Visitors read descriptions of issues with nothing published (`0011:38`).
- Account lookup happens before the permission check (`0006:20,48`).
- A cancelled invitation is still sent if the reviewer's address changed
  (`0006:142-144`).
- Deleting a section reveals that a draft uses it (`0011:67-69`).

Web server:

- Anyone can use up the set-up code attempts (`http.mjs:126`). Re-run.
- Unexpected errors log full queries and parameters (`http.mjs:348`). Reviewer
  only.
- A password reset leaves earlier invitation links usable (`accounts.mjs:132-181`).
  Reviewer only.

Browser code, installer and hosted functions (all reviewer only):

- Spreadsheet export can yield a formula where the separator is a semicolon
  (`app/report.js:338-341`).
- A control character in an abstract or name breaks the news feed
  (`app/site.js:7-8`).
- Hosted upload does not re-check permission after receiving the file
  (`supabase/functions/upload/handler.js:48-79`).
- A repeated update can overwrite the copy kept for going back
  (`scripts/install.sh:59-69`).
- The hosted sign-in page shows any error text put in its address
  (`app/hosted-auth.js:148-152`).
- The import's DOCTYPE refusal reads only the first 4,000 characters; one pattern
  is slow on long space runs (`app/ojs-import.js:218,254`).
- `.gitignore` does not cover `*.env`.

## Reported sound

No script injection found in the screens or public pages; no path traversal,
injection from requests, cross-site request forgery or direct account takeover
found; every public table has row-level security; visitors can run no function.

## Not covered

Real Linux, systemd, Caddy, Supabase and mail; restoring a hostile backup;
simultaneous database use; upgrading filled older data; large journals; screen
readers; weaknesses in third-party packages.
