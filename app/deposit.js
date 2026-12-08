// Files an editor uploads to DOAJ (article XML) and to Crossref (DOI deposit).
// Both are built from the public record only. Missing facts are reported, never
// filled in.
import {nameParts, tidy, abstractParts, keywordsOf, doiOf, orcidOf, licenceOf} from './xml/common.js';
import {languageOf, translationsOf} from './languages.js';
import {preprintPath, preprintsWith} from './preprints.js';

const escape = (value) => String(value ?? '')
	// Characters XML does not allow at all
	.replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
	.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]);

const element = (name, content, attributes = '') =>
	(content ? `<${name}${attributes}>${escape(content)}</${name}>` : '');
const iso = (value) => new Date(value).toISOString().slice(0, 10);
const authorsOf = (article) => (article.author_details?.length ? article.author_details
	: article.authors.map((name) => ({name})));

/** Articles that a deposit leaves out, each with the reason */
function sift(articles, notices, check) {
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	const ready = [];
	const left = [];
	for (const article of articles) {
		const reason = retracted.has(article.submission_id) ? 'it has been retracted' : check(article);
		if (reason) left.push({title: article.title, reason});
		else ready.push(article);
	}
	return {ready, left};
}

function requireBase(base) {
	if (!/^https:\/\/[^\s"<>]+\/$/.test(base)) {
		throw new Error('give the full web address of the site, starting https:// and ending in /');
	}
}

/**
 * DOAJ article XML (schema: https://doaj.org/static/doaj/doajArticles.xsd)
 * @param {object} data journal, articles, notices
 * @param {string} base address of the public website
 * @param {string} language three-letter code, for example "eng", for the
 *   articles that record no language of their own
 */
export function doajXml({journal, articles, notices = []}, base, language = 'eng') {
	requireBase(base);
	if (!journal.issn) throw new Error('DOAJ identifies a journal by its ISSN; add it first');
	if (!/^[a-z]{3}$/.test(language)) throw new Error('give the language as three letters, for example eng');
	const {ready, left} = sift(articles, notices, () => null);
	const records = ready.map((a) => {
		const authors = authorsOf(a);
		const places = [...new Set(authors.map((x) => x.affiliation).filter(Boolean))];
		// DOAJ takes the bibliographic code of ISO 639-2; the main language first
		const main = languageOf(a.language)?.b ?? language;
		const spoken = [{code: main, title: a.title, abstract: a.abstract, keywords: keywordsOf(a)},
			...translationsOf(a).map((t) => ({...t, code: t.language.b}))];
		const each = (write) => spoken.map(write).filter(Boolean).join('\n');
		return `<record>
${element('language', main)}
${element('publisher', journal.about?.publisher?.split('\n')[0])}
${element('journalTitle', journal.name)}
${element('issn', journal.issn)}
${element('publicationDate', iso(a.published_at))}
${element('volume', a.volume)}${element('issue', a.issue)}
${element('startPage', a.first_page || a.elocation_id)}${element('endPage', a.last_page)}
${element('doi', a.doi)}
${element('publisherRecordId', a.submission_id)}
${each((s) => element('title', s.title, ` language="${s.code}"`))}
<authors>
${authors.map((x) => `<author>${element('name', x.name)}${x.affiliation
		? `<affiliationId>${places.indexOf(x.affiliation) + 1}</affiliationId>` : ''}${x.orcid
		? element('orcid_id', `https://orcid.org/${x.orcid}`) : ''}</author>`).join('\n')}
</authors>
${places.length ? `<affiliationsList>${places.map((p, i) => element('affiliationName', p, ` affiliationId="${i + 1}"`)).join('')}</affiliationsList>` : ''}
${each((s) => element('abstract', s.abstract, ` language="${s.code}"`))}
${element('fullTextUrl', `${base}articles/${a.submission_id}/`, ' format="html"')}
${each((s) => around('keywords', s.keywords.map((word) => element('keyword', word)).join(''), ` language="${s.code}"`))}
</record>`;
	});
	if (!records.length) throw new Error('there are no articles to send');
	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<records>\n${records.join('\n')}\n</records>\n`;
	return {xml: xml.replace(/\n{2,}/g, '\n'), count: records.length, left};
}

const SCHEMA = '5.5.0';
const NOTICE = {correction: 'Correction', retraction: 'Retraction', expression_of_concern: 'Expression of concern'};
const ARTICLE_NUMBER = /^e\d{3,}$/i;

/** An element around XML that is already safe; nothing when there is none */
const around = (name, inner, attributes = '') => (inner ? `<${name}${attributes}>${inner}</${name}>` : '');

/** A DOI as Crossref's schema takes it, or null */
const depositDoi = (value) => {
	const doi = doiOf(value);
	return doi && /^10\.\d{4,9}\/.{1,200}$/.test(doi) ? doi : null;
};

const date = (name, value, attributes = ' media_type="online"') => {
	const [year, month, day] = iso(value).split('-');
	return `<${name}${attributes}><month>${month}</month><day>${day}</day><year>${year}</year></${name}>`;
};

/** Names in the order recorded; parts only where they are recorded */
function contributors(authors, say) {
	const people = authors.filter((x) => tidy(x.name));
	const unsplit = [];
	const list = people.map((x, i) => {
		// Parts are used only when together they hold the name: a family name alone
		// would lose the rest of it
		const {kind, family, given, name} = nameParts(x);
		const split = kind === 'both' || kind === 'single';
		if (!split) unsplit.push(name);
		const [last, first] = split ? [family, given] : [name, ''];
		if (last.length > 200 || first.length > 200) say(`The name ${name} is cut to the 200 characters Crossref takes.`);
		const orcid = orcidOf(x.orcid);
		return `<person_name sequence="${i ? 'additional' : 'first'}" contributor_role="author">${
			element('given_name', first.slice(0, 200))}${element('surname', last.slice(0, 200))}${
			x.affiliation ? `<affiliations><institution>${element('institution_name', tidy(x.affiliation).slice(0, 1024))}</institution></affiliations>` : ''}${
			orcid ? element('ORCID', `https://orcid.org/${orcid}`) : ''}</person_name>`;
	});
	if (unsplit.length) {
		say(`Family and given names are not recorded for ${unsplit.join(', ')}, so the whole name is sent as the surname.`);
	}
	if (people.length && !people.some((x) => orcidOf(x.orcid))) say('No author has an ORCID.');
	return around('contributors', list.join(''));
}

function abstract(text, language) {
	return around('jats:abstract', abstractParts(text).map((p) => (p.label
		? `<jats:sec>${element('jats:title', p.label)}${element('jats:p', p.text)}</jats:sec>`
		: element('jats:p', p.text))).join(''), language ? ` xml:lang="${language}"` : '');
}

/** Pages, or the article number (written e0123) */
function place(record, say) {
	const first = tidy(record.first_page);
	const last = tidy(record.last_page);
	const number = tidy(record.elocation_id) || (!last && ARTICLE_NUMBER.test(first) ? first : '');
	if (number) return `<publisher_item>${element('item_number', number.slice(0, 32), ' item_number_type="article_number"')}</publisher_item>`;
	if (first) return `<pages>${element('first_page', first.slice(0, 32))}${element('last_page', last.slice(0, 32))}</pages>`;
	say('No page numbers or article number are recorded.');
	return '';
}

const assertion = (name, content) => (content ? `<fr:assertion name="${name}">${content}</fr:assertion>` : '');

/** Funders recorded for the deposit. A ROR address names a funder by itself. */
function funding(funders) {
	return around('fr:program', funders.map((f) => {
		const id = String(f.id ?? '');
		const who = /^https:\/\/ror\.org\//.test(id) ? assertion('ror', escape(id))
			: assertion('funder_name', escape(tidy(f.name))
				+ (/^https:\/\/doi\.org\/10\.13039\//.test(id) ? assertion('funder_identifier', escape(id)) : ''));
		return assertion('fundgroup', who + (f.awards ?? []).map((a) => assertion('award_number', escape(tidy(a)))).join(''));
	}).join(''), ' name="fundref"');
}

/** The licence of the version of record, only where its web address is certain */
function licence(value, published, say) {
	const found = licenceOf(value);
	if (!found.text) say('No licence is recorded.');
	else if (!found.url) say('The licence has no web address that can be told from what is recorded, so no licence is sent.');
	return found.url ? `<ai:program name="AccessIndicators"><ai:license_ref applies_to="vor" start_date="${iso(published)}">${
		escape(found.url)}</ai:license_ref></ai:program>` : '';
}

/** The published reference list, with the DOIs recorded in it or confirmed since */
function citations(article, confirmed, say) {
	const references = (article.full_text?.references ?? []).filter((r) => tidy(r?.text));
	if (!references.length) {
		say('No reference list is held for this article, so no references are sent.');
		return '';
	}
	let without = 0;
	const list = references.map((r, i) => {
		const doi = depositDoi(r.doi) ?? depositDoi(confirmed.get(r.id));
		if (!doi) without += 1;
		return `<citation key="${escape(r.id || `ref${i + 1}`)}">${element('doi', doi)}${
			element('unstructured_citation', tidy(r.text))}</citation>`;
	});
	if (without) say(`${without} of ${references.length} references have no DOI recorded.`);
	return `<citation_list>${list.join('')}</citation_list>`;
}

/** Who deposits, as the head of the file needs it */
function requireDepositor(base, {depositor, email, registrant, batch}) {
	requireBase(base);
	if (!depositor || !registrant || !/^[!-~]+@[!-~]+$/.test(email ?? '') || email.length < 6) {
		throw new Error('give the depositor name, registrant and a contact e-mail');
	}
	if (depositor.length > 130 || registrant.length > 255 || email.length > 200) {
		throw new Error('the depositor name, registrant or contact e-mail is too long');
	}
	if (batch.length < 4 || batch.length > 100) throw new Error('the batch name needs 4 to 100 characters');
}

/** The whole file around its records */
function envelope(records, {depositor, email, registrant, batch, now}) {
	const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<doi_batch xmlns="http://www.crossref.org/schema/${SCHEMA}" xmlns:jats="http://www.ncbi.nlm.nih.gov/JATS1" xmlns:fr="http://www.crossref.org/fundref.xsd" xmlns:ai="http://www.crossref.org/AccessIndicators.xsd" xmlns:rel="http://www.crossref.org/relations.xsd" version="${SCHEMA}">
<head>${element('doi_batch_id', batch)}<timestamp>${stamp}</timestamp>
<depositor>${element('depositor_name', depositor)}${element('email_address', email)}</depositor>
${element('registrant', registrant)}</head>
<body>
${records.join('\n')}
</body>
</doi_batch>
`;
	return xml.replace(/\n{2,}/g, '\n');
}

/** How one record stands to others: [relationship, DOI] */
const relations = (list) => around('rel:program', list.map(([type, doi]) => `<rel:related_item><rel:intra_work_relation relationship-type="${
	type}" identifier-type="doi">${escape(doi)}</rel:intra_work_relation></rel:related_item>`).join(''));

/**
 * Crossref deposit XML, schema 5.5.0: journal articles, and corrections and
 * retractions as records of their own. Only what has a DOI is included. A name
 * is sent in parts only where they are recorded; otherwise the full name is sent
 * as the surname: the system does not guess which part is the family name.
 * Retracted articles stay in: their DOIs must lead somewhere, and the retraction
 * notice points to them.
 * @param {object} data
 * @param {object} data.journal
 * @param {object[]} data.articles  public records
 * @param {object[]} [data.notices]  their corrections and retractions
 * @param {object} [data.settings]  the journal's DOI settings: prefix, crossmark_policy
 * @param {object[]} [data.funders]  [{submission_id, funders}]
 * @param {object[]} [data.referenceDois]  confirmed: [{submission_id, reference_id, doi}]
 * @param {object[]} [data.preprints]  public records, to say which article had which
 * @param {object[]} [data.preprintVersions]
 * @returns {{xml: string, count: number, left: {title: string, reason: string}[],
 *   notes: {title: string, messages: string[]}[],
 *   items: {submission_id: string, notice_id: string|null, doi: string}[]}}
 *   `left` is what was not included; `notes` what an included record lacks.
 */
export function crossrefXml({journal, articles, notices = [], settings = null, funders = [], referenceDois = [],
	preprints = [], preprintVersions = []}, base,
	{depositor, email, registrant, batch = `pj-${Date.now()}`, now = new Date()}) {
	requireDepositor(base, {depositor, email, registrant, batch});
	if (!journal.issn) throw new Error('add the journal ISSN first');
	const policy = depositDoi(settings?.crossmark_policy);
	const prefix = settings?.prefix;
	const left = [];
	const notes = [];
	const items = [];
	const records = [];
	/** Remarks about one record, kept only if it has any */
	const remarks = (title) => {
		const messages = [];
		return {
			say: (message) => messages.includes(message) || messages.push(message),
			keep: () => messages.length && notes.push({title, messages}),
		};
	};
	/** Why a record cannot be registered, or its DOI */
	const registrable = (record, title, say) => {
		const doi = depositDoi(record.doi);
		if (!record.doi) left.push({title, reason: 'no DOI has been entered'});
		else if (!doi) left.push({title, reason: 'its DOI is not one Crossref can take'});
		else if (prefix && !doi.startsWith(`${prefix}/`)) {
			say(`Its DOI is not under the journal’s prefix ${prefix}; Crossref accepts only DOIs your account may register.`);
		}
		return doi;
	};
	const issue = (record, published) => (record.volume || record.issue
		? `<journal_issue>${date('publication_date', published)}${record.volume
			? `<journal_volume>${element('volume', record.volume)}</journal_volume>` : ''}${element('issue', record.issue)}</journal_issue>` : '');
	const journalRecord = (record, published, parts, language) => `<journal>
<journal_metadata>${element('full_title', journal.name)}${element('issn', journal.issn, ' media_type="electronic"')}</journal_metadata>
${issue(record, published)}
<journal_article publication_type="full_text"${language ? ` language="${language}"` : ''}>
${parts.filter(Boolean).join('\n')}
</journal_article>
</journal>`;
	/** Funding and licence sit inside Crossmark's part where there is one */
	const crossmark = (updates, programs) => (policy
		? `<crossmark><crossmark_policy>${escape(policy)}</crossmark_policy>${updates}${
			around('custom_metadata', programs)}</crossmark>` : programs);

	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	for (const a of articles) {
		const {say, keep} = remarks(a.title);
		const doi = registrable(a, a.title, say);
		if (!doi) continue;
		const page = `${base}articles/${a.submission_id}/`;
		const file = /^[a-z0-9]{1,5}$/.test(a.file_extension ?? '') ? `${page}article.${a.file_extension}` : null;
		const people = contributors(authorsOf(a), say);
		if (!people) say('No author is recorded.');
		const language = languageOf(a.language)?.code;
		const added = translationsOf(a);
		// One abstract for each language, each saying which
		const words = [abstract(a.abstract, language),
			...added.map((t) => abstract(t.abstract, t.language.code))].join('');
		if (!words) say('There is no abstract.');
		// Its only second title is for a work that is itself a translation
		if (added.some((t) => t.title)) {
			say('Titles in added languages are not sent: Crossref’s format has no place for a translation of an article’s title.');
		}
		if (added.some((t) => t.keywords.length)) say('Keywords are not part of Crossref’s format and are not sent.');
		if (!a.volume) say('No volume is recorded.');
		const own = funders.find((f) => f.submission_id === a.submission_id)?.funders ?? [];
		if (!own.length) {
			say(tidy(a.funding)
				? 'The funding statement is not sent: Crossref takes funders by name, and none are recorded for the deposit.'
				: 'No funding is recorded.');
		}
		const rights = licence(a.licence, a.published_at, say);
		if (!file) say('There is no file of the article, so no full-text or Similarity Check link is sent.');
		// Text mining is offered only under a Creative Commons licence
		const mining = file && a.file_extension === 'pdf' && licenceOf(a.licence).creative;
		const full = file ? `<collection property="crawler-based"><item crawler="similarity-check">${
			element('resource', file)}</item></collection>${mining ? `<collection property="text-mining"><item>${
			element('resource', file, ' mime_type="application/pdf"')}</item></collection>` : ''}` : '';
		const list = citations(a, new Map(referenceDois.filter((r) => r.submission_id === a.submission_id)
			.map((r) => [r.reference_id, r.doi])), say);
		if (retracted.has(a.submission_id)) {
			say('This article has been retracted. Its own details are sent unchanged; the retraction notice is what tells Crossref.');
		}
		records.push(journalRecord(a, a.published_at, [
			`<titles>${element('title', a.title)}</titles>`,
			people,
			words,
			date('publication_date', a.published_at),
			a.accepted_on ? date('acceptance_date', a.accepted_on) : '',
			place(a, say),
			crossmark('', funding(own) + rights),
			// The preprint versions of this article, where they have DOIs
			relations(preprintsWith(preprints, preprintVersions).filter((p) => p.article_id === a.submission_id)
				.flatMap((p) => p.versions).map((v) => depositDoi(v.doi)).filter(Boolean).map((d) => ['hasPreprint', d])),
			`<doi_data>${element('doi', doi)}${element('resource', page)}${full}</doi_data>`,
			list,
		], language));
		items.push({submission_id: a.submission_id, notice_id: null, doi});
		keep();
	}

	for (const notice of notices) {
		const a = articles.find((x) => x.submission_id === notice.submission_id);
		if (!a || !Object.hasOwn(NOTICE, notice.kind)) continue;
		const title = `${NOTICE[notice.kind]}: ${a.title}`;
		const {say, keep} = remarks(title);
		const doi = registrable(notice, title, say);
		if (!doi) continue;
		const people = contributors(notice.author_details ?? [], say);
		if (!people) say('No authors are recorded for this notice.');
		const rights = licence(notice.licence, notice.published_at, say);
		const about = depositDoi(a.doi);
		let updates = '';
		if (!about) {
			say('The article it is about has no DOI, so Crossref is not told which article this notice changes.');
		} else if (!policy) {
			say('Crossref is not told which article this notice changes: that is done through Crossmark, which needs the DOI of your update policy.');
		} else {
			updates = `<updates><update type="${notice.kind}" date="${iso(notice.published_at)}">${escape(about)}</update></updates>`;
		}
		say('Its DOI leads to the article’s page, where the notice is shown; that page does not show the notice’s DOI.');
		records.push(journalRecord(notice, notice.published_at, [
			`<titles>${element('title', title)}</titles>`,
			people,
			date('publication_date', notice.published_at),
			place(notice, say),
			crossmark(updates, rights),
			`<doi_data>${element('doi', doi)}${element('resource', `${base}articles/${a.submission_id}/`)}</doi_data>`,
		]));
		items.push({submission_id: a.submission_id, notice_id: notice.id, doi});
		keep();
	}
	if (!records.length) throw new Error('no article has a DOI to register');
	if (policy) {
		notes.unshift({title: journal.name, messages: [
			'Crossref asks journals that use Crossmark to show its button on every article page and PDF; these pages do not add it.']});
	}
	return {xml: envelope(records, {depositor, email, registrant, batch, now}),
		count: records.length, left, notes, items};
}

/**
 * Crossref deposit XML for preprints: posted content of type preprint, one record
 * for each version that has a DOI. Crossref takes no other kind of record in the
 * same file, so this is never part of the journal's own deposit. Each later
 * version says it is a version of the one before; once the article is published
 * and has a DOI, each says it is a preprint of it. A withdrawn preprint is sent
 * with its status and reason, without abstract or licence.
 * @param {object} data journal, preprints, versions, articles (public records),
 *   settings (the journal's DOI settings)
 * @returns as crossrefXml, with items [{preprint_id, number, doi}]
 */
export function preprintXml({journal, preprints, versions, articles = [], settings = null}, base,
	{depositor, email, registrant, batch = `pj-${Date.now()}`, now = new Date()}) {
	requireDepositor(base, {depositor, email, registrant, batch});
	const prefix = settings?.prefix;
	const left = [];
	const notes = [];
	const items = [];
	const records = [];
	for (const p of preprintsWith(preprints, versions)) {
		const article = articles.find((a) => a.submission_id === p.article_id);
		const published = article ? depositDoi(article.doi) : null;
		let before = null;
		for (const v of p.versions) {
			const title = `Preprint, version ${v.number}: ${v.title}`;
			const doi = depositDoi(v.doi);
			if (!doi) {
				left.push({title, reason: v.doi ? 'its DOI is not one Crossref can take' : 'no DOI has been entered'});
				continue;
			}
			const messages = [];
			const say = (message) => messages.includes(message) || messages.push(message);
			if (prefix && !doi.startsWith(`${prefix}/`)) {
				say(`Its DOI is not under the journal’s prefix ${prefix}; Crossref accepts only DOIs your account may register.`);
			}
			const gone = Boolean(p.withdrawn_at);
			const language = languageOf(v.language)?.code;
			const people = contributors(authorsOf(v), say);
			const words = gone ? '' : [abstract(v.abstract, language),
				...translationsOf(v).map((t) => abstract(t.abstract, t.language.code))].join('');
			if (!gone && !words) say('There is no abstract.');
			const found = gone ? null : licenceOf(v.licence);
			if (found && !found.url) say('The licence has no web address that can be told from what is recorded, so no licence is sent.');
			if (!gone && (v.funding || v.funders?.length)) {
				say('Funding of preprints is not sent.');
			}
			if (v.number > 1 && !before) say('No earlier version has a DOI, so no link between versions is sent.');
			if (article && !published) say('The published article has no DOI, so Crossref is not told that this is its preprint.');
			const related = [...(before ? [['isVersionOf', before]] : []),
				...(published ? [['isPreprintOf', published]] : [])];
			records.push(`<posted_content type="preprint"${language ? ` language="${language}"` : ''}>
${[people,
		`<titles>${element('title', v.title)}</titles>`,
		date('posted_date', v.posted_at),
		gone ? `<status type="withdrawn" date="${iso(p.withdrawn_at)}">${element('description', p.withdrawal_reason)}</status>` : '',
		words,
		found?.url ? `<ai:program name="AccessIndicators"><ai:license_ref>${escape(found.url)}</ai:license_ref></ai:program>` : '',
		relations(related),
		`<version_info>${element('version', String(v.number))}</version_info>`,
		`<doi_data>${element('doi', doi)}${element('resource', `${base}${preprintPath(p.id, v.number)}`)}</doi_data>`,
	].filter(Boolean).join('\n')}
</posted_content>`);
			items.push({preprint_id: p.id, number: v.number, doi});
			if (messages.length) notes.push({title, messages});
			before = doi;
		}
	}
	if (!records.length) throw new Error(`${journal.name} has no preprint with a DOI to register`);
	return {xml: envelope(records, {depositor, email, registrant, batch, now}),
		count: records.length, left, notes, items};
}
