// Files an editor uploads to DOAJ (article XML) and to Crossref (DOI deposit).
// Both are built from the public record only. Missing facts are reported, never
// filled in.
import {nameParts} from './xml/common.js';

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
 * @param {string} language three-letter code, for example "eng"
 */
export function doajXml({journal, articles, notices = []}, base, language = 'eng') {
	requireBase(base);
	if (!journal.issn) throw new Error('DOAJ identifies a journal by its ISSN; add it first');
	if (!/^[a-z]{3}$/.test(language)) throw new Error('give the language as three letters, for example eng');
	const {ready, left} = sift(articles, notices, () => null);
	const records = ready.map((a) => {
		const authors = authorsOf(a);
		const places = [...new Set(authors.map((x) => x.affiliation).filter(Boolean))];
		return `<record>
${element('language', language)}
${element('publisher', journal.about?.publisher?.split('\n')[0])}
${element('journalTitle', journal.name)}
${element('issn', journal.issn)}
${element('publicationDate', iso(a.published_at))}
${element('volume', a.volume)}${element('issue', a.issue)}
${element('startPage', a.first_page)}${element('endPage', a.last_page)}
${element('doi', a.doi)}
${element('publisherRecordId', a.submission_id)}
${element('title', a.title, ` language="${language}"`)}
<authors>
${authors.map((x) => `<author>${element('name', x.name)}${x.affiliation
		? `<affiliationId>${places.indexOf(x.affiliation) + 1}</affiliationId>` : ''}${x.orcid
		? element('orcid_id', `https://orcid.org/${x.orcid}`) : ''}</author>`).join('\n')}
</authors>
${places.length ? `<affiliationsList>${places.map((p, i) => element('affiliationName', p, ` affiliationId="${i + 1}"`)).join('')}</affiliationsList>` : ''}
${element('abstract', a.abstract, ` language="${language}"`)}
${element('fullTextUrl', `${base}articles/${a.submission_id}/`, ' format="html"')}
</record>`;
	});
	if (!records.length) throw new Error('there are no articles to send');
	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<records>\n${records.join('\n')}\n</records>\n`;
	return {xml: xml.replace(/\n{2,}/g, '\n'), count: records.length, left};
}

/**
 * Crossref deposit XML, schema 5.3.1. Only articles that already have a DOI
 * assigned under the journal's own prefix are included.
 * A name is sent in parts only where they are recorded; otherwise the full name
 * is sent as the surname: the system does not guess which part is the family name.
 */
export function crossrefXml({journal, articles, notices = []}, base,
	{depositor, email, registrant, batch = `pj-${Date.now()}`, now = new Date()}) {
	requireBase(base);
	if (!depositor || !registrant || !/^[!-~]+@[!-~]+$/.test(email ?? '')) {
		throw new Error('give the depositor name, registrant and a contact e-mail');
	}
	if (!journal.issn) throw new Error('add the journal ISSN first');
	if (batch.length < 4 || batch.length > 100) throw new Error('the batch name needs 4 to 100 characters');
	const {ready, left} = sift(articles, notices, (a) => (a.doi ? null : 'no DOI has been entered'));
	if (!ready.length) throw new Error('no article has a DOI to register');
	// Parts are used only when together they hold the name: a family name alone
	// would lose the rest of it
	const name = (x) => {
		const {kind, family, given} = nameParts(x);
		return kind === 'both' || kind === 'single'
			? element('given_name', given.slice(0, 60)) + element('surname', family.slice(0, 60))
			: element('surname', x.name.slice(0, 60));
	};
	const person = (x, i) => `<person_name sequence="${i ? 'additional' : 'first'}" contributor_role="author">${name(x)}${x.affiliation
		? `<affiliations><institution>${element('institution_name', x.affiliation)}</institution></affiliations>` : ''}${x.orcid
		? element('ORCID', `https://orcid.org/${x.orcid}`) : ''}</person_name>`;
	const date = (value) => {
		const [year, month, day] = iso(value).split('-');
		return `<publication_date media_type="online"><month>${month}</month><day>${day}</day><year>${year}</year></publication_date>`;
	};
	const journals = ready.map((a) => `<journal>
<journal_metadata>${element('full_title', journal.name)}${element('issn', journal.issn, ' media_type="electronic"')}</journal_metadata>
${a.volume || a.issue ? `<journal_issue>${date(a.published_at)}${a.volume
		? `<journal_volume>${element('volume', a.volume)}</journal_volume>` : ''}${element('issue', a.issue)}</journal_issue>` : ''}
<journal_article publication_type="full_text">
<titles>${element('title', a.title)}</titles>
<contributors>${authorsOf(a).map(person).join('')}</contributors>
${a.abstract ? `<jats:abstract>${a.abstract.split(/\n{2,}/).map((p) => element('jats:p', p)).join('')}</jats:abstract>` : ''}
${date(a.published_at)}
${a.first_page ? `<pages>${element('first_page', a.first_page)}${element('last_page', a.last_page)}</pages>` : ''}
<doi_data>${element('doi', a.doi)}${element('resource', `${base}articles/${a.submission_id}/`)}</doi_data>
</journal_article>
</journal>`);
	const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<doi_batch xmlns="http://www.crossref.org/schema/5.3.1" xmlns:jats="http://www.ncbi.nlm.nih.gov/JATS1" version="5.3.1">
<head>${element('doi_batch_id', batch)}<timestamp>${stamp}</timestamp>
<depositor>${element('depositor_name', depositor)}${element('email_address', email)}</depositor>
${element('registrant', registrant)}</head>
<body>
${journals.join('\n')}
</body>
</doi_batch>
`;
	return {xml: xml.replace(/\n{2,}/g, '\n'), count: journals.length, left};
}
