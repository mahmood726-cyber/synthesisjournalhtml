# The near-automatic journal: agreed design, and what is built

Agreed with the owner on 29 November 2026 and extended in December 2026. The
checks, the reviewers' promise and automatic invitations came first; the
editorial pipeline described below followed (`db/migrations/0049` to `0054`).
All of it is in the self-contained server edition only. Every automation is a
switch the journal turns on, all off at first: a journal that switches nothing on
works as before. No real model has been run with this program and no accuracy has
been measured. The pipeline has been tried only by its tests, on invented people
and manuscripts, never on a real submission, a real mail server or a real
LibreOffice and Ghostscript conversion.

## The path of a manuscript

1. **Submission.** The rules (`app/screen/`) and a language model on the
   journal's own server read it. If a check fails, it goes back to the author with
   the passages and what to correct. A new version is checked again. The author
   may say a point does not apply; that goes to an editor.
2. **Reviewers.** The sending author promises to review, joins the reviewer list
   and, where switched on, names four other people.
3. **Review.** A manuscript that passes is sent to matching reviewers. Where an
   editor-in-chief is named, they assess it too.
4. **Reports back.** Where switched on and nothing needs a person, the reports go
   to the authors with a request for revision.
5. **Second look.** A revision that passes the checks goes back to the reviewers
   who had not recommended acceptance.
6. **Publication.** When every report is content, the server prepares what it can
   and an editor publishes with one click.

The program records no acceptance and no rejection, and publishes nothing.

**Not built:** a model drafting review points for reviewers to keep or change;
a model judging whether each point was addressed in a revision; publication with
no click; checking for copied text against publications outside this journal.

## The editorial pipeline

"Switch the whole pipeline on" (a manager, under "Automatic steps") turns on the
checks, automatic return and invitations, one reviewer besides the
editor-in-chief, three days to answer, thirty to review, and every switch below
except approval of new reviewers; and automatic e-mail where the server has mail
set up. The page lists what is still missing: mail, model, Retraction Watch file,
editor-in-chief, licence, year of the first volume, the PDF converters.

| Switch | What it does |
|---|---|
| Send reports back to authors | See "Reports" |
| Keep dates | See "Dates" |
| Ask anyone free when no subject matches | Noted on the invitation |
| Authors name four reviewers | See "Named reviewers" |
| An editor approves a new reviewer | Before their first automatic invitation, under "People". Not part of the one-click preset |
| Prepare manuscripts that are ready | See "Publishing" |
| Send notices | Received and published to the authors; review received and all reviews in to the handling editor, or to every editor who may handle the paper |

There is also an editor-in-chief, a licence for articles and the year of the
first volume.

### The editor-in-chief's assessment

One member of staff can be named to assess every manuscript. This is a record of
its own, not a review: they are not entered as a reviewer, and no conflict or
anonymity rule is loosened for anyone.

- They know the authors' names, and the record says so. A decision records
  whether the person deciding had also assessed.
- They cannot read the other reports until their assessment is saved. This is a
  rule of the database; it does not stop somebody with the server's data folder.
- A saved assessment cannot be changed. Authors receive it as the
  editor-in-chief's, never as an anonymous reviewer's.
- Never on a paper they wrote or declared a conflict on: another editor assesses.
- With an editor-in-chief named, no paper can be accepted or published without
  the assessment and as many reviewers' reports as the journal invites.

The public peer-review policy is written from these settings, and what the system
does is added to a journal's own wording too.

### Reports

When the assessment (where there is one) and every wanted report are in:

- Nothing is sent, and an editor reads first, if any report recommends rejection,
  one recommends acceptance and another major revision, any report is empty, any
  reviewer wrote **anything** to the editor, or the editor-in-chief has a
  conflict and nobody has assessed in their place.
- Otherwise, if anybody asks for changes, the reports go to the authors, saying
  that no editor has decided, and the paper waits for a revision.
- Otherwise the paper is ready to publish.

Releasing reports is its own record, not a decision, so it does not count as an
automatic return by the checks and the authors cannot dispute it that way. A
reviewer who recommended acceptance has signed off and is not asked again.

### Dates

The clock starts when a manuscript first passes the checks: days 0 to 30 for
review, 31 to 40 to correct and publish. **These are targets that the program
works towards, not a guarantee.** Nothing is ever rejected, accepted or published
because it is late.

- Review due dates are capped at day 30; somebody asked late still has three
  days. A second look has three days.
- Authors have a month for what the checks send back before review, and a week
  for a revision after it. They are reminded.
- Reviewers are reminded where automatic e-mail is on.
- An accepted review that looks like being late gets a backup reviewer; the
  overdue one is closed only once enough reports are in.
- Papers at risk are listed on the editorial desk and mailed to the editors and
  the editor-in-chief.

### Named reviewers

At first submission the sending author gives four names and addresses. Each gets
one invitation and at most one reminder after seven days (only where mail is set
up; otherwise an editor invites them under "People"), and is deleted after 30
days unless they answer. They count only after making their own account and
choosing to join; the paper's keywords become their subjects. They never review
the person who named them or that person's co-authors, and reciprocal links are
blocked. Who named whom is kept for those who joined.

