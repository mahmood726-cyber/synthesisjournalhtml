# The near-automatic journal: agreed design

Agreed with the owner on 29 November 2026. **Not built yet.** Editors should
have little to do. Every automation is a switch the journal turns on; existing
journals keep working as they do now until then.

## The path of a manuscript

1. **Submission.** The rules (`app/screen/`) and a language model on the
   journal's own server read it. If a check fails, it goes back to the author at
   once with the passages and what to correct. A new version is checked again.
   The author may say a point does not apply; that goes to an editor.
2. **Reviewer pledge.** The submitting author agrees to review at least four
   other papers. Their name and subjects join the journal's reviewer list.
3. **Invitations.** A manuscript that passes the desk checks is sent at once to
   matching reviewers from that list. Never to its authors, people from their
   institutions, declared conflicts, or in a swap where two people review each
   other. Unanswered or declined invitations are replaced. Under anonymous
   review an invited reviewer agrees not to look for a preprint.
4. **Review.** The model drafts points. The reviewer agrees, removes or changes
   them, may add a comment of their own, and sends. What came from the model and
   what the reviewer wrote is recorded.
5. **Revision.** The model checks each point against the new version. Reviewers
   are not asked again. A point counts as addressed only with a passage in the
   new text that can be shown.
6. **Publication.** When two reviewers agree and every point is addressed, the
   editor publishes with one click, or, where the journal has switched it on, it
   is published automatically after the author approves the proof, into that
   month's issue.

## What still goes to a person

A disputed point; ethics, consent, registration, retraction, copied-text or
hidden-instruction concerns; no suitable reviewer; reviewers who disagree; a
model that is unavailable or unsure. Nothing is rejected automatically.

## The model

Runs on the journal's server, reached only on that machine, so that manuscripts
do not leave it. Any server offering a common local chat interface (for example
Ollama or llama.cpp) should work; none is bundled. If it is not running, nothing
passes by default.

## Not established

How accurate the checks or any model are. One trial of a browser model on
invented text was slow and often generic (docs/screening.md). Try the pipeline
on real papers with a person judging each point before switching automatic
publication on. Whether indexes such as PubMed Central accept review conducted
this way is for them to decide.
