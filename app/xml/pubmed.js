// The file a publisher sends to PubMed (ArticleSet), for journals the US
// National Library of Medicine has accepted. An article that cannot be sent
// honestly is left out with the reason; nothing is guessed.
import {escape, tidy, element, holding, dateParts, abstractParts, keywordsOf, authorsOf, nameParts, familyInName,
	doiOf, orcidOf, issnOf, publisherOf, kindOf} from './common.js';
import {languageOf, translationsOf} from '../languages.js';

const DOCTYPE = '<!DOCTYPE ArticleSet PUBLIC "-//NLM//DTD PubMed 2.0//EN" '
	+ '"http://www.ncbi.nlm.nih.gov:80/entrez/query/static/PubMed.dtd">';

const lines = (...parts) => parts.flat(Infinity).filter(Boolean).join('\n');
const block = (name, parts, attributes) => {
	const inner = lines(parts);
	return inner ? element(name, `\n${inner}\n`, attributes) : '';
};

/**
 * What an article is written in (recorded on it, or else said for the whole
 * journal), and the English version added to an article that is not in English:
 * PubMed takes that one in the places for the title and abstract.
 */
function languagesOf(journal, article) {
	const main = languageOf(article.language)?.code
		?? (/^[a-z]{2}$/i.test(journal.language ?? '') ? journal.language.toLowerCase() : null);
	const added = translationsOf(article);
	const foreign = Boolean(main) && main !== 'en';
	return {main, added, foreign, english: foreign ? added.find((t) => t.language.code === 'en') : null};
}

/** Why one article cannot be sent, or null */
function reason(journal, article, retracted) {
	if (retracted.has(article.submission_id)) return 'it has been retracted';
	if (!tidy(article.title)) return 'it has no title';
	if (!dateParts(article.published_at)) return 'no publication date is recorded';
	const {main, foreign, english} = languagesOf(journal, article);
	if (foreign && !english?.title) {
		const name = languageOf(main)?.name;
		return `it is ${name ? `in ${name}` : 'not in English'} and no English title is recorded, which PubMed asks for`;
	}
	const authors = authorsOf(article);
	if (!authors.length) return 'no author is recorded';
	for (const author of authors) {
		const {kind, name, family} = nameParts(author);
		if (kind === 'unsplit' || kind === 'given-only') return `no family name is recorded for ${name}`;
		if ((kind === 'both' || kind === 'single') && !familyInName(name, family)) return `the family name recorded for ${name} does not appear in the name`;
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
function abstract(text, name = 'Abstract', attributes = {}) {
	const parts = abstractParts(text);
	if (!parts.length) return '';
	return parts[0].label
		? block(name, parts.map((p) => element('AbstractText', escape(p.text), {Label: p.label})), attributes)
		: element(name, escape(parts.map((p) => p.text).join('\n\n')), attributes);
}

/**
 * The titles and abstracts in PubMed's places: ArticleTitle and Abstract are the
 * English ones, the original title of another language is the VernacularTitle,
 * and every abstract not in English is an OtherAbstract.
 */
function said(journal, article) {
	const {main, added, foreign, english} = languagesOf(journal, article);
	const others = [...(foreign ? [{code: main, text: article.abstract}] : []),
		...added.filter((t) => t !== english).map((t) => ({code: t.language.code, text: t.abstract}))];
	return {
		language: main ? element('Language', main.toUpperCase()) : '',
		title: element('ArticleTitle', escape(tidy(foreign ? english.title : article.title))),
		original: foreign ? holding('VernacularTitle', article.title) : '',
		abstract: abstract(foreign ? english.abstract : article.abstract),
		others: others.map((o) => abstract(o.text, 'OtherAbstract', {Language: o.code.toUpperCase()})),
	};
}

function record(journal, article, publisher) {
	const doi = doiOf(article.doi);
	const year = dateParts(article.published_at).year;
	const holder = tidy(article.copyright_holder ?? journal.copyright_holder);
	const statement = tidy(article.copyright_statement) || (holder ? `© ${year} ${holder}` : '');
	const type = kindOf(article).pubmed;
	const words = said(journal, article);
	return block('Article', [
		block('Journal', [
			holding('PublisherName', publisher),
			holding('JournalTitle', journal.name),
			holding('Issn', journal.issn),
			holding('Volume', article.volume),
			holding('Issue', article.issue),
			date(article.published_at, 'epublish'),
		]),
		words.title,
		words.original,
		holding('FirstPage', article.first_page),
		holding('LastPage', article.first_page ? article.last_page : ''),
		holding('ELocationID', doi, {EIdType: 'doi'}),
		holding('ELocationID', article.first_page ? '' : article.elocation_id, {EIdType: 'pii'}),
		words.language,
		block('AuthorList', authorsOf(article).map(author)),
		type ? element('PublicationType', type) : '',
		block('ArticleIdList', [
			holding('ArticleId', article.submission_id, {IdType: 'pii'}),
			holding('ArticleId', doi, {IdType: 'doi'}),
		]),
		block('History', [date(article.received_on, 'received'), date(article.accepted_on, 'accepted')]),
		words.abstract,
		words.others,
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
 * @param {object} data.journal  `copyright_holder` is used if given, and
 *   `language` for an article that records none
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
		const why = whole ?? reason(journal, article, retracted);
		if (why) left.push({title: article.title, reason: why});
		else records.push(record(journal, article, publisher));
	}
	const xml = records.length
		? `<?xml version="1.0" encoding="UTF-8"?>\n${DOCTYPE}\n<ArticleSet>\n${records.join('\n')}\n</ArticleSet>\n`
		: null;
	return {xml, count: records.length, left};
}
