// The article laid out for paper: one self-contained HTML page, A4, to be saved as
// PDF from the browser's print dialog. Running heads and page numbers use CSS page
// margin boxes, which Chrome and Edge print. No scripts, nothing from elsewhere.
//
// `article` is shaped like a published record (title, abstract, authors,
// author_details, section, keywords, received_on, accepted_on, published_at,
// volume, issue, first_page, last_page, doi, licence, and the authors'
// statements as declarationsOf in ../statements.js reads them). What is missing
// is left out, never made up.
import {COLOURS, colourOf} from '../site-theme.js';
import {validateFullText, layoutRows, plainText, FIGURE_FILE} from './model.js';
import {renderer, escapeText, doiAddress} from './html.js';
import {declarationsHtml} from '../statements.js';
import {translationsOf, autonym} from '../languages.js';

const escape = escapeText;
const TYPES = {png: 'image/png', jpg: 'image/jpeg'};
const LABEL = /^(Background|Context|Aims?|Objectives?|Purpose|Introduction|Design|Setting|Participants|Methods?|Results?|Findings|Discussion|Interpretation|Conclusions?)([.:])/;

/** A picture written into the page itself */
export function dataAddress(name, bytes) {
	const type = TYPES[String(name).split('.').pop()];
	if (!type || !bytes) return null;
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return `data:${type};base64,${btoa(binary)}`;
}

/** Text as a CSS string, safe inside a style element */
const quoted = (text) => `"${String(text).replace(/[\\"<>&\u0000-\u001F\u007F\u2028\u2029]/g,
	(c) => `\\${c.codePointAt(0).toString(16)} `)}"`;

const date = (value) => {
	const when = value ? new Date(value) : null;
	return when && !Number.isNaN(when.getTime())
		? when.toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}) : '';
};

const shortened = (text, most) => {
	const whole = String(text).replace(/\s+/g, ' ').trim();
	return whole.length > most ? `${whole.slice(0, most).replace(/\s+\S*$/, '')}…` : whole;
};

const pages = (a) => (a.first_page ? `${a.first_page}${a.last_page ? `–${a.last_page}` : ''}` : '');

/** One line to copy into a reference list; names as the journal holds them */
export function citation(journal, article, authors) {
	const stop = (text) => (/[.?!]$/.test(text) ? text : `${text}.`);
	const year = date(article.published_at) && new Date(article.published_at).getUTCFullYear();
	const where = `${article.volume ?? ''}${article.issue ? `(${article.issue})` : ''}${
		pages(article) ? `:${pages(article)}` : ''}`;
	const numbers = [year, where].filter(Boolean).join(';');
	return [authors.length && stop(authors.map((a) => a.name).join(', ')), stop(article.title), stop(journal.name),
		numbers && stop(numbers), article.doi && doiAddress(article.doi)].filter(Boolean).join(' ');
}

/** The address of a Creative Commons licence named in the usual way, or null */
function licenceAddress(licence) {
	const found = /^CC[ -](BY(?:-NC)?(?:-SA|-ND)?)[ -]([34]\.0)$/i.exec(String(licence ?? '').trim());
	return found ? `https://creativecommons.org/licenses/${found[1].toLowerCase()}/${found[2]}/` : null;
}

/** Which tables and figures cross both columns, are set smaller, or may break */
function shape(block, columns) {
	if (block.type === 'figure') {
		return block.width && block.height && block.width >= 900 && block.width / block.height >= 1.45 ? ' pj-wide' : '';
	}
	const rows = [...block.head, ...block.body];
	// The longest word of each column, to see whether the words can fit side by side
	const needed = [];
	for (const part of [block.head, block.body]) {
		for (const {cell, column} of layoutRows(part).cells) {
			if (cell.colspan > 1) continue;
			const word = Math.max(0, ...plainText(cell.content).split(/\s+/).map((w) => w.length));
			needed[column] = Math.max(needed[column] ?? 0, Math.min(word, 18));
		}
	}
	const longest = Math.max(0, ...rows.map((row) => row.reduce((n, cell) => n + plainText(cell.content).length + 2, 0)));
	const count = columns ?? Math.max(layoutRows(block.head).width, layoutRows(block.body).width);
	const wide = count >= 5 || longest > 60;
	const dense = count >= 9;
	// About how many characters fit across, in both columns or in one
	const room = wide ? (dense ? 150 : 130) : 62;
	const crowded = needed.reduce((n, word) => n + (word ?? 0) + (dense ? 1 : 2), 0) > room;
	return `${wide ? ' pj-wide' : ''}${dense ? ' pj-dense' : ''}${crowded ? ' pj-crowded' : ''}${
		rows.length > 28 ? ' pj-long' : ''}`;
}

