// Checks that need no model: what is missing, what cannot be right, what does
// not agree. Each says what it looked at.
import {finding, search, around} from './common.js';
import {partsNamed, everything} from './text.js';
import {checkText} from '../stats/check.js';

const REGISTRATION = /\b(?:NCT\d{8}|ISRCTN\d{8}|PACTR\d{12,18}|CTRI\/\d{4}\/\d{2,3}\/\d{5,7}|ChiCTR[-A-Z]{0,6}\d{6,12}|ACTRN\d{14}|DRKS\d{8}|IRCT\d{8,20}N\d{1,3}|UMIN\d{9}|20\d\d-\d{6}-\d\d(?:-\d\d)?)\b/g;

/** ISO 7064 mod 11-2, as ORCID uses */
export function orcidValid(value) {
	const digits = String(value ?? '').replace(/^https?:\/\/orcid\.org\//i, '').replace(/-/g, '').toUpperCase();
	if (!/^\d{15}[\dX]$/.test(digits)) return false;
	let total = 0;
	for (const digit of digits.slice(0, 15)) total = (total + Number(digit)) * 2;
	const check = (12 - (total % 11)) % 11;
	return digits[15] === (check === 10 ? 'X' : String(check));
}

function sections(doc, design) {
	if (!doc.read) {
		return finding({id: 'sections', group: 'technical', title: 'Expected sections', result: 'insufficient',
			detail: 'The manuscript’s text could not be read.'});
	}
	if (design === 'case') {
		return finding({id: 'sections', group: 'technical', title: 'Expected sections', result: 'na',
			detail: 'A case report need not be divided into methods and results.'});
	}
	const wanted = [['Methods', /method/i], ['Results', /result|finding/i], ['Discussion', /discussion|conclusion|interpretation/i]];
	const missing = wanted.filter(([, pattern]) => !partsNamed(doc, pattern).length).map(([name]) => name);
	return finding({id: 'sections', group: 'technical', title: 'Methods, results and discussion headings',
		result: missing.length ? 'review' : 'pass', action: 'return',
		detail: missing.length ? `No heading found for: ${missing.join(', ')}. Not every kind of article needs them.` : 'All three headings are present.'});
}

const STATEMENTS = [
	['ethics', 'Ethics statement', /ethic/i, /ethics (?:approval|committee|statement)|institutional review board|ethical approval|exempt from ethic/i],
	['data', 'Data availability statement', /data availability/i, /data (?:availability|sharing)|data (?:are|is) available|available (?:from|on) (?:reasonable )?request/i],
	['funding', 'Funding statement', /fund/i, /funding|funded by|no (?:specific )?(?:funding|grant)/i],
	['interests', 'Competing interests statement', /competing|conflict/i, /competing interests?|conflicts? of interests?|declare no/i],
];

/** @param {{title: string, text: string}[]} [stated]  what the authors answered in the system */
function statements(doc, stated) {
	return STATEMENTS.map(([id, title, name, inText]) => {
		const answer = stated?.find((s) => name.test(s.title) && s.text && s.text !== 'Not stated');
		const [hit] = search(doc.parts, new RegExp(inText.source, 'gi'), 1);
		if (answer) {
			return finding({id: `statement.${id}`, group: 'technical', title, result: 'pass',
				detail: 'The authors answered this in the submission. Whether the answer is true was not checked.',
				evidence: [{where: 'Submission form', quote: answer.text.slice(0, 200)}]});
		}
		if (hit) {
			return finding({id: `statement.${id}`, group: 'technical', title, result: 'pass',
				detail: 'Words of this statement are in the manuscript.', evidence: [{where: hit.where, quote: hit.quote}]});
		}
		return finding({id: `statement.${id}`, group: 'technical', title,
			result: doc.read || stated ? 'review' : 'insufficient', action: 'return',
			detail: doc.read ? 'Not found in the submission or the manuscript.' : 'Not in the submission, and the manuscript’s text could not be read.'});
	});
}

const PEOPLE = '(?:adults|children|adolescents|infants|newborns|women|men|students|residents|employees|workers|staff|people|persons|individuals)';
/** Words for those a study is about: a group counted, or said to have been enrolled */
const HUMANS = new RegExp('\\b(?:patients|participants|volunteers|respondents|interviewees)\\b'
	// A count starts where a run of figures starts: otherwise a long run is read
	// again from every comma in it
	+ `|(?<![\\d,])\\d[\\d,]{0,11} ${PEOPLE}\\b`
	+ `|\\b${PEOPLE}\\b[^.]{0,60}\\b(?:were (?:eligible|recruited|enrolled|invited|included|interviewed|surveyed)|took part)\\b`
	+ `|\\b(?:recruited|enrolled|invited|interviewed|surveyed) (?:the )?${PEOPLE}\\b`, 'i');

function people(doc, design) {
	const text = everything(doc);
	const humans = HUMANS.test(text);
	if (!humans || design === 'review' || design === 'nma') {
		return finding({id: 'people', group: 'integrity', title: 'Research with people has an ethics approval or waiver',
			result: 'na', detail: design === 'review' || design === 'nma'
				? 'A review of published studies.' : 'No words for research participants were found.'});
	}
	const approval = /ethic|institutional review board|\bIRB\b|helsinki|informed consent|consent (?:was )?(?:obtained|given|waived)/i.test(text);
	return finding({id: 'people', group: 'integrity', title: 'Research with people has an ethics approval or waiver',
		result: approval ? 'pass' : doc.read ? 'review' : 'insufficient', action: 'hold',
		detail: approval ? 'Approval, consent or a waiver is mentioned. The approval itself was not verified.'
			: doc.read ? 'Participants are described, but no approval, consent or waiver was found.' : 'The manuscript’s text could not be read.'});
}

function registration(doc, design) {
	if (!['trial', 'review', 'nma'].includes(design)) return null;
	if (design === 'trial') {
		const found = search(doc.parts, REGISTRATION, 4);
		return finding({id: 'registration', group: 'integrity', title: 'Trial registration number',
			result: found.length ? 'pass' : doc.read ? 'review' : 'insufficient', action: 'hold',
			detail: found.length ? 'A number in a registry’s format is given. It has not been looked up in the registry.'
				: 'No registration number in a recognised format was found.',
			evidence: found.map(({where, quote}) => ({where, quote}))});
	}
	const found = search(doc.parts, /\bCRD42\d{6,12}\b|registered (?:with|in|at|on) \w+|not (?:been )?(?:prospectively )?registered/gi, 3);
	return finding({id: 'registration', group: 'integrity', title: 'Review registration, or a statement that there was none',
		result: found.length ? 'pass' : doc.read ? 'review' : 'insufficient', action: 'hold',
		detail: found.length ? 'It is stated. The record has not been looked up.' : 'Nothing found about registration.',
		evidence: found.map(({where, quote}) => ({where, quote}))});
}

function orcids(authors) {
	const given = authors.filter((a) => a.orcid);
	if (!given.length) {
		return finding({id: 'orcid', group: 'technical', title: 'ORCID identifiers are well formed', result: 'na',
			detail: 'No ORCID was given.'});
	}
	const bad = given.filter((a) => !orcidValid(a.orcid));
	return finding({id: 'orcid', group: 'technical', title: 'ORCID identifiers are well formed',
		result: bad.length ? 'review' : 'pass', action: 'return',
		detail: bad.length ? 'The check digit or format is wrong.'
			: 'Format and check digit are right. Whether each belongs to that person was not checked.',
		evidence: bad.map((a) => ({where: 'Authors', quote: `${a.full_name}: ${a.orcid}`}))});
}

function references(doc) {
	const list = doc.references;
	if (!list.length) {
		return [finding({id: 'refs', group: 'references', title: 'Reference list', result: doc.read ? 'review' : 'insufficient',
			action: 'return', detail: doc.read ? 'No reference list was found.' : 'The manuscript’s text could not be read.'})];
	}
	const out = [];
	const seen = new Map();
	const twice = [];
	for (const r of list) {
		const key = r.doi ?? r.text.toLowerCase().replace(/^\W*\d+\W+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
		if (seen.has(key)) twice.push({where: 'References', quote: `${seen.get(key)} and ${r.n}: ${r.text.slice(0, 120)}`});
		else seen.set(key, r.n);
	}
	out.push(finding({id: 'refs.twice', group: 'references', title: 'No reference is listed twice',
		result: twice.length ? 'review' : 'pass', action: 'return',
		detail: twice.length ? 'These look like the same work.' : `${list.length} references compared.`, evidence: twice}));
	const cited = new Set();
	const beyond = [];
	if (doc.structured) {
		const byId = new Map(list.map((r) => [r.id, r.n]));
		for (const part of doc.body) for (const id of part.cites ?? []) cited.add(byId.get(id));
	}
	// Citations typed as plain numbers in square brackets
	for (const hit of search(doc.body, /\[(\d{1,3}(?:\s*[-–,]\s*\d{1,3})*)\]/g, 2000)) {
		for (const piece of hit.match[1].split(',')) {
			const [from, to = from] = piece.split(/[-–]/).map(Number);
			for (let n = from; n <= Math.min(to, from + 200); n += 1) {
				if (n > list.length || n < 1) beyond.push({where: hit.where, quote: hit.quote});
				else cited.add(n);
			}
		}
	}
	if (cited.size || beyond.length) {
		const unused = list.filter((r) => !cited.has(r.n));
		out.push(finding({id: 'refs.cited', group: 'references', title: 'Citations and the reference list agree',
			result: unused.length || beyond.length ? 'review' : 'pass', action: 'return',
			detail: [beyond.length && 'A citation points beyond the end of the list.',
				unused.length && `Not cited in the text: ${unused.map((r) => r.n).slice(0, 20).join(', ')}.`]
				.filter(Boolean).join(' ') || 'Every reference is cited and every citation is listed.',
			evidence: beyond}));
	} else {
		out.push(finding({id: 'refs.cited', group: 'references', title: 'Citations and the reference list agree',
			result: 'insufficient', detail: 'No numbered citations were found, so this was not compared.'}));
	}
	const without = list.filter((r) => !r.doi);
	out.push(finding({id: 'refs.doi', group: 'references', title: 'References carry DOIs',
		result: without.length ? 'review' : 'pass',
		detail: without.length ? `${without.length} of ${list.length} have none. Books, reports and older papers may not.`
			: 'Every reference has a DOI. They have not been looked up.'}));
	return out;
}

function numbers(doc) {
	const parts = doc.parts.filter((p) => !['Title', 'Keywords'].includes(p.label));
	const wrong = [];
	let checked = 0;
	for (const part of parts) {
		const report = checkText(part.text);
		checked += report.checked;
		wrong.push(...report.findings.map((f) => ({where: part.label, quote: `${f.message} In: “${f.where}”`})));
	}
	return finding({id: 'numbers.arithmetic', group: 'numbers', title: 'Percentages, intervals and p values agree with each other',
		result: wrong.length ? 'review' : checked ? 'pass' : 'insufficient', action: 'return',
		detail: wrong.length ? 'A mismatch is not proof of an error: check the denominator, rounding and method against the source.'
			: checked ? `${checked} expressions recalculated and found consistent. Only these forms are read: “x of y (z%)”, a ratio with its 95% interval, and a group split into those who did and those who did not.`
				: 'No expression in a form that can be recalculated was found.', evidence: wrong});
}

const FIGURES = /(?<![\p{L}\p{N}.,])(\d{1,3}(?:,\d{3})+|\d+)([.·]\d+)?(\s?%)?(?![\p{L}\p{N}])/gu;
const plain = (m) => `${m[1].replace(/,/g, '')}${(m[2] ?? '').replace('·', '.')}`;
// Measured amounts, which are written in figures however small. Times are left out:
// “7 days” is often “seven days” elsewhere.
const UNIT = /^[ \u00a0\u202f]?(mm ?Hg|mmol(?:\/(?:L|mol))?|[µμ]mol(?:\/L)?|(?:mg|ng|[µμ]g|IU|g|U)(?:\/(?:dL|mL|L|kg|day))?|kg(?:\/m(?:2|²))?|mL(?:\/min)?|mm|cm|bpm|percentage points?)(?![\p{L}\p{N}])/u;
/** The unit written straight after a figure, in one spelling; '' where none is */
const unitAfter = (text, m) => (UNIT.exec(text.slice(m.index + m[0].length, m.index + m[0].length + 24))?.[1] ?? '')
	.replace(/ /g, '').replace('μ', 'µ').replace(/points$/, 'point');

function abstractAgainstText(doc) {
	const abstract = doc.parts.find((p) => p.label === 'Abstract');
	const title = 'Numbers in the abstract appear in the text';
	if (!abstract || !doc.read) {
		return finding({id: 'numbers.abstract', group: 'numbers', title, result: 'insufficient',
			detail: abstract ? 'The manuscript’s text could not be read.' : 'There is no abstract.'});
	}
	const body = doc.body.filter((p) => !/abstract|summary/i.test(p.label));
	const found = body.flatMap((p) => [...p.text.matchAll(FIGURES)].map((m) => [plain(m), unitAfter(p.text, m)]));
	const there = new Set(found.map(([value]) => value));
	const measured = new Set(found.filter(([, unit]) => unit).map(([value, unit]) => `${value} ${unit}`));
	const written = new Set(found.map(([, unit]) => unit).filter(Boolean));
	const missing = [];
	let compared = 0;
	for (const m of abstract.text.matchAll(FIGURES)) {
		const value = plain(m);
		const number = Number(value);
		const unit = m[3] ? '' : unitAfter(abstract.text, m);
		// Small counts, years and "95%" intervals are written in words or not repeated
		if ((!m[2] && !m[3] && !unit && number < 13) || (!m[2] && !m[3] && !unit && number >= 1900 && number <= 2100)
			|| (value === '95' && m[3])) continue;
		compared += 1;
		// A small whole number turns up by chance almost anywhere, so where the text
		// writes this unit beside its figures, the figure has to stand with it
		const small = unit && !m[2] && number < 100 && written.has(unit);
		if (small ? !measured.has(`${value} ${unit}`) : !there.has(value)) {
			missing.push({where: 'Abstract', quote: around(abstract.text, m.index, m[0].length)});
		}
	}
	return finding({id: 'numbers.abstract', group: 'numbers', title,
		result: missing.length ? 'review' : compared ? 'pass' : 'insufficient', action: 'return',
		detail: missing.length ? 'These were not found in the text or tables. They may be rounded or derived; figures held only in pictures are not read.'
			: compared ? `${compared} numbers found in the text. That they refer to the same thing was not checked.` : 'No numbers to compare.',
		evidence: missing});
}

/**
 * @param {object} doc       from text.js
 * @param {object} facts     design (key or null), authors, statements
 */
export function technicalChecks(doc, {design = null, authors = [], stated = null} = {}) {
	return [
		sections(doc, design), ...statements(doc, stated), orcids(authors), people(doc, design),
		registration(doc, design), numbers(doc), abstractAgainstText(doc), ...references(doc),
	].filter(Boolean);
}
