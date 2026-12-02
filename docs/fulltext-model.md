# The shape of an article's full text

One plain object from which the web page, the PDF and the JATS XML are all made,
so that they cannot disagree. Everything is text; nothing holds HTML.

```
FullText = {
  version: 1,
  sections: [Section],          // in reading order; the abstract is not here
  references: [{id: 'r1', text: string, doi: string|null, pmid: string|null}],
  acknowledgements: string|null
}
Section = {id: 's1', title: string, level: 1|2|3, blocks: [Block]}
Block =
    {type: 'paragraph', content: [Inline]}
  | {type: 'list', ordered: boolean, items: [[Inline]]}
  | {type: 'table', id: 't1', label: 'Table 1', caption: [Inline], head: [[Cell]],
     body: [[Cell]], notes: [Inline]}
  | {type: 'figure', id: 'g001', label: 'Figure 1', caption: [Inline],
     alt: string, file: 'g001.png'|null, width: int|null, height: int|null}
Cell = {content: [Inline], colspan: int, rowspan: int}
Inline =
    {text: string, bold?: true, italic?: true, sup?: true, sub?: true,
     link?: 'https://…' | 'http://…' | 'mailto:…'}
  | {cite: ['r1', 'r2']}        // citations of references
  | {ref: 't1' | 'g001'}        // mention of a table or figure
```

Rules: ids are unique and match `^[a-z][a-z0-9]{0,15}$`; every `cite` and `ref`
points at something present; links only with the three schemes shown; empty
paragraphs are not stored. `validateFullText(x)` returns a list of problems in
plain English (empty when sound) and is the only gate before storing or using it.

Module places:
- `app/fulltext/model.js`  `validateFullText`, `plainText`, limits
- `app/fulltext/docx.js`   `readDocx(bytes) -> {fullText, files: Map, problems: []}`
- `app/fulltext/html.js`   `articleBody(fullText, {escape, fileAddress}) -> string`
- `app/xml/jats.js`        `jatsArticle({journal, article, fullText?, notices}) -> {xml, problems}`
- `app/xml/pubmed.js`      `pubmedSet({journal, articles}) -> {xml, count, left}`
- `app/xml/check.js`       `pmcCheck(xml, facts) -> [{level: 'must'|'should', message}]`

Database: published records carry `articles.full_text jsonb` (null if none).
Authors carry optional `given_names` and `family_name` beside the full name; the
system never guesses them. `author_details` items gain those two keys.
Nothing missing is ever invented: it is reported.

## Equations (added 2 December 2026)

An inline piece may be `{"math": tree}` or `{"math": tree, "display": true}` instead
of text. The tree is made only of known parts, never of markup:

- words: `{"t": "mi" | "mn" | "mo" | "mtext", "s": "x"}`, one to 80 characters;
- parts holding parts: `{"t": name, "c": [parts]}` with `mrow` and `msqrt` taking one
  or more, `mfrac`, `msup`, `msub`, `mroot`, `mover`, `munder` two, and `msubsup` and
  `munderover` three.

At most 400 parts and 14 levels. The database refuses an unknown part, a word that
is not a short string and any hidden control character; the program checks the
number of parts each holds, and draws MathML from the tree alone (HTML `<math>`,
JATS `mml:` elements inside `inline-formula` or `disp-formula`). A tree that is not
sound is drawn as its words, and left out of the JATS file with a note. Checked
against the JATS 1.3 MathML 2 DTD on 2 December 2026.
