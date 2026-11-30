// The Retraction Watch database, which Crossref publishes as a CSV file. An
// editor obtains the file and chooses it here; it is read on their computer and
// nothing about the manuscript is sent anywhere.
//
// Two different questions. A cited DOI that is listed is a firm match. A shared
// NAME is not a shared PERSON: names are reported only as possible matches, are
// not counted at all unless the institution agrees too, and a retraction is not
// by itself misconduct (honest error and publisher mistakes are retracted).
import {finding} from './common.js';

/**
 * RFC 4180, one row at a time: quoted fields may hold commas, quotes and line
 * breaks. Fields are cut out of the text whole, since building them letter by
 * letter took two gigabytes of memory on the real file.
 */
export function* csvRows(text) {
	const delimiter = /[,\r\n]/g;
	let i = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
	let row = [];
	while (i < text.length || row.length) {
		let field = '';
		if (text[i] === '"') {
			let from = i + 1;
			for (;;) {
				const quote = text.indexOf('"', from);
				if (quote < 0) throw new Error('the file ends inside a quoted field; it may be incomplete');
				if (text[quote + 1] !== '"') {
					field += text.slice(from, quote);
					i = quote + 1;
					break;
				}
				field += text.slice(from, quote + 1);
				from = quote + 2;
			}
		}
		delimiter.lastIndex = i;
		const end = delimiter.exec(text)?.index ?? text.length;
		if (end > i) field += text.slice(i, end);
		row.push(field);
		if (text[end] === ',') {
			i = end + 1;
			continue;
		}
		i = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
		yield row;
		row = [];
	}
}

export const parseCsv = (text) => [...csvRows(text)];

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
const wordsOf = (text) => new Set(fold(text).split(/[^\p{L}]+/u).filter((w) => w.length > 3));

/** What counts against a retraction: a correction does not */
const CONCERN = /^(?:retraction|expression of concern)$/i;

export function retractionIndex(text, now = new Date()) {
	const rows = csvRows(String(text));
	const head = rows.next().value ?? [];
	const at = new Map(head.map((name, i) => [name.trim(), i]));
	const missing = NEEDED.filter((name) => !at.has(name));
	if (missing.length) throw new Error(`this is not the Retraction Watch file: it has no column called ${missing.join(', ')}`);
	const get = (row, name) => (at.has(name) ? row[at.get(name)] ?? '' : '').trim();
	const byDoi = new Map();
	const byName = new Map();
	// In how many records each word of an institution appears, and the words of countries
	const spread = new Map();
	const countries = new Set();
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
		record.at = Number.isNaN(when.getTime()) ? 0 : when.getTime();
		// A date later than today is a slip in the file, not its newest entry
		if (record.at && record.at <= now.getTime() && when.toISOString() > latest) latest = when.toISOString();
		for (const country of get(row, 'Country').split(';')) for (const word of wordsOf(country)) countries.add(word);
		for (const word of wordsOf(record.institution)) spread.set(word, (spread.get(word) ?? 0) + 1);
		add(byDoi, record.doi, record);
		for (const author of get(row, 'Author').split(';')) add(byName, nameKey(author), record);
	}
	if (!count) throw new Error('the file holds no records');
	return {byDoi, byName, count, latest: latest.slice(0, 10), spread, countries};
}

/**
 * The words of an institution that tell one place from another: not general
 * words, not countries, and not words that many records share (large cities).
 */
function distinctive(index, text) {
	const limit = Math.max(5, Math.ceil(index.count * 0.002));
	return [...wordsOf(text)].filter((w) => !COMMON.has(w) && !index.countries.has(w) && (index.spread.get(w) ?? 0) <= limit);
}

/** Retractions and concerns about one work that no later reinstatement undid */
function standing(records) {
	const reinstated = Math.max(-1, ...records.filter((r) => /reinstat/i.test(r.nature)).map((r) => r.at));
	return records.filter((r) => CONCERN.test(r.nature) && r.at > reinstated);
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
	const cited = doc.references.flatMap((r) => (standing(index.byDoi.get(r.doi) ?? []))
		.map((record) => ({where: `Reference ${r.n}`, quote: told(record),
			// For the authors' report, which shows their own reference and little else
			reference: r.n, nature: record.nature, notice: record.notice})));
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
		const places = new Set(distinctive(index, author.affiliation));
		// A retraction that was later undone by a reinstatement does not count
		const counted = (r) => CONCERN.test(r.nature) && (!r.doi || standing(index.byDoi.get(r.doi) ?? []).includes(r));
		for (const record of (index.byName.get(key) ?? []).filter(counted)) {
			if (distinctive(index, record.institution).some((word) => places.has(word))) {
				agreeing.push({where: author.full_name, quote: told(record)});
			} else nameOnly += 1;
		}
	}
	out.push(finding({id: 'retraction.authors', group: 'integrity', title: 'Authors’ names and institutions in Retraction Watch',
		result: agreeing.length ? 'review' : nameOnly || unchecked || !authors.length ? 'insufficient' : 'pass',
		// For an editor to look at; never a reason to return or reject
		action: 'hold',
		detail: [agreeing.length ? 'A name and a word of the institution both match. Confirm it is the same person before drawing any conclusion; a retraction is not by itself misconduct.' : '',
			nameOnly ? `${nameOnly} records share only a name, with no agreeing institution. They are not shown: a shared name is not a shared person.` : '',
			unchecked ? `${unchecked} authors are known only by initials and were not matched.` : '',
			!agreeing.length && !nameOnly && !unchecked && authors.length ? 'No record shares a name with an author.' : '',
			basis].filter(Boolean).join(' '),
		evidence: agreeing}));
	return out;
}
