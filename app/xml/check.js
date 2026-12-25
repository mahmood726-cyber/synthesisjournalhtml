// Checks one article file against what PubMed Central states it needs
// (docs/pmc-requirements.md: "must") and encourages ("should"), and packs the
// files the way it asks for them. This is not validation against the DTD, and
// passing it does not mean PubMed Central will accept anything.
import {zip} from '../site.js';
import {PUBLIC_ID, jatsArticle, figuresOf} from './jats.js';
import {packageName, SAY, NOT_CARRIED} from './common.js';
import {tiffFacts, tiffIntact, tiffAlpha} from './tiff.js';
import {parityProblems} from './parity.js';
import {articleBody} from '../fulltext/html.js';

export {packageName};

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\''};
const decode = (text) => text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);|&/g, (whole, name) => {
	if (name?.startsWith('#x')) return String.fromCodePoint(parseInt(name.slice(2), 16));
	if (name?.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
	if (!Object.hasOwn(ENTITIES, name ?? '')) throw new Error('a stray “&” or an unknown entity');
	return ENTITIES[name];
});

// The journal model has shallow sections, lists and MathML. Bound nesting
// before recursive inspection so oversized outside XML cannot crash the checker.
const MAX_XML_DEPTH = 128;
const TOKEN = new RegExp([
	/<!--[\s\S]*?-->/, /<\?[\s\S]*?\?>/, /<!\[CDATA\[([\s\S]*?)\]\]>/, /<!DOCTYPE([^<>[]*)>/,
	/<\/([A-Za-z_][\w.:-]*)\s*>/,
	/<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/,
	/([^<]+)/,
].map((r) => r.source).join('|'), 'y');

/** A small reader of well-formed XML: enough to look inside the files made here */
export function readXml(xml) {
	const top = {name: '', attributes: {}, children: []};
	const open = [top];
	let doctype = '';
	TOKEN.lastIndex = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
	while (TOKEN.lastIndex < xml.length) {
		const found = TOKEN.exec(xml);
		if (!found) throw new Error('it holds something that is not XML');
		const [, cdata, declared, closing, name, attributes, empty, text] = found;
		const parent = open.at(-1);
		if (cdata !== undefined) parent.children.push(cdata);
		else if (declared !== undefined) doctype = declared.trim();
		else if (closing) {
			if (open.length < 2 || parent.name !== closing) throw new Error(`</${closing}> closes nothing open`);
			open.pop();
		} else if (name) {
			if (open.length > MAX_XML_DEPTH) throw new RangeError(`the local checker supports at most ${MAX_XML_DEPTH} nested XML elements`);
			const node = {name, attributes: {}, children: []};
			for (const [, key, double, single] of attributes.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
				if (Object.hasOwn(node.attributes, key)) throw new Error(`<${name}> repeats ${key}`);
				node.attributes[key] = decode(double ?? single);
			}
			parent.children.push(node);
			if (!empty) open.push(node);
		} else if (text !== undefined) {
			if (open.length > 1) parent.children.push(decode(text));
			else if (text.trim()) throw new Error('there are words outside the article');
		}
	}
	const roots = top.children.filter((c) => typeof c !== 'string');
	if (open.length > 1 || roots.length !== 1) throw new Error('it is incomplete');
	return {doctype, root: roots[0]};
}

const elements = (node) => (node?.children ?? []).filter((c) => typeof c !== 'string');
/** Children along a path such as "front/article-meta" */
const at = (node, path) => path.split('/').reduce(
	(found, name) => found.flatMap((n) => elements(n).filter((c) => c.name === name)), node ? [node] : []);
const every = (node, name, found = []) => {
	for (const child of elements(node)) {
		if (child.name === name) found.push(child);
		every(child, name, found);
	}
	return found;
};
const words = (node) => (typeof node === 'string' ? node
	: (node?.children ?? []).map(words).join(''));
const has = (node, path) => at(node, path).some((n) => words(n).trim());

const starts = (bytes, ...marks) => marks.some((mark) => mark.every((b, i) => bytes[i] === b));
const isTiff = (b) => starts(b, [0x49, 0x49, 0x2a, 0], [0x4d, 0x4d, 0, 0x2a]);
// Plain EPS, or one with a binary preview in front
const isEps = (b) => starts(b, [0x25, 0x21, 0x50, 0x53], [0xc5, 0xd0, 0xd3, 0xc6]);
const isPdf = (b) => starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d]);

