// Builds the public journal as plain files: one page per article with the citation
// tags Google Scholar reads, its download in the same folder, policy page,
// sitemap. The result works on any static web host.
import {issuesOf, issueSlug, saysWhen} from './issues.js';
import {languageOf, translationsOf, autonym} from './languages.js';
import {siteLabels} from './site-labels.js';
import {ris} from './cite.js';
import {STYLE} from './site-style.js';
import {colourRules} from './site-theme.js';
import {presence, PRESENCE_CSS} from './site-presence.js';
import {preprintSite, PREPRINT_CSS} from './site-preprints.js';
import {coverFor} from './presence.js';
import {POLICIES, policiesOf, adoptedOn, boardOf} from './policies.js';
import {articleBody, contentsOf, figuresOf, wordCount, ARTICLE_CSS} from './fulltext/html.js';
import {validateFullText, plainText} from './fulltext/model.js';
import {faviconOf, ORCID_MARK, DETAIL_CSS} from './site-details.js';
import {fontFiles} from './fonts-data.js';
import {headLinks, structuredData, bibtex, cslJson} from './discover.js';
import {declarationsHtml} from './statements.js';
import {siteLook, digest, sentences} from './site-looks.js';
import {epubFiles, hasEpub, bookDate} from './epub.js';
import {numbered, sizeOf} from './appendices.js';
import {frontDesign} from './site-front.js';
import {FRONT_STYLE} from './site-front-style.js';
import {FRONT_THUMBS} from './thumbnail.js';
import {extraLanguages, withLanguages} from './site-multilingual.js';

const escape = (value) => String(value ?? '')
	// Characters XML does not allow at all; one of them would break the news feed
	.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
	.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const iso = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
/**
 * How the pages say things: their own labels in the language the journal chose,
 * and what a record or the journal wrote marked as what it is. On the English
 * site nothing is added to words whose language is not recorded.
 */
function voice(journal) {
	const words = siteLabels(journal.about?.site_language);
	const english = words.code === 'en';
	/** What the journal or an author wrote, in a language nobody recorded */
	const theirs = english ? '' : ' lang=""';
	return {
		words,
		theirs,
		/** A label, safe for the page; the values put into it are already safe */
		say: (key, values = {}) => escape(words.t(key)).replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all),
		number: (key, count) => escape(words.n(key, count)),
		/** A date as a reader writes it, with the machine's form beside it */
		date: (value) => `<time datetime="${iso(value)}">${escape(words.date(value))}</time>`,
		/** Attributes for an article's own words: their language where recorded */
		record(article, auto = true) {
			const known = languageOf(article.language);
			return known ? ` lang="${known.code}" dir="${known.dir}"` : `${theirs}${auto ? ' dir="auto"' : ''}`;
		},
		/** A label placed among words marked as being in another language */
		label: (safe, around) => (around.includes(' lang=')
			? `<span lang="${words.code}" dir="${words.dir}">${safe}</span>` : safe),
		/** Something written by the journal, placed among labels */
		wrote: (text) => (english ? escape(text) : `<bdi lang="">${escape(text)}</bdi>`),
		/** Numbers joined by a dash keep their order in a right-to-left line */
		range: (safe) => (words.dir === 'rtl' ? `<bdi dir="ltr">${safe}</bdi>` : safe),
		/** Wording built into the system, which stays in English */
		builtIn: english ? '' : ' lang="en" dir="ltr"',
	};
}

// The statements indexes ask a journal to show
const REQUIRED = [
	['publisher', 'Publisher name and address'],
	['board', 'Editorial board: one person per line, with affiliation'],
	['review', 'Peer review: type and how it works'],
	['licence', 'Licence and copyright terms'],
	['fees', 'Author charges and waivers (or state that there are none)'],
	['access', 'Open access statement'],
	['archiving', 'Long-term archiving'],
];
export const ABOUT = [...REQUIRED,
	['scope', 'Aims and scope'],
	['address', 'Editorial office: full postal address'],
	['frequency', 'Publication schedule (how often you publish)'],
	['preservation', 'Preservation arrangements (the services you have joined)'],
	['guidelines', 'Author guidelines'],
	['news', 'News: a short note beside the articles on the front page'],
];

/** What the DOAJ application guide asks a journal website to show, and is missing */
export function missingForIndexing(journal) {
	const missing = REQUIRED.filter(([key]) => !String(journal.about?.[key] ?? '').trim()).map(([, label]) => label);
	if (!journal.issn) missing.unshift('ISSN');
	if (!journal.contact_email) missing.push('Contact address');
	return missing;
}

export const heading = (label) => label.split(':')[0].split(' (')[0];

/**
 * @param {object} p title, head, body, up (the way back to the top folder),
 *   journal, links, here (the page being shown) and front (the first page)
 */
const page = ({title, head = '', body, up = '', journal, links, here, front = false, v}) => {
	const nav = links.filter(([to]) => v.look || to !== 'feed.xml').map(([to, label]) =>
		`<a href="${up}${to}"${to === here ? ' aria-current="page"' : ''}>${v.say(label)}</a>`).join('');
	const name = front ? `<h1 class="name"${v.theirs} dir="auto">${escape(journal.name)}</h1>`
		: `<a class="name"${v.theirs} dir="auto" href="${up}index.html">${escape(journal.name)}</a>`;
	// A journal's chosen look arranges the nameplate and navigation itself
	const top = v.look ? v.look.masthead({name, nav, front, issn: journal.issn})
		: v.design.head({name, nav, up, front});
	const bottom = v.look ? `<footer class="foot"><p>${v.wrote(journal.name)}${journal.issn ? `. ISSN ${escape(journal.issn)}` : ''}</p>
<p>${journal.contact_email ? v.say('contactLine', {address: escape(journal.contact_email)}) : ''}</p>${v.design.signLinks(up)}</footer>`
		: v.design.foot({up, links});
	return `<!doctype html>
${root(v)}<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title><link rel="icon" href="${faviconOf(journal ?? {})}"><link rel="stylesheet" href="${up}style.css">
<link rel="alternate" type="application/atom+xml" title="${v.say('newArticles')}" href="${up}feed.xml">
${head}</head><body${v.look?.body(front) ?? ''}>
<a class="skip" href="#content">${v.say('skip')}</a>
${top}
${body}
${bottom}
</body></html>
`;
};

const root = ({words}) => `<html lang="${words.code}"${words.dir === 'rtl' ? ' dir="rtl"' : ''}>`;

const meta = (name, value) => (value ? `<meta name="${name}" content="${escape(value)}">\n` : '');

const OLD = /^(index\.php\/)?([A-Za-z0-9][A-Za-z0-9_-]*\/)?article\/view\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** A page left at an old address, sending readers and search engines to the new one */
const redirect = (to, title, v) => `<!doctype html>
${root(v)}<head><meta charset="utf-8"><title>${v.say('movedTitle', {title: escape(title)})}</title>
<meta http-equiv="refresh" content="0; url=${escape(to)}"><link rel="canonical" href="${escape(to)}">
</head><body><p>${v.say('movedText', {link: `<a href="${escape(to)}">${escape(to)}</a>`})}</p></body></html>
`;

export function articlePath(article) {
	return `articles/${article.submission_id}/`;
}

const names = (article) => (article.author_details?.length ? article.author_details
	: article.authors.map((name) => ({name})));

const LABEL_WORDS = 'Background|Context|Aims?|Objectives?|Purpose|Introduction|Design|Setting|Participants'
	+ '|Case presentation|Methods?|Results?|Findings|Discussion|Interpretation|Conclusions?';
const LABEL = new RegExp(`^(${LABEL_WORDS})([.:])`, 'i');
/** Where one paragraph ends: a blank line, or a new line that opens with a label */
const PARTS = new RegExp(`\\n\\s*\\n|\\n(?=[ \\t]*(?:${LABEL_WORDS})[.:])`, 'i');
/**
 * Paragraphs, with the label of a structured abstract set apart where there is
 * one. `marks` gives each one's attributes, or is a function of its words.
 */
