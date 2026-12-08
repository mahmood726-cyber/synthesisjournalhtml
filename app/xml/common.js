// What the XML files for indexes share: safe text, dates, names, licences and
// the wording of what is missing. Nothing is invented: a fact that is not
// recorded is left out and reported.

/** Characters XML does not allow at all are dropped; the rest are made safe */
export const escape = (value) => String(value ?? '')
	.replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
	.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]);

/** One line of text: single spaces, nothing at the ends */
export const tidy = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** An element around XML that is already safe. Attributes without a value are left out. */
export function element(name, inner = '', attributes = {}) {
	const written = Object.entries(attributes)
		.filter(([, value]) => value !== null && value !== undefined && value !== '')
		.map(([key, value]) => ` ${key}="${escape(value)}"`).join('');
	return inner === '' ? `<${name}${written}/>` : `<${name}${written}>${inner}</${name}>`;
}

/** An element holding one line of text, or nothing at all when there is none */
export const holding = (name, value, attributes) =>
	(tidy(value) ? element(name, escape(tidy(value)), attributes) : '');

/** {iso, year, month, day} of a recorded date, or null */
export function dateParts(value) {
	if (value === null || value === undefined || value === '') return null;
	let date;
	if (value instanceof Date) {
		date = value;
	} else if (typeof value === 'string') {
		const day = /^(\d{4})-(\d\d)-(\d\d)(?:[T ].*)?$/.exec(value.trim());
		if (!day) return null;
		// 30 February is not rolled into March: it is not a date
		const check = new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
		if (check.getUTCFullYear() !== Number(day[1]) || check.getUTCMonth() !== Number(day[2]) - 1 || check.getUTCDate() !== Number(day[3])) return null;
		date = new Date(value);
	} else if (typeof value === 'number' && Number.isFinite(value) && value > 1e11) {
		date = new Date(value);
	} else {
		return null;
	}
	if (Number.isNaN(date.getTime())) return null;
	const iso = date.toISOString().slice(0, 10);
	const [year, month, day] = iso.split('-');
	return /^\d{4}-\d\d-\d\d$/.test(iso) ? {iso, year, month, day} : null;
}

/** Paragraphs of plain text, a blank line apart */
export const paragraphsOf = (text) => String(text ?? '').split(/\n\s*\n/).map(tidy).filter(Boolean);

const LABELS = ['background', 'context', 'importance', 'aims?', 'objectives?', 'purpose', 'introduction',
	'case presentation',
	'design, setting,? and participants', 'design', 'setting', 'participants', 'patients', 'subjects',
	'materials? and methods', 'methods? and (?:results|findings|analysis)', 'methods?', 'interventions?',
	'exposures?', 'main outcomes? and measures', 'main outcome measures', 'main results', 'measurements',
	'data sources', 'study selection', 'data extraction', 'data synthesis', 'results? and discussion',
	'results?', 'findings', 'discussion', 'interpretation', 'limitations', 'implications',
	'conclusions? and relevance', 'conclusions?', 'trial registration'];
// A label ends with a colon or a full stop, or stands on its own line
const LABELLED = new RegExp(`^\\s*(${LABELS.join('|')})(?:[ \\t]*[:.][ \\t]*\\n|[ \\t]*[:.][ \\t]+|[ \\t]*:(?=[A-Za-z])|[ \\t]*\\n)\\s*(\\S[\\s\\S]*)$`, 'i');

