// Reads the files made by OJS's "Native XML" export (OJS 3.3 to 3.5) into plain
// records. Nothing is guessed: what is missing stays empty and is reported.

import {languageOf, MOST_ADDED} from './languages.js';

const NS = 'http://pkp.sfu.ca';
const PUBLISHED = '3';
const TYPES = ['pdf', 'docx', 'odt', 'rtf', 'txt'];

const children = (node, name) => [...(node?.childNodes ?? [])].filter(
	(c) => c.nodeType === 1 && c.localName === name && c.namespaceURI === NS);
const child = (node, name) => children(node, name)[0];
const text = (node) => (node?.textContent ?? '').trim();

/** The wanted language if present, otherwise the first that has any text */
function localised(node, name, locale) {
	const all = children(node, name).filter((n) => text(n));
	const match = all.find((n) => n.getAttribute('locale') === locale)
		?? all.find((n) => n.getAttribute('locale')?.startsWith(locale.slice(0, 2)));
	return text(match ?? all[0]);
}

/** OJS stores titles and abstracts as small pieces of HTML */
function plain(html, DOMParser) {
	if (!html) return '';
	const marked = html.replace(/<\s*(br)\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n\n');
	const body = new DOMParser().parseFromString(marked, 'text/html').body;
	return body.textContent.replace(/ /g, ' ').replace(/[ \t]+/g, ' ')
		.replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function orcid(value) {
	const id = value.replace(/^https?:\/\/(sandbox\.)?orcid\.org\//i, '').toUpperCase();
	return /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id) ? id : '';
}

function author(node, locale, DOMParser) {
	// The export holds the two parts of a name apart, so both are kept
	const [given, family] = ['givenname', 'familyname'].map((part) => localised(node, part, locale));
	const name = [given, family].filter(Boolean).join(' ');
	// 3.5 writes <affiliation><name/></affiliation> or <rorAffiliation>; older
	// releases write the text straight into <affiliation>
	const affiliations = [...children(node, 'affiliation'), ...children(node, 'rorAffiliation')]
		.map((a) => (child(a, 'name') ? localised(a, 'name', locale) : text(a)))
		.filter(Boolean);
	const email = text(child(node, 'email')).toLowerCase();
	return {
		name: plain(name, DOMParser),
		givenNames: plain(given, DOMParser),
		familyName: plain(family, DOMParser),
		email: /^[!-~]+@[!-~]+$/.test(email) ? email : '',
		affiliation: [...new Set(affiliations)].join('; ').slice(0, 300),
		orcid: orcid(text(child(node, 'orcid'))),
		seq: Number(node.getAttribute('seq') ?? 0),
	};
}

/** The stored file behind a galley, as bytes */
function fileFor(article, publication, locale) {
	const files = new Map(children(article, 'submission_file').map((f) => [f.getAttribute('id'), f]));
	const choices = children(publication, 'article_galley').flatMap((galley) => {
		const ref = child(galley, 'submission_file_ref')?.getAttribute('id');
		const record = files.get(ref);
		if (!record) return [];
		const stored = children(record, 'file');
		const current = stored.find((f) => f.getAttribute('id') === record.getAttribute('file_id'))
			?? stored[stored.length - 1];
		const embed = child(current, 'embed');
		if (!embed || embed.getAttribute('encoding') !== 'base64') return [];
		const filename = localised(record, 'name', locale);
		const extension = (current.getAttribute('extension') || filename.split('.').pop() || '').toLowerCase();
		return [{extension, embed, sameLanguage: galley.getAttribute('locale') === locale}];
	}).filter((c) => TYPES.includes(c.extension))
		// PDF first, then the publication's language
		.sort((a, b) => TYPES.indexOf(a.extension) - TYPES.indexOf(b.extension) || b.sameLanguage - a.sameLanguage);
	const [best] = choices;
	if (!best) return null;
	const binary = atob(text(best.embed).replace(/\s+/g, ''));
	return {extension: best.extension, bytes: Uint8Array.from(binary, (c) => c.charCodeAt(0))};
}

/** "fr_CA", "pt-BR", "zh_Hans" and "sr@latin" all begin with the language */
const codeOf = (locale) => String(locale ?? '').split(/[_@-]/)[0].toLowerCase();

/** Without the control and direction-changing characters the journal refuses */
const usable = (text) => text.replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFFFE\uFFFF]/g, ' ').trim();

/**
 * The publication's language as the export states it, and its title, abstract
 * and keywords in other languages. Nothing is guessed: a language the export does
 * not state, or that the texts taken do not match, is left unrecorded.
 */
