# plainjournal: specification (working name)

Dated 2026-11-27. Status: step 1 done; step 2 screens and Supabase connection
built and tested against a Supabase service on a build server. Nothing is deployed
and no real hosted project has been used.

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
Supabase is the first host. Sign-in is by e-mailed link (PKCE) or code. Browsers
read tables and call functions directly; they can only download from the file
store. One function (`supabase/functions/upload`) writes to it, after asking the
database as the person, checking the file and taking its fingerprint. Another
(`supabase/functions/send-mail`), called every minute with a shared secret, sends
the messages that are due. Setup: `docs/hosting.md`.

## Self-contained server

The default way to run it. One folder holds Node, the program, an embedded
Postgres (PGlite), manuscript files and backups; data is kept outside the program
folder. The same migrations and read rules apply as on a hosted service. Accounts
use scrypt password hashes, sessions that end after 12 idle hours, and one-time
links; without e-mail a manager passes invitation links on, and passwords are
reset only from the computer itself. It listens on 127.0.0.1 only, checks the
Host and Origin of requests, and writes files after the same upload rules. It
limits sign-in tries, e-mail, request sizes, waiting times and work done at once
(`docs/server.md`); these limits have not been load tested. One program at a time
may open the data. A backup is made daily and before updates.

On a server, `scripts/install.sh` sets it up as a service behind Caddy, which
obtains the HTTPS certificate; set-up then needs a code only the installer sees.
It serves the public journal as plain pages at `/journal/`, answers OAI-PMH at
`/oai` once the journal has a contact address, and counts views and downloads
without recording who. The install is tested on a fresh Ubuntu machine with a
certificate made there.

Not covered: a real server and domain, a second sign-in factor, signed installer,
packaged installs for Mac, power-cut durability (tested only by killing the
program), large journals (the database does one thing at a time), copying backups
off the machine, and any independent security review. A manager who invites a new address without e-mail
holds the link and could use it: that account is only as trustworthy as the
manager.

## Rules the store enforces

- App users read tables only through row-level security and change nothing
  directly. Each change is a named function that checks permission and logs.
- Authors read their own papers. Feedback comes only through `author_feedback`,
  only after a decision, without reviewer identity, private notes or
  recommendation, and without reviews by anyone who then declared a conflict.
- Reviewers read only assigned papers, with the title and abstract as sent in
  their own round; files only after accepting; under double-anonymous review only
  the anonymised file and no author records. A journal's review questions are
  read by its staff and by someone with an unfinished review request from it
  (those in use only).
- Editors and managers read only their journal, never drafts. Removing a section
  that only drafts use takes it off those drafts, and does not say they exist.
  Visitors read words about an issue only once something is published in it.
- Conflict of interest (author by account or e-mail, or declared) removes all
  editorial and reviewing access. Removing a co-author from a draft lifts only the
  conflicts that came from that address. A manager can lift a declared conflict,
  unless the person who declared it appointed them, or the lifting manager's own
  manager role traces back to someone conflicted on that paper. The report of
  papers that some staff may not handle leaves out any paper the reader was asked
  to review and took on.
- A role that traces back to an author of the paper never opens it. A role given
  after someone declared a conflict, tracing back to them, never opens it either.
- Staff, reviewers and authors need a confirmed e-mail address.
- Only invited members of the journal's reviewer list can review. Journal staff
  cannot be invited to review, and anyone who agreed to review a paper has no
  editorial access to it.
- Only a manager switches automatic e-mail on, and only later messages are sent.
  Decisions wait 15 minutes. The handling editor, while eligible, is told of a
  revised version or a withdrawal. Only the service can take messages to send.
- Every waiting message to an editor is checked again when it is sent. Once its
  reader no longer handles the paper (conflict, lost role, review request, new
  handling editor, unconfirmed address) it is not sent, nor offered for sending
  by hand. A review request that has ended is removed even if the reviewer's
  address has changed.
