# Passing PubMed Central at the first attempt

Written 28 November 2026 from `pmc-requirements.md`, PMC's tagging guidelines and
tool pages, PMC's journal list, and public pages of AOSIS journals; the "Here"
column and the state of each step were brought up to date on 29 November 2026
from this program's code, without reading those sources again. **No one can
guarantee acceptance**: part of it is reviewers' judgement of the science.

## What AOSIS journals do

PMC's list shows 18 AOSIS journals (17 active, 1 no longer participating). Two
were read closely (Journal of the Colleges of Medicine of South Africa, African
Journal of Laboratory Medicine). Their policy pages could not be read (headings
only), and no AOSIS page found says how they apply to PMC.

| Pattern seen | Here |
|---|---|
| HTML, XML, PDF and EPUB for each article | HTML, XML and EPUB where an editor has saved full text; the PDF is laid out from it and saved by the editor from a browser. The EPUB has **not been run through EPUBCheck** or tried in reading programs |
| Full-text JATS (1.1) per article, article number, ORCID, received and accepted dates | JATS 1.3; article numbers accepted as first page |
| Compulsory "Ethical considerations" section: committee, number, consent, confidentiality, or why exempt | Asked at submission and revision; on the web page, print layout, EPUB and in the XML |
| Back matter always: acknowledgements, competing interests, CRediT contributions, data availability, disclaimer; funding with grant numbers | All carried to the web page, print layout, EPUB and XML (acknowledgements are optional), except a disclaimer. The database refuses a new submission or revision without competing interests; older and imported articles may have none |
| Structured abstract with set headings and a word limit per article type | A manager chooses them for each section; checked when a manuscript or revision is sent. Off until chosen, and not asked of imported work |
| Double-blind review by two independent reviewers, stated | Standard policy wording |
| Corrections as separate articles with their own DOI, linked | Notices take a DOI, pages or article number, authors and licence |
| Copyright line naming the authors; CC BY 4.0 | One journal setting, copied into each article at publication; `{authors}` names its authors. Where an article records none (imported, or published before the setting), a manager records it once under "Indexing files" |
| Memberships: COPE, DOAJ, OASPA, Crossref, Portico, plagiarism checking; LOCKSS | Publisher's applications; the system cannot make them |
| Editorial board with affiliations and ORCID | Done |

## Order of work

1. In place: on GitHub, `deposit-schemas` checks sample files against the JATS 1.3
   and PubMed DTDs and runs the **NLM Style Checker** when the XML code changes.
   It checks samples, not a journal's own articles.
2. In place: ethics statement, data availability, author contributions (CRediT),
   AI use, trial registration, acknowledgements, corresponding author and grant
   numbers are recorded at submission, and the copyright holder at publication.
   They are on the web page, the static website, the print layout, the EPUB and
   in the XML.
3. In place: correction and retraction notices take their own DOI, pages and
   authors. An editor has to fill them in.
4. The system holds and checks full text, and sends the authors a proof of it to
   approve. Preparing it for every article is the editors' work.
5. In place: appendices, and completed reporting checklists where a section asks
   for them, are published with the article and go into its XML and package as
   supplementary material. NLM's checks pass a sample; the Article Previewer has
   not been tried.
6. Still to do: print-resolution figures (TIFF or EPS) stored with the article.
   Today they are chosen from the computer each time a package is made.
7. Before applying: on **Indexing files**, press **Check all published articles**
   (self-contained server) and fix every error. It runs the NLM Style Checker 5.49
   (the downloadable one) and the JATS 1.3 definition over every article and
   notice; NLM says errors must be fixed and warnings are suggestions.
8. Then run a sample of 25 packages through PMC's **Article Previewer** (needs a
   free MyNCBI account), which NLM describes as running many of the processes its
   own production uses. Nothing here can do that step.

## Only the publisher can do

Register the ISSN; publish at least 25 peer-reviewed articles over about two
years on schedule; appoint a real, varied editorial board; adopt and follow the
policies; join the services listed; apply through the PMC Publisher Portal. A
rejection at screening or scientific review blocks reapplying for 24 months. After
technical evaluation PMC rejects a journal whose errors are still unresolved after
three rounds; no waiting time was found on its pages (an earlier version of this
note said 12 months without a source). Apply late rather than early.

## Added on 1 December 2026, from a review against PMC's current pages

- **Three deliverables the steps above did not list.** The Technical Evaluation
  Checklist (returned before PMC starts any work), the Participation Agreement and
  banner images (75 by 500 pixels), for pre-production. They are on the readiness
  list under "Only you can confirm".
- **Prepare the sample before publishing it.** The sample must be recently published
  articles, and PMC allows three rounds of correction, but a published article's
  record is changed only by notice. Add full text, volume, pages, licence and figures
  before pressing Publish: the Publish screen now lists what PMC would still need.
  An article published without full text cannot be given it afterwards; publish a
  replacement instead.
- **What counts towards 25.** Primary research, reviews, case reports and brief
  reports, each with full text, a PDF and a volume. Editorials and letters do not.
- **A clean check is not a pass.** "Check all published articles" does not look at
  figure files; the Article Previewer does not report missing files and cannot show
  supplementary files. Look at a sample package yourself.
- **Word manuscripts.** Titles, authors, keywords and a writing address at the top
  of a Word file are now left out of the text, a title typed as the only first
  heading is left out, and "Table 1" or "Figure 1" typed in the text link to the
  table or figure. Equations made with Word's equation editor (Insert, Equation) are
  carried over as MathML: fractions, powers, subscripts, roots, brackets, sums,
  integrals, functions, accents and bars. Matrices and other structures are reduced to
  their words and the problem list says so. An equation inserted as a picture, or
  typed with ordinary text and symbols, is not an equation to PubMed Central; and the
  check refuses an article that still holds an "equation not carried over" note.
