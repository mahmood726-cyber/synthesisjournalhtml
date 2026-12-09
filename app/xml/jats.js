// JATS Journal Publishing 1.3, the article XML that PubMed Central and many
// indexes read. One file per article; a correction or retraction is a citable
// article of its own. Built from the public record only: what is missing is
// left out and listed in `problems`.
import {escape, tidy, element, holding, dateParts, paragraphsOf, abstractParts, keywordsOf, authorsOf,
	nameParts, familyInName, doiOf, orcidOf, orcidValid, issnOf, issnValid, publisherOf, kindOf, licenceOf, packageName, SAY} from './common.js';
import {affiliationXml} from './affiliation.js';
import {mathMarkup} from '../fulltext/math.js';
import {rolesOf, creditAddress, CREDIT_VOCABULARY, trialAddress} from '../statements.js';
import {languageOf, translationsOf} from '../languages.js';
import {numbered, appendixName} from '../appendices.js';
import {APPENDIX_TYPES} from '../filetype.js';

export const PUBLIC_ID = '-//NLM//DTD JATS (Z39.96) Journal Publishing DTD v1.3 20210610//EN';
const DOCTYPE = `<!DOCTYPE article PUBLIC "${PUBLIC_ID}" "https://jats.nlm.nih.gov/publishing/1.3/JATS-journalpublishing1-3.dtd">`;
const ID = /^[a-z][a-z0-9]{0,15}$/;
const LINK = /^(https?:\/\/|mailto:)[^\s"<>]+$/i;
const EXTENSION = /^[a-z0-9]{1,5}$/;

/** Elements one to a line */
const lines = (...parts) => parts.flat(Infinity).filter(Boolean).join('\n');
const block = (name, parts, attributes) => {
	const inner = lines(parts);
	return inner ? element(name, `\n${inner}\n`, attributes) : '';
};
const paragraphs = (text) => paragraphsOf(text).map((p) => element('p', escape(p)));

function journalMeta(journal, say) {
	const {name, address} = publisherOf(journal);
	if (!tidy(journal.slug)) say(SAY.noJournalId);
	if (!tidy(journal.name)) say(SAY.noJournalName);
	if (!issnOf(journal.issn)) say(SAY.noIssn);
	else if (!issnValid(journal.issn)) say(`The ISSN ${journal.issn} has a wrong check digit, so it cannot be a registered ISSN.`);
	if (!name) say(SAY.noPublisher);
	return block('journal-meta', [
		holding('journal-id', journal.slug, {'journal-id-type': 'publisher-id'}),
		// Where the NLM has given the journal a title abbreviation, it is tagged as PubMed Central asks
		holding('journal-id', journal.about?.nlm_ta, {'journal-id-type': 'nlm-ta'}),
		block('journal-title-group', [holding('journal-title', journal.name),
			holding('abbrev-journal-title', journal.about?.nlm_ta, {'abbrev-type': 'pubmed'})]),
		// The journal is published here, on line
		holding('issn', issnOf(journal.issn), {'publication-format': 'electronic'}),
		holding('issn', issnOf(journal.issn_print), {'publication-format': 'print'}),
		holding('issn-l', issnOf(journal.issn_linking)),
		name && block('publisher', [holding('publisher-name', name), holding('publisher-loc', address)]),
	]);
}

function nameXml(parts, say) {
	const {kind, name, family, given} = parts;
	if (kind === 'both' || kind === 'single') {
		// Compared without accents or capitals: "José Álvarez" holds the family name "Alvarez"
		if (!familyInName(name, family)) {
			// A surname that is not in the name is wrong, and is not written as if it were right
			say(`The family name recorded for ${name} does not appear in the name, so the name is not split: check it.`);
			return holding('string-name', name);
		}
		return element('name', holding('surname', family) + holding('given-names', given));
	}
	if (kind === 'given-only') return element('name', holding('given-names', given), {'name-style': 'given-only'});
	say(kind === 'no-given' ? SAY.noGiven(name) : SAY.unsplit(name));
	return holding('string-name', name);
}

function contributors(article, say) {
	const authors = authorsOf(article).filter((a) => tidy(a.name));
	if (!authors.length) {
		say(SAY.noAuthors);
		return '';
	}
	const places = [...new Set(authors.map((a) => tidy(a.affiliation)).filter(Boolean))];
	const numbered = places.length > 1;
	if (!authors.some((a) => orcidOf(a.orcid))) say(SAY.noOrcid);
	// Who readers write to, where the record says so
	const writer = tidy(article.corresponding?.name) ? article.corresponding : null;
	const writes = (a) => Boolean(writer) && a.corresponding === true;
	const group = block('contrib-group', [
		authors.map((a) => {
			const at = places.indexOf(tidy(a.affiliation)) + 1;
			return element('contrib', [
				orcidOf(a.orcid) ? element('contrib-id', `https://orcid.org/${orcidOf(a.orcid)}`, {'contrib-id-type': 'orcid'}) : '',
				nameXml(nameParts(a), say),
				at ? element('xref', numbered ? String(at) : '', {'ref-type': 'aff', rid: `aff-${at}`}) : '',
				writes(a) ? element('xref', '', {'ref-type': 'corresp', rid: 'cor-1'}) : '',
				// What this author did, in the words of the CRediT vocabulary
				...rolesOf(a.roles).map(([key, term]) => element('role', escape(term), {vocab: 'credit',
					'vocab-identifier': CREDIT_VOCABULARY, 'vocab-term': term,
					'vocab-term-identifier': creditAddress(key)})),
			].join(''), {'contrib-type': 'author', corresp: writes(a) ? 'yes' : null});
		}),
		// As the author wrote it; it is not taken apart into institution and country
		places.map((place, i) => element('aff', (numbered ? element('label', String(i + 1)) : '') + affiliationXml(place),
			{id: `aff-${i + 1}`})),
	]);
	const address = tidy(writer?.email);
	const notes = writer && authors.some(writes) ? block('author-notes', [element('corresp',
		`Corresponding author: ${escape(tidy(writer.name))}${address
			? `, ${element('email', escape(address))}` : ''}`, {id: 'cor-1'})]) : '';
	return [group, notes];
}

/** Funders and their grant numbers, then the statement in words */
function fundingXml(article, statement) {
	const funders = (Array.isArray(article.funders) ? article.funders : []).filter((f) => tidy(f?.name));
	return block('funding-group', [
		// The award numbers are recorded as "awards"; "grants" is the older name. A ROR or Funder Registry address
		// names the funder without doubt, so it is carried as its identifier.
		funders.map((f, i) => element('award-group', element('funding-source',
			element('institution-wrap', (/^https:\/\/ror\.org\/0[a-z0-9]{8}$/.test(f.id ?? '')
				? element('institution-id', escape(f.id), {'institution-id-type': 'ror'})
				: /^https:\/\/doi\.org\/10\.13039\/\d{1,20}$/.test(f.id ?? '')
					? element('institution-id', escape(f.id), {'institution-id-type': 'doi'}) : '')
				+ element('institution', escape(tidy(f.name)))))
			+ (f.awards ?? f.grants ?? []).map((grant) => holding('award-id', grant)).join(''), {id: `award-${i + 1}`})),
		statement ? element('funding-statement', escape(statement)) : '',
	]);
}

/** A trial's registration, as the JATS reuse recommendations (JATS4R) tag it */
function trialXml(trial) {
	const registry = tidy(trial?.registry);
	const number = tidy(trial?.number);
	if (!registry || !number) return '';
	return element('related-object', escape(`${registry}: ${number}`), {id: 'trial-1',
		'source-type': 'clinical-trials-registry', 'source-id': registry, 'source-id-type': 'registry-name',
		'document-id': number, 'document-id-type': 'clinical-trial-number', 'xlink:href': trialAddress(trial)});
}

/** A statement as a section of its own at the back */
function statementXml(type, title, text) {
	const words = paragraphs(text);
	return words.length ? block('sec', [element('title', title), words], {'sec-type': type}) : '';
}

function dated(name, date, attributes) {
	return element(name, element('day', date.day) + element('month', date.month) + element('year', date.year),
		{...attributes, 'iso-8601-date': date.iso});
}

function publicationDate(value, say, grouped = false) {
	const date = dateParts(value);
	if (!date) {
		say(SAY.noDate);
		return '';
	}
	const published = dated('pub-date', date, {'date-type': 'pub', 'publication-format': 'electronic'});
	// Articles published online and gathered into online issues also carry the date of the issue
	// (the year, which is always true of it), as PubMed Central's publication model asks
	return grouped ? published + element('pub-date', element('year', date.year), {'date-type': 'collection', 'publication-format': 'electronic'}) : published;
}

/** Volume, issue and pages, or the article number (written e0123) */
function place(record, say) {
	const first = tidy(record.first_page);
	const last = tidy(record.last_page);
	if (!tidy(record.volume)) say(SAY.noVolume);
	if (!tidy(record.issue)) say(SAY.noIssue);
	const number = tidy(record.elocation_id) || (!last && /^e\d{3,}$/i.test(first) ? first : '');
	if (!number && !first) say(SAY.noPages);
	if (tidy(record.volume) && /\bvol/i.test(record.volume)) {
		say('The volume holds a word such as “vol”; PubMed Central asks for the number alone.');
	}
	return [holding('volume', record.volume), holding('issue', record.issue),
		number ? holding('elocation-id', number)
			: first ? holding('fpage', first) + holding('lpage', last) : ''];
}

/**
 * @param {object} p licence (as recorded), holder (who holds copyright, as the
 *   journal states it), statement (a whole copyright statement), date
 */
function permissions({licence, holder, statement, date}, say) {
	const year = dateParts(date)?.year;
	const written = tidy(statement) || (tidy(holder) && year ? `© ${year} ${tidy(holder)}` : '');
	// A statement that names a year (a work first published earlier) keeps that year in copyright-year
	const statedYear = tidy(statement) ? (/\b(?:1[89]|20)\d\d\b/.exec(tidy(statement)) ?? [''])[0] : '';
	if (!written) say(SAY.noCopyright);
	const found = licenceOf(licence);
	if (!found.text) say(SAY.noLicence);
	else if (found.unversioned) say(SAY.noLicenceVersion);
	else if (!found.url) say(SAY.noLicenceAddress);
	let words = '';
	if (found.url) {
		const link = element('ext-link', escape(found.url), {'ext-link-type': 'uri', 'xlink:href': found.url});
		words = found.text.startsWith('http') ? `This article is published under the licence at ${link}.`
			: `This article is published under the licence ${escape(found.text)}, ${link}.`;
	} else if (found.text) {
		words = `Licence: ${escape(found.text)}`;
	}
	return block('permissions', [
		holding('copyright-statement', written),
		written && (statedYear || year) ? element('copyright-year', statedYear || year) : '',
		written ? holding('copyright-holder', holder) : '',
		found.text && block('license', [
			found.url ? element('ali:license_ref', escape(found.url)) : '',
			element('license-p', words),
		], {'license-type': found.creative ? 'open-access' : null, 'xlink:href': found.url}),
	]);
}

const abstractBlocks = (text) => abstractParts(text).map((p) => (p.label
	? element('sec', element('title', escape(p.label)) + element('p', escape(p.text)))
	: element('p', escape(p.text))));

function abstractXml(text, say) {
	const parts = abstractBlocks(text);
	if (!parts.length) {
		say(SAY.noAbstract);
		return '';
	}
	return block('abstract', parts);
}

/**
 * The authors' key points, as JATS4R asks for a bulleted abstract: an abstract after the main one whose type says
 * what it is, with a title and the list in a paragraph (the journal publishing DTD does not allow a list directly in an abstract). Nothing where the authors wrote none.
 */
function keyPointsXml(article) {
	const points = (article.key_points ?? []).map(tidy).filter(Boolean);
	if (!points.length) return '';
	return block('abstract', [element('title', 'Key Points'),
		block('p', [block('list', points.map((point) => block('list-item', [element('p', escape(point))])),
			{'list-type': 'bullet'})])],
	{'abstract-type': 'key-points'});
}

/**
 * The authors' plain-language summary: an abstract after the key points, one paragraph for each paragraph written.
 * PMC's tagging guidelines show abstract-type="plain-language-summary" for it, and JATS4R lists that value among
 * those it groups under "summary".
 */
function summaryXml(article) {
	const parts = paragraphsOf(article.plain_language_summary);
	if (!parts.length) return '';
	return block('abstract', [element('title', 'Plain-language Summary'), parts.map((part) => element('p', escape(part)))],
		{'abstract-type': 'plain-language-summary'});
}

/** The title, with those recorded in further languages beside it */
function titleXml(article, added) {
	return block('title-group', [element('article-title', escape(tidy(article.title))),
		added.filter((t) => t.title).map((t) => block('trans-title-group', [holding('trans-title', t.title)],
			{'xml:lang': t.language.code}))]);
}

/** Keywords: one group for each language, each saying which where there are several */
function keywordsXml(article, keywords, added) {
	const group = (words, language) => block('kwd-group', words.map((word) => holding('kwd', word)),
		{'kwd-group-type': 'author', 'xml:lang': language});
	const others = added.filter((t) => t.keywords.length);
	return [keywords.length && group(keywords, others.length ? languageOf(article.language)?.code : null),
		others.map((t) => group(t.keywords, t.language.code))];
}

/** Turns the full text into the body and reference list; anything unsound is reported */
function fullTextXml(fullText, {base, graphics, say}) {
	const list = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);
	const sections = list(fullText?.sections);
	const references = list(fullText?.references).filter((r) => tidy(r.text));
	if (references.length < list(fullText?.references).length) say('A reference without any text was left out.');

	// Everything that can be pointed at, found first so that mentions can be checked
	const used = new Set();
	const idOf = new Map();
	const claim = (thing, what) => {
		if (!ID.test(thing.id ?? '') || used.has(thing.id)) {
			say(`${what} has an unusable or repeated identifier, so nothing can point to it.`);
			return;
		}
		used.add(thing.id);
		idOf.set(thing, thing.id);
	};
	const targets = new Map();
	for (const section of sections) {
		claim(section, 'A section');
		for (const b of list(section.blocks)) {
			if (b.type !== 'table' && b.type !== 'figure') continue;
			claim(b, tidy(b.label) || `A ${b.type}`);
			if (idOf.has(b)) targets.set(b.id, {type: b.type === 'table' ? 'table' : 'fig', label: tidy(b.label)});
		}
	}
	const numbers = new Map();
	references.forEach((r, i) => {
		claim(r, `Reference ${i + 1}`);
		if (idOf.has(r)) numbers.set(r.id, i + 1);
	});

	let equations = 0;
	const inline = (content) => list(content).map((item) => {
		if (Array.isArray(item.cite)) {
			const cited = item.cite.filter((id) => numbers.has(id));
			if (cited.length < item.cite.length) say('The text cites a reference that is not in the list.');
			return cited.length ? `[${cited.map((id) => element('xref', String(numbers.get(id)),
				{'ref-type': 'bibr', rid: id})).join(', ')}]` : '';
		}
		if (item.ref !== undefined) {
			const target = targets.get(item.ref);
			if (!target) {
				say('The text mentions a table or figure that is not there.');
				return '';
			}
			return element('xref', escape(target.label || item.ref), {'ref-type': target.type, rid: item.ref});
		}
		if (item.math) {
			const shown = item.display === true;
			const number = ++equations;
			const made = mathMarkup(item.math, {prefix: 'mml:', display: shown, id: `m${number}`});
			if (!made) {
				say('An equation in the text was left out because it is not sound.');
				return '';
			}
			return shown ? `<disp-formula id="eq${number}">${made}</disp-formula>` : `<inline-formula>${made}</inline-formula>`;
		}
		let out = escape(item.text);
		if (!out) return '';
		const sound = item.link === undefined || LINK.test(item.link);
		if (!sound) say('A link that is not a web or e-mail address was left as plain words.');
		// An e-mail address has an element of its own, holding words only; PMC's
		// checker refuses it as an external link
		const mail = sound && /^mailto:/i.test(item.link ?? '');
		if (mail) out = element('email', out, {'xlink:href': item.link});
		for (const [mark, name] of [['sub', 'sub'], ['sup', 'sup'], ['italic', 'italic'], ['bold', 'bold']]) {
			if (item[mark]) out = element(name, out);
		}
		if (item.link !== undefined && sound && !mail) {
			out = element('ext-link', out, {'ext-link-type': 'uri', 'xlink:href': item.link});
		}
		return out;
	}).join('');

	const paragraph = (content) => {
		const inner = inline(content);
		return inner.trim() ? element('p', inner) : '';
	};
	const caption = (content) => block('caption', [paragraph(content)]);

	const table = (b) => {
		const rows = (group, cell) => (Array.isArray(group) ? group : []).map((row) => {
			const cells = list(row).map((c) => {
				const span = (n) => (Number.isInteger(n) && n > 1 && n <= 1000 ? n : null);
				return element(cell, inline(c.content), {colspan: span(c.colspan), rowspan: span(c.rowspan)});
			});
			return cells.length ? element('tr', cells.join('')) : '';
		}).filter(Boolean);
		const head = rows(b.head, 'th');
		const body = rows(b.body, 'td');
		if (!head.length && !body.length) say(`${tidy(b.label) || 'A table'} has no rows.`);
		return block('table-wrap', [
			holding('label', b.label),
			caption(b.caption),
			// A table needs a body, so rows given only as headings become one
			body.length ? block('table', [block('thead', head), block('tbody', body)])
				: head.length ? block('table', [block('tbody', head)]) : '',
			block('table-wrap-foot', [paragraph(b.notes)]),
		], {id: idOf.get(b)});
	};

	const figure = (b) => {
		const label = tidy(b.label) || 'A figure';
		const given = idOf.has(b) ? graphics.get(b.id) : null;
		const kept = /\.([A-Za-z0-9]{1,5})$/.exec(b.file ?? '')?.[1];
		const extension = String(given ?? kept ?? '').toLowerCase();
		const file = idOf.has(b) && EXTENSION.test(extension) ? `${base}-${b.id}.${extension}` : null;
		if (!file) say(`${label} has no image file.`);
		else if (!['tif', 'tiff', 'eps'].includes(extension)) {
			say(`${label} is a ${extension.toUpperCase()} file; PubMed Central asks for high-resolution TIFF or EPS.`);
		}
		if (!tidy(b.alt)) say(`${label} has no description for people who cannot see it.`);
		return block('fig', [
			holding('label', b.label),
			caption(b.caption),
			holding('alt-text', b.alt),
			file ? element('graphic', '', {'xlink:href': file}) : '',
		], {id: idOf.get(b)});
	};

	let written = 0;
	const blockXml = (b) => {
		let out = '';
		if (b.type === 'paragraph') out = paragraph(b.content);
		else if (b.type === 'list') {
			out = block('list', (Array.isArray(b.items) ? b.items : []).map((item) => {
				const p = paragraph(item);
				return p ? element('list-item', p) : '';
			}), {'list-type': b.ordered ? 'order' : 'bullet'});
		} else if (b.type === 'table') out = table(b);
		else if (b.type === 'figure') out = figure(b);
		else say('A part of the text of an unknown kind was left out.');
		if (out) written += 1;
		return out;
	};

	// Sections of lower levels sit inside the one above them
	const roots = [];
	const open = [];
	for (const section of sections) {
		const level = [1, 2, 3].includes(section.level) ? section.level : 1;
		while (open.length && open.at(-1).level >= level) open.pop();
		const node = {section, level, inner: []};
		(open.length ? open.at(-1).inner : roots).push(node);
		open.push(node);
	}
	const sectionXml = ({section, inner}) => {
		const parts = lines(list(section.blocks).map(blockXml), inner.map(sectionXml));
		const title = holding('title', section.title);
		if (!title && !parts) return '';
		// The format asks every section for a heading, even an empty one
		if (!title) say('A section of the text has no heading.');
		return block('sec', [title || element('title'), parts], {id: idOf.get(section)});
	};
	// Opening words under no heading need no section around them
	let first = 0;
	while (first < roots.length && !tidy(roots[first].section.title) && !roots[first].inner.length) first += 1;
	const body = block('body', [roots.slice(0, first).map((n) => list(n.section.blocks).map(blockXml)),
		roots.slice(first).map(sectionXml)]);

	const citation = (r) => {
		const raw = tidy(r.text);
		let text = escape(raw);
		const mark = (type, value) => {
			if (!value) return;
			const tagged = element('pub-id', escape(value), {'pub-id-type': type});
			// Where the words already hold the identifier it is marked there, not repeated.
			// Words already inside another identifier's tag are passed over.
			const parts = text.split(/(<pub-id[^>]*>[^<]*<\/pub-id>)/);
			const at = parts.findIndex((part, i) => i % 2 === 0 && part.includes(escape(value)));
			if (at >= 0) parts[at] = parts[at].replace(escape(value), () => tagged);
			text = at >= 0 ? parts.join('') : `${text} ${tagged}`;
		};
		// The identifiers recorded, or else those the words themselves state
		const doi = doiOf(r.doi) ?? doiOf((raw.match(/\b(10\.\d{4,9}\/[^\s<>"]*[^\s<>".,;:)\]'’])/) ?? [])[1]);
		const pmid = /^\d{1,9}$/.test(r.pmid ?? '') ? r.pmid : (raw.match(/\bPMID:?\s*(\d{1,9})\b/i) ?? [])[1];
		mark('doi', doi);
		mark('pmid', pmid);
		// Web addresses are links. One that runs straight into an identifier is left as it is.
		const plain = {'&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': '\'', '&apos;': '\''};
		const parts = text.split(/(<pub-id[^>]*>[^<]*<\/pub-id>)/);
		let web = false;
		text = parts.map((part, i) => (i % 2 ? part : part.replace(/https?:\/\/[^\s<>"]*[^\s<>".,;:)\]'’]/g, (url, at, whole) => {
			if (at + url.length === whole.length && parts[i + 1] !== undefined) return url;
			web = true;
			return element('ext-link', url, {'ext-link-type': 'uri', 'xlink:href': url.replace(/&(amp|lt|gt|quot|#39|apos);/g, (m) => plain[m])});
		}))).join('');
		return element('mixed-citation', text, {'publication-type': doi || pmid ? 'journal' : web ? 'web' : 'other'});
	};

	const refList = references.length ? block('ref-list', [
		element('title', 'References'),
		references.map((r, i) => element('ref', element('label', String(i + 1)) + citation(r), {id: idOf.get(r)})),
	]) : '';

	return {body: written ? body : '', refList, acknowledgements: fullText?.acknowledgements};
}

function whole({type, front, body, back, language}) {
	const lang = /^[a-z]{2,3}$/.test(language ?? '') ? language : null;
	const root = block('article', [front, body, back], {
		'xmlns:xlink': 'http://www.w3.org/1999/xlink', 'xmlns:ali': 'http://www.niso.org/schemas/ali/1.0/',
		'article-type': type, 'dtd-version': '1.3', 'xml:lang': lang});
	return `<?xml version="1.0" encoding="UTF-8"?>\n${DOCTYPE}\n${root}\n`;
}

/** An article's appendices, each with the name its file goes by beside the XML */
export const supplementsOf = (journal, article) => numbered(article.appendices)
	.map((a, i) => ({...a, name: `${packageName(journal, article)}-s${String(i + 1).padStart(3, '0')}.${a.extension}`}));

/** The appendices as supplementary material, each pointing at its file */
function supplementXml(journal, article) {
	const found = supplementsOf(journal, article);
	return found.length ? block('sec', [element('title', 'Supplementary material'), found.map((a) => {
		const [type, subtype] = APPENDIX_TYPES[a.extension].split('/');
		return block('supplementary-material', [
			element('label', appendixName(a)),
			block('caption', [element('p', escape(tidy(a.title)))]),
			element('media', '', {mimetype: type, 'mime-subtype': subtype, 'xlink:href': a.name}),
		], {id: `supp-${a.kind}-${a.number}`, 'content-type': 'local-data'});
	})], {'sec-type': 'supplementary-material'}) : '';
}

/** The tables and figures of a full text that need image files */
export const figuresOf = (fullText) => (fullText?.sections ?? [])
	.flatMap((s) => s.blocks ?? []).filter((b) => b.type === 'figure' && ID.test(b.id ?? ''));

/**
 * @param {object} data
 * @param {object} data.journal  the journal record; `copyright_holder` is used if
 *   given, and `language` for an article that records none
 * @param {object} data.article  the public record
 * @param {object} [data.fullText]  see docs/fulltext-model.md
 * @param {object[]} [data.notices]  the article's corrections and retractions
 * @param {Map<string, string>} [data.graphics]  figure id to the extension of the
 *   image file that will be sent with it
 * @returns {{xml: string, problems: string[]}}
 */
/** Mistakes in what is recorded that an indexer's reviewer would notice at once */
function recordChecks(article, say, now = new Date()) {
	const when = (value) => { const d = dateParts(value); return d ? d.iso : null; };
	const [received, accepted, published] = [article.received_on, article.accepted_on, article.published_at].map(when);
	const today = now.toISOString().slice(0, 10);
	if (received && accepted && received > accepted) say(`The article is recorded as received (${received}) after it was accepted (${accepted}).`);
	if (accepted && published && accepted > published) say(`The article is recorded as accepted (${accepted}) after it was published (${published}).`);
	if (received && published && received > published) say(`The article is recorded as received (${received}) after it was published (${published}).`);
	for (const [name, date] of [['received', received], ['accepted', accepted], ['published', published]]) {
		if (date && date > today) say(`The date this article was ${name} (${date}) is in the future.`);
	}
	const first = /^[0-9]+$/.test(tidy(article.first_page)) ? Number(article.first_page) : null;
	const last = /^[0-9]+$/.test(tidy(article.last_page)) ? Number(article.last_page) : null;
	if (first !== null && last !== null && first > last) say(`The first page (${first}) comes after the last page (${last}).`);
	const seen = new Set();
	const names = new Set();
	for (const a of authorsOf(article)) {
		const orcid = tidy(a?.orcid);
		if (orcid && !orcidOf(orcid)) say(`The ORCID iD of ${tidy(a.name)} is not written as 0000-0000-0000-0000.`);
		else if (orcid && !orcidValid(orcid)) say(`The ORCID iD ${orcid} of ${tidy(a.name)} has a wrong check digit.`);
		if (orcid) {
			if (seen.has(orcid)) say(`The ORCID iD ${orcid} is given for more than one author.`);
			seen.add(orcid);
		}
		const key = tidy(a?.name).toLowerCase();
		if (key) {
			if (names.has(key)) say(`${tidy(a.name)} is listed as an author more than once.`);
			names.add(key);
		}
	}
}

export function jatsArticle({journal, article, fullText = article.full_text, notices = [], graphics = new Map()}) {
	const problems = new Set();
	const say = (message) => problems.add(message);
	const base = packageName(journal, article);

	const kind = kindOf(article);
	if (!tidy(article.section)) say(SAY.noHeading);
	else if (!kind.known) say(SAY.unknownKind);
	if (!tidy(article.title)) say(SAY.noTitle);
	if (!doiOf(article.doi)) say(tidy(article.doi) ? SAY.badDoi : SAY.noDoi);
	recordChecks(article, say);
	if (!dateParts(article.received_on)) say(SAY.noReceived);
	if (!dateParts(article.accepted_on)) say(SAY.noAccepted);
	const keywords = keywordsOf(article);
	if (!keywords.length) say(SAY.noKeywords);
	const competing = paragraphs(article.competing_interests);
	if (!competing.length) say(SAY.noCompeting);
	const funding = paragraphsOf(article.funding).join(' ');
	if (!funding) say(SAY.noFunding);

	// What the article records comes before what was said for the whole journal
	const language = languageOf(article.language)?.code ?? journal.language;
	const added = translationsOf(article);
	const journalXml = journalMeta(journal, say);
	const history = [['received', article.received_on], ['accepted', article.accepted_on]]
		.map(([type, value]) => [type, dateParts(value)]).filter(([, date]) => date)
		.map(([type, date]) => dated('date', date, {'date-type': type}));
	const meta = block('article-meta', [
		holding('article-id', article.submission_id, {'pub-id-type': 'publisher-id'}),
		holding('article-id', doiOf(article.doi), {'pub-id-type': 'doi'}),
		tidy(article.section) && block('article-categories', [
			block('subj-group', [holding('subject', article.section)], {'subj-group-type': 'heading'})]),
		titleXml(article, added),
		contributors(article, say),
		publicationDate(article.published_at, say, Boolean(tidy(article.volume) || tidy(article.issue))),
		place(article, say),
		block('history', history),
		permissions({licence: article.licence, holder: article.copyright_holder ?? journal.copyright_holder,
			statement: article.copyright_statement, date: article.published_at}, say),
		trialXml(article.trial),
		abstractXml(article.abstract, say),
		keyPointsXml(article),
		summaryXml(article),
		added.map((t) => block('trans-abstract', abstractBlocks(t.abstract), {'xml:lang': t.language.code})),
		keywordsXml(article, keywords, added),
		fundingXml(article, funding),
	]);

	const text = fullText ? fullTextXml(fullText, {base, graphics, say}) : {body: '', refList: ''};
	if (!text.body) say(SAY.noText);
	else if (!text.refList) say(SAY.noReferences);
	// The full text's thanks, which an editor checked, before those on the record
	const thanks = paragraphsOf(text.acknowledgements).length ? text.acknowledgements : article.acknowledgements;
	const back = block('back', [
		block('ack', paragraphsOf(thanks).length
			? [element('title', 'Acknowledgements'), paragraphs(thanks)] : []),
		statementXml('data-availability', 'Data availability', article.data_availability),
		statementXml('ethics-statement', 'Ethics approval and consent', article.ethics_statement),
		statementXml('ai-statement', 'Use of artificial intelligence', article.ai_use),
		statementXml('trial-registration', 'Trial registration', article.trial?.statement),
		supplementXml(journal, article),
		competing.length && block('fn-group', [block('fn', competing, {'fn-type': 'coi-statement', id: 'fn-coi'})]),
		text.refList,
	]);

	for (const notice of notices.filter((n) => n.submission_id === article.submission_id)) {
		say(`This article has a ${(NOTICES[notice.kind]?.[0] ?? notice.kind).toLowerCase()} notice dated ${dateParts(notice.published_at)?.iso ?? '(no date)'}: `
			+ 'send the notice’s own file as well.');
	}

	return {
		xml: whole({type: kind.jats, front: block('front', [journalXml, meta]), body: text.body, back, language}),
		problems: [...problems],
	};
}

// kind: [heading, how it is linked to its article (related-article-type), the sentence naming the article, the article-type]
const NOTICES = {correction: ['Correction', 'corrected-article', 'Corrected article', 'correction'],
	retraction: ['Retraction', 'retracted-article', 'Retracted article', 'retraction'],
	expression_of_concern: ['Expression of concern', 'object-of-concern', 'Article of concern', 'expression-of-concern']};

/**
 * A correction or retraction as an article of its own, linked to the article it
 * is about. Its authors, DOI, volume, pages or article number and licence are
 * the ones recorded on the notice; none is taken from the article.
 * @param {object} data
 * @param {string} [data.licence]  the licence the journal publishes notices under,
 *   used for a notice that records none
 * @returns {{xml: string, problems: string[]}}
 */
export function jatsNotice({journal, article, notice, licence = null}) {
	if (!Object.hasOwn(NOTICES, notice.kind)) throw new Error('a notice is a correction, a retraction or an expression of concern');
	if (notice.submission_id !== article.submission_id) throw new Error('that notice is about another article');
	const [heading, relation, about, articleType] = NOTICES[notice.kind];
	const problems = new Set();
	const say = (message) => problems.add(message);
	const signers = (notice.author_details ?? []).filter((a) => tidy(a?.name));
	if (!signers.length) say(SAY.noNoticeAuthors);
	if (!doiOf(notice.doi)) say(SAY.noDoi);
	const doi = doiOf(article.doi);
	const first = tidy(article.first_page);
	const number = first ? '' : tidy(article.elocation_id);
	if (!doi && !(tidy(article.volume) && (first || number))) {
		say('The article it is about has no DOI and no volume and page, so the link to it may not be followed.');
	}
	const title = `${heading}: ${tidy(article.title)}`;
	const journalXml = journalMeta(journal, say);
	const meta = block('article-meta', [
		holding('article-id', notice.id, {'pub-id-type': 'publisher-id'}),
		holding('article-id', doiOf(notice.doi), {'pub-id-type': 'doi'}),
		block('article-categories', [
			block('subj-group', [element('subject', heading)], {'subj-group-type': 'heading'})]),
		block('title-group', [element('article-title', escape(title))]),
		signers.length && contributors({author_details: signers}, say),
		publicationDate(notice.published_at, say, Boolean(tidy(notice.volume) || tidy(notice.issue))),
		place(notice, say),
		permissions({licence: notice.licence ?? licence, holder: journal.copyright_holder,
			date: notice.published_at}, say),
		element('related-article', '', {id: 'ra-1', 'related-article-type': relation,
			'ext-link-type': doi ? 'doi' : null, 'xlink:href': doi,
			vol: tidy(article.volume), issue: tidy(article.issue), page: first, 'elocation-id': number}),
	]);

	// The article it is about, written out for a reader
	const year = dateParts(article.published_at)?.year;
	const where = [year, [tidy(article.volume), tidy(article.issue) && `(${tidy(article.issue)})`].filter(Boolean).join('')]
		.filter(Boolean).join(';') + (first ? `:${first}${tidy(article.last_page) ? `–${tidy(article.last_page)}` : ''}` : number ? `:${number}` : '');
	const stop = (value) => (/[.?!]$/.test(value) ? value : `${value}.`);
	const cited = [authorsOf(article).map((a) => tidy(a.name)).join(', '), tidy(article.title), tidy(journal.name), where]
		.filter(Boolean).map(stop).join(' ');
	const words = paragraphs(notice.body);
	if (!words.length) say('The notice has no text.');
	const body = block('body', [words,
		element('p', `${about}: ${escape(cited)}${doi ? ` ${element('ext-link', escape(`https://doi.org/${doi}`),
			{'ext-link-type': 'uri', 'xlink:href': `https://doi.org/${doi}`})}` : ''}`)]);
	return {
		xml: whole({type: articleType, front: block('front', [journalXml, meta]), body, back: '',
			language: journal.language}),
		problems: [...problems],
	};
}
