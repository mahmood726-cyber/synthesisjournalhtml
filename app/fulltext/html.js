// The full text as part of a web page: headings, paragraphs, tables, figures and
// references, with no scripts and no style attributes (the public site forbids
// both). All text is escaped here, and only web and e-mail links are made.
//
// For the public website (app/site.js):
//   style.css           STYLE + ARTICLE_CSS + colourRules(journal)
//   in the article      articleBody(article.full_text, {escape,
//                         fileAddress: (name) => (article.figure_places?.[name] ? name : null)})
//   "In this article"   contentsOf(article.full_text)  gives [id, label] pairs
//   the site map        buildSite is given figures: Map of article id to
//                       Map(name -> bytes, or {place} on the server), one entry for
//                       each name in article.figure_places, and puts each at
//                       `${articlePath(article)}${name}`
// articleBody answers '' if there is no full text or it is not sound.
import {mathMarkup, mathText} from './math.js';
import {validateFullText, layoutRows, citationParts, referenceNumbers, labels, plainText, LINK, FIGURE_FILE}
	from './model.js';

export const escapeText = (value) => String(value ?? '')
	.replace(/[^\t\n\r -\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
	.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'})[c]);

export const doiAddress = (doi) => `https://doi.org/${encodeURIComponent(String(doi).toWellFormed()).replaceAll('%2F', '/')}`;

// A cell that holds only figures, with the few words that go with them, is kept on one line
const NUMERIC = /^(?:[\d\s.,:;()[\]%<>=≤≥±+−–—\-/×·*†‡§~]|\b(?:to|vs|CI|CrI|IQR|SD|P|p|N|n)\b)+$/u;
const isNumeric = (text) => text.length <= 40 && /\d/.test(text) && NUMERIC.test(text);

const stopped = (label) => (/[.:!?]$/.test(label) ? label : `${label}.`);

/**
 * The words this file says for itself; the website gives them in its own
 * language, with `attributes` saying which where they sit inside the article's.
 */
export const WORDS = {acknowledgements: 'Acknowledgements', references: 'References',
	back: 'Back to the text, citation {n} of reference {ref}', missing: 'The picture is not available.',
	described: 'It was described as: {text}', attributes: ''};

/**
 * Names for the anchors the page makes itself, kept apart from those the full
 * text brings: a section may be called "references" or "c1", and an id must not
 * be used twice. A hyphen cannot appear in an id of the full text.
 */
function anchors(fullText) {
	const taken = new Set([...fullText.sections, ...fullText.sections.flatMap((s) => s.blocks), ...fullText.references]
		.map((part) => part.id).filter(Boolean));
	return (name) => (taken.has(name) ? `${name}-own` : name);
}

// The heading a converter gives loose paragraphs; it says nothing, so it is not printed
const named = (section) => Boolean(section.title) && section.title !== 'Text';

/** The headings a reader can jump to: [id, words] */
export function contentsOf(fullText, {prefix = 'ft-', words = WORDS} = {}) {
	if (!fullText || validateFullText(fullText).length) return [];
	const anchor = anchors(fullText);
	return [
		...fullText.sections.filter((s) => s.level === 1 && named(s)).map((s) => [`${prefix}${s.id}`, s.title]),
		...(fullText.acknowledgements ? [[`${prefix}${anchor('acknowledgements')}`, words.acknowledgements]] : []),
		...(fullText.references.length ? [[`${prefix}${anchor('references')}`, words.references]] : []),
	];
}

/** The figures and tables of a full text: how many of each, and where the first of each stands */
export function figuresOf(fullText, {prefix = 'ft-'} = {}) {
	const none = {figures: 0, tables: 0, firstFigure: null, firstTable: null};
	if (!fullText || validateFullText(fullText).length) return none;
	const found = fullText.sections.flatMap((s) => s.blocks).filter((b) => b.type === 'figure' || b.type === 'table');
	const of = (type) => found.filter((b) => b.type === type);
	const [figure] = of('figure');
	const [table] = of('table');
	return {figures: of('figure').length, tables: of('table').length,
		firstFigure: figure ? `${prefix}${figure.id}` : null, firstTable: table ? `${prefix}${table.id}` : null};
}

/**
 * The pieces of a full text, for the web page and the print layout. The full text
 * must already have passed validateFullText.
 */
export function renderer(fullText, {escape = escapeText, fileAddress = () => null, prefix = 'ft-',
	classOf = () => '', lazy = true, words = WORDS, own = '', xml = false} = {}) {
	const anchor = anchors(fullText);
	const numbers = referenceNumbers(fullText);
	const names = labels(fullText);
	// Where each reference is cited, for the way back
	const cited = new Map();
	let citations = 0;
	const at = (id) => `${prefix}${escape(id)}`;
	/** The article's own words, marked; the headings added to them keep the page's */
	const marked = (html) => (own ? `<div${own}>\n${html}\n</div>` : html);

	function citation(ids) {
		citations += 1;
		const here = `${prefix}${anchor(`c${citations}`)}`;
		const chosen = ids.filter((id) => numbers.has(id));
		for (const id of chosen) {
			if (!cited.has(id)) cited.set(id, []);
			cited.get(id).push(here);
		}
		const link = (n) => `<a href="#${at(fullText.references[n - 1].id)}">${n}</a>`;
		return `<span class="${prefix}cite" id="${here}">[${citationParts(chosen.map((id) => numbers.get(id)))
			.map((part) => (part.length > 1 ? `<span class="${prefix}range">${part.map(link).join('–')}</span>` : link(part[0])))
			.join(',')}]</span>`;
	}

	function piece(item) {
		if (item.cite) return citation(item.cite);
		if (item.ref) return `<a href="#${at(item.ref)}">${escape(names.get(item.ref) ?? '')}</a>`;
		// Built from the tree alone; the plain words stand in where it is not sound
		if (item.math) return mathMarkup(item.math, {display: item.display === true}) || escape(mathText(item.math));
		let html = escape(item.text);
		if (item.sup) html = `<sup>${html}</sup>`;
		if (item.sub) html = `<sub>${html}</sub>`;
		if (item.italic) html = `<em>${html}</em>`;
		if (item.bold) html = `<strong>${html}</strong>`;
		// Checked again here, so that nothing else can ever become a link
		if (item.link && LINK.test(item.link)) html = `<a href="${escape(item.link)}">${html}</a>`;
		return html;
	}
	const inline = (content) => content.map(piece).join('');

	const caption = (block, id) => `<figcaption${id ? ` id="${id}"` : ''}><strong>${escape(stopped(block.label))}</strong>${
		block.caption.length ? ` <span dir="auto">${inline(block.caption)}</span>` : ''}</figcaption>`;

	function rows(list, tag) {
		return list.map((row) => `<tr>${row.map((cell) => {
			const heading = tag === 'th' ? ` scope="${cell.colspan > 1 ? 'colgroup' : 'col'}"` : '';
			const spans = `${cell.colspan > 1 ? ` colspan="${Number(cell.colspan)}"` : ''}${
				cell.rowspan > 1 ? ` rowspan="${Number(cell.rowspan)}"` : ''}`;
			// A very long word may be broken anywhere, so that it cannot push a table off the page
			const words = plainText(cell.content).trim();
			const long = isNumeric(words) ? ` class="${prefix}num"` : /\S{19}/.test(words) ? ` class="${prefix}long"` : '';
			return `<${tag}${heading}${spans}${long} dir="auto">${inline(cell.content)}</${tag}>`;
		}).join('')}</tr>`).join('\n');
	}

	const blocks = {
		paragraph: (b) => `<p dir="auto">${inline(b.content)}</p>`,
		list: (b) => {
			const tag = b.ordered ? 'ol' : 'ul';
			return `<${tag}>${b.items.map((item) => `<li dir="auto">${inline(item)}</li>`).join('\n')}</${tag}>`;
		},
		table: (b) => {
			const name = `${at(b.id)}-name`;
			const columns = Math.max(layoutRows(b.head).width, layoutRows(b.body).width);
			return `<figure class="${prefix}tablefig${classOf(b, columns)}" id="${at(b.id)}">
${caption(b, name)}
<div class="${prefix}scroll" role="region" aria-labelledby="${name}" tabindex="0"><table aria-labelledby="${name}">
${b.head.length ? `<thead>${rows(b.head, 'th')}</thead>\n` : ''}<tbody>${rows(b.body, 'td')}</tbody>
</table></div>
${b.notes.length ? `<p class="${prefix}notes" dir="auto">${inline(b.notes)}</p>` : ''}
</figure>`;
		},
		figure: (b) => {
			const address = b.file && FIGURE_FILE.test(b.file) ? fileAddress(b.file) : null;
			const size = b.width && b.height ? ` width="${Number(b.width)}" height="${Number(b.height)}"` : '';
			const image = address
				? `<img src="${escape(address)}" alt="${escape(b.alt)}"${size}${lazy ? ' loading="lazy" decoding="async"' : ''}${xml ? '/' : ''}>`
				: `<p class="${prefix}missing"${words.attributes}>${escape(words.missing)}${
					b.alt ? ` ${escape(words.described).replace('{text}', () => escape(b.alt))}` : ''}</p>`;
			// Where the page offers it, the picture at its own size, in a window of its own
			const full = address && words.fullSize && !xml
				? `<p class="ft-full"><a href="${escape(address)}" target="_blank" rel="noopener">${escape(words.fullSize)}</a></p>\n` : '';
			// On the web page a wide picture can be swiped across on a phone, where fitted to the screen it cannot be read
			const wide = b.width >= 800 && b.width >= b.height;
			const shown = full && wide
				? `<div class="${prefix}picture" role="region" aria-label="${escape(b.label)}" tabindex="0">${image}</div>` : image;
			return `<figure class="${prefix}figure${classOf(b)}" id="${at(b.id)}">
${shown}
${full}${caption(b)}
</figure>`;
		},
	};

	return {
		inline,
		block: (b) => blocks[b.type](b),
		/** A section: its heading, if it has one, and its blocks */
		section(section) {
			const level = section.level + 1;
			const heading = named(section)
				? `<h${level} id="${at(section.id)}" dir="auto">${escape(section.title)}</h${level}>\n` : '';
			return `${heading}${section.blocks.map((b) => blocks[b.type](b)).join('\n')}`;
		},
		acknowledgements: () => (fullText.acknowledgements
			? `<h2 id="${prefix}${anchor('acknowledgements')}">${escape(words.acknowledgements)}</h2>\n${marked(fullText.acknowledgements.split(/\n\s*\n/)
				.filter((part) => part.trim()).map((part) => `<p dir="auto">${escape(part.trim())}</p>`).join('\n'))}` : ''),
		marked,
		/** Written last, once every citation has been seen */
		references({heading = escape(words.references), back = true} = {}) {
			if (!fullText.references.length) return '';
			return `<h2 id="${prefix}${anchor('references')}">${heading}</h2>\n<ol class="${prefix}references"${own}>${fullText.references.map((r) => {
				const links = [];
				if (r.doi) links.push(`<a href="${escape(doiAddress(r.doi))}">${r.text.includes(r.doi) ? 'DOI' : `doi:${escape(r.doi)}`}</a>`);
				if (r.pmid) links.push(`<a href="https://pubmed.ncbi.nlm.nih.gov/${escape(r.pmid)}/">PubMed</a>`);
				const places = back ? cited.get(r.id) ?? [] : [];
				const ways = places.map((place, i) => `<a href="#${place}" aria-label="${
					escape(words.back).replace('{n}', i + 1).replace('{ref}', numbers.get(r.id))}">${
					places.length > 1 ? i + 1 : '↩'}</a>`);
				return `<li id="${at(r.id)}"><span dir="auto">${escape(r.text)}</span>${
					links.length ? ` <span class="${prefix}links">${links.join(' ')}</span>` : ''}${
					ways.length ? ` <span class="${prefix}back"${words.attributes}>${ways.length > 1 ? '<span aria-hidden="true">↩</span> ' : ''}${ways.join(' ')}</span>` : ''}</li>`;
			}).join('\n')}</ol>`;
		},
	};
}

