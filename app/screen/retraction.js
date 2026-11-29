// The Retraction Watch database, which Crossref publishes as a CSV file. An
// editor obtains the file and chooses it here; it is read on their computer and
// nothing about the manuscript is sent anywhere.
//
// Two different questions. A cited DOI that is listed is a firm match. A shared
// NAME is not a shared PERSON: names are reported only as possible matches, are
// not counted at all unless the institution agrees too, and a retraction is not
// by itself misconduct (honest error and publisher mistakes are retracted).
import {finding} from './common.js';

/** RFC 4180: quoted fields may hold commas, quotes and line breaks */
export function parseCsv(text) {
	const rows = [];
	let row = [];
	let field = '';
	let quoted = false;
	for (let i = text.charCodeAt(0) === 0xFEFF ? 1 : 0; i < text.length; i += 1) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') field += c;
			else if (text[i + 1] === '"') {
				field += '"';
				i += 1;
			} else quoted = false;
		} else if (c === '"' && field === '') quoted = true;
		else if (c === ',') {
			row.push(field);
			field = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && text[i + 1] === '\n') i += 1;
			row.push(field);
			rows.push(row);
			[row, field] = [[], ''];
		} else field += c;
	}
	if (quoted) throw new Error('the file ends inside a quoted field; it may be incomplete');
	if (field !== '' || row.length) rows.push([...row, field]);
	return rows;
}

const NEEDED = ['Author', 'OriginalPaperDOI', 'RetractionNature'];
const fold = (value) => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const doiKey = (value) => (/10\.\d{4,9}\/\S+/.exec(String(value ?? ''))?.[0] ?? '').toLowerCase();

/** The first full given name and the family name; null when only initials are known */
export function nameKey(name) {
	let text = String(name ?? '').trim();
	const comma = text.indexOf(',');
	if (comma > 0) text = `${text.slice(comma + 1)} ${text.slice(0, comma)}`;
	const parts = fold(text).split(/[^\p{L}]+/u).filter(Boolean);
	const full = parts.filter((p) => p.length > 1);
	if (full.length < 2) return null;
	return `${full[0]} ${full.at(-1)}`;
}

const COMMON = new Set(('university universite universidad of the and de la le du des department departement faculty school college '
	+ 'institute institut center centre hospital medical medicine health sciences science research national state city general clinical teaching').split(' '));
const distinctive = (text) => new Set(fold(text).split(/[^\p{L}]+/u).filter((w) => w.length > 3 && !COMMON.has(w)));

export function retractionIndex(text) {
	const [head, ...rows] = parseCsv(String(text));
	const at = new Map((head ?? []).map((name, i) => [name.trim(), i]));
	const missing = NEEDED.filter((name) => !at.has(name));
	if (missing.length) throw new Error(`this is not the Retraction Watch file: it has no column called ${missing.join(', ')}`);
	const get = (row, name) => (at.has(name) ? row[at.get(name)] ?? '' : '').trim();
	const byDoi = new Map();
	const byName = new Map();
	const add = (map, key, value) => key && (map.get(key) ?? map.set(key, []).get(key)).push(value);
	let count = 0;
	let latest = '';
	for (const row of rows) {
		if (row.length < head.length - 1) continue;
		count += 1;
		const record = {title: get(row, 'Title'), journal: get(row, 'Journal'), nature: get(row, 'RetractionNature'),
			reason: get(row, 'Reason'), date: get(row, 'RetractionDate'), doi: doiKey(get(row, 'OriginalPaperDOI')),
			notice: doiKey(get(row, 'RetractionDOI')), institution: get(row, 'Institution')};
		const when = new Date(record.date.split(' ')[0]);
		if (!Number.isNaN(when.getTime()) && when.toISOString() > latest) latest = when.toISOString();
		add(byDoi, record.doi, record);
		for (const author of get(row, 'Author').split(';')) add(byName, nameKey(author), record);
	}
	if (!count) throw new Error('the file holds no records');
	return {byDoi, byName, count, latest: latest.slice(0, 10)};
}

const told = (r) => `${r.nature || 'Listed'}: “${r.title.slice(0, 160)}” (${r.journal}${r.date ? `, ${r.date.split(' ')[0]}` : ''})${
	r.notice ? ` Notice: ${r.notice}.` : ''}${r.reason ? ` Reasons recorded: ${r.reason.replace(/[+;]+/g, ' ').trim().slice(0, 200)}.` : ''}`;

/**
 * @param {object|null} index  from retractionIndex
 * @param {{full_name: string, affiliation?: string}[]} authors
 */
export function retractionChecks(doc, index, authors = []) {
	if (!index) {
		return [finding({id: 'retraction', group: 'integrity', title: 'Retraction Watch', result: 'insufficient',
			detail: 'No copy of the database has been chosen on this computer.'})];
	}
	const basis = `Database of ${index.count} records, newest dated ${index.latest || 'unknown'}.`;
	const cited = doc.references.flatMap((r) => (index.byDoi.get(r.doi) ?? [])
		.map((record) => ({where: `Reference ${r.n}`, quote: told(record)})));
	const withDoi = doc.references.filter((r) => r.doi).length;
	const out = [finding({id: 'retraction.cited', group: 'references', title: 'No cited work is listed as retracted or of concern',
		result: cited.length ? 'review' : withDoi ? 'pass' : 'insufficient', action: 'return',
		detail: cited.length ? `Citing such work can be right when it is discussed as retracted; otherwise it should be replaced. ${basis}`
			: withDoi ? `${withDoi} of ${doc.references.length} references have a DOI and none is listed. The others were not checked. ${basis}`
				: 'No reference has a DOI, so none could be matched.',
		evidence: cited})];
	const agreeing = [];
	let nameOnly = 0;
	let unchecked = 0;
	for (const author of authors) {
		const key = nameKey(author.full_name);
		if (!key) {
			unchecked += 1;
			continue;
		}
		const places = distinctive(author.affiliation);
		for (const record of index.byName.get(key) ?? []) {
			if ([...distinctive(record.institution)].some((word) => places.has(word))) {
				agreeing.push({where: author.full_name, quote: told(record)});
			} else nameOnly += 1;
		}
	}
	out.push(finding({id: 'retraction.authors', group: 'integrity', title: 'Authors’ names and institutions in Retraction Watch',
		result: agreeing.length ? 'review' : nameOnly || unchecked || !authors.length ? 'insufficient' : 'pass',
		detail: [agreeing.length ? 'A name and a word of the institution both match. Confirm it is the same person before drawing any conclusion; a retraction is not by itself misconduct.' : '',
			nameOnly ? `${nameOnly} records share only a name, with no agreeing institution. They are not shown: a shared name is not a shared person.` : '',
			unchecked ? `${unchecked} authors are known only by initials and were not matched.` : '',
			!agreeing.length && !nameOnly && !unchecked && authors.length ? 'No record shares a name with an author.' : '',
			basis].filter(Boolean).join(' '),
		evidence: agreeing}));
	return out;
}
