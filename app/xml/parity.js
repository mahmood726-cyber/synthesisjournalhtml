// Parity between the two forms of one article's text. The web page and the JATS
// file are both made from the same full text, yet they are made by different
// code, so a number, a table cell or a formula can still reach one and not the
// other. This reads both and says where they differ. It cannot say that either
// is right; it says they agree, and it is as strict about digits as about cells.

const TAGS = /<[^>]*>/g;
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' '};
const unescapeHtml = (text) => text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, name) => {
	if (name.startsWith('#x')) return String.fromCodePoint(parseInt(name.slice(2), 16));
	if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
	return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
});
const squash = (text) => text.replace(/\s+/g, ' ').trim();
// Preserve signs, leading decimals and order. An unsigned bag of digits can
// miss a reversed effect direction or swapped treatment/control values.
const NUMBER = /[+−-]?(?:\d+(?:[.,]\d+)*|\.\d+)/g;
const numberSequence = (text) => [...text.matchAll(NUMBER)].map((m) => m[0].replace('−', '-'));
// Compare ordered words and meaningful scientific operators too; a changed
// negation, inequality or arm name must not pass simply because digits match.
// Ordinary punctuation is omitted because labels/citations use different stops.
const scientificTokens = (text) => text.normalize('NFC').match(/[\p{L}\p{M}]+|[+−-]?(?:\d+(?:[.,]\d+)*|\.\d+)|[<>≤≥=≠±%×÷]/gu)?.map((v) => v.replace('−', '-')) ?? [];


// A displayed citation can contain other spans for ranges. Skip the entire
// outer citation, not just up to its first closing span.
function withoutCitations(html) {
	let depth = 0, start = 0, kept = 0, result = '';
	for (const tag of html.matchAll(/<\/?span\b[^>]*>/gi)) {
		const closing = tag[0].startsWith('</');
		if (depth) {
			depth += closing ? -1 : 1;
			if (!depth) {
				result += html.slice(kept, start) + ' ';
				kept = tag.index + tag[0].length;
			}
		} else if (!closing && /\bclass="[^"\s]*cite"/i.test(tag[0])) {
			start = tag.index;
			depth = 1;
		}
	}
	return result + html.slice(kept);
}

const elements = (node) => (node?.children ?? []).filter((c) => typeof c !== 'string');
const every = (node, name, found = []) => {
	for (const child of elements(node)) {
		if (child.name === name) found.push(child);
		every(child, name, found);
	}
	return found;
};
/** The words under a node, an element's words kept apart, leaving out what is asked */
const wordsOf = (node, skip = () => false) => {
	if (typeof node === 'string') return node;
	if (skip(node)) return ' ';
	return ` ${node.children.map((c) => wordsOf(c, skip)).join(' ')} `;
};
const numbersOf = (text) => {
	const counts = new Map();
	for (const number of numberSequence(text)) counts.set(number, (counts.get(number) ?? 0) + 1);
	return counts;
};

/** Where two counts of numbers differ, as sentences */
function compareNumbers(oneText, otherText, names, where, say) {
	const one = numbersOf(oneText), other = numbersOf(otherText);
	const differ = [];
	for (const key of new Set([...one.keys(), ...other.keys()])) {
		const a = one.get(key) ?? 0;
		const b = other.get(key) ?? 0;
		if (a !== b) differ.push(`${key} (${a} in ${names[0]}, ${b} in ${names[1]})`);
	}
	if (differ.length) say(`The numbers in ${where} differ between the ${names[0]} and the ${names[1]}: ${differ.slice(0, 5).join('; ')}${differ.length > 5 ? '; and more' : ''}.`);
	else if (numberSequence(oneText).join('|') !== numberSequence(otherText).join('|')) {
		say(`The numbers in ${where} differ in order between the ${names[0]} and the ${names[1]}.`);
	}
}

/**
 * What differs between the article's web page and its JATS file.
 * @param {object} data
 * @param {string} data.xml  the JATS file
 * @param {string} data.html  the page's body, as articleBody makes it
 * @param {object} [data.article]  the record, for the abstract and the ORCID iDs
 * @param {(xml: string) => {root: object}} data.readXml
 * @returns {string[]}
 */