/**
 * @param {object} fullText
 * @param {object} [options]
 * @param {(value: string) => string} [options.escape]  makes text safe to place in the page
 * @param {(file: string) => string|null} [options.fileAddress]  where a figure's picture is
 * @param {object} [options.words]  as WORDS, in the language of the page
 * @param {string} [options.own]  attributes saying what language the article's
 *   words are in, such as ' lang="fr" dir="ltr"'
 * @returns {string} the HTML of the article's body; '' if there is no sound full text
 */
export function articleBody(fullText, {escape = escapeText, fileAddress, words, own} = {}) {
	if (!fullText || validateFullText(fullText).length) return '';
	const made = renderer(fullText, {escape, fileAddress, words, own});
	const sections = fullText.sections.map((s) => made.section(s)).join('\n');
	return `<div class="fulltext">
${made.marked(sections)}
${made.acknowledgements()}
${made.references()}
</div>`;
}

/** The words of the full text, counted */
export const wordCount = (fullText) => plainText(fullText).split(/\s+/).filter(Boolean).length;

// Added to the site's style sheet. Uses the variables of app/site-style.js.
export const ARTICLE_CSS = `
.fulltext{margin-block-start:2.5rem;overflow-wrap:break-word}
.fulltext math{font-size:1.1em}
.fulltext math[display=block]{display:block;margin-block:1rem;text-align:center;overflow-x:auto}
.fulltext h3{font-size:1.2rem;margin-block:2rem .6rem}
.fulltext h4{font-size:1.05rem;font-style:italic;margin-block:1.5rem .4rem}
.fulltext :is(h2,h3,h4,figure,li,.ft-cite){scroll-margin-top:1rem}
.fulltext sup,.fulltext sub{font-size:.72em;line-height:0}
.fulltext li{margin-block-end:.35rem}
.ft-range{white-space:nowrap}
.fulltext li::marker{font-variant-numeric:lining-nums}
.ft-cite a,.ft-back a{text-decoration:none}
.ft-cite a:hover,.ft-back a:hover{text-decoration:underline}
.ft-figure,.ft-tablefig{margin:2rem 0;padding-block-start:.9rem;border-block-start:2px solid var(--ink)}
.ft-figure img{display:block;max-width:100%;height:auto;margin-inline:auto;background:#fff}
.fulltext figcaption{font:.93rem/1.5 var(--sans);margin-block:.75rem}
.ft-tablefig figcaption{margin-block:0 .6rem}
/* A shadow at an edge says there is more to that side; it goes when the end is reached */
.ft-scroll{overflow-x:auto;background:linear-gradient(to right,var(--paper,#fff) 40%,transparent) left center/3rem 100% no-repeat local,linear-gradient(to left,var(--paper,#fff) 40%,transparent) right center/3rem 100% no-repeat local,radial-gradient(farthest-side at 0 50%,color-mix(in srgb,var(--ink,#000) 35%,transparent),transparent) left center/1.1rem 100% no-repeat scroll,radial-gradient(farthest-side at 100% 50%,color-mix(in srgb,var(--ink,#000) 35%,transparent),transparent) right center/1.1rem 100% no-repeat scroll}
.fulltext .ft-num{white-space:nowrap}
.ft-picture{overflow-x:auto}
.fulltext table{width:100%;border-collapse:collapse;font:.88rem/1.4 var(--sans);font-variant-numeric:tabular-nums lining-nums;border-block-end:2px solid var(--ink)}
.fulltext th,.fulltext td{text-align:start;vertical-align:top;padding-block:.45rem;padding-inline:0 .9rem;border:0;border-block-end:1px solid var(--rule)}
.fulltext thead th{font-weight:650;vertical-align:bottom;border-block-end:1px solid var(--ink)}
.fulltext thead tr:first-child th{border-block-start:1px solid var(--ink)}
.fulltext thead tr:not(:last-child) th[colspan]{border-block-end-color:var(--rule)}
.ft-notes{font:.83rem/1.5 var(--sans);color:var(--soft);margin-block:.5rem 0}
.ft-missing{background:var(--mist);padding:1.25rem;font:.9rem/1.5 var(--sans)}
.ft-references{font-size:.98rem;line-height:1.55;padding-inline-start:2rem}
.ft-references li{padding-inline-start:.25rem;margin-block-end:.65rem}
.fulltext li:target,.fulltext .ft-cite:target{background:var(--mist);outline:2px solid var(--bright)}
.ft-links,.ft-back{font:.82rem/1.5 var(--sans);margin-inline-start:.25rem}
.ft-links{white-space:nowrap}
.ft-links a,.ft-back a{margin-inline-end:.35rem}
@media (max-width:40rem){.fulltext table{font-size:.82rem}.ft-references{padding-inline-start:1.6rem}.ft-picture img{max-width:none;width:42rem;margin-inline:0}}
@media print{.ft-back{display:none}.ft-scroll{overflow:visible;background:none}.ft-picture{overflow:visible}.ft-picture img{max-width:100%;width:auto}.fulltext figure{break-inside:avoid}}
`;
