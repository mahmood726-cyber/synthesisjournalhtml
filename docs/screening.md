# Automated checks

Rules that run in the browser on a manuscript, and an optional second reading
by the model the browser itself provides. They suggest where to look. A person
decides, and this program sends nothing to authors. **No accuracy has been
measured.**

## What an editor sees

On a manuscript's page, "Automated checks". Each check answers in the words of
[Synthesis](https://github.com/mahmood726-cyber/e156-ecosystem-starter/blob/main/docs/SYNTHESIS-START.md):
Pass, Review needed, Insufficient evidence or N/A, with the passage it relies
on. A pass covers only the check named. Missing material is never a pass.

The suggestion is one of:

| Suggestion | Meaning |
|---|---|
| PASS | Nothing these checks look for must be put right first |
| RETURN | Something is missing or does not agree, and the authors can put it right |
| HOLD | An editor should look closely first |
| NOT_ENOUGH_INFO | Too little could be read |

An editor may keep a report (it goes into the decision record), copy a draft of
what the authors could put right, and download a Synthesis packet (schema 1.1)
with the prompt it names. In a packet every point is held, never flagged: nobody
has compared it with a source. Authors can run the same rules on their own draft;
nothing about that is stored.

A preprint page can repeat one of these results, and only where the check passed:
ORCID format, which comes from the submission record (`docs/spec.md`, Preprints).
The release screen proposes that line, and the editor can take it off. Nothing
about numbers or citations is published, because the checks cannot read the PDF
that is posted, and nothing else from a report is published.

What each finding calls for follows `docs/automation.md`: chatbot leftovers,
placeholders, cited retracted work and long passages shared with published
articles are the authors' to put right (and go into the draft); a possible author
match in Retraction Watch, anything shared with unpublished work, very large
overlap, text addressed to a machine reader, and missing approval or
registration are for an editor.

The server can run the same rules on the stored files, with a language model
beside it (`docs/server-model.md`). It is not connected to any screen yet.

## What is read

Word (.docx) and plain-text manuscripts, the saved full text, or pasted text.
**Not PDF**: paste its text.

## The checks, and their limits

- Sections, ethics, data, funding and competing-interest statements, ORCID check
  digits, trial registration numbers (format only, not looked up).
- Percentages against counts, ratios against intervals and p values, abstract
  numbers against the text (figures in pictures are not read).
- Citations against the reference list, repeated references, missing DOIs (DOIs
  are not looked up).
- A few items of CONSORT, PRISMA, STROBE, STARD, TRIPOD+AI, CARE or the network
  meta-analysis extension, in this program's words. Only whether they are
  mentioned. These are not the full checklists.
- AI-writing: only leftover chatbot phrases, placeholders and text addressed to
  an automated reviewer. No score and no judgement from style. Hidden text in a
  PDF is not read.
- Similarity: word-for-word runs shared with this journal's other manuscripts
  and articles. **Nothing outside the journal is searched.**
- Retraction Watch: the editor chooses the CSV file
  ([from Crossref](https://gitlab.com/crossref/retraction-watch-data)), which
  stays in that browser. Cited DOIs listed as retracted or of concern, and not
  later reinstated, are matched exactly. An author is shown only when a full name
  and a telling word of the institution both match, as a possible match; countries
  and words shared by many records (large cities) do not count, so real matches
  at large institutions are missed and only counted as "share a name". Read once
  from the file of 29 November 2026 (74,173 records, 68 MB).
- **Only English is judged.** For another language, checks that read words answer
  Insufficient evidence.

## The browser's model

Uses `LanguageModel` (the Prompt API) where the browser has it; no model or
library ships with this program, and the manuscript does not leave the computer.
Chrome's documentation (read 29 November 2026) lists it for web pages from
Chrome 148, for English, Spanish, Japanese, German and French, with about 22 GB
free disk and more than 4 GB graphics memory or 16 GB RAM. In Edge it was a
developer preview. The browser downloads its model the first time.

Its prompt is the Synthesis short core, unchanged, with narrowing instructions
(`app/screen/ai.js`). A point is kept only if its quotation is in the
manuscript. It never passes, rejects or changes the suggestion.
Tried once, on 29 November 2026, in Chrome 158 on a laptop with an Intel
i7-8665U, 16 GB of memory and no dedicated graphics: the model took about 6
minutes to fetch (its folder is about 4 GB), and 4 short passages took 3 minutes
to read. On invented text it raised that there was no comparison group and that a
claim to adopt the intervention was unsupported; many other points were general
or asked about things already stated. Two trials on invented text measure
nothing about accuracy. The automated tests use a stand-in.

## Fairness

Nothing scores language quality, and nothing is inferred about authors from
their country or institution. Whether the checks still fall harder on some
groups has not been tested; that needs real manuscripts and human judgements.
