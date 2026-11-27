# plainjournal: specification (working name)

Dated 2026-11-27. Status: step 1 done, and step 2 screens built, both on a local imitation. Nothing
is deployed; the hosted service part of step 2 is not started.

## Aim

A journal system for small and mid-sized open-access journals that is plain HTML
and JavaScript in front of a hosted secure store, with no server to install or
patch. "Better" is claimed only where a measurement or test below shows it.

## Architecture

| Part | What it is |
|---|---|
| Public journal | Static HTML pages, JATS and PDF, stable addresses |
| Dashboards | Static HTML and JavaScript; shows only what the store returns |
| Secure store | Hosted Postgres with sign-in, row-level security, private files |
| Small functions | Reminders, OAI-PMH, deposits; hold the secrets |

The store enforces every rule. Pages are assumed to be alterable by their user.
Supabase is the intended first host; it has not been set up or tested.

## Rules the store enforces

- App users read tables only through row-level security and change nothing
  directly. Each change is a named function that checks permission and logs.
- Authors read their own papers. Feedback comes only through `author_feedback`,
  only after a decision, without reviewer identity, private notes or
  recommendation, and without reviews by anyone who then declared a conflict.
- Reviewers read only assigned papers; files only after accepting; under
  double-anonymous review only the anonymised file and no author records.
- Editors and managers read only their journal, never drafts.
- Conflict of interest (author by account or e-mail, or declared) is permanent,
  except that removing a co-author from a draft removes that entry's conflict. It
  removes all editorial and reviewing access, and any role given by a conflicted
  person never opens that paper.
- Staff, reviewers and authors need a confirmed e-mail address.
- Only invited members of the journal's reviewer list can review. Journal staff
  cannot review in double-anonymous journals, and anyone holding a review of a
  paper has no editorial access to it.
- Only a manager grants roles; each journal keeps a manager. A manager conflicted
  on a paper that is undecided or awaiting publication cannot change roles.
- All authors are saved together. A file can be filled once, by whoever
  registered it; authors only while drafting. Submission needs real, different
  files.
- Text and files are frozen at the decision. A decision can be taken back until
  publication. A decision closes open review requests and is refused if the
  reviews changed since the editor looked, or if the version is stale.

## Not covered by step 1

- Hosted service behaviour: sign-in, two-step verification, file storage
  policies, the API layer, backups.
- Hidden author names inside uploaded files, titles or abstracts.
- Linking a co-author's account to a paper (needs a verified e-mail).
- Resubmission after "revisions requested"; withdrawing a paper.
- Lifting a declared conflict; correcting or retracting a published article.
- Rate limits, data deletion and retention duties.
- A conflict hidden behind a different e-mail address and not declared,
  including plus-addresses and provider aliases.
- A manager appointing a friend or a second account BEFORE submitting. The log
  records the grant; it cannot prevent it.
- An author listing editors as co-authors shuts them out of that paper, and can
  freeze a listed manager's role changes until it is decided. This is reported,
  not prevented. A journal with one manager needs a second for these cases.
- Addresses outside printable ASCII are refused.
- Unverified against a real hosted service: row estimates (`count=planned`) may
  reveal how often a value occurs in rows the caller cannot read; two locking
  rules cannot be tested on a single-connection database; table ownership and
  default grants differ from the imitation.
- File storage (step 2) must not show uploader details to reviewers, must serve
  only the permitted file kind, must forbid overwriting after submission, and
  submission must check that the file really exists.
- Deleting accounts that records refer to.

## Independent review of step 1 (2026-11-27)

A separate AI reviewer proved these against the first version, now fixed with
tests: lifting a conflict by changing e-mail or having none; managers reading
drafts in the log; a conflicted manager replacing editors; temporary database
objects running with owner rights (needs direct SQL access); invisible characters
in addresses; staff reviewing double-anonymous papers; unseen reviews released
with a decision; version numbers and log numbering revealing activity; false log
entries. Its attacks were replayed and blocked. Authors shutting out editors is
now reported to managers, not prevented. Row estimates remain unverified.

The fixes have not had a second independent review, and no person has reviewed
the rules.

## Targets and how they are measured