// A label written in capitals and followed by a colon is a label even where it stands in the middle of a line
const CAPS_LABEL = new RegExp(`\\s+(?=(?:${LABEL_WORDS.toUpperCase()}):)`, 'g');
// A label that opens what follows a copied title: "Background:" or "BACKGROUND:"
const OPENING_LABEL = new RegExp(`^(?:${LABEL_WORDS})\\s*:`, 'i');
/**
 * An abstract as shown: without a copy of the title at its head. A copy is only
 * taken as one where it stands apart: the whole title on a line of its own, or
 * the title (or most of it) followed by a section label. A sentence that merely
 * begins with the words of the title is the author's and is left whole.
 */
const abstractShown = (abstract, title) => {
	const text = String(abstract ?? '');
	const head = String(title ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
	if (!head) return text;
	// Walk both together, whitespace of any kind counting as one space, and stop at the first difference
	let i = 0;
	while (/\s/.test(text[i] ?? 'x')) i++;
	let j = 0;
	while (j < head.length && i < text.length) {
		if (/\s/.test(text[i])) {
			if (head[j] !== ' ') break;
			while (/\s/.test(text[i] ?? 'x')) i++;
			j++;
		} else if (text[i].toLowerCase() === head[j]) {
			i++;
			j++;
		} else break;
	}
	if (j < Math.min(head.length, 40)) return text;
	const after = text.slice(i);
	const rest = after.replace(/^[\s.:;,-]+/, '');
	const ownLine = j === head.length && /^[ \t.:;]*\r?\n/.test(after);
	return rest.length >= 20 && (ownLine || OPENING_LABEL.test(rest)) ? rest : text;
};
const paragraphs = (text, labels = true, marks = ' dir="auto"') => escape(labels ? String(text).replace(CAPS_LABEL, '\n') : text).split(labels ? PARTS : /\n\s*\n/)
	.filter((part) => part.trim())
	.map((part) => `<p${typeof marks === 'function' ? marks(part.trim()) : marks} class="text">${
		labels ? part.trim().replace(LABEL, '<strong>$1$2</strong>') : part.trim()}</p>`).join('\n');

const CONCLUSION = /^(?:Conclusions?|Interpretation)\s*[.:]\s*/i;
// A sentence that opens an abstract by speaking of its own earlier version, not of the work
const ABOUT_VERSION = /\b(?:corrected version|this version|original (?:article|version|draft|finding)|supersedes)\b|\b(?:are|is|were|was|have been|has been) (?:now )?(?:corrected|withdrawn)\b|^(?:corrections?|erratum|editorial note)\b/i;
// How authors mark the closing sentence where they gave no labels
const CLOSING = /^(?:in conclusion|conclusions?\b|we conclude|overall,|taken together|these (?:findings|results) (?:suggest|show|indicate)|(?:(?:corrected|main|principal|key) )?findings?\s*:|(?:the )?(?:central|main|principal) (?:result|finding)\b)/i;

/**
 * What a list says of an article: its conclusion where the abstract has one that can
 * be told apart, otherwise its opening, past any note about an earlier version.
 */
function saying(abstract) {
	const parts = abstract.replace(CAPS_LABEL, '\n').split(/\n+/).map((part) => part.trim()).filter(Boolean);
	const labelled = parts.find((part) => CONCLUSION.test(part))?.replace(CONCLUSION, '')
		// A label can also stand in the middle of a line, written as a word with a colon
		?? /(?:^|[.!?]\s+)(?:Conclusions?|CONCLUSIONS?|Interpretation|INTERPRETATION)\s*:\s*([^]*)$/.exec(parts.join(' '))?.[1];
	if (labelled?.trim()) return labelled;
	const all = sentences(parts.join(' '));
	const closing = all.findIndex((sentence) => CLOSING.test(sentence));
	if (closing >= 0) {
		// "Findings:" and the like say nothing more in a list
		return all.slice(closing).join(' ').replace(/^(?:(?:corrected|main|principal|key) )?findings?\s*:\s*(.)/iu,
			(whole, first) => first.toUpperCase());
	}
	const first = all.findIndex((sentence) => !ABOUT_VERSION.test(sentence));
	return first > 0 ? all.slice(first).join(' ') : abstract;
}

/** Words alone: no title copied at the head, no labels, no punctuation */
const bare = (text, title) => abstractShown(text, title).replace(CAPS_LABEL, '\n').split(/\n+/)
	.map((part) => part.trim().replace(LABEL, '')).join('').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * A body that holds the abstract once more, word for word, as converted files often
 * do. Where the body is nothing else, it is the article and the abstract is not set
 * above it; where there is more, the repeated paragraphs are left out of the body.
 * Only the web page is arranged so: the record and its files are not touched.
 */
function onceOnly(article) {
	const whole = {fullText: article.full_text, abstractInBody: false};
	const wanted = bare(String(article.abstract ?? ''), article.title);
	if (wanted.length < 120 || !article.full_text || validateFullText(article.full_text).length) return whole;
	const prose = article.full_text.sections.flatMap((s) => s.blocks).filter((b) => b.type === 'paragraph' || b.type === 'list');
	const words = prose.map((b) => (b.type === 'paragraph' ? bare(plainText(b.content, article.full_text), article.title) : null));
	for (let from = 0; from < prose.length; from++) {
		let sofar = '';
		for (let to = from; to < prose.length && words[to] !== null && wanted.startsWith(sofar + words[to]); to++) {
			sofar += words[to];
			if (sofar !== wanted) continue;
			if (to - from + 1 === prose.length) return {fullText: article.full_text, abstractInBody: true};
			const gone = new Set(prose.slice(from, to + 1));
			const sections = article.full_text.sections.map((s) => ({...s, blocks: s.blocks.filter((b) => !gone.has(b))}))
				// A heading left with nothing under it, not even a smaller heading, goes too
				.filter((s, i, all) => s.blocks.length || !article.full_text.sections[i].blocks.length || all[i + 1]?.level > s.level);
			const fullText = {...article.full_text, sections};
			return validateFullText(fullText).length ? whole : {fullText, abstractInBody: false};
		}
	}
	return whole;
}

/** The authors, each place of work listed once and numbered */
function byline(authors, more = (n) => `+${n}`) {
	const places = [...new Set(authors.map((a) => a.affiliation).filter(Boolean))];
	const numbered = places.length > 1;
	const one = (a, only = '') => `<li${only ? ` class="${only}"` : ''} dir="auto">${escape(a.name)}${
		numbered && a.affiliation ? `<sup>${places.indexOf(a.affiliation) + 1}</sup>` : ''}${
		a.orcid ? `<a class="orcid" href="https://orcid.org/${escape(a.orcid)}" aria-label="ORCID iD ${escape(a.orcid)}" title="ORCID iD ${escape(a.orcid)}">${ORCID_MARK}</a>` : ''}</li>`;
	// A long list stays a line or two; the rest is one step away, with no script.
	// A wide screen shows six names before folding and a phone three: the names
	// between are written twice, and the style sheet shows one copy of each.
	const wide = authors.length > 8 ? 6 : authors.length;
	const phone = authors.length > 4 ? 3 : authors.length;
	const fold = phone < authors.length
		? `<li class="more${wide < authors.length ? '' : ' phone'}"><details><summary>${
			wide < authors.length ? `<span class="wide">${escape(more(authors.length - wide))}</span>` : ''}<span class="phone">${escape(more(authors.length - phone))}</span></summary><ul>${
			authors.slice(phone).map((a, i) => one(a, phone + i < wide ? 'phone' : '')).join('')}</ul></details></li>`
		: '';
	const people = `${authors.slice(0, wide).map((a, i) => one(a, i < phone ? '' : 'wide')).join('')}${fold}`;
	return `<ul class="authors">${people}</ul>
${places.length ? `<ol class="affiliations${numbered ? '' : ' one'}">${places.map((place) => `<li dir="auto">${escape(place)}</li>`).join('')}</ol>` : ''}`;
}

/** Received, accepted, published: only the dates the journal holds */
function route(article, v) {
	const days = (from, to) => Math.round((new Date(iso(to)) - new Date(iso(from))) / 86400000);
	const stops = [['received', article.received_on], ['accepted', article.accepted_on],
		['published', article.published_at]].filter(([, when]) => when);
	return `<ol class="route" aria-label="${v.say('history')}">${stops.map(([label, when], i) => {
		const taken = i ? days(stops[i - 1][1], when) : 0;
		return `<li><strong>${v.say(label)}</strong><span>${v.date(when)}</span>${
			taken > 0 ? `<span>${v.number('afterDays', taken)}</span>` : ''}</li>`;
	}).join('')}</ol>`;
}

const volumeLine = (article, v, number = (article.elocation_id ?? '').trim()
	|| (!article.last_page && /^e\d{3,}$/i.test(article.first_page ?? '') ? article.first_page : '')) => [article.volume && v.say('volume', {volume: escape(article.volume)}),
	article.issue && v.say('issueAfterVolume', {issue: escape(article.issue)}),
	// An article number stands in place of pages: the one recorded, or an e-number held as a first page
	number && v.say('articleNumber', {number: escape(number)}),
	!number && article.first_page && v.say('pages', {pages: v.range(`${escape(article.first_page)}${
		article.last_page ? `–${escape(article.last_page)}` : ''}`)})]
	.filter(Boolean).join(escape(v.words.t('listSeparator')));

/** "Volume 2, issue 1" in the site's words, without the issue's own title */
const numbersOf = ({volume, number}, v) => [volume && v.words.t('volume', {volume}),
	number && v.words.t(volume ? 'issueAfterVolume' : 'issueAlone', {issue: number})]
	.filter(Boolean).join(v.words.t('listSeparator'));
/** An issue's name as plain words, and as part of a page */
const issueText = (issue, v) => [numbersOf(issue, v), issue.title].filter(Boolean).join(': ');
const issueHtml = (issue, v) => [escape(numbersOf(issue, v)), issue.title && v.wrote(issue.title)]
	.filter(Boolean).join(': ');

/** Words of another language within a line, which keeps its own direction */
const isolated = (safe, marks) => (marks ? `<bdi${marks}>${safe}</bdi>` : safe);

/** The title, abstract and keywords given in one further language */
function translated({language, title, abstract, keywords}) {
	const parts = [`<h2 id="lang-${language.code}">${escape(autonym(language))}</h2>`,
		title ? `<h3>${escape(title)}</h3>` : '',
		abstract ? paragraphs(abstract, language.code === 'en', '') : '',
		keywords.length ? `<ul class="keywords">${keywords.map((word) => `<li>${escape(word)}</li>`).join('')}</ul>` : ''];
	return `<section class="abstract translated" lang="${language.code}" dir="${language.dir}">${parts.filter(Boolean).join('\n')}</section>`;
}

/**
 * One line to copy into a reference list; names are given as the journal holds
 * them. As safe words for the page: `numbers` wraps the year, volume and pages.
 */
function citation(journal, article, title, address, numbered = (safe) => safe) {
	const stop = (text) => (/[.?!]$/.test(text) ? text : `${text}.`);
	const pages = article.first_page
		? `:${article.first_page}${article.last_page ? `–${article.last_page}` : ''}`
		: article.elocation_id ? `:${article.elocation_id}` : '';
	const numbers = `${iso(article.published_at).slice(0, 4)}${article.volume || article.issue ? ';' : ''}${
		article.volume ?? ''}${article.issue ? `(${article.issue})` : ''}${pages}`;
	return [escape(stop(names(article).map((a) => a.name).join(', '))), escape(stop(title)), escape(stop(journal.name)),
		numbered(escape(stop(numbers))), escape(article.doi ? `https://doi.org/${article.doi}` : address)].join(' ');
}

/** "CC BY 4.0" for the address of a Creative Commons licence; anything else as the journal wrote it */
export function licenceName(licence) {
	const text = String(licence ?? '').trim();
	const m = /creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)\/(\d\.\d)/i.exec(text);
	if (!m) return text;
	const kind = m[2].toLowerCase();
	return kind === 'zero' || kind === 'mark' ? `CC0 ${m[3]}` : `CC ${kind.toUpperCase()} ${m[3]}`;
}