- A manuscript lists at most 100 authors; imported articles may list more. Mail
  to a co-author's address that no confirmed account holds leaves out the title.
- Messages between authors and editors are read only through a function that does
  not say which person wrote. Reviewers never see them. A manager sets sections,
  review questions and e-mail wording; answers to review questions go to editors.
- Only a manager imports published articles. Each is marked publicly as
  imported, needs a past publication date, and cannot be imported twice.
- A manager may ask each section for an abstract under set headings (one of
  three fixed sets, each recognised by the XML files) and of no more than 50 to
  1000 words, headings not counted. Both are off until chosen. They are checked
  when a draft is sent and with every revision, against the section the paper is
  then in; imported work and versions already sent are left alone. Authors may
  change a draft's abstract.
- Appendices: up to ten files of up to 5 MB each (PDF, Word, Excel, CSV, text,
  PNG, JPEG) belong to one version, beside the manuscript. Its authors add and
  remove them while it is a draft or being revised, and an editor while it is
  accepted and unpublished; a revision carries none over. Under double-anonymous
  review a reviewer sees one only after an editor has released it, since nothing
  checks it for names; otherwise a reviewer who accepted sees them. Publication
  lists all of the accepted version's, and anyone may then open them. They are on
  the public pages, in the article XML as supplementary material and in the
  PubMed Central package. A proof names them, and an approval covers their
  contents. The EPUB and the print layout do not list them.
- The website's own design (where no look is chosen) opens the front page with
  the newest article that is not retracted, or says the first issue is in
  preparation; then lists open sections with what each asks, the steps from
  submission to publication and what readers can rely on. Every such statement
  is the journal's own words or follows from the program and its review model.
  In the self-contained edition, a visitor who is not signed in and opens the
  plain address is taken to the public website; addresses with "#" open the
  journal's own screens.
- A manager may have a section require a completed reporting checklist (CONSORT,
  PRISMA, STROBE or CARE), attached as an appendix to every version sent. The
  program holds none of their wording: authors get each from the guideline's own
  website. Whether it is filled in, or filled in truthfully, is not checked.
- A version is sent only with its statements (ethics and consent, data, AI use,
  trial registration, funders, corresponding author, each author's CRediT roles,
  and at first a short checklist) and with every author's name in parts, or said
  to be a single name. A revision for which nothing new was saved carries the
  statements of the version before. Imported and already accepted work is not
  asked.
- On the screens, one box confirms the listed checklist items, and every item is
  recorded. Each author's roles are picked from one box of starting sets, which
  fills them only when somebody picks it, or ticked one by one in a list kept
  closed; the roles that will be published are written out beside it. The sets:
  "Led the work" (conceptualization, methodology, writing the original draft,
  review and editing), "Did research and revised the text" (investigation, review
  and editing), "Supervised the work" (supervision), "Obtained the funding"
  (funding acquisition), and "Same as the author above".
- Statements, cover letters, and suggested and opposed reviewers are read only by
  the authors and the paper's editors, who see them once that version is sent.
  Reviewers read none of them under any review model. Notes to the editor are
  never published or e-mailed; the corresponding author's address is published
  only if the authors say so. The box that says so starts unticked; a choice
  saved earlier is kept, and no recorded choice means no.
- A version's languages (the main one, and titles, abstracts and keywords in
  others) are read as its title and abstract are: authors, the paper's editors
  once sent, and reviewers of that version. Authors save them while they may
  change the paper; editors may correct them until publication.
- Reviewer expertise is read by staff and its owner. Suggestions are ranked on the
  editor's screen from records that editor can already read.
- A manuscript number (abbreviation, year, place in that year) is given when first
  sent. Reviewers are not given it. Authors and editors can tell from it roughly
  how many manuscripts arrived, and a gap shows that one exists which they cannot
  open.
- Decision letter wording is set by a manager with no conflicting paper open. The
  title is never filled in, because the letter goes to every listed address.
- The desk check is recorded by the paper's editors, read only by them, and
  written into the decision record.