// A capital letter, up to five words, a colon straight after them, then words. A
// French space before the colon keeps an abstract as it was: "Design and methods: ..."
const OTHER_LABEL = /^\s*(\p{Lu}(?:[\p{L}&,/'’ -]{0,46}\p{L})?):[ \t]*\n?\s*(\S[\s\S]*)$/u;

/**
 * An abstract as parts. It is taken as structured only when there are at least
 * two parts and every one begins with a recognised label.
 * @returns {{label: string|null, text: string}[]}
 */
export function abstractParts(text) {
	const whole = String(text ?? '').replace(/\r\n?/g, '\n').trim();
	if (!whole) return [];
	for (const split of [/\n\s*\n/, /\n/]) {
		const parts = whole.split(split).filter((p) => p.trim()).map((p) => LABELLED.exec(p));
		if (parts.length > 1 && parts.every(Boolean)) {
			return parts.map((m) => ({label: tidy(m[1]), text: tidy(m[2])}));
		}
	}
	// Any other short label before a colon, on every part, is a label too
	for (const split of [/\n\s*\n/, /\n/]) {
		const parts = whole.split(split).filter((p) => p.trim()).map((p) => OTHER_LABEL.exec(p));
		if (parts.length > 1 && parts.every(Boolean)) return parts.map((m) => ({label: tidy(m[1]), text: tidy(m[2])}));
	}
	return paragraphsOf(whole).map((p) => ({label: null, text: p}));
}

// A semicolon never belongs inside one keyword: a list written on one line is several
export const keywordsOf = (article) => [...new Set((article.keywords ?? []).flatMap((k) => String(k ?? '').split(';')).map(tidy).filter(Boolean))];

export const authorsOf = (article) => (article.author_details?.length ? article.author_details
	: (article.authors ?? []).map((name) => ({name})));

/**
 * What may be said about the parts of one author's name. The full name is never
 * split by the system.
 * - both: family and given names recorded
 * - single: the whole name is recorded as the family name
 * - given-only: the whole name is recorded as a given name
 * - no-given: a family name is recorded but the rest of the name is not
 * - unsplit: no parts that can be used
 */
export function nameParts(author) {
	const name = tidy(author.name);
	const given = tidy(author.given_names);
	const family = tidy(author.family_name);
	if (family && given) return {kind: 'both', name, family, given};
	if (family) return {kind: family === name ? 'single' : 'no-given', name, family, given: ''};
	if (given && given === name) return {kind: 'given-only', name, family: '', given};
	return {kind: 'unsplit', name, family: '', given: ''};
}

/** Whether a recorded family name is part of the name, compared without accents or capitals */
export function familyInName(name, family) {
	const plain = (words) => String(words ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
	return plain(name).includes(plain(family));
}

export const doiOf = (value) => {
	const doi = tidy(value);
	return /^10\.\d{4,9}\/[!-~]+$/.test(doi) ? doi : null;
};
export const orcidOf = (value) => (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(value ?? '') ? value : null);
/** Whether the last character of an ORCID iD is the right one for the other fifteen (ISO 7064 mod 11-2) */
export function orcidValid(value) {
	if (!orcidOf(value)) return false;
	const digits = value.replaceAll('-', '');
	let total = 0;
	for (const d of digits.slice(0, 15)) total = (total + Number(d)) * 2;
	const check = (12 - (total % 11)) % 11;
	return digits[15] === (check === 10 ? 'X' : String(check));
}
export const issnOf = (value) => (/^\d{4}-\d{3}[\dX]$/.test(value ?? '') ? value : null);
/** Whether the last character is the right one for the first seven (modulus 11) */
export function issnValid(value) {
	if (!issnOf(value)) return false;
	const digits = value.replace('-', '');
	const sum = [...digits.slice(0, 7)].reduce((n, d, i) => n + Number(d) * (8 - i), 0);
	const check = (11 - (sum % 11)) % 11;
	return digits[7] === (check === 10 ? 'X' : String(check));
}

/** What the Word reader writes in place of something it could not carry over */
export const NOT_CARRIED = /\[(?:equation|field|embedded object|symbol) not carried over\]/;

/** The publisher statement is "name and address": the first line is the name */
export function publisherOf(journal) {
	const [name = '', ...address] = String(journal.about?.publisher ?? '').split('\n').map(tidy).filter(Boolean);
	return {name, address: address.join(', ')};
}

const KINDS = [
	[/^(research|research articles?|original research|original research articles?|original articles?|study protocols?|clinical trials?)$/i,
		'research-article', 'Journal Article'],
	[/^(reviews?|review articles?|systematic reviews?(?: and meta-analys[ie]s)?|meta-analys[ie]s|narrative reviews?|scoping reviews?)$/i,
		'review-article', 'Review'],
	[/^editorials?$/i, 'editorial', 'Editorial'],
	[/^(letters?|letters? to the editors?|correspondence)$/i, 'letter', 'Letter'],
	[/^(case reports?|case series)$/i, 'case-report', 'Case Reports'],
	[/^(commentary|commentaries|perspectives?|viewpoints?)$/i, 'article-commentary', null],
	[/^(brief reports?|short reports?|brief communications?|short communications?|research letters?)$/i, 'brief-report', null],
];

/** The kind of article, told only from a section name that says it plainly */
export function kindOf(article) {
	const found = KINDS.find(([pattern]) => pattern.test(tidy(article.section)));
	return {jats: found?.[1] ?? 'other', pubmed: found?.[2] ?? null, known: Boolean(found)};
}

const CC = {by: 'CC BY', 'by-sa': 'CC BY-SA', 'by-nd': 'CC BY-ND', 'by-nc': 'CC BY-NC',
	'by-nc-sa': 'CC BY-NC-SA', 'by-nc-nd': 'CC BY-NC-ND'};
const VERSIONS = ['1.0', '2.0', '2.5', '3.0', '4.0'];
const LONG = {'': 'by', sharealike: 'by-sa', noderivatives: 'by-nd', noncommercial: 'by-nc',
	'noncommercial-sharealike': 'by-nc-sa', 'noncommercial-noderivatives': 'by-nc-nd'};
const deed = (kind, version, port = '') => `https://creativecommons.org/licenses/${kind}/${version}/${port}`;
const ZERO = 'https://creativecommons.org/publicdomain/zero/1.0/';

/**
 * A recorded licence: its words and, only where they settle it, its web address.
 * @returns {{text: string, url: string|null, creative: boolean, unversioned: boolean}}
 */
export function licenceOf(value) {
	const text = tidy(value);
	const plain = {text, url: null, creative: false, unversioned: false};
	if (!text) return plain;
	const address = /^https?:\/\/(?:www\.)?creativecommons\.org\/(.*)$/i.exec(text);
	if (address) {
		const path = address[1].toLowerCase();
		const licence = /^licenses\/([a-z-]+)\/(\d\.\d)(?:\/([a-z]{2,6}))?(?:\/(?:deed|legalcode)(?:\.[a-z_-]+)?)?\/?$/.exec(path);
		if (licence && Object.hasOwn(CC, licence[1]) && VERSIONS.includes(licence[2])) {
			const port = licence[3] && !['deed', 'legalcode'].includes(licence[3]) ? `${licence[3]}/` : '';
			return {...plain, url: deed(licence[1], licence[2], port), creative: true};
		}
		if (/^publicdomain\/zero\/1\.0(?:\/(?:deed|legalcode)(?:\.[a-z_-]+)?)?\/?$/.test(path)) {
			return {...plain, url: ZERO, creative: true};
		}
	}
	if (/^https?:\/\/[^\s"<>]+$/i.test(text)) return {...plain, url: text};
	if (/^cc[ -]?(0|zero)( 1\.0)?( universal)?$/i.test(text)) return {...plain, url: ZERO, creative: true};
	const short = /^cc[ -]by((?:[ -](?:nc|sa|nd))*)(?:[ -](\d\.\d))?(?: international)?(?: licen[cs]e)?$/i.exec(text);
	const long = /^creative commons attribution((?:[ -](?:non-?commercial|share-?alike|no-?derivatives))*) (\d\.\d)(?: international)?(?: licen[cs]e)?$/i.exec(text);
	let kind = null;
	if (short) kind = ['by', ...short[1].toLowerCase().split(/[ -]/).filter(Boolean)].join('-');
	if (long) {
		const words = long[1].toLowerCase().replace(/non-commercial/g, 'noncommercial')
			.replace(/share-alike/g, 'sharealike').replace(/no-derivatives/g, 'noderivatives')
			.split(/[ -]/).filter(Boolean).join('-');
		kind = LONG[words] ?? null;
	}
	if (!kind || !Object.hasOwn(CC, kind)) return plain;
	const version = (short ?? long)[2];
	if (!version) return {...plain, unversioned: true};
	return VERSIONS.includes(version) ? {...plain, url: deed(kind, version), creative: true} : plain;
}

/** A part of a file name: small letters and figures only */
const part = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 40);

/**
 * The name PubMed Central's files share: journal-volume-issue-identifier. A part the
 * article does not have is left out. A notice is named after its own identifier.
 */
export function packageName(journal, article, notice) {
	const unique = part(notice ? notice.id : article.submission_id);
	if (!unique) throw new Error('the article has no identifier to name its files');
	// As PubMed Central names packages: journal, volume, issue where there is one, then the identifier
	// A corrected volume or issue does not rename the files an article has already gone out under
	const held = notice ?? article.named_as ?? article;
	return [part(journal.slug) || 'journal', part(held.volume), part(held.issue), unique].filter(Boolean).join('-');
}

// The same words wherever the same thing is missing, so a screen can show it once
export const SAY = {
	noText: 'There is no full text, so PubMed Central will not accept this file: it holds only the details about the article.',
	// The DTD itself asks for these two, so a file without them is not valid JATS
	noJournalId: 'The journal has no short name to identify it, so the file is not valid JATS.',
	noJournalName: 'The journal has no name.',
	noIssn: 'The journal has no ISSN, so the file is not valid JATS.',
	noPublisher: 'No publisher name is among the journal’s statements.',
	noTitle: 'The article has no title.',
	noHeading: 'No section is recorded, so the file has no subject heading.',
	unknownKind: 'No section name says what kind of article this is, so it is marked “other”.',
	noAuthors: 'No author is recorded.',
	noNoticeAuthors: 'The notice names no authors: none are recorded for it.',
	unsplit: (name) => `The family name of ${name} is not recorded, so the name is not split.`,
	noGiven: (name) => `No given names are recorded for ${name}, so the name is not split.`,
	noOrcid: 'No author has an ORCID.',
	noDate: 'No publication date is recorded.',
	noVolume: 'No volume is recorded.',
	noIssue: 'No issue number is recorded.',
	noPages: 'No page numbers or article number are recorded.',
	noCopyright: 'There is no copyright statement: who holds copyright is not recorded.',
	noCopyrightYear: 'No copyright year is given.',
	noLicence: 'No licence is recorded.',
	noLicenceAddress: 'The licence has no web address that can be told from what is recorded.',
	noLicenceVersion: 'The licence does not say which version it is, so no web address is given for it.',
	noDoi: 'No DOI is recorded.',
	badDoi: 'The DOI is not written as 10.xxxx/suffix: it must have no "doi:" or web address before it and no spaces.',
	noReceived: 'No date of receipt is recorded.',
	noAccepted: 'No date of acceptance is recorded.',
	noAbstract: 'There is no abstract.',
	noKeywords: 'There are no keywords.',
	noCompeting: 'There is no statement about competing interests.',
	noFunding: 'There is no funding statement.',
	noReferences: 'There is no reference list.',
};

/**
 * Who holds copyright in a correction or retraction. An article carries its own
 * record of this; a notice has none, so the journal's one setting speaks for it,
 * with "{authors}" standing for those who sign the notice.
 */
export function noticeHolder(journal, notice) {
	const setting = String(journal.about?.copyright_holder ?? '').trim();
	if (!setting.includes('{authors}')) return setting;
	const signers = (notice.author_details ?? []).map((a) => String(a?.name ?? '').trim()).filter(Boolean);
	return signers.length ? setting.replaceAll('{authors}', signers.join(', ')) : '';
}
