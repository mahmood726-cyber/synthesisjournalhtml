# Reviews of 2026-11-27 and what was done

Three separate AI reviewers each took two viewpoints and used the running demo.
No person other than the owner has reviewed anything, and nothing was tried with
real users, a real screen reader or a hosted service. "Fixed" means changed and
covered by the local tests; the fixes have not been reviewed again.

## First-time author, and reviewer on a phone

| Finding | State |
|---|---|
| Every download was renamed `.txt` | Fixed. File types are checked by name only, not contents |
| A refused form erased what was typed | Fixed |
| Long reviews and forms vanished on reload | Fixed: text is saved in the browser. Files are not; consider shared computers |
| One refused co-author left a broken draft | Fixed: all authors are saved together or none |
| No way to check or undo files and co-authors | Mostly fixed. Saved files show their type, not their name |
| Decline and Send review were one tap | Fixed: both ask first |
| Results appeared off screen on a phone | Fixed |
| Closed requests still looked open | Fixed |
| Unclear what happens next | Partly: next step, dates and reference shown. No contact; "being reviewed" starts at the first invitation |
| Skip link left the page | Fixed |
| Small title box, relative dates, buttons below the abstract | Fixed. A very long pasted title is still cut at 500 characters |
| Hard wording; no way to write your name in your own script | Partly |

## Editor and journal manager

| Finding | State |
|---|---|
| Role changes could lock for ever | Mostly fixed. If every manager is conflicted on an open paper, one must be added by whoever runs the database |
| Declined or cancelled reviewers could not be asked again | Fixed; due dates can also be changed |
| Decisions could not be corrected | Fixed before publication. **Open: correction or retraction after publication** |
| Typed letters were wiped | Fixed |
| A declared conflict was invisible and the review still counted | Fixed |
| The desk did not show what needs action | Fixed, except unanswered invitations that are not yet late |
| Finding one manuscript among many | Search, open-only default, authors and dates added. **Open: paging for large journals** |
| Decided papers stayed in reviewers' queues | Fixed |
| Two editors only partly protected | **Open:** an invitation does not change the version, so a colleague's decision can overtake it |
| Withheld-paper alert could not be acted on | Partly: summarised, not linked |
| No handling editor or handover | **Open** |

## Security and accessibility

| Finding | State |
|---|---|
| Files could be added or swapped after submission and acceptance | Fixed in the rules. **A hosted file store must enforce `app.may_upload` and call `app.record_upload`** |
| A conflicted editor could be silently dropped from the author list | Fixed |
| A conflicted manager could act after acceptance or rejection | Fixed for people they appoint. **Open: appointing through a second manager** |
| Accepted text could be changed and published | Fixed: frozen at decision |
| Declared reviewer conflicts invisible | Fixed |
| Database row estimates reveal review volume | **Open.** To check on the hosted service |
| Unconfirmed addresses, reviewer list not enforced, dialog surviving Back, odd names | Fixed |
| Skip link, focus lost, page titles, dialog naming and default, narrow screens, upload on choose, co-author rows, "View as" | Fixed |
| Errors not tied to the field that caused them | **Open** |
| Screen reader behaviour, text spacing | **Not tested** |

## Later changes (same day)

Since these tables were written, the following open items were addressed and are
covered by local tests, without a further independent review: revised versions and
withdrawal; corrections and retractions; appointments traced through a second
manager; invitations overtaking a decision; unanswered invitations; paging for
long lists; handling editor; error messages marking the box at fault; reviewer
list and staff management; prepared e-mails; published file and public website.

## Still open

Sign-in and a hosted service, sending e-mail, row estimates revealing review
volume, linking the withheld-paper alert, screen reader and text-spacing testing,
translations, lifting an authorship conflict, a slow first load of the demo, and
the gaps listed in `docs/benchmark.md`.
