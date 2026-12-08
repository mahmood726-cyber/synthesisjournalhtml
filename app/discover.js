// What search engines, Google Scholar, reference managers and other services read
// on and beside an article's page. Everything comes from the published record;
// what is not recorded is left out.
//
// Sources, read on 28 November 2026: scholar.google.com/intl/en/scholar/
// inclusion.html; developers.google.com/search/docs/appearance/structured-data/
// article; signposting.org/FAIR (level 1).

import {languageOf, translationsOf} from './languages.js';

const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
const one = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const people = (article) => (article.author_details?.length ? article.author_details
	: article.authors.map((name) => ({name})));

/** The standard address of a licence, only where the recorded words name one exactly */
export function licenceAddress(licence) {
	const words = one(licence);
	if (/^https:\/\/[^\s"<>]+$/.test(words)) return words;
	const cc = /^CC[ -](BY(?:-NC)?(?:-(?:SA|ND))?)[ -](4\.0|3\.0)$/i.exec(words);
	if (cc) return `https://spdx.org/licenses/CC-${cc[1].toUpperCase()}-${cc[2]}`;
	return /^CC0(?:[ -]1\.0)?$/i.test(words) ? 'https://spdx.org/licenses/CC0-1.0' : '';
}

const doiAddress = (article) => (article.doi ? `https://doi.org/${encodeURI(String(article.doi).toWellFormed())}` : '');
const orcidAddress = (author) => (author.orcid ? `https://orcid.org/${author.orcid}` : '');

/** schema.org's description of the article, for search engines */
export function structuredData(journal, article, title, address) {
	const publisher = one(String(journal.about?.publisher ?? '').split('\n')[0]);
	let within = {'@type': 'Periodical', name: journal.name, ...(journal.issn ? {issn: journal.issn} : {})};
	if (article.volume) within = {'@type': 'PublicationVolume', volumeNumber: article.volume, isPartOf: within};
	if (article.issue) within = {'@type': 'PublicationIssue', issueNumber: article.issue, isPartOf: within};
	const language = languageOf(article.language)?.code;
	// Words in further languages, each saying which, as JSON-LD writes them
	const added = translationsOf(article);
	const said = (key) => added.flatMap((t) => [t[key]].flat().filter(Boolean)
		.map((value) => ({'@value': key === 'abstract' ? one(value) : value, '@language': t.language.code})));
	const titles = said('title');
	const abstracts = [...(article.abstract ? [one(article.abstract)] : []), ...said('abstract')];
	const words = [...(article.keywords?.length ? [article.keywords.join(', ')] : []), ...said('keywords')];
	const either = (list) => (list.length === 1 && typeof list[0] === 'string' ? list[0] : list);
	const data = {
		'@context': 'https://schema.org', '@type': 'ScholarlyArticle', headline: title, url: address,
		datePublished: day(article.published_at),
		author: people(article).map((a) => ({'@type': 'Person', name: a.name,
			...(a.family_name ? {familyName: a.family_name} : {}),
			...(a.family_name && a.given_names ? {givenName: a.given_names} : {}),
			...(a.orcid ? {url: orcidAddress(a), identifier: orcidAddress(a)} : {}),
			...(a.affiliation ? {affiliation: {'@type': 'Organization', name: a.affiliation}} : {})})),
		isPartOf: within, isAccessibleForFree: true,
		...(language ? {inLanguage: language} : {}),
		...(titles.length ? {alternativeHeadline: titles} : {}),
		...(abstracts.length ? {abstract: either(abstracts)} : {}),
		...(words.length ? {keywords: either(words)} : {}),
		...(article.first_page ? {pageStart: article.first_page} : article.elocation_id ? {pagination: article.elocation_id} : {}),
		...(article.last_page ? {pageEnd: article.last_page} : {}),
		...(article.doi ? {sameAs: doiAddress(article), identifier: doiAddress(article)} : {}),
		...(licenceAddress(article.licence) ? {license: licenceAddress(article.licence)} : {}),
		...(publisher ? {publisher: {'@type': 'Organization', name: publisher}} : {}),
		...(article.file_extension === 'pdf' ? {encoding: {'@type': 'MediaObject',
			encodingFormat: 'application/pdf', contentUrl: `${address}article.pdf`}} : {}),
	};
	// Nothing in it can end the block it is placed in
	return `<script type="application/ld+json">${JSON.stringify(data)
		.replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}</script>\n`;
}

/**
 * Further lines for the page's head: Scholar's other tags, previews for sharing,
 * and typed links that say where the identifier, files and citations are.
 * @param {(value: string) => string} escape
 */
export function headLinks(journal, article, title, address, escape) {
	const meta = (key, name, value, lang) => (value
		? `<meta ${key}="${name}" content="${escape(value)}"${lang ? ` lang="${lang}"` : ''}>\n` : '');
	const language = languageOf(article.language)?.code;
	const link = (rel, href, type) => (href
		? `<link rel="${rel}" href="${escape(href)}"${type ? ` type="${type}"` : ''}>\n` : '');
	const publisher = one(String(journal.about?.publisher ?? '').split('\n')[0]);
	const summary = one(article.abstract).slice(0, 300);
	return meta('name', 'citation_abstract_html_url', address)
		// All of the journal's articles are open access: the tag is present and empty, as the tag set defines it
		+ '<meta name="citation_fulltext_world_readable" content="">\n'
		+ (article.full_text ? meta('name', 'citation_fulltext_html_url', address) : '')
		+ meta('name', 'citation_online_date', day(article.published_at).replaceAll('-', '/'))
		+ meta('name', 'citation_publisher', publisher)
		// Only one citation_title and one author list are given: Scholar reads
		// further ones as further articles' details
		+ translationsOf(article).flatMap((t) => t.keywords.map((word) =>
			meta('name', 'citation_keywords', word, t.language.code))).join('')
		+ meta('name', 'description', summary, language)
		+ meta('property', 'og:type', 'article') + meta('property', 'og:title', title)
		+ meta('property', 'og:url', address) + meta('property', 'og:site_name', journal.name)
		+ meta('property', 'og:description', summary) + meta('name', 'twitter:card', 'summary')
		+ link('cite-as', doiAddress(article))
		+ link('type', 'https://schema.org/ScholarlyArticle') + link('type', 'https://schema.org/AboutPage')
		+ link('describedby', `${address}citation.bib`, 'application/x-bibtex')
		+ link('describedby', `${address}citation.json`, 'application/vnd.citationstyles.csl+json')
		+ link('describedby', `${address}citation.ris`, 'application/x-research-info-systems')
		+ (article.file_extension === 'pdf' ? link('item', `${address}article.pdf`, 'application/pdf') : '')
		+ people(article).map((a) => link('author', orcidAddress(a))).join('')
		+ link('license', licenceAddress(article.licence));
}

/** The citation as BibTeX */
export function bibtex(journal, article, address) {
	// Characters with a special meaning there are written so that they print
	const safe = (value) => one(value).replace(/[\\{}]/g, ' ').replace(/([%&#_$])/g, '\\$1')
		.replace(/[\u0000-\u001f]/g, '');
	const authors = people(article).map((a) => (a.family_name && a.given_names
		? `${safe(a.family_name)}, ${safe(a.given_names)}`
		// Braces keep a name that is not recorded in parts as it is
		: `{${safe(a.name)}}`)).join(' and ');
	const year = day(article.published_at).slice(0, 4);
	const rows = [['title', `{${safe(article.title)}}`], ['author', authors], ['journal', safe(journal.name)],
		['year', year], ['volume', safe(article.volume)], ['number', safe(article.issue)],
		['pages', article.first_page ? `${safe(article.first_page)}${article.last_page ? `--${safe(article.last_page)}` : ''}` : safe(article.elocation_id)],
		['doi', one(article.doi)], ['issn', safe(journal.issn)], ['url', address],
		['language', languageOf(article.language)?.code ?? '']]
		.filter(([, value]) => value);
	return `@article{${`a${year}_${String(article.submission_id).replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}`},\n${
		rows.map(([key, value]) => `  ${key} = {${value}}`).join(',\n')}\n}\n`;
}

/** The citation as CSL JSON, which most reference tools read */
export function cslJson(journal, article, address) {
	const date = day(article.published_at);
	const entry = {
		id: article.submission_id, type: 'article-journal', title: one(article.title),
		author: people(article).map((a) => ({
			...(a.family_name ? {family: a.family_name, ...(a.given_names ? {given: a.given_names} : {})}
				: {literal: a.name}),
			...(a.orcid ? {ORCID: orcidAddress(a)} : {})})),
		'container-title': journal.name, URL: address,
		...(date ? {issued: {'date-parts': [date.split('-').map(Number)]}} : {}),
		...(journal.issn ? {ISSN: journal.issn} : {}),
		...(article.volume ? {volume: article.volume} : {}), ...(article.issue ? {issue: article.issue} : {}),
		...(article.first_page ? {page: `${article.first_page}${article.last_page ? `-${article.last_page}` : ''}`}
			: article.elocation_id ? {page: article.elocation_id} : {}),
		...(article.doi ? {DOI: article.doi} : {}),
		...(article.abstract ? {abstract: one(article.abstract)} : {}),
		...(languageOf(article.language) ? {language: article.language} : {}),
	};
	return `${JSON.stringify([entry], null, 2)}\n`;
}