- A proof is sent by an editor of an accepted paper: a numbered copy of the
  article as publication would record it (full text, or else the PDF, with the
  statements and licence), with a due date. Its authors and the paper's editors
  read it; reviewers do not. It includes the main language and the titles,
  abstracts and keywords in further languages. One author account answers, once for each proof: the
  corresponding author where an account is linked to that name, otherwise the
  author who submitted. An approval is refused if the article has changed.
- Publishing without an approval of the article exactly as recorded needs a typed
  reason, which goes into the decision record. Volume, issue, pages, DOI and date
  are not part of a proof. Taking a decision back closes its proofs.
- Competing interests are asked for every version sent. A revision that says
  nothing new keeps the last statement.
- The copyright holder of a published article is never changed. Where none was
  recorded, a manager who may edit the article records it once.
- Only a manager grants roles; each journal keeps a manager. A manager conflicted
  on a paper that is undecided or awaiting publication cannot change roles, the
  journal's name or contact address, e-mail wording or review questions.
- All authors are saved together. A file can be filled once, by whoever
  registered it, and only if they may still fill it when the contents arrive;
  authors only while drafting or revising. Submission needs real, different
  files.
- Text, files, section and keywords are frozen at the decision. A change to
  section or keywords makes a new version; after submission authors make one only
  by sending a revision. A decision can be taken back until publication. A
  decision closes open review requests and is refused if the reviews changed
  since the editor looked, or if the version is stale. The comments released to
  authors are fixed at that moment.

## Automatic steps

Off until a manager switches them on, and only in the self-contained server
edition. The rules, switches, states and limits are in `docs/automation.md`. In
short:

- The database refuses to switch them on where no server has announced that it
  runs the checks.
- The program's own steps (taking a report, returning, inviting, ending an
  unanswered invitation) can be run by the server alone, and again without doing
  anything twice.
- An automatic return is a request for revisions made by nobody; no automatic step
  can reject or accept. An editor can overrule each outcome.
- Authors read the authors' report only. Editors read the editors' report for
  manuscripts they may handle, and learn the title of another manuscript in it
  only if they may open that one.
- A first submission under automatic invitations needs the promise to review, in
  the words shown, recorded with its date. A person who pauses or leaves the
  reviewer list cannot be invited by anyone.

## Not covered

- A real hosted project: not yet tried. Two-step verification and backups: not
  built. The service's own settings (above all "Confirm e-mail" on) are set by
  hand and nothing checks them.
- File checks go no further than size and opening bytes; no virus scan. Replaced
  files are deleted at the next successful upload.
- E-mail through a real account (stand-ins only so far), bounce handling,
  notices of new submissions.
- On Supabase: inviting someone who has no account, the public pages, OAI-PMH and
  usage counts.
- Hidden author names inside uploaded files, titles, abstracts or replies.
- The statements are not checked for truth: no registry, funder identifier (ROR
  or Funder Registry) or ethics approval is looked up. Reviewers see no data or
  ethics statement unless the authors put it in the anonymised file.
- Statements are in the public record; those of manuscripts accepted before they
  were asked stay empty, and published statements change only by a notice.
- Editors cannot correct statements; they ask the authors through a revision.
- Linking a co-author's account to a paper (needs a verified e-mail).
- Sending to Crossref has only met stand-ins (`docs/crossref.md`). DOAJ files
  are built for upload by hand.
  JATS, HTML full text, translation of full texts (titles, abstracts and
  keywords in further languages are covered: `docs/languages.md`), copyediting
  stages.
- Importing reviews, user accounts or unpublished submissions. Import was tried
  on small test journals made with OJS 3.3, 3.4 and 3.5, not on a large one. Old
  links to file downloads are not redirected, only article pages, and only if the
  new site takes over the old web address.
- Changing a published article's details: only a public correction or retraction.
- An author who lists a founding manager can leave that author's own paper with
  nobody able to handle it; only whoever runs the database can appoint someone
  independent.
- A reviewer who sent a review can still open that round's files after the
  authors withdraw.
