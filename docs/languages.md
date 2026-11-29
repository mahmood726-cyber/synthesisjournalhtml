# Publishing in more than one language

Dated 2026-11-29.

## What an author states

On the submission and revision forms, folded away under "Language and
translations (optional)": the main language of the paper, and a title, abstract
and keywords in up to five further languages (any of the three). The main
language is needed only when another is added. Nothing is assumed: a language
nobody stated stays empty, including English.

Each version keeps its own record (`manuscript_languages`). A revision for which
nothing new was saved keeps the record of the version before. The paper's editors
may correct the version in hand until it is published; a correction makes anyone
about to publish reload. Publication copies the record to
`articles.language` and `articles.translations`.

**Who reads it:** the authors; the paper's editors (not a revision that has not
been sent); and a reviewer, for the version they were asked about, as with the
title and abstract. Reviewers read these words under double-anonymous review, so
authors are told to leave their names out; nothing checks that they did, and the
editor's desk check of "the copy for reviewers" covers files only.

Not changed: reviewers still do not see the keywords in the main language.

## Where it goes

| Output | Main language | Further languages |
|---|---|---|
| Authors' proof screen | named, and `lang` on title and abstract | title, abstract, keywords, each with `lang` and `dir` |
| Print layout | none | title, abstract, keywords, each with `lang` and `dir` |
| EPUB | `xml:lang` of the book | title, abstract, keywords, each with `lang` and `dir`, listed in the contents |
| Article page | `lang` and `dir` on the article's words | title, abstract, keywords, each with `lang` and `dir` |
| Page head | `citation_language` | `citation_keywords` with `lang`; no second `citation_title` |
| schema.org JSON-LD | `inLanguage` | language-tagged `alternativeHeadline`, `abstract`, `keywords` |
| JATS 1.3 | `article/@xml:lang` | `trans-title-group`, `trans-abstract`, `kwd-group` |
| PubMed XML | `Language`, `VernacularTitle` | `OtherAbstract` |
| Crossref 5.5.0 | `journal_article/@language`, `jats:abstract/@xml:lang` | abstracts only |
| DOAJ XML | `language` (ISO 639-2/B) | `title`, `abstract`, `keywords` with `language` |
| OAI-PMH (Dublin Core) | `dc:language` (ISO 639-3), `xml:lang` | `dc:title`, `dc:description`, `dc:subject` |
| RIS, BibTeX, CSL JSON | `LA`, `language` | none |
| Atom feed | `xml:lang` on the entry | none |

A proof covers the main language and the further ones: correcting any of them
after a proof was sent means a new proof, as for any other change to the article.

Where an article records no language, the files are as before: the language
typed on the "Indexing files" page (JATS, PubMed) or `eng` (DOAJ) applies.

### Choices that follow from the formats

- **PubMed.** For an article that is not in English, `ArticleTitle` and
  `Abstract` take the English title and abstract, the original title goes to
  `VernacularTitle`, and the original abstract to `OtherAbstract`. Without an
  English title the article is left out of the file, with the reason. This now
  applies also where the language is only typed on the "Indexing files" page.
- **Crossref.** Translated titles are not sent. The only second title in the
  format, `original_language_title`, is for a work that is itself a translation,
  which the journal does not record. Keywords have no place in the format.
- **DOAJ.** Keywords are now sent, in the main language too.

## The public website's own labels

"Journal and website" has a setting for the language of the website's headings
and buttons: English, French, Portuguese (European spelling) or Arabic, which is
laid out from right to left. **The French, Portuguese and Arabic wording was
written by an AI system. No speaker of those languages has checked it.** Have one
do so before relying on it.

This includes the words for issue covers' credits, announcements, calls for
papers, special collections, "News" and the EPUB link.

All labels are in `app/site-labels.js`. Another language is one more block with
every key of the English one (and, in `dates`, how to write dates). A missing
label is shown in English; `tests/languages.test.mjs` fails while any language is
incomplete. `tests/merged.test.mjs` builds a French and an Arabic site with
covers, announcements, a collection and an EPUB, and fails on English words.

Not translated:

- whatever the journal and its authors wrote;
- the policies, including their headings: built-in English wording is marked
  `lang="en"`; a journal's own wording is marked as of unrecorded language;
- sentences added to an article's record at publication (for example on data
  availability and funding) and the CRediT role names;
- the words drawn on issue covers ("Vol.", month names, "Contents") and the
  covers' descriptions for screen readers;
- "Retracted:" in a page's title, metadata and citation line;
- the app's own screens, including its public reading pages, and e-mails;
- the headings and fixed words inside the PDF print layout and the EPUB
  ("Abstract", "Declarations" and the like), which are English even where the
  article or the book is marked as being in another language.

## Importing from OJS

The publication's language and the titles, abstracts and keywords in other
languages are read. If the export states a language that is not offered, or its
title or abstract is only in another, no language is recorded and the further
texts are left out, with a note. Keywords in the main language are still not
imported. Tried only on made-up export files, not on a multilingual export from a
real OJS journal.

## Not verified

- The files for indexes were checked against copies of the JATS, PubMed and
  Crossref formats on one computer. DOAJ was checked against the copy of its
  schema shipped with OJS 3.5, with a list of language codes made from ISO 639-2
  because DOAJ's own list was not at hand. The OAI-PMH output was not validated
  there; the `deposit-schemas` workflow does, against the published schemas.
- No index has received any of these files. How PubMed reads the two-letter
  codes in `OtherAbstract`, or a title in a non-Latin script in
  `VernacularTitle`, has not been confirmed with NLM.
- Whether DOAJ limits the number of keywords has not been confirmed.
- PubMed Central's own wishes for articles not in English are not checked.
- No hosted service has run migration 0027.
- No reader of those languages has seen the pages or the languages' own names in
  `app/languages.js`. The pages were looked at in French and Arabic only, in Edge
  on Windows; no other right-to-left language and no other browser was tried.
