// An article's full text as an EPUB 3 book, made from the same record and the
// same renderer as the web page and the print layout. This gives the files that go
// inside; zip() in site.js packs them, in this order, without compression. No
// browser needed.
//
// What it follows: EPUB 3.3 (package document, navigation document, OCF: the
// "mimetype" file first and stored). It has not been run through EPUBCheck.
import {validateFullText, figureFiles} from './fulltext/model.js';
import {renderer, contentsOf, escapeText, doiAddress} from './fulltext/html.js';
import {citation} from './fulltext/print.js';
import {declarationsHtml} from './statements.js';
import {IMAGE_TYPES} from './filetype.js';
import {translationsOf, autonym} from './languages.js';

export const EPUB_TYPE = 'application/epub+zip';

/**
 * Only an article with sound full text, and a record of where each of its pictures
 * is, can be made into a book
 */
export const hasEpub = (article) => Boolean(article?.full_text) && !validateFullText(article.full_text).length
	&& figureFiles(article.full_text).every((name) => article.figure_places?.[name]);

// Characters XML cannot hold at all. Everything typed is escaped where it is
// placed; this also catches what older records may hold.
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;
const clean = (document) => document.replace(NOT_XML, '');
const escape = escapeText;

const when = (value) => {
	const date = value ? new Date(value) : null;
	return date && !Number.isNaN(date.getTime()) ? date : null;
};
const written = (value) => when(value)?.toLocaleDateString('en-GB',
	{day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}) ?? '';

/** The last time the record changed: its publication or a later notice */
export function bookDate(article, notices = []) {
	const times = [article.published_at, ...notices.map((n) => n.published_at)]
		.map((value) => when(value)?.getTime()).filter((time) => time !== undefined);
	return new Date(times.length ? Math.max(...times) : Date.UTC(2000, 0, 1));
}

/**
 * A web address as a book may hold it: what an address cannot contain is written
 * as a percent code.
 */
