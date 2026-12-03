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

## Learned from running the real tools and from other platforms (2 December 2026)
The NLM Style Checker 5.49 and the JATS 1.3 DTD were run over invented articles of
every kind this system makes (trial, case report, review, editorial, French with an
English translation, names in several scripts, a minimal abstract, corrections and
retractions). What they found, and what other platforms' reports add:

- **MathML must carry an id** ("mml:math elements must have an id attribute"). Every
  equation is now written with one (`m1`, `eq2`, ...). This failed every article that had
  an equation until the tool was run: a unit test now holds it, and CI checks an
  article with equations (`jats-full-equations`), with no warning allowed.
- **fpage or elocation-id is required**, for notices as for articles. The program names
  it as required; a notice with no recorded page or number cannot pass.
- **Publication dates follow the model.** Articles published online and gathered into
  online issues carry `pub` (electronic) and `collection` (electronic, the year).
- **Packages are named journal-volume-issue-identifier** (the issue where there is
  one); revisions add `.r1`, `.r2`. Figures end `-g001`, supplements `-s001`.
- **The DOCTYPE names the definition by its official address**, as JATS4R asks; PMC
  validates on the public identifier. For its own checks the program reads the
  definition from beside the file.
- Other platforms' recurring failures worth remembering: a PubMed (citation) file is
  not a PubMed Central (full text) file; page ranges like "1-n" make every article
  in a volume cite alike (use an article number); named entities such as `&copy;`
  are refused (this system writes characters, never named entities); a clean
  Article Previewer result does not prove every referenced file is in the package;
  files are due within four weeks of publication, corrections included; two
  incidents within six months, or in two issues running, put new submissions on hold.
- The Article Previewer, and the final judgement that the XML is "an accurate,
  error-free representation of the version of record", cannot be run from here.

## Corrections from an independent audit, 3 December 2026

An auditor read PubMed Central's live pages and tested 25 articles and packages against them. The
program's own record above was out of date on these points:

- The tagging guidelines are no longer at /tagging-guidelines/article/ (it gives 404). They are at
  /tagging-guidelines/article/tags/ and /tagging-guidelines/article/dobs/. The XML specification page
  /pub/filespec-xml/ also gives 404; the file rules are under /pub/filespec-delivery/ and
  /pub/filespec-images/.
- The Style Checker reports errors and warnings only (no "info" level), and says it applies JATS 1.0 rules to
  later versions. The Math Previewer, XML Validator and SGML Validator have been withdrawn.
- Four article types need the JATS 2.3 "Green" DTD rather than the Publishing DTD (check the tagging
  guidelines for which, before sending a type this program does not yet produce).
- File names must be unique within a volume, with lower-case extensions and exact case throughout.
- Supplementary material has its own placement rules and a limit of 2 GB.
- Images: text at least 8 point, lines at least 2 point, pictures flattened, no thumbnails. The image page
  states its resolution in two ways that disagree; the program asks for at least 300 dots per inch and says
  more is needed for line drawings.
- Production timing and what PubMed Central counts as a "serious error" are stated on the production pages.
- JATS4R points the program already follows, and now also: a publication type on every reference, web
  addresses as ext-link, identifiers as pub-id, every reference cited in the text, a description of a figure
  that does not merely repeat its caption, keywords that are separate short terms.

What no tool of ours can test: the Article Previewer, PubMed Central's human review, PDF/A (preferred, not
required), and how a PDF's text compares with the XML (the program does not make the PDF: authors send it).