export function parityProblems({xml, html, article = null, readXml}) {
	const found = [];
	const say = (text) => {
		if (found.length < 12) found.push(text);
	};
	let root;
	try {
		({root} = readXml(xml));
	} catch (error) {
		return [`The JATS file could not be read to compare it with the web page (${error.message}).`];
	}
	const body = every(root, 'body')[0];
	if (!body || !html) return found;
	// The web page's body ends where its acknowledgements or references begin
	const cut = html.search(/<h2 id="[^"]*(?:acknowledgements|references)"/);
	const page = cut < 0 ? html : html.slice(0, cut);

	// Tables: how many, and the words of every cell, in order
	const jatsTables = every(body, 'table-wrap').map((t) => every(t, 'tr')
		.map((r) => elements(r).map((c) => squash(wordsOf(c))).join('|')).join('\n'));
	const pageTables = [...page.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((t) => [...t[0].matchAll(/<tr\b[\s\S]*?<\/tr>/g)]
		.map((r) => [...r[0].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => squash(unescapeHtml(c[1].replace(TAGS, ' ')))).join('|')).join('\n'));
	if (jatsTables.length !== pageTables.length) {
		say(`The web page has ${pageTables.length} ${pageTables.length === 1 ? 'table' : 'tables'} and the JATS file ${jatsTables.length}.`);
	} else {
		jatsTables.forEach((table, i) => {
			if (table !== pageTables[i]) say(`The cells of table ${i + 1} differ between the web page and the JATS file.`);
		});
	}

	// Figures, formulas and the sections' titles
	const figures = every(body, 'fig').length;
	// A table is also set in a figure element; its class says which is which
	const pageFigures = (page.match(/<figure class="[^"]*figure[\s"]/g) ?? []).length;
	if (figures !== pageFigures) say(`The web page has ${pageFigures} ${pageFigures === 1 ? 'figure' : 'figures'} and the JATS file ${figures}.`);
	const formulas = every(root, 'inline-formula').length + every(root, 'disp-formula').length;
	const pageFormulas = (page.match(/<math\b/g) ?? []).length;
	if (formulas !== pageFormulas) say(`The web page has ${pageFormulas} ${pageFormulas === 1 ? 'equation' : 'equations'} and the JATS file ${formulas}.`);
	const jatsTitles = every(body, 'sec').map((s) => squash(wordsOf(elements(s).find((c) => c.name === 'title') ?? {children: []}))).filter(Boolean);
	const pageTitles = [...page.matchAll(/<h[2-4]\b[^>]*>([\s\S]*?)<\/h[2-4]>/g)].map((h) => squash(unescapeHtml(h[1].replace(TAGS, ' ')))).filter(Boolean);
	if (jatsTitles.join('\n') !== pageTitles.join('\n')) say('The headings of the web page and of the JATS file differ.');

	// Digits: every number in the text, apart from citation numbers (a range is one in the page, each in the file)
	const jatsText = wordsOf(body, (n) => n.name === 'alt-text' || n.name === 'graphic' || (n.name === 'xref' && n.attributes['ref-type'] === 'bibr'));
	// A picture's description is left out of the file's text (<alt-text>), so it is left out of the page's too: an <img alt>, or the
	// "picture is not available" paragraph that repeats the description where no picture address is given
	const pageText = unescapeHtml(withoutCitations(page).replace(/<p class="[^"]*missing"[\s\S]*?<\/p>/g, ' ')
		.replace(/<img\b[^>]*>/g, ' ').replace(TAGS, ' '));
	compareNumbers(jatsText, pageText, ['JATS file', 'web page'], 'the text', say);
	if (scientificTokens(jatsText).join('|') !== scientificTokens(pageText).join('|')) say('The words or operators in the text differ between the JATS file and the web page.');

	// The record: the abstract's numbers and the ORCID iDs
	if (article) {
		// The abstract proper: the key points are an abstract of their own
		const abstract = every(root, 'abstract').find((a) => !a.attributes['abstract-type']);
		if (abstract && article.abstract) {
			compareNumbers(wordsOf(abstract), String(article.abstract), ['JATS abstract', 'recorded abstract'], 'the abstract', say);
			if (scientificTokens(wordsOf(abstract)).join('|') !== scientificTokens(String(article.abstract)).join('|')) say('The words or operators in the abstract differ from the recorded abstract.');
		}
		const points = every(root, 'abstract').filter((a) => a.attributes['abstract-type'] === 'key-points')
			.flatMap((a) => every(a, 'list-item')).map((item) => squash(wordsOf(item)));
		const written = (article.key_points ?? []).map((point) => squash(String(point))).filter(Boolean);
		if (points.join('\n') !== written.join('\n')) say('The key points in the JATS file are not those recorded for the article.');
		const summary = every(root, 'abstract').filter((a) => a.attributes['abstract-type'] === 'plain-language-summary')
			.flatMap((a) => elements(a).filter((c) => c.name === 'p')).map((p) => squash(wordsOf(p)));
		const summed = String(article.plain_language_summary ?? '').split(/\n\s*\n/).map((part) => squash(part)).filter(Boolean);
		if (summary.join('\n') !== summed.join('\n')) say('The plain-language summary in the JATS file is not the one recorded for the article.');
		const recorded = (article.author_details ?? []).map((a) => String(a.orcid ?? '').replace(/^https?:\/\/orcid\.org\//, '')).filter(Boolean).sort();
		const inFile = every(root, 'contrib-id').filter((c) => c.attributes['contrib-id-type'] === 'orcid')
			.map((c) => squash(wordsOf(c)).replace(/^https?:\/\/orcid\.org\//, '')).sort();
		if (recorded.join(',') !== inFile.join(',')) say('The ORCID iDs in the JATS file are not those recorded for the authors.');
	}
	return found;
}
