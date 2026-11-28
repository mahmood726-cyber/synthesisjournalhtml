# Benchmark against OJS and Janeway (2026-11-27)

**What this is.** A feature comparison. OJS 3.5.0-6 and Janeway 1.8.4 were judged
from their release source and official documentation; neither was installed or
run for this. plainjournal was built and tested locally and on a Supabase service
started on a build server; it has **never run on a real hosted project**, so no row
here shows it can yet run a real journal. No tasks were timed and no users took
part, so nothing here shows it is faster or easier.

"Yes / Partly / No" for plainjournal means: built and covered by tests.

## Feature by feature

| Need | OJS | Janeway | plainjournal | Note on plainjournal |
|---|---|---|---|---|
| Install | PHP, database, web server | Python/Django, database, web server | Partly | One folder on Windows (double-click) or one command on a Linux server with HTTPS; tested by machine, not yet by an outside user or a real domain |
| Sign-in | Yes | Yes | Partly | Passwords and one-time links (e-mailed links or codes on Supabase); no second factor |
| Submission with metadata | Yes | Yes | Yes | Fixed fields; no custom metadata. Statements (ethics, data, AI use, trial, funders and grants, CRediT), cover letter, suggested and opposed reviewers |
| Finding reviewers | Interests listed | Not seen in the page read | Partly | Ranked by own expertise keywords, work in hand and timeliness, with reasons; no outside reviewer database |
| Revision rounds | Yes | Yes | Yes | |
| Anonymity models | Three | Four | Partly | Three kinds, fixed when the journal is set up; no screen changes it |
| Reviewer joins by one-click link | Yes (optional) | Yes (default) | Partly | An invitation link makes the account and lists the reviewer; accepting a review is a further step |
| Automatic e-mail and reminders | Yes | Yes | Partly | Through any SMTP account, with automatic reminders and the journal’s own wording; tested with stand-ins only |
| Custom review forms | Yes | Yes | Partly | Added questions (text, yes/no, score), one form per journal |
| Conflicts of interest | Partly (statements) | Partly (statements) | Yes | Statements, plus enforced recusal of editors and reviewers. Editor recusal handling was not found in the other two |
| Handling editor | Yes, with auto-assign | Yes, with auto-assign | Partly | Manual only |
| Desk check, decision letter wording, manuscript number | Not compared | Not compared | Yes | Four recorded questions; one letter per decision; number by year |
| Copyediting and production stages | Yes | Yes | No | Not added: small journals can do this outside and upload the final file |
| Published formats | PDF, HTML, XML, others | PDF, HTML, JATS | Partly | One file per article; no HTML full text or JATS |
| Issues | Yes | Yes | Partly | Issue pages made from volume and issue numbers, with title and description; no scheduling of future issues |
| Corrections and retractions | Partly (new versions) | Partly (notes, article types) | Yes, as notices | No replacement versions of the file |
| DOI registration | Crossref, DataCite | Crossref, DataCite | Partly | Assigns DOIs, builds the Crossref file and can send it; the file passes Crossref’s schema; never sent to Crossref. No DataCite |
| Google Scholar tags | Plugin | Yes | Yes | On the public pages; not yet checked by Scholar |
| OAI-PMH | Yes | Yes | Partly | Dublin Core only, no sets; passes the protocol’s schema; never harvested by a real index. Self-contained server only |
| DOAJ export | Yes | Plugin | Partly | Builds an article file to upload by hand; passes DOAJ’s schema; never uploaded to DOAJ |
| ORCID | Verified sign-in | Verified sign-in | Partly | Typed in, not verified |
| ROR, CRediT, funding | Mostly yes | Yes | Partly | CRediT roles, funder names and grant numbers; affiliation is free text and no ROR or funder identifiers |
| Multilingual and right-to-left | Yes | Partly | **No** | Right-to-left layout preview only; English text |
| Usage statistics | Yes | Yes | Partly | Page views and downloads per article, self-contained server only; not COUNTER |
| Import from another system | Yes | Includes an OJS importer | Partly | Published articles from OJS 3.3–3.5 export files, with old article links redirected. Not reviews, users or unpublished work |
| Long-term preservation | LOCKSS, CLOCKSS, PKP PN | LOCKSS, Portico | No | Exported files can be deposited by hand |
| Accessibility | Own report lists critical gaps in 3.5 editor screens | No report found for 1.8.4 | Untested | Some checks only; no screen reader testing |
| Payments | Yes | Partly | No | Not added: not needed by journals without charges |
| Plugins | Yes | Yes | No | Deliberately left out |
| Discussions within a paper | Yes | Partly | Partly | Messages between authors and editors; no attachments or reviewer threads |
| Sections and keywords | Yes | Yes | Yes | |
| Public site works without a running application | No | No | Yes | Plain files from the export |

## What indexes ask for

DOAJ (https://doaj.org/apply/guide/) and Google Scholar
(https://scholar.google.com/intl/en/scholar/inclusion.html), as read on the date
above.

| Requirement | plainjournal export |
|---|---|
| One address per article, full text free | Yes |
| Plain HTML links to every article | Yes |
| `citation_title`, author, date, journal, ISSN, volume, issue, pages | Yes |
| `citation_pdf_url`, absolute, same folder | Yes, for PDF files |
| PDF searchable and at most 5 MB | Size limited to 5 MB; searchability not checked |
| ISSN, publisher, board, peer review, licence, fees shown | Pages exist; the journal must write them, and the screen lists what is missing |
| Dates received and accepted | Yes |
| At least two reviewers per article (DOAJ) | **Not enforced** |
| Publishing history, endogeny limits | Not checked |
| Archiving, persistent identifiers (recommended) | Manual |

## What was added from this comparison, and what was not

Added because a small journal needs it: revision rounds, published file and
article pages, corrections and retractions, Scholar tags and static site, journal
statements, affiliations, ORCID, competing interests, funding, reviewer and staff
management, handling editor, prepared messages.

Added since: the self-contained and server installs, sections, keywords, issue
pages, messages on a manuscript, review questions, e-mail wording, automatic
reminders, reports, usage counts and OAI-PMH.

Still needed before real use: a trial by people outside its making and an
independent security review. Largest gaps against OJS: translation (including
Arabic), copyediting and production stages, HTML or JATS full text, verified
ORCID and DOI registration, a second sign-in factor, more than one journal in one
install, importing users and unpublished work, and preservation networks. Left out
on purpose: payments and plugins.

## Sources

OJS: https://pkp.sfu.ca/software/ojs/download/ ,
https://docs.pkp.sfu.ca/learning-ojs/editorial-workflow/en/review ,
https://docs.pkp.sfu.ca/learning-ojs/journal-managers/en/ ,
https://docs.pkp.sfu.ca/acr-vpat/en/ , https://github.com/pkp/ojs/tree/3_5_0-6

Janeway: https://github.com/openlibhums/janeway/releases ,
https://janeway.readthedocs.io/en/latest/ ,
https://github.com/openlibhums/janeway/tree/v1.8.4/src