/** Dots per inch as a TIFF file states them, or null */
export function tiffResolution(bytes) {
	if (!isTiff(bytes) || bytes.length < 8) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const little = bytes[0] === 0x49;
	const short = (o) => view.getUint16(o, little);
	const long = (o) => view.getUint32(o, little);
	const directory = long(4);
	if (directory + 2 > bytes.length) return null;
	let across = null;
	let unit = 2;
	for (let i = 0; i < short(directory); i++) {
		const entry = directory + 2 + i * 12;
		if (entry + 12 > bytes.length) return null;
		const tag = short(entry);
		if (tag === 296) unit = short(entry + 8);
		if (tag === 282) {
			const value = long(entry + 8);
			if (value + 8 <= bytes.length && long(value + 4)) across = long(value) / long(value + 4);
		}
	}
	if (across === null || unit === 1) return null;
	const dpi = Math.round(unit === 3 ? across * 2.54 : across);
	// A number no scanner or printer states is a damaged tag, not a resolution
	return Number.isFinite(dpi) && dpi >= 1 && dpi <= 100000 ? dpi : null;
}

const SAFE_NAME = /^[^\s?%#/:\\]+$/;
const NOTICE = {correction: 'corrected-article', retraction: 'retracted-article',
	'expression-of-concern': 'object-of-concern'};

/**
 * @param {string} xml  one article file
 * @param {object} [facts]  what is known beyond the file
 * @param {Uint8Array|boolean|null} [facts.pdf]  the matching PDF, or whether there is one
 * @param {Map<string, Uint8Array>} [facts.figures]  image files by the name the XML calls them
 * @param {boolean} [facts.imagesLater]  the XML alone is being judged: image files are not looked for
 * @param {Map<string, Uint8Array>} [facts.supplements]  the files of the supplementary
 *   material by the name the XML calls them; not looked for with imagesLater
 * @returns {{level: 'must'|'should', message: string}[]}
 */
export function pmcCheck(xml, facts = {}) {
	const found = [];
	const must = (ok, message) => ok || found.push({level: 'must', message});
	const should = (ok, message) => ok || found.push({level: 'should', message});
	let parsed;
	try {
		parsed = readXml(String(xml));
	} catch (error) {
		return [{level: 'must', message: error instanceof RangeError ? `The local XML checker could not inspect the file: ${error.message}.` : `The file is not well-formed XML: ${error.message}.`}];
	}
	const {root, doctype} = parsed;
	if (root.name !== 'article') return [{level: 'must', message: 'The file is not a JATS article.'}];
	const type = root.attributes['article-type'];
	const notice = Object.hasOwn(NOTICE, type ?? '');
	must(doctype.includes(`"${PUBLIC_ID}"`), 'The file does not name the JATS 1.3 publishing DTD.');
	must(type, 'The kind of article is not stated.');

	const [journal] = at(root, 'front/journal-meta');
	must(has(journal, 'journal-id'), SAY.noJournalId);
	must(has(journal, 'journal-title-group/journal-title'), SAY.noJournalName);
	must(has(journal, 'issn'), SAY.noIssn);
	must(has(journal, 'publisher/publisher-name'), SAY.noPublisher);

	const [meta] = at(root, 'front/article-meta');
	const headings = at(meta, 'article-categories/subj-group')
		.filter((g) => g.attributes['subj-group-type'] === 'heading');
	must(headings.length === 1 && has(headings[0], 'subject'),
		headings.length > 1 ? 'There is more than one subject heading.' : SAY.noHeading);
	if (!notice) should(type !== 'other', SAY.unknownKind);
	must(has(meta, 'title-group/article-title'), SAY.noTitle);

	const authors = at(meta, 'contrib-group/contrib');
	if (notice) should(authors.length, SAY.noNoticeAuthors);
	else must(authors.length, SAY.noAuthors);
	for (const author of authors) {
		if (has(author, 'collab') || has(author, 'name/surname')) continue;
		const [given] = at(author, 'name/given-names');
		const name = words(at(author, 'string-name')[0] ?? given).trim();
		must(false, SAY.unsplit(name || 'an author'));
	}
	if (authors.length) {
		should(authors.some((a) => has(a, 'contrib-id')), SAY.noOrcid);
		should(at(meta, 'contrib-group/aff').length || at(meta, 'aff').length, 'No affiliation is recorded.');
	}

	// The date of publication itself: a collection date or a preprint date is not it
	const published = at(meta, 'pub-date').find((d) => d.attributes['date-type'] === 'pub'
		&& d.attributes['publication-format']);
	must(published && ['year', 'month', 'day'].every((name) => has(published, name)), SAY.noDate);
	must(has(meta, 'volume'), SAY.noVolume);
	should(has(meta, 'issue'), SAY.noIssue);
	must(has(meta, 'fpage') || has(meta, 'elocation-id'), SAY.noPages);
	should(at(meta, 'article-id').some((i) => i.attributes['pub-id-type'] === 'doi'), SAY.noDoi);

	const [rights] = at(meta, 'permissions');
	must(has(rights, 'copyright-statement'), SAY.noCopyright);
	must(has(rights, 'copyright-year'), SAY.noCopyrightYear);
	const [licence] = at(rights, 'license');
	must(licence, SAY.noLicence);
	if (licence) must(licence.attributes['xlink:href'] || has(licence, 'license_ref')
		|| has(licence, 'ali:license_ref'), SAY.noLicenceAddress);

	if (notice) {
		const link = every(meta, 'related-article').concat(every(at(root, 'body')[0], 'related-article'))
			.find((r) => r.attributes['related-article-type'] === NOTICE[type]);
		must(link, 'The notice is not linked to the article it is about.');
		if (link) {
			const a = link.attributes;
			must(a['xlink:href'] || (a.vol && (a.page || a['elocation-id'])),
				'The link to the article it is about has no DOI and no volume and page.');
		}
	} else {
		const dates = at(meta, 'history/date').map((d) => d.attributes['date-type']);
		should(dates.includes('received'), SAY.noReceived);
		should(dates.includes('accepted'), SAY.noAccepted);
		should(at(meta, 'abstract').some((a) => !a.attributes['abstract-type']), SAY.noAbstract);
		should(has(meta, 'kwd-group/kwd'), SAY.noKeywords);
		// A keyword is a few words: a long one is usually a list or a sentence run together
		for (const kwd of every(meta, 'kwd')) {
			const text = words(kwd).trim();
			should(text.split(/\s+/).length <= 6, `The keyword “${text.slice(0, 60)}${text.length > 60 ? '…' : ''}” is more than six words long; keywords are separate short terms.`);
		}
		should(every(at(root, 'back')[0], 'fn').some((f) => f.attributes['fn-type'] === 'coi-statement'),
			SAY.noCompeting);
		should(has(meta, 'funding-group'), SAY.noFunding);
	}

	const [body] = at(root, 'body');
	must(body && words(body).trim(), SAY.noText);
	if (!notice && body) should(every(at(root, 'back')[0], 'ref').length, SAY.noReferences);
	// A reference of a few characters is a fragment, not a citation
	for (const ref of every(at(root, 'back')[0], 'ref')) {
		const label = words(at(ref, 'label')[0]).trim();
		const text = words(ref).replace(label, '').trim();
		should(text.length >= 25, `Reference ${label} reads “${text.slice(0, 40)}”, which is too short to be a citation.`);
	}
	// Each reference should be cited in the text, so that readers and PubMed Central can link them
	if (!notice && body) {
		const refs = every(at(root, 'back')[0], 'ref').map((r) => r.attributes.id).filter(Boolean);
		const cited = new Set(every(body, 'xref').filter((x) => x.attributes['ref-type'] === 'bibr').flatMap((x) => (x.attributes.rid ?? '').split(/\s+/)));
		const uncited = refs.filter((id) => !cited.has(id));
		if (refs.length && uncited.length) {
			should(false, `${uncited.length === refs.length ? 'No reference is' : `${uncited.length} of ${refs.length} references are not`} cited in the text; cite each where it is used.`);
		}
	}

	// Every pointer must lead somewhere, and no name be used twice
	const ids = new Set();
	const pointers = [];
	const walk = (node) => {
		const {id, rid} = node.attributes;
		if (id !== undefined) {
			must(!ids.has(id), `The identifier “${id}” is used twice.`);
			ids.add(id);
		}
		if (rid !== undefined) pointers.push(...rid.split(/\s+/));
		elements(node).forEach(walk);
	};
	walk(root);
	for (const rid of new Set(pointers)) must(ids.has(rid), `Something points to “${rid}”, which is not there.`);

	if (!notice && body) {
		must(!NOT_CARRIED.test(words(body)),
			'The text still holds a note that an equation, symbol or field was not carried over from Word: put each back as text or a picture, and read the file again.');
	}
	for (const wrap of every(root, 'table-wrap')) {
		must(has(wrap, 'caption'), `${words(at(wrap, 'label')[0]).trim() || 'A table'} has no caption.`);
	}
	for (const figure of every(root, 'fig')) {
		const label = words(at(figure, 'label')[0]).trim() || 'A figure';
		must(has(figure, 'caption'), `${label} has no caption.`);
		should(has(figure, 'alt-text'), `${label} has no description for people who cannot see it.`);
		// The description says what the picture shows; the caption says what it is for
		const alt = words(at(figure, 'alt-text')[0]).trim().toLowerCase();
		const caption = words(at(figure, 'caption')[0]).trim().toLowerCase();
		if (alt && caption) should(alt !== caption && !alt.endsWith(caption), `${label}: the description for people who cannot see it only repeats the caption.`);
		must(every(figure, 'graphic').length, `${label} has no image file.`);
	}
	for (const graphic of every(root, 'graphic').concat(every(root, 'inline-graphic'))) {
		const name = graphic.attributes['xlink:href'] ?? '';
		must(SAFE_NAME.test(name), `The image name “${name}” has a space or one of ? % # / : in it, or is empty.`);
		const extension = name.split('.').pop().toLowerCase();
		const wanted = ['tif', 'tiff', 'eps'].includes(extension);
		must(wanted, `${name}: PubMed Central asks for figures as high-resolution TIFF or EPS.`);
		const bytes = facts.figures?.get(name);
		if (!bytes?.length) must(facts.imagesLater, `The image file ${name} has not been supplied.`);
		else if (wanted) {
			const eps = extension === 'eps';
			must(eps ? isEps(bytes) : isTiff(bytes), `${name} is not really ${eps ? 'an EPS' : 'a TIFF'} file.`);
			const resolution = eps ? null : tiffResolution(bytes);
			if (!eps && isTiff(bytes)) {
				// PubMed Central takes uncompressed files only (1 is none; the tag may be absent)
				const compression = tiffFacts(bytes)?.compression ?? 1;
				must(compression === 1, `${name} is compressed; PubMed Central asks for uncompressed TIFF files.`);
				should(!tiffAlpha(bytes), `${name} has a transparency (alpha) channel; PubMed Central asks for none.`);
				const sound = tiffIntact(bytes);
				must(sound.ok, `${name} is damaged: ${sound.why}.`);
			}
			if (!eps && isTiff(bytes) && resolution === null) {
				should(false, `${name} does not state its dots per inch, so its size on the page cannot be judged.`);
			}
			if (!eps && isTiff(bytes) && [5, 6, 8].includes(tiffFacts(bytes)?.photometric)) {
				should(false, `${name} is not in RGB or grey: PubMed Central lists RGB, grey or one-bit only.`);
			}
			// 300 dots per inch is the least accepted for photographs; drawings need more
			if (resolution !== null) {
				should(resolution >= 300,
					`${name} states ${resolution} dots per inch; PubMed Central lists 300 for photographs and 800 to 1200 for line drawings, and rejects images smaller than their intended display size.`);
			}
		}
	}

	for (const name of supplementNames(root)) {
		must(SAFE_NAME.test(name), `The file name “${name}” has a space or one of ? % # / : in it, or is empty.`);
		if (!facts.supplements?.get(name)?.length) must(facts.imagesLater, `The file ${name} has not been supplied.`);
	}

	const {pdf} = facts;
	if (!pdf) should(false, 'There is no matching PDF.');
	else if (pdf !== true) {
		must(isPdf(pdf), 'The matching file is not a PDF.');
		// A PDF ends with %%EOF (readers allow a little after it); one without was cut short
		if (isPdf(pdf)) {
			must(new TextDecoder('latin1').decode(pdf.subarray(Math.max(0, pdf.length - 1024))).includes('%%EOF'),
				'The PDF has no end marker, so it was probably cut short when it was saved or sent.');
			should(new TextDecoder('latin1').decode(pdf).includes('pdfaid'),
				'The PDF does not say that it is PDF/A, which PubMed Central prefers.');
		}
	}
	return found.filter((f, i) => found.findIndex((g) => g.message === f.message) === i);
}

/**
 * What PubMed Central would still require of an article as it stands, before it is
 * published: the record it would have, with its full text and statements. These
 * cannot be added afterwards, so they are said while there is time.
 * @param {object} data journal, article (the record publication would make), hasPdf
 * @returns {string[]} one plain sentence for each required item
 */
export function publishingGaps({journal, article, hasPdf = false}) {
	const graphics = new Map(figuresOf(article.full_text).map((figure) => [figure.id, 'tif']));
	const {xml, problems} = jatsArticle({journal, article: {...article, published_at: article.published_at ?? new Date()}, graphics});
	// Text the reader left out is lost for good once the article is out
	const lost = problems.filter((say) => /was left out|not carried over/.test(say) && /text/.test(say));
	// The web page and the file must say the same
	const differ = parityProblems({xml, html: articleBody(article.full_text), article, readXml});
	return [...pmcCheck(xml, {pdf: hasPdf ? true : null, imagesLater: true}).filter((p) => p.level === 'must')
		.map((p) => p.message), ...lost, ...differ];
}

/** The files the supplementary material points at */
function supplementNames(root) {
	return every(root, 'supplementary-material').flatMap((s) => every(s, 'media'))
		.map((m) => m.attributes['xlink:href'] ?? '');
}

/**
 * One zip for one article: no folders, the XML and PDF sharing a name, and the
 * image files under the names the XML calls them.
 * @param {object} data journal, article, notice (for a notice's package), xml,
 *   pdf (bytes, or null), figures and supplements (Maps of name in the XML to bytes)
 * @returns {{name: string, bytes: Uint8Array, files: string[],
 *   problems: {level: 'must'|'should', message: string}[]}}
 */
export function pmcPackage({journal, article, notice, xml, pdf = null, figures = new Map(),
	supplements = new Map()}) {
	const base = packageName(journal, article, notice);
	const files = new Map([[`${base}.xml`, xml]]);
	// Only a real PDF is put under a PDF's name
	if (pdf && isPdf(pdf)) files.set(`${base}.pdf`, pdf);
	const {root} = readXml(xml);
	for (const graphic of every(root, 'graphic').concat(every(root, 'inline-graphic'))) {
		const name = graphic.attributes['xlink:href'] ?? '';
		const bytes = figures.get(name);
		if (!bytes?.length) continue;
		if (!SAFE_NAME.test(name) || files.has(name)) throw new Error(`“${name}” cannot be used as a file name`);
		files.set(name, bytes);
	}
	for (const name of supplementNames(root)) {
		const bytes = supplements.get(name);
		if (!bytes?.length) continue;
		if (!SAFE_NAME.test(name) || files.has(name)) throw new Error(`“${name}” cannot be used as a file name`);
		files.set(name, bytes);
	}
	// A revision after a correction carries its number, as PubMed Central asks
	return {name: `${base}${article.revision > 0 && !notice ? `.r${article.revision}` : ''}.zip`, bytes: zip(files), files: [...files.keys()],
		problems: [...pmcCheck(xml, {pdf, figures, supplements}),
			...(notice || !article.full_text ? [] : parityProblems({xml, html: articleBody(article.full_text), article, readXml})
				.map((message) => ({level: 'must', message})))]};
}
