// The file a publisher sends to PubMed (ArticleSet), for journals the US
// National Library of Medicine has accepted. An article that cannot be sent
// honestly is left out with the reason; nothing is guessed.
import {escape, tidy, element, holding, dateParts, abstractParts, keywordsOf, authorsOf, nameParts,
	doiOf, orcidOf, issnOf, publisherOf, kindOf} from './common.js';

const DOCTYPE = '<!DOCTYPE ArticleSet PUBLIC "-//NLM//DTD PubMed 2.0//EN" '
	+ '"http://www.ncbi.nlm.nih.gov:80/entrez/query/static/PubMed.dtd">';

const lines = (...parts) => parts.flat(Infinity).filter(Boolean).join('\n');
const block = (name, parts, attributes) => {
	const inner = lines(parts);
	return inner ? element(name, `\n${inner}\n`, attributes) : '';
};

/** Why one article cannot be sent, or null */
function reason(article, retracted) {
	if (retracted.has(article.submission_id)) return 'it has been retracted';
	if (!tidy(article.title)) return 'it has no title';
	if (!dateParts(article.published_at)) return 'no publication date is recorded';
	const authors = authorsOf(article);
	if (!authors.length) return 'no author is recorded';
	for (const author of authors) {
		const {kind, name} = nameParts(author);
		if (kind === 'unsplit' || kind === 'given-only') return `no family name is recorded for ${name}`;
		if (kind === 'no-given') return `no given names are recorded for ${name}`;
	}
	return null;
}

const date = (value, status) => {
	const d = dateParts(value);
	return d ? element('PubDate', element('Year', d.year) + element('Month', d.month) + element('Day', d.day),
		{PubStatus: status}) : '';
};

function author(record) {
	const {kind, family, given} = nameParts(record);
	const orcid = orcidOf(record.orcid);
	return element('Author', [
		// A person with one name has it as the last name, and says there is no other
		kind === 'single' ? element('FirstName', '', {EmptyYN: 'Y'}) : holding('FirstName', given),
		holding('LastName', family),
		tidy(record.affiliation) ? element('AffiliationInfo', holding('Affiliation', record.affiliation)) : '',
		orcid ? element('Identifier', orcid, {Source: 'ORCID'}) : '',
	].join(''));
}

function references(article) {
	const list = (article.full_text?.references ?? []).filter((r) => tidy(r?.text));
	return block('ReferenceList', list.map((r) => {
		const ids = [
			holding('ArticleId', doiOf(r.doi), {IdType: 'doi'}),
			holding('ArticleId', /^\d{1,9}$/.test(r.pmid ?? '') ? r.pmid : '', {IdType: 'pubmed'}),
		].join('');
		return element('Reference', holding('Citation', r.text) + (ids ? element('ArticleIdList', ids) : ''));
	}));
}

/** A structured abstract keeps its labels; otherwise plain text, a blank line between parts */
function abstract(text) {
	const parts = abstractParts(text);
	if (!parts.length) return '';
	return parts[0].label
		? block('Abstract', parts.map((p) => element('AbstractText', escape(p.text), {Label: p.label})))
		: element('Abstract', escape(parts.map((p) => p.text).join('\n\n')));
}

function record(journal, article, publisher) {
	const doi = doiOf(article.doi);
	const year = dateParts(article.published_at).year;
	const holder = tidy(article.copyright_holder ?? journal.copyright_holder);
	const statement = tidy(article.copyright_statement) || (holder ? `© ${year} ${holder}` : '');
	const type = kindOf(article).pubmed;
	return block('Article', [
		block('Journal', [
			holding('PublisherName', publisher),
			holding('JournalTitle', journal.name),
			holding('Issn', journal.issn),
			holding('Volume', article.volume),
			holding('Issue', article.issue),
			date(article.published_at, 'epublish'),
		]),
		element('ArticleTitle', escape(tidy(article.title))),
		holding('FirstPage', article.first_page),
		holding('LastPage', article.first_page ? article.last_page : ''),
		holding('ELocationID', doi, {EIdType: 'doi'}),
		/^[a-z]{2}$/i.test(journal.language ?? '') ? element('Language', journal.language.toUpperCase()) : '',
		block('AuthorList', authorsOf(article).map(author)),
		type ? element('PublicationType', type) : '',
		block('ArticleIdList', [
			holding('ArticleId', article.submission_id, {IdType: 'pii'}),
			holding('ArticleId', doi, {IdType: 'doi'}),
		]),
		block('History', [date(article.received_on, 'received'), date(article.accepted_on, 'accepted')]),
		abstract(article.abstract),
		statement && holding('CopyrightInformation',
			tidy(article.licence) ? `${statement}. Licence: ${tidy(article.licence)}` : statement),
		holding('CoiStatement', article.competing_interests),
		block('ObjectList', keywordsOf(article).map((word) =>
			element('Object', holding('Param', word, {Name: 'value'}), {Type: 'keyword'}))),
		references(article),
	]);
}

/**
 * @param {object} data
 * @param {object} data.journal  `copyright_holder` and `language` are used if given
 * @param {object[]} data.articles  public records
 * @param {object[]} [data.notices]  retracted articles are left out
 * @returns {{xml: string|null, count: number, left: {title: string, reason: string}[]}}
 *   `xml` is null when no article can be sent
 */
export function pubmedSet({journal, articles, notices = []}) {
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	const publisher = publisherOf(journal).name;
	const whole = !issnOf(journal.issn) ? 'the journal has no ISSN'
		: !publisher ? 'no publisher name is among the journal’s statements'
			: !tidy(journal.name) ? 'the journal has no name' : null;
	const left = [];
	const records = [];
	for (const article of articles) {
		const why = whole ?? reason(article, retracted);
		if (why) left.push({title: article.title, reason: why});
		else records.push(record(journal, article, publisher));
	}
	const xml = records.length
		? `<?xml version="1.0" encoding="UTF-8"?>\n${DOCTYPE}\n<ArticleSet>\n${records.join('\n')}\n</ArticleSet>\n`
		: null;
	return {xml, count: records.length, left};
}