function languagesOf(stated, publication, DOMParser, notes) {
	const none = {language: '', translations: []};
	const texts = (name) => children(publication, name).filter((n) => text(n));
	const main = codeOf(stated);
	const others = [...new Set([...texts('title'), ...texts('abstract'), ...texts('keywords')]
		.map((n) => codeOf(n.getAttribute('locale'))).filter((code) => code && code !== main))];
	const matches = (name) => !texts(name).length || texts(name).some((n) => codeOf(n.getAttribute('locale')) === main);
	if (!languageOf(main) || !matches('title') || !matches('abstract')) {
		if (stated && !languageOf(main)) notes.push(`its language “${stated.slice(0, 20)}” is not one offered here, so no language is recorded`);
		else if (stated) notes.push('its title or abstract is only in another language than the one it states, so no language is recorded');
		if (others.length) notes.push('titles and abstracts in further languages are left out');
		return none;
	}
	const translations = [];
	for (const code of others) {
		if (!languageOf(code)) {
			notes.push(`the text in “${code.slice(0, 20)}” is left out: that language is not one offered here`);
			continue;
		}
		const first = (name) => {
			const found = texts(name).find((n) => codeOf(n.getAttribute('locale')) === code);
			return found ? text(found) : '';
		};
		const start = [first('prefix'), first('title')].filter(Boolean);
		const named = start.length === 2 && start[1].startsWith(start[0]) ? start[1] : start.join(' ');
		const whole = first('title') ? [named, first('subtitle')].filter(Boolean).join(': ') : '';
		let title = usable(plain(whole, DOMParser)).replace(/\s+/g, ' ');
		let abstract = usable(plain(first('abstract'), DOMParser));
		if (title.length > 500) {
			title = '';
			notes.push(`the title in “${code}” is longer than 500 characters and is left out`);
		}
		if (abstract.length > 10000) {
			abstract = '';
			notes.push(`the abstract in “${code}” is longer than 10,000 characters and is left out`);
		}
		const words = [...new Set(texts('keywords').filter((n) => codeOf(n.getAttribute('locale')) === code)
			.flatMap((n) => children(n, 'keyword'))
			// 3.5 may hold the word in a <name> of its own
			.map((k) => usable(text(child(k, 'name') ?? k)).replace(/\s+/g, ' ')).filter(Boolean))];
		const keywords = words.filter((word) => word.length <= 80).slice(0, 10);
		if (keywords.length < words.length) notes.push(`some keywords in “${code}” are left out: at most ten, of 80 characters each`);
		if (title || abstract || keywords.length) translations.push({language: code, title, abstract, keywords});
	}
	if (translations.length > MOST_ADDED) notes.push(`only the first ${MOST_ADDED} further languages are taken`);
	return {language: main, translations: translations.slice(0, MOST_ADDED)};
}

function readArticle(node, DOMParser) {
	const publications = children(node, 'publication');
	const published = publications.filter((p) => p.getAttribute('status') === PUBLISHED)
		.sort((a, b) => Number(b.getAttribute('version')) - Number(a.getAttribute('version')));
	const sourceId = children(node, 'id').find((i) => i.getAttribute('type') === 'internal');
	const id = text(sourceId) || node.getAttribute('current_publication_id') || '';
	const any = published[0] ?? publications[publications.length - 1];
	const locale = node.getAttribute('locale') || child(any, 'title')?.getAttribute('locale') || 'en';
	const title = [localised(any, 'prefix', locale), localised(any, 'title', locale)].filter(Boolean);
	// Some titles already begin with their prefix
	const main = title.length === 2 && title[1].startsWith(title[0]) ? title[1] : title.join(' ');
	const subtitle = localised(any, 'subtitle', locale);
	const heading = plain(subtitle ? `${main}: ${subtitle}` : main, DOMParser);
	if (!published.length) return {id, title: heading, skip: 'not published in OJS'};

	const p = published[0];
	const ids = children(p, 'id');
	const doi = text(ids.find((i) => i.getAttribute('type') === 'doi'));
	// Bounded and with single spaces, so a hostile value cannot stall the pattern
	const pages = text(child(p, 'pages')).slice(0, 100).replace(/\s+/g, ' ')
		.match(/^([\w.]+)(?: ?[-–—]+ ?([\w.]+))?$/);
	const issue = child(p, 'issue_identification');
	const authors = children(child(p, 'authors'), 'author').map((a) => author(a, locale, DOMParser))
		.sort((a, b) => a.seq - b.seq);
	const record = {
		id,
		title: heading,
		abstract: plain(localised(p, 'abstract', locale), DOMParser),
		published: p.getAttribute('date_published') || '',
		urlPath: p.getAttribute('url_path') || '',
		volume: text(child(issue, 'volume')),
		issue: text(child(issue, 'number')),
		firstPage: pages?.[1] ?? '',
		lastPage: pages?.[2] ?? '',
		doi: /^10\.\d{4,9}\/[!-~]+$/.test(doi) ? doi : '',
		licence: text(child(p, 'licenseUrl')),
		authors,
		file: fileFor(node, p, locale),
		notes: [],
	};
	Object.assign(record, languagesOf(node.getAttribute('locale') || p.getAttribute('locale') || '', p, DOMParser,
		record.notes));
	if (doi && !record.doi) record.notes.push('the DOI is malformed and was left out');
	if (!record.file) record.notes.push('no file is embedded, so readers get no download');
	if (!record.licence) record.notes.push('no licence is stated');
	const problem = !record.title ? 'it has no title'
		: !record.published ? 'it has no publication date'
			: !authors.length ? 'it has no authors'
				: authors.some((a) => !a.name) ? 'an author has no name'
					: !record.id ? 'it has no identifier' : null;
	return problem ? {id, title: heading, skip: problem} : record;
}

/** Whether the file declares a document type, which an OJS export never does */
function declaresType(xml) {
	// Only spaces, comments and instructions may come before such a declaration
	const before = /\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/y;
	let at = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
	for (before.lastIndex = at; before.exec(xml); at = before.lastIndex);
	return /^<!DOCTYPE/i.test(xml.slice(at, at + 9));
}

/**
 * @param {string} xml  the contents of one export file
 * @param {typeof globalThis.DOMParser} [Parser]
 */
export function readExport(xml, Parser = globalThis.DOMParser) {
	if (declaresType(xml)) throw new Error('this file is not an OJS export');
	const document = new Parser().parseFromString(xml, 'application/xml');
	if (document.getElementsByTagName('parsererror').length) {
		throw new Error('this file is damaged or incomplete; export it again');
	}
	const articles = [...document.getElementsByTagNameNS(NS, 'article')];
	if (!articles.length) {
		throw new Error('no articles found; in OJS use Tools, Native XML Plugin, then Export Articles or Issues');
	}
	return articles.map((a) => readArticle(a, Parser));
}
