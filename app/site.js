// Builds the public journal as plain files: one page per article with the citation
// tags Google Scholar reads, its download in the same folder, policy page,
// sitemap. The result works on any static web host.
import {issuesOf, issueName, issueSlug} from './issues.js';
import {ris} from './cite.js';
import {STYLE} from './site-style.js';
import {colourRules} from './site-theme.js';
import {presence, PRESENCE_CSS} from './site-presence.js';
import {coverFor} from './presence.js';
import {POLICIES, policiesOf, adoptedOn, boardOf} from './policies.js';
import {articleBody, contentsOf, ARTICLE_CSS} from './fulltext/html.js';
import {headLinks, structuredData, bibtex, cslJson} from './discover.js';
import {declarationsHtml} from './statements.js';
import {epubFiles, hasEpub, bookDate} from './epub.js';

const escape = (value) => String(value ?? '')
	// Characters XML does not allow at all; one of them would break the news feed
	.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
	.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const iso = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
/** A date as a reader writes it, with the machine's form beside it */
const date = (value) => `<time datetime="${iso(value)}">${new Date(value).toLocaleDateString('en-GB',
	{day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'})}</time>`;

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
const page = ({title, head = '', body, up = '', journal, links, here, front = false}) => {
	const nav = links.map(([to, label]) =>
		`<a href="${up}${to}"${to === here ? ' aria-current="page"' : ''}>${label}</a>`).join('');
	const name = front ? `<h1 class="name" dir="auto">${escape(journal.name)}</h1>`
		: `<a class="name" dir="auto" href="${up}index.html">${escape(journal.name)}</a>`;
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title><link rel="stylesheet" href="${up}style.css">
<link rel="alternate" type="application/atom+xml" title="New articles" href="${up}feed.xml">
${head}</head><body>
<a class="skip" href="#content">Skip to content</a>
<div class="band"><header class="top${front ? ' front' : ''}">${name}<nav aria-label="Journal">${nav}</nav></header></div>
${body}
<footer class="foot"><p>${escape(journal.name)}${journal.issn ? `. ISSN ${escape(journal.issn)}` : ''}</p>
<p>${journal.contact_email ? `Contact: ${escape(journal.contact_email)}` : ''}</p></footer>
</body></html>
`;
};

const meta = (name, value) => (value ? `<meta name="${name}" content="${escape(value)}">\n` : '');

const OLD = /^(index\.php\/)?([A-Za-z0-9][A-Za-z0-9_-]*\/)?article\/view\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** A page left at an old address, sending readers and search engines to the new one */
const redirect = (to, title) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Moved: ${escape(title)}</title>
<meta http-equiv="refresh" content="0; url=${escape(to)}"><link rel="canonical" href="${escape(to)}">
</head><body><p>This article has moved to <a href="${escape(to)}">${escape(to)}</a>.</p></body></html>
`;

export function articlePath(article) {
	return `articles/${article.submission_id}/`;
}

const names = (article) => (article.author_details?.length ? article.author_details
	: article.authors.map((name) => ({name})));

const LABEL = /^(Background|Context|Aims?|Objectives?|Purpose|Introduction|Design|Setting|Participants|Methods?|Results?|Findings|Discussion|Interpretation|Conclusions?)([.:])/;
/** Paragraphs, with the label of a structured abstract set apart where there is one */
const paragraphs = (text, labels = true) => escape(text).split(/\n\s*\n/).filter((part) => part.trim())
	.map((part) => `<p dir="auto" class="text">${labels ? part.trim().replace(LABEL, '<strong>$1$2</strong>') : part.trim()}</p>`).join('\n');

/** The authors, each place of work listed once and numbered */
function byline(authors) {
	const places = [...new Set(authors.map((a) => a.affiliation).filter(Boolean))];
	const numbered = places.length > 1;
	return `<ul class="authors">${authors.map((a) => `<li dir="auto">${escape(a.name)}${
		numbered && a.affiliation ? `<sup>${places.indexOf(a.affiliation) + 1}</sup>` : ''}${
		a.orcid ? `<a href="https://orcid.org/${escape(a.orcid)}">ORCID ${escape(a.orcid)}</a>` : ''}</li>`).join('')}</ul>
${places.length ? `<ol class="affiliations${numbered ? '' : ' one'}">${places.map((place) => `<li dir="auto">${escape(place)}</li>`).join('')}</ol>` : ''}`;
}

/** Received, accepted, published: only the dates the journal holds */
function route(article) {
	const days = (from, to) => Math.round((new Date(iso(to)) - new Date(iso(from))) / 86400000);
	const stops = [['Received', article.received_on], ['Accepted', article.accepted_on],
		['Published', article.published_at]].filter(([, when]) => when);
	return `<ol class="route" aria-label="History of this article">${stops.map(([label, when], i) => {
		const taken = i ? days(stops[i - 1][1], when) : 0;
		return `<li><strong>${label}</strong><span>${date(when)}</span>${
			taken > 0 ? `<span>after ${taken} ${taken === 1 ? 'day' : 'days'}</span>` : ''}</li>`;
	}).join('')}</ol>`;
}

const volumeLine = (article) => [article.volume && `Volume ${article.volume}`,
	article.issue && `issue ${article.issue}`,
	article.first_page && `pages ${article.first_page}${article.last_page ? `–${article.last_page}` : ''}`]
	.filter(Boolean).join(', ');

/** One line to copy into a reference list; names are given as the journal holds them */
function citation(journal, article, title, address) {
	const stop = (text) => (/[.?!]$/.test(text) ? text : `${text}.`);
	const pages = article.first_page
		? `:${article.first_page}${article.last_page ? `–${article.last_page}` : ''}` : '';
	const numbers = `${iso(article.published_at).slice(0, 4)}${article.volume || article.issue ? ';' : ''}${
		article.volume ?? ''}${article.issue ? `(${article.issue})` : ''}${pages}`;
	return [stop(names(article).map((a) => a.name).join(', ')), stop(title), stop(journal.name), stop(numbers),
		article.doi ? `https://doi.org/${article.doi}` : address].join(' ');
}

function articlePage(journal, article, notices, base, links, place) {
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
		+ meta('citation_firstpage', article.first_page) + meta('citation_lastpage', article.last_page)
		+ meta('citation_doi', article.doi)
		+ (article.keywords ?? []).map((word) => meta('citation_keywords', word)).join('')
		// Scholar wants a full address in the same folder as this page, and reads PDF
		+ (article.file_extension === 'pdf'
			? meta('citation_pdf_url', `${base}${articlePath(article)}${file}`) : '')
		+ `<link rel="canonical" href="${escape(base + articlePath(article))}">\n`
		+ headLinks(journal, article, title, base + articlePath(article), escape)
		+ structuredData(journal, article, title, base + articlePath(article));
	const where = volumeLine(article);
	const contents = [...(article.abstract ? [['abstract', 'Abstract']] : []),
		...(article.keywords?.length ? [['keywords', 'Keywords']] : []),
		...contentsOf(article.full_text),
		['declarations', 'Declarations'], ['cite', 'How to cite']];
	const body = `<main id="content" class="article">
<nav class="contents" aria-label="In this article"><ol>${contents.map(([id, label]) => `<li><a href="#${escape(id)}">${escape(label)}</a></li>`).join('')}</ol></nav>
<article>
${place.issue ? `<p class="trail"><a href="../../archive.html">Issues</a> <span aria-hidden="true">/</span> <a href="../../issues/${issueSlug(place.issue)}.html">${escape(issueName(place.issue))}</a></p>` : ''}
<p class="kind">${article.section ? `${escape(article.section)}, open access` : 'Open access'}</p>
<h1>${escape(title)}</h1>
${place.collection}
${notices.map((n) => `<div class="notice${n.kind === 'retraction' ? ' retracted' : ''}"><h2>${n.kind === 'retraction' ? 'Retraction' : 'Correction'}, ${date(n.published_at)}</h2><p class="text" dir="auto">${escape(n.body)}</p>${n.doi ? `<p class="meta"><a href="https://doi.org/${escape(n.doi)}">https://doi.org/${escape(n.doi)}</a></p>` : ''}</div>`).join('\n')}
${byline(authors)}
${where || article.doi ? `<p class="meta where">${where ? `${escape(where)}. ` : ''}${article.doi ? `<a href="https://doi.org/${escape(article.doi)}">https://doi.org/${escape(article.doi)}</a>` : ''}</p>` : ''}
<p class="actions">${file ? `<a class="button" href="${file}">Download the article (${escape(article.file_extension.toUpperCase())})</a>` : ''}${hasEpub(article) ? '<a href="article.epub">Download as EPUB</a>' : ''}<a href="#cite">Cite this article</a><a href="citation.ris">Download the citation (RIS)</a><a href="citation.bib">BibTeX</a></p>
${article.abstract ? `<section class="abstract"><h2 id="abstract">Abstract</h2>\n${paragraphs(article.abstract)}</section>` : ''}
${route(article)}
${article.keywords?.length ? `<h2 id="keywords">Keywords</h2><ul class="keywords">${article.keywords.map((word) => `<li dir="auto">${escape(word)}</li>`).join('')}</ul>` : ''}
${articleBody(article.full_text, {escape,
	fileAddress: (name) => (article.figure_places?.[name] ? name : null)})}
<h2 id="declarations">Declarations</h2>
<dl class="declarations">${declarationsHtml(article)}</dl>
<p>Licence: ${escape(article.licence ?? 'not stated')}</p>
${article.imported ? '<p class="meta">Imported from the journal’s earlier system.</p>' : ''}
<h2 id="cite">How to cite</h2>
<p class="cite" dir="auto">${escape(citation(journal, article, title, base + articlePath(article)))}</p>
${pager('More in this issue', place.before && ['Previous article', `../../${articlePath(place.before)}index.html`, place.before.title],
	place.after && ['Next article', `../../${articlePath(place.after)}index.html`, place.after.title])}
</article>
</main>`;
	return page({title: `${title} | ${journal.name}`, head, body, up: '../../', journal, links});
}

/** Two ways on: back and forward. Each is [label, address, what is there] */
function pager(label, back, on) {
	if (!back && !on) return '';
	const link = (to, way) => (to ? `<a class="${way}" rel="${way}" href="${escape(to[1])}"><span>${to[0]}</span><strong dir="auto">${escape(to[2])}</strong></a>` : '<span></span>');
	return `<nav class="pager" aria-label="${label}">${link(back, 'prev')}${link(on, 'next')}</nav>`;
}

/** An issue's articles under their sections, in page order */
function sectionsOf(articles) {
	const found = new Map();
	for (const article of articles) {
		const name = article.section || 'Articles';
		if (!found.has(name)) found.set(name, []);
		found.get(name).push(article);
	}
	return [...found].map(([name, chosen], i) => ({name, chosen, id: `section-${i + 1}`}));
}

const count = (n) => `${n} ${n === 1 ? 'article' : 'articles'}`;
const inIssue = (parts, to) => `<nav class="in-issue" aria-label="In this issue"><ul>${parts.map((p) =>
	`<li><a href="${to}#${p.id}">${escape(p.name)} <span>${p.chosen.length}</span></a></li>`).join('')}</ul></nav>`;

/** The newest articles, for feed readers */
function feed(journal, ordered, base, announced) {
	const stamp = (value) => new Date(value).toISOString();
	const entries = [...announced, ...ordered.slice(0, 20).map((a) => ({at: new Date(a.published_at), xml: `<entry>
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
 *   picture name to bytes; and for site-presence.js: announcements, covers,
 *   coverFiles, memberships and the time it is now
 * @param {string} base the address the site will live at, ending in "/"
 * @returns {Map<string, string|Uint8Array>} file name to contents
 */
export function buildSite({journal, articles, notices, issues: notes = [], files, figures = new Map(), ...more}, base) {
	if (!/^https?:\/\/[^\s"<>]+\/$/.test(base)) {
		throw new Error('give the full web address of the site, ending in /');
	}
	const out = new Map([['style.css', STYLE + ARTICLE_CSS + PRESENCE_CSS + colourRules(journal)]]);
	const ordered = [...articles].sort((a, b) => b.published_at - a.published_at);
	const issues = issuesOf(ordered, notes);
	const shown = presence({journal, articles: ordered, issues, ...more}, {escape, date, paragraphs});
	const links = [['index.html', 'Articles'], ...(issues.length ? [['archive.html', 'Issues']] : []),
		...shown.links,
		['about.html', 'About the journal'],
		...(boardOf(journal).length ? [['editorial.html', 'Editorial board']] : []),
		['policies.html', 'Policies'],
		...(journal.about?.guidelines ? [['guidelines.html', 'For authors']] : []), ['feed.xml', 'Feed']];
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	/** The opening of an abstract, ending between words */
	const summary = (text) => {
		// Without the labels of a structured abstract, which read oddly run together
		const whole = String(text ?? '').split(/\n\s*\n/).map((part) => part.trim().replace(LABEL, '').trim())
			.join(' ').replace(/\s+/g, ' ').trim();
		return whole.length > 220 ? `${whole.slice(0, 220).replace(/\s+\S*$/, '')}…` : whole;
	};
	const list = (chosen, up, lead = false) => `<ul class="list">${chosen.map((a, i) => {
		const at = `${up}${articlePath(a)}`;
		return `<li${lead && i === 0 ? ' class="lead"' : ''}><h3 dir="auto"><a href="${at}index.html">${retracted.has(a.submission_id) ? 'Retracted: ' : ''}${escape(a.title)}</a></h3>
<p class="by" dir="auto">${escape(a.authors.join(', '))}</p>
${a.abstract ? `<p class="summary" dir="auto">${escape(summary(a.abstract))}</p>` : ''}
<p class="meta">${a.section ? `${escape(a.section)}. ` : ''}Published ${date(a.published_at)}.${a.file_extension ? `<a href="${at}article.${a.file_extension}" aria-label="${escape(`${a.file_extension.toUpperCase()}: ${a.title}`)}">${escape(a.file_extension.toUpperCase())}</a>` : ''}</p></li>`;
	}).join('\n')}</ul>`;

	for (const article of ordered) {
		const own = notices.filter((n) => n.submission_id === article.submission_id)
			.sort((a, b) => a.published_at - b.published_at);
		const issue = issues.find((i) => i.articles.includes(article));
		const at = issue?.articles.indexOf(article);
		out.set(`${articlePath(article)}index.html`, articlePage(journal, article, own, base, links,
			{issue, before: issue?.articles[at - 1], after: issue?.articles[at + 1],
				collection: shown.collectionLine(article, '../../')}));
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
		if (hasEpub(article)) {
			out.set(`${articlePath(article)}article.epub`,
				epubFor(journal, article, own, figures.get(article.submission_id)));
		}
		for (const old of article.old_addresses ?? []) {
			// Never outside the old system's own folders, whatever the record says
			if (!OLD.test(old)) throw new Error(`"${old}" is not an old article address`);
			out.set(`${old}/index.html`, redirect(base + articlePath(article), article.title));
		}
	}
	const statements = (chosen) => chosen.filter(([key]) => journal.about?.[key])
		.map(([key, label]) => `<h2>${escape(heading(label))}</h2><p class="text" dir="auto">${escape(journal.about[key])}</p>`).join('\n');
	// What an author or reader asks first, beside the articles
	const facts = [
		statements([['news', 'News']]),
		shown.collectionList(),
		statements(REQUIRED.filter(([key]) => ['review', 'fees', 'licence'].includes(key))),
		journal.about?.guidelines ? '<p><a href="guidelines.html">Read the author guidelines</a></p>' : '',
	].filter(Boolean).join('\n');
	const addressOf = (issue) => `issues/${issueSlug(issue)}.html`;
	const monthOf = (issue) => new Date(Math.max(...issue.articles.map((a) => new Date(a.published_at).getTime())))
		.toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
	/** A row of covers that can be swiped or scrolled through */
	const shelf = (chosen, up, all = false) => `<ul class="shelf${all ? ' all' : ''}">${chosen.map((issue) => `<li><a href="${up}${addressOf(issue)}">${shown.face(issue, up, {lazy: true})}<strong dir="auto">${escape(issueName(issue))}</strong><span>${monthOf(issue)}</span>${shown.credit(issue) ? `<span class="credit" dir="auto">${shown.credit(issue)}</span>` : ''}</a></li>`).join('\n')}</ul>`;
	const [current, previous] = issues;
	const currentPanel = current ? `<section class="current" aria-label="Current issue">
${coverFor(current, more.covers) ? `<div class="current-cover">${shown.framed(current, '')}</div>`
		: `<a class="current-cover" href="${addressOf(current)}" tabindex="-1" aria-hidden="true">${shown.face(current, '')}</a>`}
<div><h2>Current issue</h2>
${shown.named(current)}
<p class="issue-name" dir="auto">${escape(issueName(current))}</p>
<p class="meta">${monthOf(current)}, ${count(current.articles.length)}</p>
${current.description ? `<p class="text" dir="auto">${escape(current.description)}</p>` : ''}
${inIssue(sectionsOf(current.articles), addressOf(current))}
<p class="actions"><a class="button" href="${addressOf(current)}">Read this issue</a>${previous ? `<a href="${addressOf(previous)}">Previous issue</a>` : ''}${issues.length > 1 ? '<a href="archive.html">All issues</a>' : ''}</p>
</div></section>` : '';
	out.set('index.html', page({title: journal.name, journal, links, here: 'index.html', front: true,
		body: `<main id="content">
${shown.strip()}
${currentPanel}
<div class="front-grid">
<div><h2>${ordered.length ? 'Latest articles' : 'Articles'}</h2>
${ordered.length ? list(ordered.slice(0, issues.length ? 8 : ordered.length), '', true) : '<p>Nothing has been published yet.</p>'}
${ordered.length ? `<p><a href="all.html">All ${count(ordered.length)}</a></p>` : ''}</div>
${facts ? `<aside class="facts" aria-label="About publishing here">${facts}</aside>` : ''}
</div>
${issues.length > 1 ? `<h2>Browse the issues</h2>\n${shelf(issues, '')}` : ''}
</main>`}));
	const addresses = [];
	for (const [i, issue] of issues.entries()) {
		const address = addressOf(issue);
		addresses.push([address, issue]);
		// The list runs newest first, so the earlier issue is the next one along
		const older = issues[i + 1];
		const newer = issues[i - 1];
		const turn = pager('Move between issues',
			older && ['Previous issue', `../${addressOf(older)}`, issueName(older)],
			newer && ['Next issue', `../${addressOf(newer)}`, issueName(newer)]);
		const parts = sectionsOf(issue.articles);
		out.set(address, page({title: `${issueName(issue)} | ${journal.name}`, up: '../', journal, links, here: 'archive.html',
			body: `<main id="content">
<p class="trail"><a href="../archive.html">All issues</a></p>
${turn}
<div class="issue-head">${shown.framed(issue, '../')}<div>${shown.named(issue)}<h1 dir="auto">${escape(issueName(issue))}</h1>
<p class="meta">${monthOf(issue)}, ${count(issue.articles.length)}</p>
${issue.description ? `<p class="text" dir="auto">${escape(issue.description)}</p>` : ''}
<h2>In this issue</h2>
${inIssue(parts, '')}</div></div>
<div class="issue-body">${parts.map((p) => `<h2 id="${p.id}" dir="auto">${escape(p.name)}</h2>\n${list(p.chosen, '../')}`).join('\n')}</div>
${turn}
</main>`}));
	}
	if (issues.length) {
		const volumes = [...new Set(issues.map((issue) => issue.volume))];
		out.set('archive.html', page({title: `Issues | ${journal.name}`, journal, links, here: 'archive.html',
			body: `<main id="content"><h1>Issues</h1>
${volumes.map((volume) => `<h2 dir="auto">${volume ? `Volume ${escape(volume)}` : 'Other issues'}</h2>
${shelf(issues.filter((issue) => issue.volume === volume), '', true)}`).join('\n')}
${shown.collectionList()}
</main>`}));
	}
	// Every article within two links of the front page, newest first
	const years = [...new Set(ordered.map((a) => iso(a.published_at).slice(0, 4)))];
	out.set('all.html', page({title: `All articles | ${journal.name}`, journal, links,
		body: `<main id="content" class="narrow"><h1>All articles</h1>
${years.map((year) => `<h2>${year}</h2>\n<ul class="every">${ordered.filter((a) => iso(a.published_at).startsWith(year))
		.map((a) => `<li dir="auto"><a href="${articlePath(a)}index.html">${retracted.has(a.submission_id) ? 'Retracted: ' : ''}${escape(a.title)}</a><span>${escape(a.authors.join(', '))}. ${date(a.published_at)}</span></li>`).join('\n')}</ul>`).join('\n') || '<p>Nothing has been published yet.</p>'}
</main>`}));
	out.set('about.html', page({title: `About | ${journal.name}`, journal, links, here: 'about.html',
		body: `<main id="content" class="narrow"><h1>About ${escape(journal.name)}</h1>
${journal.issn ? `<p>ISSN ${escape(journal.issn)}</p>` : ''}
${statements(REQUIRED)}
${journal.contact_email ? `<h2>Contact</h2><p>${escape(journal.contact_email)}</p>` : ''}
</main>`}));
	const board = boardOf(journal);
	if (board.length) {
		out.set('editorial.html', page({title: `Editorial board | ${journal.name}`, journal, links, here: 'editorial.html',
			body: `<main id="content" class="narrow"><h1>Editorial board</h1>
<ul class="board">${board.map((m) => `<li><strong dir="auto">${escape(m.name)}</strong>${m.role ? `<span class="role" dir="auto">${escape(m.role)}</span>` : ''}${m.affiliation ? `<span dir="auto">${escape(m.affiliation)}</span>` : ''}${m.orcid ? `<a href="https://orcid.org/${escape(m.orcid)}">ORCID ${escape(m.orcid)}</a>` : ''}</li>`).join('\n')}</ul>
</main>`}));
	}
	const policies = policiesOf(journal);
	const adopted = adoptedOn(journal);
	const groups = [...new Set(POLICIES.map((p) => p.group))];
	out.set('policies.html', page({title: `Policies | ${journal.name}`, journal, links, here: 'policies.html',
		body: `<main id="content" class="article">
<nav class="contents" aria-label="Policies"><ol>${policies.map((p) => `<li><a href="#${p.id}">${escape(p.title)}</a></li>`).join('')}</ol></nav>
<article><h1>Policies</h1>
${adopted ? `<p class="meta">Adopted by the publisher on ${date(adopted)}.</p>`
		: '<div class="notice"><p><strong>Draft policies.</strong> The publisher has not yet adopted them.</p></div>'}
${groups.map((group) => `<h2>${escape(group)}</h2>\n${policies.filter((p) => p.group === group && p.text)
		.map((p) => `<section class="policy" id="${p.id}"><h3>${escape(p.title)}</h3>\n${paragraphs(p.text, false)}</section>`).join('\n')}`).join('\n')}
</article></main>`}));
	if (journal.about?.guidelines) {
		out.set('guidelines.html', page({title: `For authors | ${journal.name}`, journal, links, here: 'guidelines.html',
			body: `<main id="content" class="narrow"><h1>For authors</h1>
<p class="text" dir="auto">${escape(journal.about.guidelines)}</p></main>`}));
	}
	shown.write(out, {page, list, count, links});
	out.set('feed.xml', feed(journal, ordered, base, shown.entries(base)));
	const urls = ['', 'all.html', 'about.html', 'policies.html', ...(board.length ? ['editorial.html'] : []), ...(journal.about?.guidelines ? ['guidelines.html'] : []),
		...(issues.length ? ['archive.html'] : []), ...addresses.map(([a]) => a), ...ordered.map(articlePath)];
	// When each article last changed: its publication, or a later notice
	const changed = new Map(ordered.map((a) => [articlePath(a), iso(Math.max(new Date(a.published_at).getTime(),
		...notices.filter((n) => n.submission_id === a.submission_id).map((n) => new Date(n.published_at).getTime())))]));
	for (const [address, when] of shown.addresses()) {
		urls.push(address);
		changed.set(address, iso(when));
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