| Target | Measure | Status |
|---|---|---|
| Rules hold | `npm test`, `npm run test:teeth`, independent review | local: 57 tests pass; weakened rules caught (15 in a full run, the 2 newer ones run separately); hosted: not run |
| Setup under 30 minutes | A non-technical person follows the guide, timed | not started |
| Submission under 5 minutes | Timed with new users, same task in OJS | not started |
| Reviewer accepts in 2 actions, phone friendly | Browser test and user trial | not started |
| Accessibility WCAG 2.2 AA | Automated checks and keyboard review | not started |
| Everything exportable | One action; re-import into an empty site | not started |

## Step 2 screens (local, 2026-11-27)

Author, reviewer, editor and public pages for submit, invite, review, decide and
publish. `npm run test:ui` (11 tests, Edge) passes, including: no author names on
the reviewer's page, a conflicted editor not listing the paper, typed HTML shown
as text, no outside requests, and fit on a phone in dark and right-to-left looks.

Not built: sign-in, inviting people or adding reviewers, e-mails and reminders,
resubmission after revisions, a published file (only title, abstract and authors
become public), editing or deleting drafts, translations (right-to-left is a
layout preview with English text), and any accessibility audit: only form labels
are checked; keyboard use and screen readers are untested.

The reviewer list and publication rules (migration 0004) have not had the
independent review.

## Second review round (2026-11-27)

Findings and their state are in `docs/reviews.md`.

## Order of work

1. **Access rules** and tests that try to break them. Done when the tests pass,
   every weakened rule is caught, and review findings are fixed or recorded.
2. **One manuscript journey** with author, reviewer and editor screens, on a
   real hosted test project, with the access tests run against it.
3. Reminders and the public journal site.
4. Open checks (DOIs, retractions, trial registration, recalculation) and one
   living article.
5. Themes including right-to-left, OAI-PMH, Crossref and DOAJ exports, review
   exchange (COAR Notify), import of one real journal, timed comparison.

AI features, if added, are optional, never decide anything, and send no
confidential manuscript to an outside service without permission.

## Other systems (web research 2026-11-26, vendor pages, not hands-on)

| System | Noted strengths |
|---|---|
| ScholarOne | AI editor summaries, partner integrity and reviewer-matching tools |
| Editorial Manager | Configurable workflows, reports, one-page submission |
| eJournalPress | Image integrity screening integration |
| OJS 3.5 | Redesigned dashboard, reviewer suggestions, invitations, ORCID |
| Janeway | Several anonymity models, typesetting, JATS, HTML, PDF |
| Kotahi | Publish-review-curate, COAR Notify |

Not matched here: cross-publisher duplicate and paper-mill detection (STM
Integrity Hub, access by approval and fee), specialist image screening, vendor
support and track record.

Sources: https://www.silverchair.com/products/scholarone-manuscripts/ ,
https://www.ariessys.com/solutions/editorial-manager/ ,
https://imagetwin.ai/posts/imagetwin-is-now-integrated-with-ejournalpress-ejp/ ,
https://pkp.sfu.ca/2025/07/16/ojs-3-5-enhanced-features/ ,
https://janeway.systems/ , https://elifepathways.org/blog/post-24-08-26/ ,
https://stm-assoc.org/integrity-hub/

## Reuse and net-new

Portfolio search (`find-related-repos.py`, manifest generated 2026-04-27, so
possibly stale): no related journal system; the matches were token-only.

Candidates for later steps, not used yet and not yet inspected for fit:
the chart kit in the `e156` repository (`flagship/kit`), `ojs-reference-check` (DOI and
retraction checks, PHP), `repro-checker` (recalculation; no licence file seen),
`ojs-bug-repro` (OJS export knowledge for migration).

Net-new: all of step 1. No OJS, Janeway or other system's code is copied.

## Fixed in code versus live

| Item | Fixed or live |
|---|---|
| Review models, statuses, roles, recommendations | Fixed in the schema |
| People, journals, papers in tests | Made up, created per test run |
| Hosted-service grants and `auth.uid()` | Imitated by `tests/hosted-shim.sql` |
| Comparison table | Fixed text from research on the date above |

## Open decisions

- Name.
- Licence (no licence file yet).
- Hosting region and provider terms, to be checked before any real data.
