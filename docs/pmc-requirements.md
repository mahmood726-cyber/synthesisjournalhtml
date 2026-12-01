# PubMed Central and PubMed: what is asked of a journal

Read from official pages on 2026-11-28 (page dates in brackets). Check again
before relying on them. MUST = stated as required; SHOULD = encouraged, expected
or considered.

Sources: pmc.ncbi.nlm.nih.gov/pub/addjournal/ (19 Aug 2026), /about/guidelines/
(19 Aug 2026), /pub/journalselect/ (23 Feb 2026), /pub/min_requirements/ (14 May
2025), /pub/filespec/ and /pub/filespec-delivery/ (23 Feb 2026),
/pub/filespec-images/ (5 July 2022), /pub/prodreq/ (23 May 2024),
/tagging-guidelines/article/ , dtd.nlm.nih.gov/ncbi/pubmed/in/PubMed.dtd ,
jats.nlm.nih.gov/publishing/ , doaj.org/bestpractice (Principles of
Transparency, version 5.0, October 2026; COPE, DOAJ, OASPA, WAME).

## Before applying (MUST)
- ISSN confirmed in the ISSN Register.
- Electronic publication; full text readable without registration (or licensed
  institutional access).
- At least 25 primary peer-reviewed articles in final form (20 since a publisher
  change). Content largely in English (non-MEDLINE Spanish accepted since 2023).
- SHOULD: about two years of publishing history.
- The application gives: title, ISSN, first publication date, frequency, website,
  links to editorial board, editorial policies, peer review process, and policies
  on conflict of interest, human and animal rights, and informed consent;
  publisher name, management and publishing policies.

## Quality review (considered; not a fixed checklist)
Aims and scope; explicit peer review; review of editors' own papers; ethics
policies applied; sponsorship; consistent financial conflict disclosure; accurate
abstracts; reproducible methods; reporting guidelines (Helsinki, CONSORT/SPIRIT,
PRISMA, CARE, ARRIVE, ICMJE); sound figures; consistent formatting; editors'
full names and affiliations, relevant and varied; a kept publication schedule.

## Principles of Transparency (MUST on the website)
Peer review (whether, who, type, anonymity, number, time, confidentiality, AI use
by reviewers, whether reports are published; label unreviewed article types);
ownership and management; editorial board with full names and affiliations;
editorial contact with a full business address; fees (or that there are none) and
waivers; copyright and licence, shown on HTML and PDF; authorship and disputes;
AI use by authors; conflicts of interest for all roles; funding statement; ethics
approval and consent; consent to publish identifiable material; research
misconduct handled following COPE guidance; plagiarism and self-plagiarism;
editorial independence (no guaranteed acceptance); publication dates; kept
schedule; HTTPS website. SHOULD: data sharing, trial registration, corrections /
retractions / expressions of concern, preprints, preservation.

## Technical evaluation (MUST)
- About 25 recently published sample articles, representative of the journal's article
  types, as a package set (XML, PDF, high-resolution images and supplementary files).
  A Technical Evaluation Checklist must be returned before PMC starts any work. PMC
  rejects the journal after three rounds of evaluation with errors unresolved.
  Later, pre-production needs a signed Participation Agreement, complete article files
  and banner images (75 by 500 pixels, PNG or JPEG).
- One XML file per article containing the **full text**, NISO JATS preferred
  (the tagging guidelines read on 1 December 2026 cover JATS 1.0 to 1.3; PMC's
  validation page says only "NISO JATS or NLM" and no statement about 1.4 was found),
  valid against the DTD named by its PUBLIC identifier.
- Metadata in every file: ISSN, publisher, copyright and licence statements,
  volume, issue, pages or elocation-id, DOI if any, accurate publication dates.
- Matching PDF where one exists (same base file name; PDF/A preferred).
- Figures as uncompressed high-resolution TIFF or EPS (no SVG), at or above their
  intended display size: line art 900 to 1200 dpi, combination 500 to 900, halftone 300.
- One zip per article, no folders inside; names without spaces or ?%#/: ; XML and
  PDF base names identical, other files named as the XML calls them, e.g.
  `jour-vol-uid.xml`, `jour-vol-uid.pdf`, `jour-vol-uid-g001.tif`. Delivery by
  (S)FTP. Accepted archives: .zip, .tar, .gz, .tgz; no nested zips; collection-based
  packaging ended on 1 January 2026. A revision carries a suffix such as `.r1`, holds
  only the files that changed, and a replaced file keeps its name exactly.
- The Article Previewer takes one article per zip, does not report missing files that
  the XML refers to, cannot preview supplementary files, and wants formulas in MathML:
  a clean Previewer run does not prove a package is complete.

Read on 1 December 2026 at pmc.ncbi.nlm.nih.gov/pub/: addjournal, journalselect,
min_requirements, filespec, filespec-delivery, filespec-images, filespec-banner,
prodreq, validation, and /about/guidelines/. The Style Checker information page
could not be read, so it is not confirmed that Style Checker 5.49 is current; check
it before applying.

## After acceptance (MUST)
Deposit within 4 weeks of publication, including corrections and retractions as
citable notices with structured links to the article; keep the stated schedule;
notify changes of title, ISSN, publisher, board or policies.

## JATS rules noted from the tagging guidelines
article/@article-type required; exactly one subject group with
subj-group-type="heading"; journal-meta with journal-id, journal-title, issn and
publisher; pub-date with date-type and publication-format together; history with
received/accepted; permissions with copyright-statement, copyright-year, license
(xlink:href); conflict statement as a back-matter footnote
fn-type="coi-statement"; funding in funding-group; keywords in kwd-group;
corrections and retractions use article-type and related-article.
Public identifiers: `-//NLM//DTD JATS (Z39.96) Journal Publishing DTD v1.3
20210610//EN`, file `JATS-journalpublishing1-3.dtd`.

## PubMed XML (publisher submission)
Root ArticleSet; Article order: Journal(PublisherName, JournalTitle, Issn,
Volume?, Issue?, PubDate), Replaces?, ArticleTitle?, VernacularTitle?, FirstPage?,
LastPage?, ELocationID*, Language*, AuthorList?, GroupList?, PublicationType*,
ArticleIdList?, History?, Abstract?, OtherAbstract*, CopyrightInformation?,
CoiStatement?, ObjectList?, ReferenceList*. Author = (FirstName, MiddleName?,
LastName, Suffix?, Initials?) or CollectiveName, then AffiliationInfo*,
Identifier*. FirstName has EmptyYN for people with one name. Structured abstracts
use AbstractText Label="...". The DTD header says 3.0, its usage comment gives
`<!DOCTYPE ArticleSet PUBLIC "-//NLM//DTD PubMed 2.0//EN"
"http://www.ncbi.nlm.nih.gov:80/entrez/query/static/PubMed.dtd">`. The publisher
help page could not be read (browser check). Only journals NLM has accepted may
submit.