const address = (link) => link.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
	.replace(/[^A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/gu, (c) => encodeURIComponent(c));

/** The full text with each of its links written that way */
function withAddresses(value) {
	if (Array.isArray(value)) return value.map(withAddresses);
	if (!value || typeof value !== 'object') return value;
	return Object.fromEntries(Object.entries(value)
		.map(([key, item]) => [key, key === 'link' ? address(item) : withAddresses(item)]));
}

const xhtml = (title, language, body) => clean(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}">
<head><meta charset="utf-8"/><title>${escape(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`);

const STYLE = `body{font-family:serif;line-height:1.45;margin:0 3%}
h1,h2,h3,h4{line-height:1.25;page-break-after:avoid;break-after:avoid}
h1{font-size:1.5em}h2{font-size:1.25em}h3{font-size:1.1em}h4{font-size:1em;font-style:italic}
a{overflow-wrap:anywhere}
.journal,.meta,figcaption,.ft-notes{font-family:sans-serif;font-size:.85em}
.authors,.places{list-style:none;padding:0}
.notice{border-left:.25em solid;padding-left:.75em;white-space:pre-wrap}
.text{white-space:pre-line}
figure{margin:1.2em 0}
img{max-width:100%;height:auto}
table{width:100%;border-collapse:collapse;font-family:sans-serif;font-size:.8em}
th,td{text-align:left;vertical-align:top;padding:.25em .5em .25em 0;border-bottom:1px solid}
[dir=rtl],th:dir(rtl),td:dir(rtl){text-align:right}
sup,sub{font-size:.72em;line-height:0}
dt{font-weight:bold;margin-top:.7em}dd{margin:0}
.ft-links,.ft-back{font-family:sans-serif;font-size:.85em}
`;

/**
 * @param {object} p
 * @param {object} p.journal  name, issn, about
 * @param {object} p.article  the public record, with full_text
 * @param {object[]} [p.notices]  its corrections and retractions
 * @param {Map<string, Uint8Array>} [p.files]  figure name to its picture
 * @returns {Map<string, string|Uint8Array>} the book's files, "mimetype" first
 */
export function epubFiles({journal, article, notices = [], files = new Map()}) {
	if (!hasEpub(article)) throw new Error('this article has no full text to make a book from');
	const fullText = withAddresses(article.full_text);
	const language = /^[a-z]{2,3}$/.test(article.language ?? '') ? article.language : 'en';
	const authors = (article.author_details?.length ? article.author_details
		: (article.authors ?? []).map((name) => ({name}))).filter((a) => String(a.name ?? '').trim());
	const own = [...notices].filter((n) => !n.submission_id || n.submission_id === article.submission_id)
		.sort((a, b) => new Date(a.published_at) - new Date(b.published_at));
	const retracted = own.some((n) => n.kind === 'retraction');
	const title = retracted ? `Retracted: ${article.title}` : article.title;

	// The check above holds these to plain names ending .png or .jpg
	const pictures = figureFiles(fullText);
	for (const name of pictures) {
		if (!(files.get(name) instanceof Uint8Array)) throw new Error(`a picture for "${article.title}" is missing`);
	}
	const made = renderer(fullText, {escape, lazy: false, xml: true,
		fileAddress: (name) => (pictures.includes(name) ? `images/${name}` : null)});

	const places = [...new Set(authors.map((a) => a.affiliation).filter(Boolean))];
	const numbered = places.length > 1;
	const where = [article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`,
		article.first_page ? `pages ${article.first_page}${article.last_page ? `–${article.last_page}` : ''}`
			: article.elocation_id && `article ${article.elocation_id}`,
		journal.issn && `ISSN ${journal.issn}`].filter(Boolean).join(', ');
	const dates = [['Received', article.received_on], ['Accepted', article.accepted_on],
		['Published', article.published_at]].filter(([, value]) => when(value));
	const abstract = String(article.abstract ?? '').split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
	const keywords = (article.keywords ?? []).filter((word) => String(word).trim());
	// The authors' own key points, after the abstract
	const points = (article.key_points ?? []).map((point) => String(point ?? '').trim()).filter(Boolean);
	// The authors' plain-language summary, in their paragraphs
	const summary = String(article.plain_language_summary ?? '').split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
	// Titles, abstracts and keywords in further languages, headed by each one's own name
	const added = translationsOf(article);
	const further = added.map(({language, title: named, abstract: said, keywords: words}) =>
		`<section xml:lang="${language.code}" lang="${language.code}" dir="${language.dir}">
${[`<h2 id="lang-${language.code}">${escape(autonym(language))}</h2>`, named && `<h3>${escape(named)}</h3>`,
		...said.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
			.map((part) => `<p class="text">${escape(part)}</p>`),
		words.length && `<p>${words.map(escape).join(language.dir === 'rtl' ? '، ' : ', ')}</p>`].filter(Boolean).join('\n')}
</section>`).join('\n');
	// The references are written after every citation has been seen
	const sections = fullText.sections.map((s) => made.section(s)).join('\n');
	const thanks = made.acknowledgements();
	const references = made.references();
	const statements = declarationsHtml({...article, full_text: fullText}, {br: '<br/>'});

	const body = `<p class="journal" dir="auto">${escape(journal.name)}${where ? `. ${escape(where)}` : ''}</p>
${own.map((n) => `<div class="notice" dir="auto"><strong>${{retraction: 'Retraction', expression_of_concern: 'Expression of concern'}[n.kind] ?? 'Correction'}${
		written(n.published_at) ? `, ${written(n.published_at)}` : ''}.</strong> ${escape(n.body)}</div>`).join('\n')}
${article.section ? `<p class="meta" dir="auto">${escape(article.section)}</p>` : ''}
<h1 id="title" dir="auto">${escape(title)}</h1>
${authors.length ? `<ul class="authors">${authors.map((a) => `<li dir="auto">${escape(a.name)}${
		numbered && a.affiliation ? `<sup>${places.indexOf(a.affiliation) + 1}</sup>` : ''}${
		a.orcid ? ` <a href="https://orcid.org/${escape(a.orcid)}">ORCID ${escape(a.orcid)}</a>` : ''}</li>`).join('\n')}</ul>` : ''}
${places.length ? `<ul class="places meta">${places.map((place, i) => `<li dir="auto">${
		numbered ? `<sup>${i + 1}</sup> ` : ''}${escape(place)}</li>`).join('\n')}</ul>` : ''}
<p class="meta">${dates.map(([label, value]) => `${label} ${written(value)}.`).join(' ')}</p>
${article.doi ? `<p class="meta"><a href="${escape(doiAddress(article.doi))}">${escape(doiAddress(article.doi))}</a></p>` : ''}
<p class="meta">Licence: ${escape(article.licence || 'not stated')}</p>
${abstract.length ? `<h2 id="abstract">Abstract</h2>
${abstract.map((part) => `<p class="text" dir="auto">${escape(part)}</p>`).join('\n')}` : ''}
${summary.length ? `<h2 id="plain-language-summary">Plain-language summary</h2>
${summary.map((part) => `<p class="text" dir="auto">${escape(part)}</p>`).join('\n')}` : ''}
${points.length ? `<h2 id="key-points">Key points</h2>
<ul>${points.map((point) => `<li dir="auto">${escape(point)}</li>`).join('\n')}</ul>` : ''}
${keywords.length ? `<p id="keywords" dir="auto"><strong>Keywords:</strong> ${keywords.map(escape).join('; ')}</p>` : ''}
${further}
${sections}
${thanks}
${references}
${statements ? `<h2 id="declarations">Declarations</h2>
<dl>${statements}</dl>` : ''}
<h2 id="cite">How to cite</h2>
<p dir="auto">${escape(citation(journal, {...article, title}, authors))}</p>`;

	const headings = [['title', title], ...(abstract.length ? [['abstract', 'Abstract']] : []),
		...(summary.length ? [['plain-language-summary', 'Plain-language summary']] : []),
		...(points.length ? [['key-points', 'Key points']] : []),
		...added.map(({language}) => [`lang-${language.code}`, autonym(language)]),
		...contentsOf(fullText), ...(statements ? [['declarations', 'Declarations']] : []), ['cite', 'How to cite']]
		// A line of a table of contents needs words to show
		.filter(([, label]) => String(label).trim());
	const contents = `<nav epub:type="toc" id="toc"><h1>Contents</h1>
<ol>
${headings.map(([id, label]) => `<li><a href="article.xhtml#${escape(id)}">${escape(label)}</a></li>`).join('\n')}
</ol>
</nav>`;

	const modified = bookDate(article, own).toISOString().replace(/\.\d+Z$/, 'Z');
	const publisher = String(journal.about?.publisher ?? '').split('\n')[0].trim() || journal.name;
	const rights = [article.copyright_holder && `© ${when(article.published_at)
		? `${when(article.published_at).getUTCFullYear()} ` : ''}${article.copyright_holder}`,
	article.licence && `Licence: ${article.licence}`].filter(Boolean).join('. ');
	const element = (name, value, attributes = '') => (String(value ?? '').trim()
		? `<${name}${attributes}>${escape(value)}</${name}>\n` : '');
	const items = pictures.map((name, i) => `<item id="picture-${i + 1}" href="images/${name}" media-type="${
		IMAGE_TYPES[name.split('.').pop()]}"/>`);
	const packageDocument = clean(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${language}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">urn:uuid:${escape(article.submission_id)}</dc:identifier>
${element('dc:identifier', article.doi && doiAddress(article.doi))}${element('dc:title', title)}<dc:language>${language}</dc:language>
${authors.map((a) => element('dc:creator', a.name)).join('')}${element('dc:publisher', publisher)}${
		element('dc:date', when(article.published_at)?.toISOString().slice(0, 10))}${element('dc:rights', rights)}<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>
<item id="style" href="style.css" media-type="text/css"/>
${items.join('\n')}
</manifest>
<spine>
<itemref idref="article"/>
</spine>
</package>
`);

	return new Map([
		// First, and zip() stores every file uncompressed with no extra fields
		['mimetype', EPUB_TYPE],
		['META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`],
		['OEBPS/content.opf', packageDocument],
		['OEBPS/nav.xhtml', xhtml('Contents', language, contents)],
		['OEBPS/article.xhtml', xhtml(title, language, body)],
		['OEBPS/style.css', STYLE],
		...pictures.map((name) => [`OEBPS/images/${name}`, files.get(name)]),
	]);
}