### Publishing

When a paper is ready, the server reads the full text from the Word file, makes a
PDF where LibreOffice and Ghostscript are both installed, and sends the authors a
proof with 48 hours to answer and one reminder. One screen shows volume (counted
from the year of the first volume), issue (the month), article number (`e1`,
`e2`, ...), licence and DOI (from the journal's pattern, if set). One button
records the acceptance under the editor who clicks and publishes. Without an
approved proof the editor must type a reason. Nothing such as an ISSN, DOI prefix
or publisher is made up; what is missing is listed.

- **The PDF is the manuscript as the authors sent it**, converted. It is not typeset.
  Read it before publishing.
- The converters then run on files that authors supplied. Keep them up to date.
- Without the converters, record the acceptance, upload the PDF and publish as
  usual.

## Authors, copying and AI writing

Run on the server for every submission and revision.

| Check | Found | What happens |
|---|---|---|
| Retraction Watch, authors | Same full name and a telling institution word | Held for an editor. Never returned or rejected: a shared name is not a shared person, and a retraction is not by itself misconduct |
| Retraction Watch, references | A cited work retracted or of concern | Back to the author to replace or explain |
| Similarity to published work | Long shared passages with a published article | Back to the author with their own passages, to rewrite, quote or explain; very large overlap is held for an editor |
| Similarity to unpublished manuscripts | Shared passages | Held for an editor. The other manuscript is never named or quoted to the author |
| AI writing | Leftover chatbot phrases, placeholders | Back to the author |
| Hidden instructions to a machine reader | Any | Held for an editor |

AI writing is never judged from style or by a score: such detectors wrongly flag
honest authors, above all in a second language. Using AI tools is allowed when
declared. Similarity covers only what the journal holds; comparing with other
publications needs an outside service, and sending text there is a separate
decision (not made).

## What still goes to a person

A disputed point; ethics, consent, registration, retraction, copied-text or
hidden-instruction concerns; no suitable reviewer; reviewers who disagree; a
model that is unavailable or unsure. Nothing is rejected automatically.

## The switches of the checks and invitations

A manager sets them under "Automatic steps". A manager with a conflicting paper
open cannot change them. They can be switched on only where the self-contained
server has announced itself; the database refuses elsewhere, and the browser demo
and the hosted edition say so.

| Switch | At first | What it does |
|---|---|---|
| Automatic steps on | off | Each manuscript and revision sent from now on is read by the checks |
| Return failing papers | off | A paper with something the authors can put right goes back to them |
| Invite reviewers | off | Asks the promise to review, and invites for papers that passed |
| Send rule problems at once | off | Returns on the rules alone while the model is still reading, and stops that reading |
| A language model's points | advice | Or: hold the paper, or return it. See below |
| Require Word or text | on | PDF text is not read. With it on, a preprint cannot be requested, since a preprint is the PDF manuscript |
| Reviewers for each paper | 2 | 1 to 6 |
| Days before replacement | 7 | An unanswered automatic invitation ends and somebody else is asked |
| Days for a review | 21 | The due date of an automatic invitation |
| Open limit | 2 | Most invitations and reviews one person may have open when asked again |

A manager chooses what a language model's points do: serve as advice, where the
rules alone decide and editors still read the points (the usual choice); hold
the paper for an editor; or return it to its authors. A point the engine marks
for editors alone holds the paper whichever is chosen. As advice, a problem that
only the model noticed does not stop a paper: it is for the editor or a reviewer
to catch. A model that is set up and has not finished reading still stops a pass.
A journal that saved its automatic steps before advice became the usual choice
keeps what it had.
`screening.modelMayReturn` and `screening.modelAdvice` in `settings.json` do not
apply to journal submissions; the journal's choice does. The other screening settings
(`docs/server-model.md`) apply, so a paper passes by itself only where there is a
model and a Retraction Watch file, unless those settings say otherwise.

E-mails go by themselves only where automatic sending is on (under "Messages",
which needs mail set up on the server). Otherwise notices of returns and
invitations wait there to be sent by hand, and the settings screen says so;
authors and reviewers still see everything when they sign in.

## What happens to a version

A version sent while automation is on is in one of four states, which its authors
and its editors see:

- **Being read.** Not a pass. If the model does not answer, the screens say so;
  after `giveUpAfterHours` it is held.
- **Returned for correction.** Recorded as a decision asking for revisions that
  the program made (no person named) and in the decision record as automatic. The
  database cannot record a rejection or an acceptance that way. The authors get
  the authors' report by e-mail and on the manuscript's page; an address no
  account has confirmed is sent neither the title nor any passage. They send a new
  version, or say in a few words why points do not apply, with it or without one:
  either goes to an editor. It is not returned automatically if automatic return
  is off, after three automatic returns, or once a reviewer has been asked or a
  decision recorded for that version: it is then held.
- **Passed.** Reviewers are invited if that is switched on.
- **Held for an editor.** One notice goes to the handling editor, or to every
  editor who may handle it.

An editor overrules on the manuscript's page in one step, and each is recorded
under that editor's name: take back a return and pass it; pass or hold; return a
held paper with the checks' report (the editor's decision, not the program's);
check again. Holding a passed paper takes back automatic invitations nobody has
answered. A report that arrives after an editor has acted is kept and changes
nothing.

The authors see only the authors' report. Editors see the editors' report under
the conflict-of-interest rules. It holds no title of an unpublished manuscript,
only a mark; the title is given when the report is read, to an editor who may open
that manuscript, and otherwise "a manuscript you may not open".

## The reviewers' promise

Where invitations are automatic, one line joins the list the author already
confirms with one tick, with an optional box for subjects filled in from the
keywords:

> I agree to review at least four other manuscripts for this journal and to join
> its reviewer list. I may decline one I should not review, and I can pause or
> leave the list on my own page.

The database refuses a first submission without it, in exactly these words, and
records them with the date. The sender joins the reviewer list when the
manuscript is sent. The number shown as promised is 4: promises made with several
manuscripts are each recorded but **not added up**. Nothing enforces the promise;
editors see promised, sent and open counts (of manuscripts they may open).

- **Pause:** nobody can invite the person, automatically or by hand, until they
  resume. Requests they already have stay theirs to answer.
- **Leave:** the same until they join again (which sending a new manuscript with
  the promise also does). Their subjects are removed. The record of the promise
  and past reviews is kept, and their name stays on the list marked as left.

## Who is invited

For the first peer review. A version a person has already decided on stays with
the editor, and so do later versions, except that where reports are sent back
automatically, a revision (asked for by the program or by an editor) goes to the
reviewers who had not signed off. Candidates are on the reviewer list, with a confirmed
address, and need at least one subject that is a keyword of the manuscript or
appears in its title or abstract. Best match first, then fewest open requests,
then fewest requests ever. Where "ask anyone free" is on and nobody matches,
somebody without a matching subject is asked and this is noted.

Left out: the authors and listed co-authors; anyone with an author's name or
address; journal staff; declared conflicts; anyone listed together with an author
on a manuscript sent to this journal; the same institution; anyone the authors
ask to leave out; anyone who wrote a current manuscript that an author of this one
is reviewing; anyone asked before about this manuscript; people paused, left or at
their limit.

Under double-anonymous review the copy without names must exist and is searched
for the authors' names, addresses and ORCID identifiers first. If it names one, or
cannot be read, nobody is invited until an editor replaces it or confirms in one
step that it is free of names.

An invitation made this way follows the same rules as any other: mail, due date,
reminders and the preprint undertaking. Declined ones are replaced at once,
unanswered ones after the days set. Invitations an editor sends are never ended by
the program, and count towards the number. An invitation an editor cancels is
replaced; to stop invitations, hold the paper or switch them off. When nobody
suitable is left the editors are told once, and the list is looked at again each
minute.

## Limits of what is checked

- **Institutions** are compared from the affiliations people typed on manuscripts
  in this journal and from address domains (free mail services excepted).
  Affiliations are free text: another spelling, language, abbreviation or an older
  post is not seen. A reviewer who has never been listed on a manuscript here has
  no affiliation on record, so only the domain is compared.
- **Co-authorship** is known only from this journal's records, by account or
  address (by name for imported entries without one).
- **Names in the copy** are looked for as written, in a few forms. Nicknames,
  transliterations, names in pictures and other ways a text gives its author away
  are missed. A family name that is also a word stops invitations until an editor
  looks.
- **Subjects** match word for word: "sleep" does not match "sleeping".
- Manuscripts already with the journal when automation is switched on are not
  read until a new version is sent.
- Automatic invitations make one mistake costly: a reviewer sees the title and
  abstract of a manuscript when invited, as with any invitation.

## How the safety rules are enforced

In `db/migrations/0033_automation.sql`. The server (`server/automation.mjs`) only
asks and reports; the database decides.

- The program's own steps are definer functions named `app.system_*` with a fixed
  search path. No app role may run them, and each also refuses where a person is
  named or an app role is in force.
- Each can be run any number of times: a report is taken once for each version,
  only while the manuscript is as it was read; invitations are counted under a
  lock; notices are keyed by manuscript and version. After a restart the server
  looks in the database again.
- Table rules forbid a decision without a person that is anything but a request
  for revisions.
- App users change nothing directly; every table has row-level security.

## Next: model-assisted review

Not built. It needs a table of review points saying who wrote each and what the
reviewer did with it, a reviewer's screen for them, revision checks that quote
the passage that answers each point, and trials on real papers with a person
judging every point before any of it is switched on.

## The model

Runs on the journal's server, reached only on that machine, so that manuscripts
do not leave it. Any server offering a common local chat interface (for example
Ollama or llama.cpp) should work; none is bundled. If it is not running, nothing
passes by default.

## Not established

How accurate the checks or any model are. One trial of a browser model on
invented text was slow and often generic (docs/screening.md). Try the pipeline
on real papers with a person judging each point before switching anything on for
real submissions. Whether indexes such as PubMed Central accept review conducted
this way is for them to decide.