function style(journal, article, authors, retracted) {
	const [deep, bright, mist] = COLOURS[colourOf(journal)].light;
	const name = shortened(journal.name, 58);
	const who = authors.length ? `${authors[0].name}${authors.length > 1 ? ' et al.' : ''}` : '';
	const head = [shortened(who, 34), shortened(article.title, 52)].filter(Boolean).join(' · ');
	const foot = [article.doi ? doiAddress(article.doi) : shortened(journal.name, 50), date(article.published_at)]
		.filter(Boolean).join(' · ');
	const sans = '\'Segoe UI\', \'Source Sans 3\', system-ui, sans-serif';
	return `:root{--ink:#17262e;--soft:#4e636d;--deep:${deep};--bright:${bright};--mist:${mist};--rule:#cbdcdf;
--serif:Constantia,Charter,'Bitstream Charter','Source Serif 4',Cambria,Georgia,serif;--sans:${sans};color-scheme:light}
@page{size:A4;margin:19mm 15mm 18mm;
@top-left{content:${quoted(name)};width:38%;vertical-align:bottom;padding-bottom:2.5mm;margin-bottom:4mm;border-bottom:.6pt solid #cbdcdf;font:700 9.5pt Constantia,Cambria,Georgia,serif;color:${deep};white-space:nowrap}
@top-right{content:${quoted(head)};width:62%;vertical-align:bottom;text-align:right;padding-bottom:2.5mm;margin-bottom:4mm;border-bottom:.6pt solid #cbdcdf;font:7.5pt ${sans};color:#4e636d;white-space:nowrap}
@bottom-left{content:${quoted(foot)};width:76%;vertical-align:top;padding-top:5mm;font:7.5pt ${sans};color:#4e636d}
@bottom-right{content:counter(page) " / " counter(pages);width:24%;vertical-align:top;text-align:right;padding-top:5mm;font:7.5pt ${sans};color:#4e636d}${
	retracted ? `\n@bottom-center{content:"RETRACTED";vertical-align:top;padding-top:5mm;font:700 9pt ${sans};color:#a8322d}` : ''}}
@page :first{@top-left{content:none;border:0}@top-right{content:none;border:0}}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:var(--ink)}
body{font:9.2pt/1.38 var(--serif);font-variant-numeric:lining-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
a{color:var(--deep);text-decoration:none;overflow-wrap:anywhere}
p{margin:0 0 5pt}
.pj-masthead{display:flex;justify-content:space-between;align-items:flex-end;gap:8mm;padding-bottom:5pt;border-bottom:2.2pt solid var(--deep)}
.pj-journal{margin:0;font:700 18pt/1.12 var(--serif);color:var(--deep);overflow-wrap:anywhere}
.pj-issue{margin:0;font:8pt/1.45 var(--sans);color:var(--soft);text-align:right;flex:0 1 auto}
.pj-notice{margin:8pt 0 0;padding:5pt 8pt;border-left:3pt solid var(--deep);background:var(--mist);font:8pt/1.4 var(--sans);white-space:pre-wrap}
.pj-notice.pj-retracted{border:2pt solid #a8322d;background:#fbeceb}
.pj-kind{margin:10pt 0 4pt;font:600 7.8pt/1.3 var(--sans);letter-spacing:.07em;text-transform:uppercase;color:var(--deep)}
h1{margin:0 0 7pt;font:700 19pt/1.17 var(--serif);letter-spacing:-.01em;text-wrap:balance;overflow-wrap:break-word}
.pj-authors{list-style:none;margin:0;padding:0;font:600 9.4pt/1.55 var(--sans)}
.pj-authors li{display:inline;margin:0}
.pj-authors li:not(:last-child)::after{content:", "}
.pj-orcid{font-weight:400;font-size:7.2pt;margin-left:2pt}
.pj-places{list-style:none;margin:3pt 0 0;padding:0;font:7.5pt/1.42 var(--sans);color:var(--soft)}
.pj-places li{display:inline;margin-right:7pt}
.pj-front{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.9fr);gap:7mm;margin-top:8pt;padding:5pt 0;border-top:.6pt solid var(--rule);border-bottom:.6pt solid var(--rule);font:7.3pt/1.48 var(--sans);color:var(--soft)}
.pj-front p{margin:0 0 2pt}
.pj-front strong{color:var(--ink);font-weight:600}
.pj-abstract{background:var(--mist);padding:4pt 10pt 4pt;margin-top:9pt}
.pj-abstract h2{margin:2pt 0 4pt}
.pj-abstract .pj-two{columns:2;column-gap:13pt}
.pj-abstract p{margin:0 0 4pt;font-size:8.6pt;line-height:1.38;white-space:pre-line;orphans:2;widows:2}
.pj-abstract .pj-keywords{font:7.4pt/1.45 var(--sans)}
.pj-translated h3{margin:0 0 3pt}
.pj-body{columns:2;column-gap:7mm;margin-top:10pt}
.pj-body p{hyphens:auto;overflow-wrap:break-word;orphans:3;widows:3}
h2{margin:10pt 0 4pt;font:700 11.2pt/1.25 var(--serif);color:var(--deep);break-after:avoid;break-inside:avoid}
h3{margin:8pt 0 3pt;font:700 9.6pt/1.3 var(--serif);break-after:avoid;break-inside:avoid}
h4{margin:6pt 0 2pt;font:italic 700 9.2pt/1.3 var(--serif);break-after:avoid;break-inside:avoid}
.pj-body>h2:first-child,.pj-body>h3:first-child{margin-top:0}
.pj-body ul,.pj-body ol{margin:0 0 5pt;padding-left:13pt}
.pj-body li{margin-bottom:1.5pt;orphans:2;widows:2}
.ft-range{white-space:nowrap}
sup,sub{font-size:.72em;line-height:0}
figure{margin:8pt 0 10pt;break-inside:avoid}
figure.pj-wide{column-span:all}
figcaption{font:7.7pt/1.38 var(--sans);overflow-wrap:break-word}
.ft-figure{padding-top:5pt;border-top:1.2pt solid var(--ink)}
.ft-figure img{display:block;margin:0 auto;max-width:100%;max-height:92mm;width:auto;height:auto}
.ft-figure.pj-wide img{max-height:112mm}
.ft-figure figcaption{margin-top:5pt}
.ft-missing{padding:14pt;border:.8pt dashed #a8322d;font:7.8pt var(--sans)}
.ft-tablefig figcaption{margin-bottom:4pt;break-after:avoid}
.ft-tablefig.pj-long{break-inside:auto}
table{width:100%;border-collapse:collapse;font:7.3pt/1.32 var(--sans);font-variant-numeric:tabular-nums lining-nums;border-top:1.2pt solid var(--ink);border-bottom:1.2pt solid var(--ink)}
th,td{padding:2.2pt 6pt 2.2pt 0;text-align:left;vertical-align:top;overflow-wrap:break-word;hyphens:manual}
th.ft-long,td.ft-long,.pj-crowded th,.pj-crowded td{overflow-wrap:anywhere}
th:last-child,td:last-child{padding-right:0}
tbody tr+tr td{border-top:.4pt solid var(--rule)}
thead{display:table-header-group}
thead th{font-weight:600;vertical-align:bottom;border-bottom:.7pt solid var(--ink)}
thead tr:not(:last-child) th[colspan]{border-bottom:.4pt solid var(--soft)}
tr{break-inside:avoid}
.pj-dense table{font-size:6.4pt}
.pj-dense th,.pj-dense td{padding-right:3pt}
[dir=rtl],th:dir(rtl),td:dir(rtl){text-align:right}
.ft-notes{margin:3pt 0 0;font:6.9pt/1.38 var(--sans);color:var(--soft)}
.pj-declarations p,.pj-declarations dl{font-size:8.2pt}
.pj-declarations dl{margin:0 0 5pt}
.pj-declarations dt{font-weight:700;margin-top:3pt;break-after:avoid}
.pj-declarations dd{margin:0;overflow-wrap:break-word;orphans:2;widows:2}
.ft-references{margin:0;padding-left:14pt;font-size:7.5pt;line-height:1.32}
.pj-body .ft-references li{margin-bottom:2.6pt;padding-left:1pt;break-inside:avoid;overflow-wrap:break-word}
.ft-links{margin-left:3pt;font:6.8pt var(--sans)}
.ft-links a{margin-right:4pt}
/* Book faces drop their figures below the line unless asked not to */
h1,h2,h3,h4,.pj-journal,li::marker{font-variant-numeric:lining-nums}
.pj-screen{display:none}
@media screen{
body{background:#dde5e7;padding:0 8px 24px}
.pj-screen{display:block;max-width:210mm;margin:0 auto;padding:12px 4px;font:14px/1.5 var(--sans)}
.pj-screen button{font:600 14px var(--sans);padding:8px 16px;background:var(--deep);color:#fff;border:0;border-radius:6px;cursor:pointer}
.pj-sheet{max-width:210mm;margin:0 auto;background:#fff;padding:18mm 15mm;box-shadow:0 8px 30px -14px rgb(0 0 0 / .4)}
}
@media screen and (max-width:700px){.pj-body,.pj-abstract .pj-two{columns:1}.pj-front{grid-template-columns:minmax(0,1fr)}.pj-sheet{padding:7mm 5mm}.pj-body table{display:block;overflow-x:auto}}
`;
}

/**
 * @param {object} o
 * @param {object} o.journal  name, issn, about (for its colour)
 * @param {object} o.article  as described at the top of this file
 * @param {object} o.fullText
 * @param {object[]} [o.notices]  corrections and retractions
 * @param {Map<string, Uint8Array>} [o.files]  figure name to its picture
 * @param {(file: string) => string|null} [o.fileAddress]  instead of `files`
 * @returns {{title: string, css: string, body: string}}
 */
export function printParts({journal, article, fullText, notices = [], files = new Map(), fileAddress}) {
	const wrong = validateFullText(fullText);
	if (wrong.length) throw new Error(`the full text cannot be laid out: ${wrong[0]}`);
	const authors = article.author_details?.length ? article.author_details
		: (article.authors ?? []).map((name) => ({name}));
	const retracted = notices.some((n) => n.kind === 'retraction');
	const title = retracted ? `Retracted: ${article.title}` : article.title;
	const made = renderer(fullText, {escape, classOf: shape, lazy: false,
		fileAddress: fileAddress ?? ((name) => (FIGURE_FILE.test(name) ? dataAddress(name, files.get(name)) : null))});
	const places = [...new Set(authors.map((a) => a.affiliation).filter(Boolean))];
	const numbered = places.length > 1;
	const issue = [[article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`]
		.filter(Boolean).join(', '), pages(article) && `Pages ${pages(article)}`, journal.issn && `ISSN ${journal.issn}`]
		.filter(Boolean);
	const dates = [['Received', article.received_on], ['Accepted', article.accepted_on], ['Published', article.published_at]]
		.filter(([, when]) => date(when));
	const licence = String(article.licence ?? '').trim();
	const licenceAt = licenceAddress(licence);
	const abstract = String(article.abstract ?? '').split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
	const keywords = article.keywords ?? [];
	// Titles, abstracts and keywords in further languages, each in its own direction
	const further = translationsOf(article).map(({language, title: named, abstract: said, keywords: words}) =>
		`<section class="pj-abstract pj-translated" lang="${language.code}" dir="${language.dir}"><h2>${
			escape(autonym(language))}</h2>
${[named && `<h3>${escape(named)}</h3>`,
		...said.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean).map((part) => `<p>${escape(part)}</p>`),
		words.length && `<p class="pj-keywords">${words.map(escape).join(language.dir === 'rtl' ? '، ' : ', ')}</p>`]
		.filter(Boolean).join('\n')}</section>`).join('\n');
	// The same words, in the same order, as the web page and the EPUB
	const statements = declarationsHtml({...article, full_text: fullText});
	// The references come last, after every citation has been written
	const sections = fullText.sections.map((s) => made.section(s)).join('\n');
	const body = `<div class="pj-screen" role="note"><p><strong>To make the PDF:</strong> press Ctrl+P (Command+P on a Mac) in Chrome or Edge. Choose “Save as PDF”, paper size A4 and margins “Default”, and turn off “Headers and footers”. Look through every page before you upload the file.</p></div>
<main class="pj-sheet">
<header class="pj-masthead"><p class="pj-journal" dir="auto">${escape(journal.name)}</p>${
	issue.length ? `<p class="pj-issue">${issue.map(escape).join('<br>')}</p>` : ''}</header>
${notices.map((n) => `<div class="pj-notice${n.kind === 'retraction' ? ' pj-retracted' : ''}" dir="auto"><strong>${
	{retraction: 'Retraction', expression_of_concern: 'Expression of concern'}[n.kind] ?? 'Correction'}${date(n.published_at) ? `, ${date(n.published_at)}` : ''}.</strong> ${escape(n.body)}</div>`).join('\n')}
<p class="pj-kind">${article.section ? `${escape(article.section)} · ` : ''}Open access</p>
<h1 dir="auto">${escape(title)}</h1>
<ul class="pj-authors">${authors.map((a) => `<li><span dir="auto">${escape(a.name)}</span>${
	numbered && a.affiliation ? `<sup>${places.indexOf(a.affiliation) + 1}</sup>` : ''}${
	a.orcid ? ` <a class="pj-orcid" href="https://orcid.org/${escape(a.orcid)}">ORCID ${escape(a.orcid)}</a>` : ''}</li>`).join('')}</ul>
${places.length ? `<ul class="pj-places">${places.map((place, i) => `<li dir="auto">${
	numbered ? `<sup>${i + 1}</sup> ` : ''}${escape(place)}</li>`).join('')}</ul>` : ''}
<div class="pj-front">
<div>${dates.map(([label, when]) => `<p><strong>${label}</strong> ${date(when)}</p>`).join('')}
<p><strong>Licence</strong> ${licence ? (licenceAt ? `<a href="${licenceAt}">${escape(licence)}</a>` : escape(licence)) : 'not stated'}</p></div>
<div><p dir="auto"><strong>Cite this article:</strong> ${escape(citation(journal, {...article, title}, authors))}</p>
${article.doi ? `<p><strong>DOI</strong> <a href="${escape(doiAddress(article.doi))}">${escape(doiAddress(article.doi))}</a></p>` : ''}</div>
</div>
${abstract.length ? `<section class="pj-abstract"><h2>Abstract</h2>
<div${String(article.abstract).length > 900 ? ' class="pj-two"' : ''}>${abstract.map((part) =>
	`<p dir="auto">${escape(part).replace(LABEL, '<strong>$1$2</strong>')}</p>`).join('\n')}</div>
${keywords.length ? `<p class="pj-keywords" dir="auto"><strong>Keywords:</strong> ${keywords.map(escape).join('; ')}</p>` : ''}</section>`
		: keywords.length ? `<p class="pj-keywords" dir="auto"><strong>Keywords:</strong> ${keywords.map(escape).join('; ')}</p>` : ''}
${further}
<div class="pj-body">
${sections}
${made.acknowledgements()}
${statements || licence ? `<section class="pj-declarations"><h2>Declarations</h2>
${statements ? `<dl>${statements}</dl>` : ''}
${licence ? `<p><strong>Licence.</strong> This article is published under ${escape(licence)}${
	licenceAt ? ` (<a href="${licenceAt}">${licenceAt}</a>)` : ''}.</p>` : ''}</section>` : ''}
${made.references({back: false})}
</div>
</main>`;
	return {title: article.title, css: style(journal, article, authors, retracted), body};
}

/** The same as one whole page of HTML, to open or keep as a file */
export function printPage(options) {
	const {title, css, body} = printParts(options);
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>${css}</style></head>
<body>
${body}
</body></html>
`;
}