/**
 * The authors' own key points as a list, set apart; where they wrote none, the first sentences of the aim,
 * results and conclusions, where the authors labelled them: their words, set apart
 */
function glance(article, v) {
	const points = (article.key_points ?? []).map((point) => String(point ?? '').trim()).filter(Boolean);
	if (points.length) {
		return `<aside class="glance keypoints" aria-labelledby="glance"><h2 id="glance">${v.say('keyPoints')}</h2><ul>${points.map((point) =>
			`<li${v.record(article)}>${escape(point)}</li>`).join('')}</ul></aside>\n`;
	}
	// Each labelled part on its own, however the abstract was broken into lines
	const parts = digest(abstractShown(article.abstract, article.title).replace(CAPS_LABEL, '\n\n').replace(/\n+/g, '\n\n'),
		{measured: true});
	if (parts.length < 2) return '';
	// One case for the labels, however the authors typed them
	const named = (label) => label.replace(/[.:]$/, '').toLowerCase().replace(/^\p{L}/u, (c) => c.toUpperCase());
	return `<aside class="glance" aria-labelledby="glance"><h2 id="glance">${v.say('atAGlance')}</h2><dl>${parts.map((p) =>
		`<div><dt>${escape(named(p.label))}</dt><dd${v.record(article)}>${escape(p.text)}</dd></div>`).join('')}</dl></aside>\n`;
}

/** The authors' own plain-language summary under the abstract, in their paragraphs; nothing where they wrote none */
function plainSummary(article, v) {
	const text = String(article.plain_language_summary ?? '').trim();
	if (!text) return '';
	return `<section class="summary"><h2 id="plain-language-summary">${v.say('plainLanguageSummary')}</h2>\n${paragraphs(text, false, v.record(article))}</section>\n`;
}