- Rate limits, data deletion and retention duties. One account may make any
  number of submissions, each listing up to 100 addresses that are written to
  when an editor decides or sends a message. Those messages carry the editor's
  text and the journal's address even where the co-author never agreed to be
  listed.
- A manuscript already sent in with more than 100 authors when the limit arrived
  keeps them all (a draft must be shortened before it is sent), and messages
  prepared before then keep their wording.
- A message already taken for sending goes out even if its reader loses access in
  the moment before it leaves.
- A manager who reviews a paper can still be told, by a refusal to remove a
  manager, that no other manager would be free of conflicts.
- A manager conflicted on an open paper can still switch automatic e-mail off or
  on, and any manager can rename a section after a paper in it was accepted.
- With a single manager, a paper of their own stops them changing the journal's
  name, contact address, e-mail wording and review questions until it is
  rejected, withdrawn or published.
- A conflict hidden behind a different e-mail address and not declared.
- If every manager is conflicted on an open paper, role changes need whoever runs
  the database.
- Unverified against a real hosted service: row estimates (`count=planned`) may
  reveal how often a value occurs in rows the caller cannot read; locking rules
  cannot be tested on a single-connection database.
- The latest fixes (below) have had **no independent review**.

## Proofs and EPUB: limits (added 2026-11-29)

- Co-author accounts are not linked to papers, so in practice the submitting
  author answers a proof even when someone else is named as corresponding; that
  person is e-mailed and asked to send corrections to the submitter.
- An answer cannot be changed. A mistake found after approving goes through the
  messages, and the editor sends a new proof.
- Saying whether a proof is still current builds the article again each time the
  paper's page is opened; lists use a quicker test that treats any later save as a
  change.
- A file or picture replaced after a proof was sent is deleted, so the old proof
  then shows without it.
- A new migration that adds to the published record changes what a proof covers,
  and proofs sent before it stop counting.
- The EPUB has not been run through EPUBCheck or opened in e-reading programs; it
  is tested for its ZIP layout, well-formed XML, and links that resolve. The
  server builds it on first request and keeps it in memory until the site changes.
- None of this was run on a hosted service or independently reviewed.

## Independent review of step 1 (2026-11-27)

A separate AI reviewer proved these against the first version, now fixed with
tests: lifting a conflict by changing e-mail or having none; managers reading
drafts in the log; a conflicted manager replacing editors; temporary database
objects running with owner rights (needs direct SQL access); invisible characters
in addresses; staff reviewing double-anonymous papers; unseen reviews released
with a decision; version numbers and log numbering revealing activity; false log
entries. Its attacks were replayed and blocked. Authors shutting out editors is
now reported to managers, not prevented. Row estimates remain unverified.

Later rounds by separate AI reviewers found further holes, also fixed with tests.
The fourth round (2026-11-27) covered the added screens and rules; its attacks
were replayed after the fixes and refused. The fixes from that round have not been
independently reviewed, and no person has reviewed the rules.

## Security review of 2026-11-28: the database findings

`docs/security-review-2026-11-28.md` lists them. M1, M2, M3, the nine database
items and the hosted upload's missing second check are addressed by migrations
0013 to 0017 and `supabase/functions/upload`, each with a test that failed before
the change; the limits left are under "Not covered". These fixes have had **no
independent review**, were not run on a hosted service, and the new locking
cannot be tested on a single-connection database.

## Covers, announcements and special collections

Rules the store enforces:

- Only a manager gives an issue a picture, changes its words or removes it. A
  visitor can read a picture only once it has arrived and something is published
  in its issue. A replaced picture stays until the new one has arrived.
- The self-contained server and the hosted upload function accept a still PNG,
  JPEG or WebP by its bytes, at most 5 MB, at least 400 by 500 pixels, at most
  6000 on a side and 24 million in all, and from as tall as wide to 1.8 times as
  tall. SVG is refused.
- Managers and editors write announcements and calls for papers. Drafts are read
  by the journal's staff only.
