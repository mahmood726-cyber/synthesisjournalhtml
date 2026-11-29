# DOIs and Crossref

Written 28 November 2026. **Nothing here has ever been sent to Crossref.** All
tests use stand-ins. The deposit files pass Crossref's 5.5.0 schema.

## What you need first (only the publisher can get these)

1. Crossref membership (or a sponsoring organisation). Fees apply.
2. A DOI prefix, issued with membership.
3. A Crossref user name and password (a role login, or your own as Crossref gives
   it, for example `you@example.org/role`).
4. For the test system: an account set up there. Crossref's guide says to ask
   support@crossref.org.
5. An ISSN, and the public pages at a stable `https://` address.
6. Optional: for Crossmark, a page stating how you correct and retract, itself
   registered with a DOI, and Crossref's Crossmark button on your pages (this
   system does not add the button).
7. Optional: Similarity Check membership. The links it needs are already sent.

## Setting up

Editorial desk, **DOIs and Crossref** (manager):

- Prefix, and the pattern for the rest of the DOI. The standard pattern is
  `{journal}.{id}`; `{volume}`, `{issue}`, `{page}` (first page or article number)
  and `{year}` may be used, and `{id}` or `{page}` must be. Crossref advises short
  suffixes that carry no meaning, so the standard one is a good choice.
- Whether each article and notice gets a DOI at publication. If a fact the pattern
  needs is missing, publication goes ahead without a DOI and the history says why.
  A manager can also give one later. Imported articles never get one by
  themselves: they may already be registered.
- A DOI, once recorded, cannot be changed or removed, and belongs to one thing.
- Depositor name and e-mail (Crossref sends each result there) and registrant.

### The password

Whoever runs the server adds this to `settings.json` in the data folder, then
restarts. It cannot be typed into the web page, and is not stored in the database,
backups or the log.

```
"crossref": {
    "test": {"user": "…", "password": "…"},
    "live": {"user": "…", "password": "…"},
    "site": "https://journal.example.org/journal/"
}
```

Give `test`, `live` or both. `site` is where readers find the articles; without it
the server uses its own public address followed by `journal/`. On a computer with
no public address, `site` is needed for sending. The password lies in that file as
plain text.

The server contacts only `https://test.crossref.org`, `https://doi.crossref.org`
and (reference search only) `https://api.crossref.org`, and follows no redirect.
Asking for the result of a deposit puts the user name and password in the web
address, as Crossref's documentation describes; the server never logs it.

A hosted (Supabase) journal and the demo cannot send; they make the file to upload
by hand.

## What a deposit holds

| Included | Only when |
|---|---|
| Title, authors, affiliations, ORCID, dates, volume, issue, pages or article number | Recorded. Names are split only where the parts are recorded |
| Abstract | Recorded |
| References, with DOIs | The article has full text. DOIs are those recorded or confirmed |
| Funders and award numbers | Typed under "Funders for the deposit". The funding statement is free text and is not taken apart |
| Licence | It has a certain web address (for example `CC BY 4.0`) |
| Full-text link for Similarity Check | There is a published file |
| Text-mining link | The file is a PDF under a Creative Commons licence |
| Crossmark policy; the link from a notice to its article | A policy DOI is set, and the article has a DOI |

Each correction or retraction with a DOI is a record of its own. Its authors,
volume, pages or article number, licence and DOI are typed on the notice form;
missing ones can be added later, and stated ones cannot be changed. Retracted
articles stay in the Crossref file (DOAJ and PubMed files leave them out).

The screen lists what was left out and what each record lacks.

## Sending

"Send to the test system" or "Send to Crossref". Each attempt is recorded with
Crossref's answer. "Received" means only that the file is waiting in Crossref's
queue: read the e-mail Crossref sends, or "Ask Crossref for the result". An
"unclear" answer means it may or may not have arrived; ask for the result before
sending again. One deposit is sent at a time, at most 20 an hour, 10 MB each.

## Reference DOIs (off unless switched on)

For one published article at a time, the words of up to ten references without a
DOI are sent to Crossref's public search, one a second, without any e-mail address
or account. Up to three suggestions are shown for each. A person opens, compares
and saves each one; nothing is saved by itself. Saved DOIs go into the deposit
only: the published page and article XML are not changed.

## Preprints

Crossref takes preprints apart from journal articles, so they have their own file
("Check and download the preprint deposit file", or "Send preprints"). Each
version with a DOI is a `posted_content` record of type `preprint`, whose DOI
leads to that version's page. A later version says it `isVersionOf` the nearest
earlier one with a DOI. Once the article is published and has a DOI, each version
says `isPreprintOf` it, and the article's own deposit says `hasPreprint`. A
withdrawn preprint is sent with the status `withdrawn`, its date and reason, and
without abstract or licence. Funding is not sent for preprints.

DOIs follow the settings above: given at release where DOIs are given at
publication, typed at release, or assigned later by a manager. A pattern that
needs a volume, issue or page cannot give one to a preprint; the history says so.

**Send again** after a release, after a withdrawal, and after publication: nothing
is sent by itself, neither the preprint file nor the article file.

Not confirmed: the choice of `isVersionOf` between versions and the licence sent
without a version type come from the schema and general knowledge, not from a
reading of Crossref's guidance on posted content; no preprint record has been
sent, and how Crossref shows a withdrawal is unknown.

## Never tried against the real services

- Any deposit to the test or live system: sign-in, the multipart upload, the
  words of Crossref's answer, error codes, limits.
- The result report: its address on the **test** system is assumed to match the
  documented live one, and its format was read from documentation only.
- Whether Crossref accepts these records: passing the schema does not check the
  prefix, ISSN, funder identifiers, ORCID or update links.
- How Crossref shows corrections, retractions, licences, funders and links.
- The reference search: its answers, rate limits and quality of suggestions.
- Similarity Check and Crossmark.

Try the test system first, then send one article live, and read Crossref's report.

## Limits

- A notice's DOI leads to the article's page, where the notice is shown. That page
  does not show the notice's DOI, which Crossref's display rules expect.
- Without Crossmark, nothing in the deposit says which article a notice changes.
- Only the kinds "correction" and "retraction".
- Journal-level and issue-level DOIs are not made.

## Where this comes from

Read on 28 November 2026 from crossref.org/documentation (schema library and 5.5.0
page, deprecation guide, HTTPS POST, submission queue and logs, constructing DOIs,
registering updates, Crossmark participation, references, funding, licence,
abstracts, relationships, Similarity Check URLs, REST API access), Crossref's blog
on ROR identifiers, and the schema repository gitlab.com/crossref/schema (commit
`6e75ce6`). Could **not** be read: the Crossmark markup guide (page not found), the
membership obligations page (not found), the support article on submission answers
(refused). The words "successfully received" in the answer to a deposit, and the
search parameter `query.bibliographic`, come from search results quoting Crossref,
not from a page read in full.