/** What the paper stands on, in one line under the names: its licence and how it was reviewed */
function terms(journal, article, v) {
	const review = {double_anonymous: 'reviewDouble', single_anonymous: 'reviewSingle', open: 'reviewOpen'}[journal.review_model];
	const licence = String(article.licence ?? '').trim();
	const parts = [
		licence && (/^https?:\/\//.test(licence) ? `<a href="${escape(licence)}">${escape(licenceName(licence))}</a>` : v.wrote(licence)),
		review && v.say(review),
	].filter(Boolean);
	return parts.length ? `<p class="strip">${parts.map((p) => `<span>${p}</span>`).join('')}</p>` : '';
}

function articlePage(journal, article, notices, base, links, place, v) {
	const file = article.file_extension && `article.${article.file_extension}`;
	const authors = names(article);
	const retracted = notices.some((n) => n.kind === 'retraction');
	const title = retracted ? `Retracted: ${article.title}` : article.title;
	const head = meta('citation_title', title)
		+ authors.map((a) => meta('citation_author', a.name)
			+ meta('citation_author_institution', a.affiliation) + meta('citation_author_orcid', a.orcid)).join('')
		+ meta('citation_publication_date', iso(article.published_at).replaceAll('-', '/'))
		+ meta('citation_journal_title', journal.name) + meta('citation_issn', journal.issn)
		+ meta('citation_volume', article.volume) + meta('citation_issue', article.issue)
		// An article number stands in for the first page
		+ meta('citation_firstpage', article.first_page || article.elocation_id) + meta('citation_lastpage', article.last_page)
		+ meta('citation_doi', article.doi) + meta('citation_language', languageOf(article.language)?.code)
		+ (article.keywords ?? []).map((word) => meta('citation_keywords', word)).join('')
		// Scholar wants a full address in the same folder as this page, and reads PDF
		+ (article.file_extension === 'pdf'
			? meta('citation_pdf_url', `${base}${articlePath(article)}${file}`) : '')
		+ `<link rel="canonical" href="${escape(base + articlePath(article))}">\n`
		+ headLinks(journal, article, title, base + articlePath(article), escape)
		+ structuredData(journal, article, title, base + articlePath(article));
	const where = volumeLine(article, v);
	const added = translationsOf(article);
	// The article's own words, and the headings the site puts among them
	const own = v.record(article, false);
	const fullWords = {acknowledgements: v.words.t('acknowledgements'), references: v.words.t('references'),
		back: v.words.t('backToText'), missing: v.words.t('pictureMissing'), described: v.words.t('pictureDescribed'),
		fullSize: v.words.t('fullSizeImage'),
		attributes: own ? ` lang="${v.words.code}" dir="${v.words.dir}"` : ''};
	const {fullText, abstractInBody} = onceOnly(article);
	// Asked only about headings of a full text that has been found sound
	const isSection = (id) => fullText.sections.some((s) => `ft-${s.id}` === id);
	const plates = figuresOf(fullText);
	/** One entry of the list of contents: [id, safe words, attributes] */
	const contents = [...(article.abstract && !abstractInBody ? [['abstract', v.say('abstract')]] : []),
		...(String(article.plain_language_summary ?? '').trim() ? [['plain-language-summary', v.say('plainLanguageSummary')]] : []),
		...added.map((t) => [`lang-${t.language.code}`, escape(autonym(t.language)),
			` lang="${t.language.code}" dir="${t.language.dir}"`]),
		...(article.keywords?.length ? [['keywords', v.say('keywords')]] : []),
		...contentsOf(fullText, {words: fullWords}).map(([id, label]) =>
			// A section's heading is the author's; the others are the page's own words
			[id, escape(label), isSection(id) ? own : '']),
		// Straight to the first figure and the first table, where the paper has them
		...(plates.figures ? [[plates.firstFigure, v.say('figuresNav', {n: String(plates.figures)})]] : []),
		...(plates.tables ? [[plates.firstTable, v.say('tablesNav', {n: String(plates.tables)})]] : []),
		...(article.appendices?.length ? [['appendices', v.say('appendices')]] : []),
		['declarations', v.say('declarations')], ['cite', v.say('howToCite')]];
	const heading1 = v.record(article, v.words.code !== 'en');
	// The sentences added at publication are English; the rest is as the authors wrote it
	const stated = v.words.code !== 'en' || (languageOf(article.language) && article.language !== 'en')
		? ' lang=""' : '';
	// What stands at the head of the page, and what a reader can do with it
	const top = `${place.issue ? `<p class="trail"><a href="../../archive.html">${v.say('issues')}</a> <span aria-hidden="true">/</span> <a href="../../issues/${issueSlug(place.issue)}.html">${issueHtml(place.issue, v)}</a></p>` : ''}
<p class="kind">${article.section ? v.say('sectionOpenAccess', {section: v.wrote(article.section)}) : v.say('openAccess')}</p>
<h1${heading1}>${retracted ? v.label(v.say('retractedPrefix'), heading1) : ''}${escape(article.title)}</h1>
${place.collection}
${notices.map((n) => `<div class="notice${n.kind === 'retraction' ? ' retracted' : ''}"><h2>${v.say('noticeHeading', {kind: v.say(n.kind), date: v.date(n.published_at)})}</h2><p class="text"${v.theirs} dir="auto">${escape(n.body)}</p>${n.doi ? `<p class="meta"><a href="https://doi.org/${escape(n.doi)}">https://doi.org/${escape(n.doi)}</a></p>` : ''}</div>`).join('\n')}
${byline(authors, (n) => v.say("andMore", {count: String(n)}))}
${terms(journal, article, v)}
<p class="meta where"><span class="published">${v.say('publishedOn', {date: v.date(article.published_at)})}</span>${where ? ` <span>${where}.</span>` : ''}${article.doi ? ` <a href="https://doi.org/${escape(article.doi)}">https://doi.org/${escape(article.doi)}</a>` : ''}${article.full_text ? ` <span class="readtime">${v.say('readingTime', {minutes: String(Math.max(1, Math.round(wordCount(article.full_text) / 230)))})}</span>` : ''}</p>
${place.preprint}
<p class="print-id" dir="auto">${v.wrote(journal.name)}. ${article.doi ? `https://doi.org/${escape(article.doi)}. ` : ''}${escape(base + articlePath(article))}</p>`;
	const download = file ? `<a class="button" href="${escape(file)}">${v.say('downloadArticle', {type: escape(article.file_extension.toUpperCase())})}</a>` : '';
	const otherWays = `${hasEpub(article) ? `<a href="article.epub">${v.say('downloadEpub')}</a>` : ''}<a href="#cite">${v.say('citeThis')}</a><a href="citation.ris">${v.say('downloadCitation')}</a><a href="citation.bib">BibTeX</a>`;
	const actions = `<p class="actions take">${download}${otherWays}</p>`;
	// On a phone only the file stands above the abstract; the other ways follow it
	const after = `<p class="actions take-more">${otherWays}</p>`;
	const body = `<main id="content" class="article">
<nav class="contents" aria-label="${v.say('inThisArticle')}"><ol>${contents.map(([id, label, marks]) => `<li><a href="#${escape(id)}">${isolated(label, marks)}</a></li>`).join('')}</ol></nav>
<article>
${v.look ? v.look.head(top, actions, {article, retracted}) : `${top}\n${actions}`}
${glance(article, v)}${article.abstract && !abstractInBody ? `<section class="abstract"><h2 id="abstract">${v.say('abstract')}</h2>\n${paragraphs(abstractShown(article.abstract, article.title), true, v.record(article))}</section>` : ''}${after}${plainSummary(article, v)}
${added.map((t) => `${translated(t)}\n`).join('')}${route(article, v)}
${article.keywords?.length ? `<h2 id="keywords">${v.say('keywords')}</h2><ul class="keywords">${article.keywords.map((word) => `<li${v.record(article)}>${escape(word)}</li>`).join('')}</ul>` : ''}
${articleBody(fullText, {escape, words: fullWords, own,
	fileAddress: (name) => (article.figure_places?.[name] ? name : null)})}
${appendicesHtml(article, v)}
<h2 id="declarations">${v.say('declarations')}</h2>
<dl class="declarations">${declarationsHtml(article, {heading: (id) => v.words.t(`declaration_${id}`),
	attributes: `${stated} dir="auto"`})}</dl>
<p>${v.say('licence', {licence: article.licence ? v.wrote(article.licence) : v.say('notStated')})}</p>
${article.imported ? `<p class="meta">${v.say('imported')}</p>` : ''}
<h2 id="cite">${v.say('howToCite')}</h2>
<p class="cite"${v.record(article)}>${citation(journal, article, title, base + articlePath(article),
	// Right-to-left text around them would turn a page range round
	[v.words.dir, languageOf(article.language)?.dir].includes('rtl') ? (safe) => `<bdi dir="ltr">${safe}</bdi>` : undefined)}</p>
${pager(v.say('moreInIssue'), place.before && [v.say('previousArticle'), `../../${articlePath(place.before)}index.html`, escape(place.before.title), v.record(place.before)],
	place.after && [v.say('nextArticle'), `../../${articlePath(place.after)}index.html`, escape(place.after.title), v.record(place.after)])}
<p class="top-row"><a class="to-top" href="#content">${v.say('backToTop')}</a></p>
</article>
</main>`;
	return page({title: `${title} | ${journal.name}`, head, body, up: '../../', journal, links, v});
}

/** The files published beside the article, each under its number and title */
function appendicesHtml(article, v) {
	const one = (a) => `<li><a href="${a.file}">${v.say(a.kind === 'checklist' ? 'checklistName' : 'appendixName',
		{number: String(a.number)})}</a>: <span${v.record(article)}>${escape(a.title)}</span> (${
		[a.extension.toUpperCase(), sizeOf(a.bytes)].filter(Boolean).join(', ')})</li>`;
	const list = numbered(article.appendices);
	return list.length ? `<h2 id="appendices">${v.say('appendices')}</h2>\n<ul class="appendices">${
		list.map(one).join('')}</ul>\n` : '';
}

/** Two ways on: back and forward. Each is [label, address, safe words for what is there, attributes] */
function pager(label, back, on) {
	if (!back && !on) return '';
	const link = (to, way) => (to ? `<a class="${way}" rel="${way}" href="${escape(to[1])}"><span>${to[0]}</span><strong${to[3] ?? ' dir="auto"'}>${to[2]}</strong></a>` : '<span></span>');
	return `<nav class="pager" aria-label="${label}">${link(back, 'prev')}${link(on, 'next')}</nav>`;
}

/** An issue's articles under their sections, in page order */
function sectionsOf(articles, v) {
	const found = new Map();
	for (const article of articles) {
		const name = article.section || v.words.t('articles');
		if (!found.has(name)) found.set(name, []);
		found.get(name).push(article);
	}
	return [...found].map(([name, chosen], i) => ({name, chosen, id: `section-${i + 1}`,
		html: chosen[0].section ? v.wrote(name) : escape(name)}));
}

const inIssue = (parts, to, v) => `<nav class="in-issue" aria-label="${v.say('inThisIssue')}"><ul>${parts.map((p) =>
	`<li><a href="${to}#${p.id}">${p.html} <span>${p.chosen.length}</span></a></li>`).join('')}</ul></nav>`;

/** The newest articles, for feed readers */
function feed(journal, ordered, base, announced) {
	const stamp = (value) => new Date(value).toISOString();
	const entries = [...announced, ...ordered.slice(0, 20).map((a) => ({at: new Date(a.published_at), xml: `<entry${languageOf(a.language) ? ` xml:lang="${a.language}"` : ''}>
<id>${escape(base + articlePath(a))}</id>
<title>${escape(a.title)}</title>
<updated>${stamp(a.published_at)}</updated>
<link href="${escape(base + articlePath(a))}"/>
${a.authors.map((name) => `<author><name>${escape(name)}</name></author>`).join('')}
<summary>${escape(a.abstract)}</summary>
</entry>`}))].sort((a, b) => b.at - a.at);
	return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>${escape(base)}</id>
<title>${escape(journal.name)}</title>
<updated>${stamp(entries[0]?.at ?? 0)}</updated>
<link href="${escape(base)}"/>
<link rel="self" href="${escape(base)}feed.xml"/>
${entries.map((e) => e.xml).join('\n')}
</feed>
`;
}

/**
 * The article's EPUB. Where the pictures are already here it is made at once;
 * where only their places are known (the server fetches files when asked for
 * them), it is left to be made from them: {pictures: Map(name -> {place}), make}.
 */
function epubFor(journal, article, notices, pictures = new Map()) {
	const make = (files) => zip(epubFiles({journal, article, notices, files}), bookDate(article, notices));
	return [...pictures.values()].every((p) => p instanceof Uint8Array) ? make(pictures) : {pictures, make};
}

/**
 * @param {object} data journal, articles, notices, issues (their descriptions),
 *   files: Map of article id to bytes; figures: Map of article id to a Map of
 *   picture name to bytes; appendixFiles: the same for appendices, by the names
 *   numbered() gives them; for site-presence.js: announcements, covers,
 *   coverFiles, memberships and the time it is now; and for site-preprints.js:
 *   preprints, preprintVersions and preprintFiles (Map of a version's id to bytes)
 * @param {string} base the address the site will live at, ending in "/"
 * @returns {Map<string, string|Uint8Array>} file name to contents
 */
export function buildSite(data, base) {
	const out = buildOne(data, base);
	const extra = extraLanguages(data.journal);
	if (!extra.length) return out;
	// Each further language is the whole site once more, under its own folder
	return withLanguages(out, (code) => buildOne({...data, journal: {...data.journal,
		about: {...data.journal.about, site_language: code}}}, base, true), data, base, extra);
}

/** @param {boolean} [lite] a further language's copy: nothing is made that only the main copy keeps */
function buildOne({journal, articles, notices, issues: notes = [], files, figures = new Map(),
	appendixFiles = new Map(), sections = [], app = null,
	preprints = [], preprintVersions = [], preprintFiles = new Map(), thumbnails = new Map(), ...more}, base, lite = false) {
	if (!/^https?:\/\/[^\s"<>]+\/$/.test(base)) {
		throw new Error('give the full web address of the site, ending in /');
	}
	const out = new Map([['style.css', STYLE + ARTICLE_CSS + PRESENCE_CSS + PREPRINT_CSS + DETAIL_CSS + colourRules(journal)],
		...[...fontFiles()].map(([name, bytes]) => [`fonts/${name}`, bytes])]);
	const v = voice(journal);
	const {say} = v;
	const ordered = [...articles].sort((a, b) => b.published_at - a.published_at);
	const issues = issuesOf(ordered, notes);
	const shown = presence({journal, articles: ordered, issues, ...more}, {escape, paragraphs, voice: v});
	// Kept apart: preprints are in none of the lists of articles
	const early = preprintSite({journal, preprints, preprintVersions, preprintFiles, articles: ordered, notices},
		{escape, paragraphs, byline, translated, page, articlePath, iso, voice: v, glance, plainSummary});
	// Each is [address, the key of its label]
	const links = [['index.html', 'navArticles'], ...(issues.length ? [['archive.html', 'navIssues']] : []),
		...shown.links,
		...early.links,
		['about.html', 'navAbout'],
		...(boardOf(journal).length ? [['editorial.html', 'board']] : []),
		['policies.html', 'policies'],
		...(notices.length ? [['corrections.html', 'navCorrections']] : []),
		...(journal.about?.guidelines ? [['guidelines.html', 'navGuidelines']] : []), ['feed.xml', 'navFeed']];
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	/** The opening of an abstract, ending between words */
	const summary = (text, title = '') => {
		// Without the labels of a structured abstract, which read oddly run together
		let whole = (title ? saying(abstractShown(text, title)) : String(text)).split(/\n+/).map((part) => part.trim().replace(LABEL, '').trim())
			.join(' ').replace(/\s+/g, ' ').trim();
		// A label can also stand in the middle of a line that was run together. Only a capitalised one:
		// "the main results:" inside a sentence is not a label
		whole = whole.replace(new RegExp(`(?<![\\p{L}])(?:${LABEL_WORDS}|${LABEL_WORDS.toUpperCase()})\\s*:\\s*`, 'gu'), '').replace(/\s+/g, ' ').trim();
		return whole.length > 220 ? `${whole.slice(0, 220).replace(/\s+\S*$/, '')}…` : whole;
	};
	/** The first three authors and how many more, so that a list of articles stays a list */
	const shortList = (people) => (people.length > 4 ? `${people.slice(0, 3).join(', ')} ${say('andMore', {count: String(people.length - 3)})}` : people.join(', '));
	/** One article in a list, in pieces */
	const item = (a, up) => {
		const at = `${up}${articlePath(a)}`;
		const marks = v.record(a);
		return {article: a, at, marks, retracted: retracted.has(a.submission_id),
			title: `<h3${marks}><a href="${at}index.html">${retracted.has(a.submission_id) ? v.label(say('retractedPrefix'), marks) : ''}${escape(a.title)}</a></h3>`,
			by: `<p class="by" dir="auto">${escape(shortList(a.authors))}</p>`,
			summary: a.abstract ? `<p class="summary"${marks}>${escape(summary(a.abstract, a.title))}</p>` : '',
			meta: `<p class="meta">${a.section ? `${v.wrote(a.section)}. ` : ''}${say('publishedOn', {date: v.date(a.published_at)})}${a.file_extension ? `<a href="${at}article.${escape(a.file_extension)}" aria-label="${say('fileOf', {type: escape(a.file_extension.toUpperCase()), title: escape(a.title)})}">${escape(a.file_extension.toUpperCase())}</a>` : ''}</p>`};
	};
	/**
	 * The picture beside an article in a list: its first figure, cut to 16:9, for those among the first
	 * FRONT_THUMBS that have one. It says nothing of its own (the title beside it does), so it is hidden from
	 * readers of the page's structure and out of the tab order, and the file is written only when it is used.
	 */
	const picture = (a, up, at) => {
		const thumb = thumbnails.get(a.submission_id);
		if (!thumb) return '';
		out.set(`${articlePath(a)}thumb.png`, thumb.bytes);
		return `<a class="thumb" href="${at}index.html" tabindex="-1" aria-hidden="true"><img src="${at}thumb.png" alt="" width="${thumb.width}" height="${thumb.height}" loading="lazy" decoding="async"></a>`;
	};
	/** Pictures only where most of the first few have one, so that the list stays even: three of four */
	const evenly = (chosen, wanted) => {
		const first = chosen.slice(0, wanted);
		const have = first.filter((a) => thumbnails.has(a.submission_id) && !retracted.has(a.submission_id)).length;
		return have >= Math.min(3, first.length) && have > 0 ? wanted : 0;
	};
	const list = (chosen, up, lead = false, wanted = 0) => (v.look ? v.look.list(chosen.map((a) => item(a, up)), {lead})
		: `<ul class="list">${chosen.map((a, i) => {
			const pictured = evenly(chosen, wanted);
			const p = item(a, up);
			const thumb = i < pictured && !p.retracted ? picture(a, up, p.at) : '';
			const classes = [lead && i === 0 ? 'lead' : '', thumb ? 'has-thumb' : ''].filter(Boolean);
			return `<li${classes.length ? ` class="${classes.join(' ')}"` : ''}>${p.title}
${p.by}
${p.summary}
${p.meta}${thumb}</li>`;
		}).join('\n')}</ul>`);

	const addressOf = (issue) => `issues/${issueSlug(issue)}.html`;
	// Nothing where the issue's name says when: the month of its last article could contradict it
	const monthOf = (issue) => (saysWhen(issue) ? '' : escape(v.words.date(
		Math.max(...issue.articles.map((a) => new Date(a.published_at).getTime())), {month: 'long', year: 'numeric'})));
	const [current, previous] = issues;
	// The nameplate of a chosen look names the issue that is out
	v.look = siteLook(journal, {escape, voice: v,
		folio: current ? [addressOf(current), issueHtml(current, v), monthOf(current)] : null});
	v.design = frontDesign({journal, sections, app}, {escape, voice: v});
	out.set('style.css', out.get('style.css') + (v.look ? v.look.css : FRONT_STYLE));

	for (const article of ordered) {
		const own = notices.filter((n) => n.submission_id === article.submission_id)
			.sort((a, b) => a.published_at - b.published_at);
		const issue = issues.find((i) => i.articles.includes(article));
		const at = issue?.articles.indexOf(article);
		out.set(`${articlePath(article)}index.html`, articlePage(journal, article, own, base, links,
			{issue, before: issue?.articles[at - 1], after: issue?.articles[at + 1],
				collection: shown.collectionLine(article, '../../'), preprint: early.line(article, '../../')}, v));
		out.set(`${articlePath(article)}citation.ris`, ris(journal, article, base + articlePath(article)));
		out.set(`${articlePath(article)}citation.bib`, bibtex(journal, article, base + articlePath(article)));
		out.set(`${articlePath(article)}citation.json`, cslJson(journal, article, base + articlePath(article)));
		if (article.file_extension) {
			const bytes = files.get(article.submission_id);
			if (!bytes) throw new Error(`the file for "${article.title}" is missing`);
			out.set(`${articlePath(article)}article.${article.file_extension}`, bytes);
		}
		for (const name of Object.keys(article.figure_places ?? {})) {
			const picture = figures.get(article.submission_id)?.get(name);
			if (!picture) throw new Error(`a picture for "${article.title}" is missing`);
			out.set(`${articlePath(article)}${name}`, picture);
		}
		for (const {file: name} of numbered(article.appendices)) {
			const appendix = appendixFiles.get(article.submission_id)?.get(name);
			if (!appendix) throw new Error(`an appendix of "${article.title}" is missing`);
			out.set(`${articlePath(article)}${name}`, appendix);
		}
		if (hasEpub(article)) {
			out.set(`${articlePath(article)}article.epub`,
				lite ? new Uint8Array(0) : epubFor(journal, article, own, figures.get(article.submission_id)));
		}
		for (const old of article.old_addresses ?? []) {
			// Never outside the old system's own folders, whatever the record says
			if (!OLD.test(old)) throw new Error(`"${old}" is not an old article address`);
			out.set(`${old}/index.html`, redirect(base + articlePath(article), article.title, v));
		}
	}
	const statements = (chosen) => chosen.filter(([key]) => journal.about?.[key])
		.map(([key]) => `<h2>${say(`about_${key}`)}</h2><p class="text"${v.theirs} dir="auto">${escape(journal.about[key])}</p>`).join('\n');
	// What an author or reader asks first, beside the articles
	const facts = [
		statements([['news']]),
		shown.collectionList(),
		statements(REQUIRED.filter(([key]) => ['review', 'fees', 'licence'].includes(key))),
		journal.about?.guidelines ? `<p><a href="guidelines.html">${say('readGuidelines')}</a></p>` : '',
	].filter(Boolean).join('\n');
	/** When an issue came out and how much it holds */
	const issueFacts = (issue) => [monthOf(issue), v.number('articleCount', issue.articles.length)]
		.filter(Boolean).join(escape(v.words.t('listSeparator')));
	/** A row of covers that can be swiped or scrolled through */
	const shelf = (chosen, up, all = false, here) => `<ul class="shelf${all ? ' all' : ''}">${chosen.map((issue) => `<li><a href="${up}${addressOf(issue)}"${issue === here ? ' aria-current="page"' : ''}>${shown.face(issue, up, {lazy: true})}<strong dir="auto">${issueHtml(issue, v)}</strong>${monthOf(issue) ? `<span>${monthOf(issue)}</span>` : ''}${shown.credit(issue) ? `<span class="credit" dir="auto">${shown.credit(issue)}</span>` : ''}</a></li>`).join('\n')}</ul>`;
	/** The pieces of the panel about the current issue */
	const panel = current && {
		cover: coverFor(current, more.covers) ? `<div class="current-cover">${shown.framed(current, '')}</div>`
			: `<a class="current-cover" href="${addressOf(current)}" tabindex="-1" aria-hidden="true">${shown.face(current, '')}</a>`,
		named: shown.named(current),
		name: issueHtml(current, v),
		facts: issueFacts(current),
		description: current.description ? `<p class="text"${v.theirs} dir="auto">${escape(current.description)}</p>` : '',
		parts: sectionsOf(current.articles, v),
		actions: `<p class="actions"><a class="button" href="${addressOf(current)}">${say('readIssue')}</a>${previous ? `<a href="${addressOf(previous)}">${say('previousIssue')}</a>` : ''}${issues.length > 1 ? `<a href="archive.html">${say('allIssues')}</a>` : ''}</p>`,
		articles: current.articles,
	};
	if (panel) panel.sections = inIssue(panel.parts, addressOf(current), v);
	const currentPanel = panel ? `<section class="current" aria-label="${say('currentIssue')}">
${panel.cover}
<div><h2>${say('currentIssue')}</h2>
${panel.named}
<p class="issue-name" dir="auto">${panel.name}</p>
<p class="meta">${panel.facts}</p>
${panel.description}
${panel.sections}
${panel.actions}
</div></section>` : '';
	const latest = ordered.slice(0, issues.length ? 8 : ordered.length);
	const shelfPart = issues.length > 1 ? `<h2>${say('browseIssues')}</h2>\n${shelf(issues, '')}` : '';
	const arranged = v.look?.home({strip: shown.strip(), current: currentPanel, issue: panel, latest,
		count: ordered.length, facts, shelf: shelfPart, list});
	/** The front page as the looks that do not arrange their own share it */
	const usual = () => `<main id="content">
${shown.strip()}
${currentPanel}
<div class="front-grid">
<div><h2>${say(ordered.length ? 'latestArticles' : 'articles')}</h2>
${ordered.length ? list(latest, '', true) : `<p>${say('nothingYet')}</p>`}
${ordered.length ? `<p><a href="all.html">${v.number('allCount', ordered.length)}</a></p>` : ''}</div>
${facts ? `<aside class="facts" aria-label="${say('publishingHere')}">${facts}</aside>` : ''}
</div>
${shelfPart}
</main>`;
	/** The website's own front page: an opening panel, the articles, then what to rely on */
	const designed = () => {
		const lead = ordered.find((a) => !retracted.has(a.submission_id));
		const opening = lead ? v.design.hero({
			kind: `${say('latestArticle')}${lead.section ? `: ${v.wrote(lead.section)}` : ''}`,
			title: `<h2${v.record(lead)}><a href="${articlePath(lead)}index.html">${escape(lead.title)}</a></h2>`,
			summary: lead.abstract ? `<p class="hero-text"${v.record(lead)}>${escape(summary(lead.abstract, lead.title))}</p>` : '',
			by: `<p class="hero-by" dir="auto">${escape(shortList(lead.authors))}</p>`,
			actions: `<a class="button primary" href="${articlePath(lead)}index.html">${say('readThisArticle')}</a>`,
			cover: current ? shown.framed(current, '') : v.design.firstCover(),
		}) : v.design.hero({
			title: `<h2>${say(ordered.length ? 'articles' : 'firstIssue')}</h2>`,
			summary: `${journal.about?.scope ? `<p class="hero-text"${v.theirs} dir="auto">${escape(summary(journal.about.scope))}</p>` : ''}${
				ordered.length ? '' : `<p class="hero-text">${say('nothingYet')}</p>`}`,
			actions: `${v.design.submit('')}${journal.about?.guidelines && app !== null
				? `<a class="button outline" href="guidelines.html">${say('readGuidelines')}</a>` : ''}`,
			cover: v.design.firstCover(),
		});
		// The article that opens the page is not listed twice, unless it is the only one
		const others = latest.filter((a) => a !== lead);
		const listed = others.length ? others : latest;
		const beside = [currentPanel, facts ? `<div class="facts" role="group" aria-label="${say('publishingHere')}">${facts}</div>` : '']
			.filter(Boolean).join('\n');
		return `<main id="content" class="home">
${opening}
${shown.strip()}
${ordered.length ? `<div class="front-grid">
<div><h2>${say('latestArticles')}</h2>
${list(listed, '', false, FRONT_THUMBS)}
<p><a href="all.html">${v.number('allCount', ordered.length)}</a></p></div>
${beside ? `<aside class="beside">${beside}</aside>` : ''}
</div>` : beside ? `<div class="front-grid"><aside class="beside">${beside}</aside></div>` : ''}
${shelfPart ? `<div class="shelf-part">${shelfPart}</div>` : ''}
${v.design.types()}
${v.design.steps()}
${v.design.standards()}
</main>`;
	};
	out.set('index.html', page({title: journal.name, journal, links, here: 'index.html', front: true, v,
		body: arranged ?? (v.look ? usual() : designed())}));
	const addresses = [];
	for (const [i, issue] of issues.entries()) {
		const address = addressOf(issue);
		addresses.push([address, issue]);
		// The list runs newest first, so the earlier issue is the next one along
		const older = issues[i + 1];
		const newer = issues[i - 1];
		const turn = pager(say('betweenIssues'),
			older && [say('previousIssue'), `../${addressOf(older)}`, issueHtml(older, v)],
			newer && [say('nextIssue'), `../${addressOf(newer)}`, issueHtml(newer, v)]);
		const parts = sectionsOf(issue.articles, v);
		const named = `${shown.named(issue)}<h1 dir="auto">${issueHtml(issue, v)}</h1>
<p class="meta">${issueFacts(issue)}</p>
${issue.description ? `<p class="text"${v.theirs} dir="auto">${escape(issue.description)}</p>` : ''}`;
		const articlesOf = `<div class="issue-body">${parts.map((p) => `<h2 id="${p.id}" dir="auto">${p.html}</h2>\n${list(p.chosen, '../')}`).join('\n')}</div>`;
		// The standard design sets the list beside the cover and the index; a look arranges its own head
		const arrangement = v.look ? `<div class="issue-head">${shown.framed(issue, '../')}<div>${named}
<h2>${say('inThisIssue')}</h2>
${inIssue(parts, '', v)}</div></div>
${articlesOf}` : `<div class="issue-grid"><div class="issue-title">${named}</div>
<aside class="issue-side" aria-label="${say('inThisIssue')}">${shown.framed(issue, '../')}<h2>${say('inThisIssue')}</h2>
${inIssue(parts, '', v)}</aside>
${articlesOf}</div>`;
		out.set(address, page({title: `${issueText(issue, v)} | ${journal.name}`, up: '../', journal, links, here: 'archive.html', v,
			body: `<main id="content">
<p class="trail"><a href="../archive.html">${say('allIssues')}</a></p>
${arrangement}
${turn}${v.look && issues.length > 1 ? `\n${v.look.more(shelf(issues, '../', false, issue))}` : ''}
</main>`}));
	}
	if (issues.length) {
		const volumes = [...new Set(issues.map((issue) => issue.volume))];
		out.set('archive.html', page({title: `${v.words.t('issues')} | ${journal.name}`, journal, links, here: 'archive.html', v,
			body: `<main id="content"><h1>${say('issues')}</h1>
${volumes.map((volume) => `<section class="volume"><h2 dir="auto">${volume ? say('volume', {volume: escape(volume)}) : say('otherIssues')}</h2>
${shelf(issues.filter((issue) => issue.volume === volume), '', true)}</section>`).join('\n')}
${shown.collectionList()}
</main>`}));
	}
	// Every article within two links of the front page, newest first
	const years = [...new Set(ordered.map((a) => iso(a.published_at).slice(0, 4)))];
	out.set('all.html', page({title: `${v.words.t('allArticles')} | ${journal.name}`, journal, links, v,
		body: `<main id="content" class="narrow"><h1>${say('allArticles')}</h1>
${years.map((year) => `<section class="year"><h2>${year}</h2>\n<ul class="every">${ordered.filter((a) => iso(a.published_at).startsWith(year))
		.map((a) => {
			const marks = v.record(a, false);
			const kind = a.section ? `${v.wrote(a.section)}. ` : '';
			const file = a.file_extension ? ` <a class="file" href="${articlePath(a)}article.${escape(a.file_extension)}" aria-label="${say('fileOf', {type: escape(a.file_extension.toUpperCase()), title: escape(a.title)})}">${escape(a.file_extension.toUpperCase())}</a>` : '';
			return `<li dir="auto"><a href="${articlePath(a)}index.html"${marks}>${retracted.has(a.submission_id) ? v.label(say('retractedPrefix'), marks) : ''}${escape(a.title)}</a><span>${escape(shortList(a.authors))}</span><span>${kind}${v.date(a.published_at)}.${file}</span></li>`;
		}).join('\n')}</ul></section>`).join('\n') || `<p>${say('nothingYet')}</p>`}
</main>`}));
	// The About page keeps the layout of an article: its sections listed on one side, one column to read
	const aboutKeys = [['scope'], ['frequency'], ...REQUIRED.filter(([key]) => key !== 'board' || !boardOf(journal).length),
		['address'], ['preservation']].filter(([key]) => journal.about?.[key]);
	const aboutIndex = [...aboutKeys.map(([key]) => [`about-${key}`, say(`about_${key}`)]),
		...(boardOf(journal).length ? [['about-board', say('board')]] : []), ...(journal.contact_email ? [['contact', say('contact')]] : [])];
		// What an author asks first, kept in view beside the page on a wide screen (the same facts as on the front page)
	const railKeys = ['review', 'fees', 'licence', 'access'].filter((key) => String(journal.about?.[key] ?? '').trim());
	const brief = (text) => {
			const whole = String(text).replace(/\s+/g, ' ').trim();
			return whole.length > 200 ? `${whole.slice(0, 200).replace(/\s+\S*$/, '')}…` : whole;
		};
	const aboutRail = railKeys.length || journal.about?.guidelines ? `<aside class="rail" aria-labelledby="facts-for-authors"><h2 id="facts-for-authors">${say('publishingHere')}</h2>
<dl>${railKeys.map((key) => `<div><dt><a href="#about-${key}">${say(`about_${key}`)}</a></dt><dd${v.theirs} dir="auto">${escape(brief(journal.about[key]))}</dd></div>`).join('')}</dl>
${journal.about?.guidelines ? `<p><a href="guidelines.html">${say('readGuidelines')}</a></p>` : ''}</aside>` : '';
	out.set('about.html', page({title: `${v.words.t('aboutTitle')} | ${journal.name}`, journal, links, here: 'about.html', v,
		body: `<main id="content" class="article about">
${aboutIndex.length ? `<nav class="contents" aria-label="${say('aboutTitle')}"><ol>${aboutIndex.map(([id, label]) => `<li><a href="#${id}">${label}</a></li>`).join('')}</ol></nav>` : ''}
<article><h1>${say('aboutName', {name: v.wrote(journal.name)})}</h1>
${journal.issn ? `<p class="meta">ISSN ${escape(journal.issn)}</p>` : ''}
${aboutKeys.map(([key]) => `<h2 id="about-${key}">${say(`about_${key}`)}</h2><p class="text"${v.theirs} dir="auto">${escape(journal.about[key])}</p>`).join('\n')}
${boardOf(journal).length ? `<h2 id="about-board">${say('board')}</h2><p><a href="editorial.html">${say('board')}</a></p>` : ''}
${journal.contact_email ? `<h2 id="contact">${say('contact')}</h2><p>${escape(journal.contact_email)}</p>` : ''}
${aboutRail}
</article></main>`}));
	if (notices.length) {
		const byId = new Map(ordered.map((a) => [a.submission_id, a]));
		const listed = [...notices].sort((x, y) => new Date(y.published_at) - new Date(x.published_at)).filter((n) => byId.has(n.submission_id));
		out.set('corrections.html', page({title: `${v.words.t('navCorrections')} | ${journal.name}`, journal, links, here: 'corrections.html', v,
			body: `<main id="content" class="narrow"><h1>${say('navCorrections')}</h1>
<p class="meta">${say('correctionsIntro')}</p>
<ul class="notices">${listed.map((n) => {
				const a = byId.get(n.submission_id);
				const marks = v.record(a, false);
				return `<li class="notice${n.kind === 'retraction' ? ' retracted' : ''}"><h2>${say('noticeHeading', {kind: say(n.kind), date: v.date(n.published_at)})}</h2>
<p><a href="${articlePath(a)}index.html"${marks}>${escape(a.title)}</a></p>
<p class="text"${v.theirs} dir="auto">${escape(n.body)}</p>${n.doi ? `<p class="meta"><a href="https://doi.org/${escape(n.doi)}">https://doi.org/${escape(n.doi)}</a></p>` : ''}</li>`;
			}).join('\n')}</ul></main>`}));
	}
	const board = boardOf(journal);
	if (board.length) {
		const written = `${v.theirs} dir="auto"`;
		out.set('editorial.html', page({title: `${v.words.t('board')} | ${journal.name}`, journal, links, here: 'editorial.html', v,
			body: `<main id="content" class="narrow"><h1>${say('board')}</h1>
<ul class="board">${board.map((m) => `<li><strong${written}>${escape(m.name)}</strong>${m.role ? `<span class="role"${written}>${escape(m.role)}</span>` : ''}${m.affiliation ? `<span${written}>${escape(m.affiliation)}</span>` : ''}${m.orcid ? `<a href="https://orcid.org/${escape(m.orcid)}">ORCID ${escape(m.orcid)}</a>` : ''}</li>`).join('\n')}</ul>
</main>`}));
	}
	// The policy on preprints is shown once the journal has a preprint stream
	const policies = policiesOf(journal).filter((p) => p.id !== 'preprints' || early.links.length);
	const adopted = adoptedOn(journal);
	const groups = [...new Set(POLICIES.map((p) => p.group))];
	// The policies are never translated. A paragraph that holds only the
	// journal's own words is not marked as the built-in English
	const journalWords = Object.values(journal.about ?? {}).map(escape);
	const policyText = (p) => paragraphs(p.text, false, (part) => (v.builtIn
		&& !p.own && !journalWords.some((words) => words.includes(part)) ? v.builtIn : `${v.theirs} dir="auto"`));
	out.set('policies.html', page({title: `${v.words.t('policies')} | ${journal.name}`, journal, links, here: 'policies.html', v,
		body: `<main id="content" class="article">
<nav class="contents" aria-label="${say('policies')}"><ol>${policies.map((p) => `<li><a href="#${p.id}">${isolated(escape(p.title), v.builtIn)}</a></li>`).join('')}</ol></nav>
<article><h1>${say('policies')}</h1>
${adopted ? `<p class="meta">${say('adoptedOn', {date: v.date(adopted)})}</p>`
		: `<div class="notice"><p><strong>${say('draftPolicies')}</strong> ${say('notAdopted')}</p></div>`}
${groups.filter((group) => policies.some((p) => p.group === group && p.text)).map((group) => `<h2${v.builtIn}>${escape(group)}</h2>\n${policies.filter((p) => p.group === group && p.text)
		.map((p) => `<section class="policy" id="${p.id}"><h3${v.builtIn}>${escape(p.title)}</h3>\n${p.draft ? `<p class="notice"><strong>${say('ppDraftPolicy')}</strong></p>\n` : ''}${policyText(p)}</section>`).join('\n')}`).join('\n')}
</article></main>`}));
	if (journal.about?.guidelines) {
		out.set('guidelines.html', page({title: `${v.words.t('forAuthors')} | ${journal.name}`, journal, links, here: 'guidelines.html', v,
			body: `<main id="content" class="narrow"><h1>${say('forAuthors')}</h1>
<p class="text"${v.theirs} dir="auto">${escape(journal.about.guidelines)}</p>${v.look ? '' : `${v.design.types()}${v.design.steps()}`}</main>`}));
	}
	shown.write(out, {page, list, links});
	early.write(out, {base, links});
	out.set('feed.xml', feed(journal, ordered, base, shown.entries(base)));
	const urls = ['', 'all.html', 'about.html', 'policies.html', ...(notices.length ? ['corrections.html'] : []), ...(board.length ? ['editorial.html'] : []), ...(journal.about?.guidelines ? ['guidelines.html'] : []),
		...(issues.length ? ['archive.html'] : []), ...addresses.map(([a]) => a), ...ordered.map(articlePath)];
	// When each article last changed: its publication, a technical correction, or a later notice
	const changed = new Map(ordered.map((a) => [articlePath(a), iso(Math.max(new Date(a.published_at).getTime(), new Date(a.corrected_at ?? 0).getTime(),
		...notices.filter((n) => n.submission_id === a.submission_id).map((n) => new Date(n.published_at).getTime())))]));
	for (const [address, when] of [...shown.addresses(), ...early.addresses()]) {
		urls.push(address);
		if (when !== null) changed.set(address, iso(when));
	}
	for (const article of ordered) {
		if (article.file_extension !== 'pdf') continue;
		const pdf = `${articlePath(article)}article.pdf`;
		urls.push(pdf);
		changed.set(pdf, changed.get(articlePath(article)));
	}
	out.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${escape(base + u)}</loc>${changed.has(u) ? `<lastmod>${changed.get(u)}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`);
	out.set('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${base}sitemap.xml\n`);
	return out;
}

const CRC = Array.from({length: 256}, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (bytes) => {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};

/** A ZIP archive without compression: enough to hand over a folder of files */
export function zip(files, now = new Date()) {
	// ZIP stores local time in two 16-bit fields
	const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
	const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
	const encoder = new TextEncoder();
	const parts = [];
	const directory = [];
	let offset = 0;
	const record = (size, fields) => {
		const view = new DataView(new ArrayBuffer(size));
		let at = 0;
		for (const [bytes, value] of fields) {
			if (bytes === 2) view.setUint16(at, value, true);
			else view.setUint32(at, value, true);
			at += bytes;
		}
		return new Uint8Array(view.buffer);
	};
	for (const [name, content] of files) {
		const data = typeof content === 'string' ? encoder.encode(content) : content;
		const path = encoder.encode(name);
		const crc = crc32(data);
		// Bit 11 says the name is UTF-8
		const shared = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, date], [4, crc],
			[4, data.length], [4, data.length], [2, path.length], [2, 0]];
		parts.push(record(30, [[4, 0x04034b50], ...shared]), path, data);
		directory.push(record(46, [[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0],
			[4, 0], [4, offset]]), path);
		offset += 30 + path.length + data.length;
	}
	const size = directory.reduce((n, p) => n + p.length, 0);
	const end = record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.size], [2, files.size],
		[4, size], [4, offset], [2, 0]]);
	const all = [...parts, ...directory, end];
	const result = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of all) {
		result.set(part, at);
		at += part.length;
	}
	return result;
}