- Only someone who may edit a published article puts it in a special collection.

On the front page a call or announcement with a closing date shows until that day
ends (UTC), a call without one until it is changed, and any other announcement
for 60 days.

Not covered:

- A cover is checked by its headers; the server does not decode or re-encode it,
  so a damaged picture can be accepted by it (the screen refuses one the browser
  cannot open) and notes inside the file, such as place and time, are published.
  A picture turned only by its camera notes is judged by its stored shape.
- A downloaded website marks closed calls as of the day it was built.
- Announcements are plain text without links, in one language, and are not sent
  by e-mail. An article belongs to at most one collection, and a collection has
  no description of its own.
- Not tried on a real hosted service.

## Preprints

A stream for posting a manuscript before, or apart from, peer review, kept apart
from what the journal certifies. A manager switches it on under "Journal and
website"; it is off until then. The reader badges take their five groups from
VeriXiv; this is not VeriXiv's checking service, and no part of Kotahi's code is
used.

Rules the store enforces:

- An author with an account asks for one version at a time, on the submission
  form, the revision form, or for the version under review. The consent names a
  licence and confirms that every author agrees, that a preprint stays public and
  citable and is withdrawn only with a public notice, and that research with
  people was approved or exempt and nothing identifies a patient. Where review is
  double-anonymous it also acknowledges that the preprint names the authors. The
  author reads these as one list and agrees with one box. Who agreed, when and to
  what is recorded for each version.
- Preprints are allowed under double-anonymous review. There, in a journal that
  has the stream on, holds a posted preprint or has a request for one that was not
  taken back, accepting a review needs one tick: "I will not search for or open
  any preprint or other public version of this manuscript, and I will tell the
  editor if I come to know who its authors are." The database refuses acceptance
  without it and records who agreed, when and to which words; the reviewer and the
  paper's editors read that record, authors do not. A person asked again agrees
  again. Whoever accepted before it was asked for (before this rule, or before the
  stream was on) keeps access, is asked on the review's page, and cannot send the
  review without agreeing. The question is the same for every manuscript of the
  journal, so it never tells a reviewer whether this one has a preprint. Where it
  does not apply nothing is asked.
- What would be posted is fixed when the version is sent (or at the request, if
  it was sent already): title, abstract, keywords, languages, authors, statements
  and the manuscript with names. Later corrections by editors do not change it.
- No program posts anything. An editor who may handle the manuscript releases the
  current version only, naming the request and the newest kept report of the
  automated checks for that version, and confirming every screening item. The
  editor reads the items as one list and confirms them with one box; each is
  recorded. Only a PDF can be released.
- Or the editor declines with a reason. The authors read it, without the editor's
  name, and may appeal once for each refusal; an editor answers. Whoever declined
  may not answer while another editor or manager of the journal can (able to open
  the manuscript, not an author of it, not conflicted). Where nobody else can,
  they may, and the decision record says that no other editor was available. A
  declined version can be released only after an answer reopens it. None of this
  changes the submission. Reasons, appeals and answers are written into the
  decision record.
- A preprint page can state only what is on a fixed list, only what the releasing
  editor sent with the release, each marked "program" or "editor". A program's
  line needs the record, or a passed check in the kept report (ORCID format), that
  it speaks of. No line speaks of the manuscript's numbers or citations: the checks
  cannot read the PDF that is posted. The database refuses those two statements,
  and ones posted earlier were taken off the public record (the decision record
  keeps what was chosen). No line rests on the report's ethics and integrity
  checks (similarity, retraction matches, AI wording, registration) or on the
  browser's model. A group with nothing says "Not checked". There is no overall
  result.
- The release screen starts with every program line that the record or report
  supports, and with two editor lines that repeat screening items: the file was
  looked through for identifying details ("identifiable"), and the file was opened
  and held a complete manuscript ("file" with "complete"). It lists what the page
  will show. Other editor lines are unticked, in a part kept closed, where the
  proposed lines can also be taken off.
