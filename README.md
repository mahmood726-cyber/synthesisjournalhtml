# plainjournal (working name)

A journal system in plain HTML, CSS and JavaScript that installs as one folder:
no database or web server to set up first, and no outside service needed.

**Early software. Nobody outside its making has used it or reviewed its security.
Try it with invented people and papers.**

## What it does

- Submission, peer review (open, single or double anonymous), revision rounds,
  decisions, publication, corrections and retractions.
- A "To do" page for every role, conflict-of-interest rules the database enforces,
  messages between authors and editors, your own review questions and e-mail
  wording, automatic reminders.
- Author proofs after acceptance, approved or corrected before publication; the
  full text also as HTML, JATS 1.3 XML and EPUB, with a printable PDF layout.
- PMC-ready-format packages, local NLM Style Checker/DTD checks, and optional
  server-side PDF/A-2b conversion (Ghostscript; LibreOffice for Word files;
  veraPDF for independent validation). These are technical aids, not PMC approval.
- Statements asked at submission (ethics, data, AI use, trial registration,
  funders, CRediT roles), notes for the editor only, reviewer suggestions with
  reasons, manuscript numbers, decision letters and a desk check.
- Appendices published with the article; per section, a structured abstract with
  a word limit, and a required completed reporting checklist (CONSORT, PRISMA,
  STROBE or CARE, filled in from the guideline's own website).
- Sections, keywords, issues, a public website with Google Scholar tags, a news
  feed, citation files, OAI-PMH, DOAJ and Crossref files, reports and usage counts.
- Import of published articles from OJS 3.3 to 3.5.
- An optional preprint stream, off by default: authors consent for each version,
  an editor releases or declines it, and its page says what was and was not
  looked at. Under double-anonymous review, reviewers undertake not to look for
  it (`docs/spec.md`, Preprints).
- Optional automatic steps, off by default and only in the self-contained server
  edition: the journal's own machine checks each submission, returns it with the
  points to correct, asks the sending author to promise reviews and invites
  reviewers for papers that pass. Nothing is rejected automatically. No accuracy
  has been measured, and the real model has had only a first trial on an invented
  paper (`docs/automation.md`).
- API keys, only in the self-contained server edition: a program or a page of your
  own acts as one person, either only reading or doing all that person can
  (`docs/api.md`). Server settings, backups and updates are not reachable by key.

What OJS and Janeway do that this does not is listed in `docs/benchmark.md`.

## Install

| Where | Build | Then |
|---|---|---|
| A Windows computer | `npm run package` | unzip, double-click "Start plainjournal" (`docs/install.txt`) |
| A Linux server, with HTTPS | `npm run package -- linux` | `sudo bash install.sh --domain …` (`docs/server.md`) |
| Supabase instead | see `docs/hosting.md` | |

The builds download Node (and, for Linux, the Caddy web server) from their
publishers and check them against recorded fingerprints.

From a copy of this folder: `npm install`, then `npm run journal` (your own
journal) or `npm start` (a demo with invented people that runs in the browser).

## Tests

```
npm test              # rules, server and features
npm run test:ui       # journeys in Edge (set BROWSER_CHANNEL=chrome for Chrome)
npm run test:package  # builds the Windows install and runs it
npm run test:teeth    # weakens rules in turn; some test must fail for each (slow)
```

On GitHub, `server` installs the Linux package on a fresh machine and uses it
over HTTPS, `hosted` runs against a Supabase service, and `deposit-schemas` checks
the DOAJ, Crossref and OAI-PMH files against their published formats.

`db/migrations/` holds the rules, applied wherever the journal runs. `server/` is
the self-contained server. See `docs/spec.md` for design and limits.

## Licence

MIT (see `LICENSE`). The fonts in `app/fonts/` keep their own licences, which sit beside them.
