# Passing PubMed Central at the first attempt

Written 28 November 2026 from `pmc-requirements.md`, PMC's tagging guidelines and
tool pages, PMC's journal list, and public pages of AOSIS journals. **No one can
guarantee acceptance**: part of it is reviewers' judgement of the science.

## What AOSIS journals do

PMC's list shows 18 AOSIS journals (17 active, 1 no longer participating). Two
were read closely (Journal of the Colleges of Medicine of South Africa, African
Journal of Laboratory Medicine). Their policy pages could not be read (headings
only), and no AOSIS page found says how they apply to PMC.

| Pattern seen | Here |
|---|---|
| HTML, XML, PDF and EPUB for each article | HTML, XML, PDF in progress; **no EPUB** |
| Full-text JATS (1.1) per article, article number, ORCID, received and accepted dates | JATS 1.3; article numbers accepted as first page |
| Compulsory "Ethical considerations" section: committee, number, consent, confidentiality, or why exempt | Asked at submission and revision; published and in the XML |
| Back matter always: acknowledgements, competing interests, CRediT contributions, data availability, disclaimer; funding with grant numbers | All asked and carried to the record and XML, except a disclaimer |
| Structured abstract with set headings and a word limit per article type | Headings shown if typed; not asked or checked |
| Double-blind review by two independent reviewers, stated | Standard policy wording |
| Corrections as separate articles with their own DOI, linked | Notices take a DOI, pages or article number, authors and licence |
| Copyright line naming the authors; CC BY 4.0 | Journal setting; `{authors}` names each article's authors. Empty until a manager sets it |
| Memberships: COPE, DOAJ, OASPA, Crossref, Portico, plagiarism checking; LOCKSS | Publisher's applications; the system cannot make them |
| Editorial board with affiliations and ORCID | Done |

## Order of work

1. Machine checks on every change: JATS 1.3 DTD, PubMed DTD, **NLM Style
   Checker** (in `deposit-schemas`).
2. Asked, recorded and in the XML since 28 November 2026. Still to do: show them
   on the static website (`app/site.js` calls `declarationsHtml`) and in the PDF
   layout. Record at submission: ethics statement, data availability, author
   contributions (CRediT), AI use, trial registration, acknowledgements,
   corresponding author, grant numbers; copyright holder as a journal setting.
   Carry them into the web page, PDF and XML in the places PMC expects.
3. Correction and retraction notices with their own DOI, pages and authors.
4. Full text for every article, checked by an editor.
5. Print-resolution figures (TIFF or EPS) stored with the article, packaged.
6. Before applying: run a sample of 25 packages through PMC's **Article
   Previewer** (needs a free MyNCBI account) and the online Style Checker, and fix
   every error. This is the closest rehearsal of the technical evaluation.

## Only the publisher can do

Register the ISSN; publish at least 25 peer-reviewed articles over about two
years on schedule; appoint a real, varied editorial board; adopt and follow the
policies; join the services listed; apply through the PMC Publisher Portal. A
rejection at screening or scientific review blocks reapplying for 24 months, and
after technical review for 12, so apply late rather than early.