- E-mails go through the journal's queue, in wording the manager can change, and
  by themselves only where automatic e-mail is on. Every listed author with an
  address is told of a release, a refusal (with its reason), the answer to an
  appeal and a withdrawal (with the public reason); an address no confirmed
  account holds is not told the title. Editors are told of a request, once the
  version is sent, and of an appeal: the handling editor where that person may
  act, otherwise every editor and manager who may; whoever declined is left out
  of the notice of an appeal unless nobody else can answer. No message names the
  person who decided, nobody asked to review the manuscript receives one, and a
  notice to an editor is checked again when it is sent. An unsent notice of a
  request goes when the request is taken back, decided or can no longer be
  released. A request repeated within an hour of a notice about it adds no other.
- Visitors read released versions and their files, and nothing else. Requests,
  decisions, appeals and reports are read by the authors (without who decided)
  and the paper's editors. Reviewers read none of them.
- A later version can be released after the authors ask again; earlier ones stay
  and say that a newer one exists.
- An editor withdraws the whole preprint with a public reason. Title, authors,
  dates, identifiers and reason stay; abstract, keywords, statements, badges and
  file are removed from the public records, and kept in a table no screen reads.
  No further version can be posted.
- Each version can have its own DOI, under the journal's DOI rules, held in the
  same register as article and notice DOIs and never changed.
- Publishing the manuscript points its preprint to the article; a retraction of
  the article is shown on the preprint.
- Preprints have their own list, pages and Atom feed. They are in no issue, no
  article list or article feed, not counted for PubMed Central readiness, and not
  in the PubMed, JATS, DOAJ or OAI-PMH output. Crossref takes them in a separate
  file; the article's own deposit names its preprint DOIs.

Limits:

- **A public preprint ends anonymity** for whoever looks. Anyone, reviewers
  included, can find it by its title, and its file address also contains the
  manuscript's internal identifier, which a reviewer of that manuscript has. The
  undertaking is a promise: nothing checks that it is kept, or stops a reviewer
  reading the public pages. Authors and editors are warned; reviewers are told
  nothing about a particular manuscript.
- The undertaking is asked journal-wide, so also for manuscripts without a
  preprint. A reviewer who accepted earlier may already have looked; the promise
  speaks of what they do from then on, and the screen asks them to tell the editor
  what they have seen. Reviews sent before this rule have no undertaking.
- The file is posted exactly as uploaded, with whatever is hidden in it. The PDF
  itself carries no "not peer reviewed" notice: only the pages do. Files are not
  scanned for viruses, and only their opening bytes are checked.
- Withdrawal cannot recall copies. A title or author name that itself identifies
  somebody stays on the notice. The file remains in the manuscript store and in
  backups. A website downloaded earlier must be built and uploaded again.
- The other authors' agreement is the word of the author who ticks the box.
  Co-authors without a linked account cannot ask, take back or appeal.
- If a newer version is sent before a decision, the earlier one can no longer be
  posted. No new request is taken once a manuscript is accepted, and none after
  publication. A rejected manuscript's preprint can still be released; a
  withdrawn one cannot.
- The line about ORCID format rests on a report made in the editor's browser, which
  the database cannot recompute. A report must still be kept before every release.
- One box confirms several statements, so it can claim more than a person checked;
  the database records that each was confirmed, not that each was read.
- Whoever declined, if also a manager, can leave themselves the only person able to
  answer by removing the others' roles. Role changes are in the decision record.
- A notice to editors is not made again if the people it was written to can no
  longer act when it is sent. The request and the appeal stay under "To do".
- No e-mail says that an appeal reopened a version, that a request was taken back,
  or that a request reached the journal, and none asks a reviewer who accepted
  earlier for the undertaking.
- Preprint pages have no view or download counts and no RIS or BibTeX file. How
  Google Scholar and other indexes treat their tags has not been tried.
- The French, Portuguese and Arabic wording of these pages was written by an AI
  system and no speaker has checked it. Authors' statements and the sentences
  made from their choices stay as written.
- The policy on preprints is this project's wording, a draft until the publisher
  adopts it by itself.
- Not tried on a hosted service. Not independently reviewed.

Not built: a server shared by several journals, COAR Notify, DocMaps, DOIs for
review reports, importing preprints from elsewhere, public comments.

## Website looks

A manager may choose a look for the public website under "Journal and website"
and preview the built front, issue and article pages there before saving. With
none chosen the website is built as before. The colour stays its own setting;
each look suggests one.

| Look on screen | In the manner of | Suggested colour |
|---|---|---|
| Serif weekly | a weekly general medical journal such as NEJM | Crimson |
| Colour blocks | The Lancet | Navy |
| Summary list | the JAMA Network journals | Plum |
| Picture magazine | the Nature magazine | Blue |

Those names appear here only. No page, screen or style sheet names a journal, and
no logo, cover art or typeface of theirs is used: the style sheets and drawn
covers are this project's own, from general knowledge of those families (their
sites were not opened while making them), with faces a computer already has.

How it is built: the choice is `about.look` (no database change);
`app/site-looks.js` arranges the pieces `app/site.js` already makes,
`app/look-styles.js` and `app/cover-looks.js` draw them, and the preview
(`app/views/looks.js`) puts the built pages in a frame without scripts, giving it
the style sheet as a constructed sheet, so the app's content rules are unchanged.
"Summary list" shows, under a title, the first sentence of the aim, results and
conclusions where the authors labelled their abstract; "Picture magazine" shows
an article's own first figure, or else a drawing that says nothing about it.
Neither is done for a retracted article.

Not covered:

- Faces differ between computers; the looks were seen only on Windows in Edge.
  Safari and Firefox are untried, including the preview.
- Covers are lettered in English and drawn left to right, as before; long titles
  are cut with "…", and a cover's contents list shows as many articles as fit.
- The article's print layout and EPUB do not follow the look; the print layout
  takes the colour.
- Not tried with readers or managers, and no accessibility audit has been run;
  contrast, keyboard focus, narrow screens and print are checked by
  `tests/looks.test.mjs` and `tests/looks-ui.test.mjs`.

## Targets and how they are measured

| Target | Measure | Status |
|---|---|---|
| Rules hold | `npm test`, `npm run test:teeth`, `npm run test:hosted`, independent review | local: 613 tests pass with 1 skipped, and 78 browser tests pass (2026-11-30); Supabase on a build server: sign-in, one manuscript, import, scheduled e-mail to a stand-in and the built site; not the whole local suite; no real hosted project |
| Setup under 30 minutes | A non-technical person follows the guide, timed | guide written; nobody has followed it |
| Submission under 5 minutes | Timed with new users, same task in OJS | not started |
| Reviewer accepts in 2 actions, phone friendly | Browser test and user trial | not started |
| Accessibility WCAG 2.2 AA | Automated checks and keyboard review | not started |
| Everything exportable | One action; re-import into an empty site | not started |

## Screens (local)

Author, reviewer, editor, manager and public pages for the whole journey from
submission through revision to publication, correction and retraction, plus a
static website export. `npm run test:ui` runs it in Edge.

After signing in, "To do" lists what is waiting on the person in every role, and
what a new manager still has to set up. Each manuscript page opens with the next
step and shows files and particulars beside the work; lists say whose move it is.
A side menu appears once signed in. The everyday theme follows the computer's
light or dark setting. No fonts, styles or scripts come from elsewhere. Looks and
ease of use have not been tried with users, and no accessibility audit has been
run.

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
| Hosted-service grants, `auth.uid()` and file store | Imitated by `db/local/hosted-shim.sql`; real in the build-server test |
| Comparison table | Fixed text from research on the date above |

A comparison with OJS and Janeway is in `docs/benchmark.md`.

## Open decisions

- Name.
- Licence (no licence file yet).
- Hosting region and provider terms, to be checked before any real data.
