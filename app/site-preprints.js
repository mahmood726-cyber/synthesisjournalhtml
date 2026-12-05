// The public website's preprint stream: a list, a page for each version and a
// news feed of its own, kept apart from the journal's articles and issues. Every
// page says first that the work is not peer reviewed. A withdrawn preprint keeps
// its page, with the reason in place of its text.
import {badgeGroups, preprintPath, preprintsWith} from './preprints.js';
import {translationsOf, autonym, languageOf} from './languages.js';
import {declarationsHtml} from './statements.js';
import {licenceAddress} from './discover.js';

const LIST = 'preprints/index.html';
const FEED = 'preprints/feed.xml';
/** The resource type "preprint" in the COAR vocabulary */
const PREPRINT_TYPE = 'http://purl.org/coar/resource_type/c_816b';
const FEED_ENTRIES = 30;

const names = (version) => (version.author_details?.length ? version.author_details
	: version.authors.map((name) => ({name})));

/**
 * @param {object} data journal, preprints and preprintVersions (the public
 *   records), preprintFiles (Map of a version's id to its bytes), articles,
 *   notices
 * @param {object} tools site.js's own: escape, paragraphs, byline, translated,
 *   page, articlePath, iso, voice
 */
export function preprintSite({journal, preprints = [], preprintVersions = [], preprintFiles = new Map(),
	articles = [], notices = []}, {escape, paragraphs, byline, translated, page, articlePath, iso, voice: v, glance, plainSummary}) {
	const {say} = v;
	const kept = preprintsWith(preprints, preprintVersions);
	const shown = Boolean(journal.preprints) || kept.length > 0;
	const stamp = (value) => new Date(value).toISOString();
	const articleOf = (p) => articles.find((a) => a.submission_id === p.article_id);
	const retracted = (a) => notices.some((n) => n.submission_id === a.submission_id && n.kind === 'retraction');
	const meta = (name, value) => (value ? `<meta name="${name}" content="${escape(value)}">\n` : '');
	// The journal's ISSN belongs to its articles, so these pages do not carry it
	const bare = {...journal, issn: null};
	const doiLink = (doi) => `<a href="https://doi.org/${escape(doi)}">https://doi.org/${escape(doi)}</a>`;
	const changed = (p) => new Date(Math.max(...p.versions.map((x) => new Date(x.posted_at).getTime()),
		...[p.withdrawn_at].filter(Boolean).map((x) => new Date(x).getTime())));

	/** The warning every preprint page and the list open with */
	const warning = () => `<div class="preprint-warning" role="note"><p><strong>${say('ppNoticeTitle')}</strong></p>
<p>${say('ppNotice', {journal: v.wrote(journal.name)})}</p></div>`;

	/** Where the work went, if it was published */
	function published(p, up) {
		const article = articleOf(p);
		if (!article) return '';
		const link = `<a href="${up}${articlePath(article)}index.html"${v.record(article)}>${escape(article.title)}</a>`;
		return `<div class="notice preprint-published"><p>${say('ppPublished', {link})}</p>${
			retracted(article) ? `<p><strong>${say('ppRetractedArticle')}</strong></p>` : ''}</div>`;
	}

	/** The five groups, each saying who looked at what, or that nothing is reported */
	function badges(p, version) {
		const line = (b) => `<li><span class="by-whom ${b.by}">${say(b.by === 'program' ? 'ppByProgram' : 'ppByEditor')}</span> ${
			say(`ppS_${b.key}`)}${b.source ? ` <span class="looked">${say(`ppSrc_${b.source}`)}</span>` : ''}</li>`;
		const groups = badgeGroups(version.badges).map(({group, lines}) => `<div class="badge-group" id="badges-${group}"><dt>${say(`ppG_${group}`)}</dt>
<dd>${lines.length ? `<ul>${lines.map(line).join('\n')}</ul>` : `<p class="unchecked">${say('ppNotChecked')}</p>`}</dd></div>`);
		return `<h2 id="checked">${say('ppBadges')}</h2>
<p class="meta">${say('ppBadgesIntro')}</p>
<dl class="badges">${groups.join('\n')}
<div class="badge-group" id="badges-peer"><dt>${say('ppG_peer')}</dt><dd><p><strong>${say('ppPeerNot')}</strong></p>${
	articleOf(p) ? `<p>${say('ppPeerPublished')}</p>` : ''}</dd></div></dl>`;
	}

	const versionList = (p, version, up) => `<h2 id="versions">${say('ppVersions')}</h2>
<ol class="preprint-versions" reversed>${[...p.versions].reverse().map((x) => `<li><a href="${up}${preprintPath(p.id, x.number)}index.html">${
	say('ppVersion', {n: x.number})}</a> <span class="meta">${say('ppPosted', {date: v.date(x.posted_at)})}${
	x.number === version.number ? ` (${say('ppThisVersion')})` : ''}${x.doi ? ` ${doiLink(x.doi)}` : ''}</span></li>`).join('\n')}</ol>`;

	/** What search engines read, which says that this is a preprint */
	function structured(p, version, address) {
		const language = languageOf(version.language)?.code;
		const publisher = String(journal.about?.publisher ?? '').split('\n')[0].trim();
		const data = {
			'@context': 'https://schema.org', '@type': 'ScholarlyArticle', additionalType: PREPRINT_TYPE,
			creativeWorkStatus: p.withdrawn_at ? 'Withdrawn preprint' : 'Preprint, not peer reviewed',
			headline: version.title, url: address, version: String(version.number),
			datePublished: iso(version.posted_at),
			...(p.withdrawn_at ? {dateModified: iso(p.withdrawn_at)} : {}),
			author: names(version).map((a) => ({'@type': 'Person', name: a.name,
				...(a.orcid ? {identifier: `https://orcid.org/${a.orcid}`} : {}),
				...(a.affiliation ? {affiliation: {'@type': 'Organization', name: a.affiliation}} : {})})),
			isAccessibleForFree: true,
			...(language ? {inLanguage: language} : {}),
			...(version.abstract ? {abstract: version.abstract.replace(/\s+/g, ' ').trim()} : {}),
			...(version.keywords?.length ? {keywords: version.keywords.join(', ')} : {}),
			...(version.doi ? {identifier: `https://doi.org/${version.doi}`, sameAs: `https://doi.org/${version.doi}`} : {}),
			...(licenceAddress(version.licence) ? {license: licenceAddress(version.licence)} : {}),
			...(publisher ? {publisher: {'@type': 'Organization', name: publisher}} : {}),
			...(version.file_path ? {encoding: {'@type': 'MediaObject', encodingFormat: 'application/pdf',
				contentUrl: `${address}preprint.pdf`}} : {}),
		};
		// Nothing in it can end the block it is placed in
		return `<script type="application/ld+json">${JSON.stringify(data)
			.replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}</script>\n`;
	}

	function head(p, version, base, up, canonicalOnly) {
		const address = `${base}${preprintPath(p.id, version.number)}`;
		const alternate = `<link rel="alternate" type="application/atom+xml" title="${say('ppFeed')}" href="${up}${FEED}">\n`;
		const canonical = `<link rel="canonical" href="${escape(address)}">\n`;
		// The address that always shows the newest version leaves the citation to it
		if (canonicalOnly) return alternate + canonical;
		const licence = licenceAddress(version.licence);
		const language = languageOf(version.language)?.code;
		return alternate + canonical + meta('citation_title', version.title)
			+ names(version).map((a) => meta('citation_author', a.name)
				+ meta('citation_author_institution', a.affiliation) + meta('citation_author_orcid', a.orcid)).join('')
			+ meta('citation_publication_date', iso(version.posted_at).replaceAll('-', '/'))
			+ meta('citation_online_date', iso(version.posted_at).replaceAll('-', '/'))
			+ meta('citation_abstract_html_url', address) + meta('citation_doi', version.doi)
			+ meta('citation_language', language)
			+ (version.keywords ?? []).map((word) => meta('citation_keywords', word)).join('')
			+ (version.file_path ? meta('citation_pdf_url', `${address}preprint.pdf`) : '')
			+ meta('dc.type', 'Preprint')
			+ `<link rel="type" href="${PREPRINT_TYPE}">\n`
			+ (version.doi ? `<link rel="cite-as" href="${escape(`https://doi.org/${encodeURI(String(version.doi).toWellFormed())}`)}">\n` : '')
			+ (licence ? `<link rel="license" href="${escape(licence)}">\n` : '')
			+ meta('description', `${v.words.t('ppNoticeTitle')}. ${p.withdrawn_at ? v.words.t('ppWithdrawn')
				: version.abstract.replace(/\s+/g, ' ').trim().slice(0, 250)}`)
			+ structured(p, version, address);
	}

	function versionPage(p, version, base, up, links, canonicalOnly) {
		const gone = Boolean(p.withdrawn_at);
		const newest = p.latest.number;
		const own = v.record(version, false);
		const address = `${base}${preprintPath(p.id, version.number)}`;
		const folder = `${up}${preprintPath(p.id, version.number)}`;
		const added = gone ? [] : translationsOf(version);
		const stated = v.words.code !== 'en' || (languageOf(version.language) && version.language !== 'en')
			? ' lang=""' : '';
		const declared = gone ? '' : declarationsHtml(version, {heading: (id) => v.words.t(`declaration_${id}`),
			attributes: `${stated} dir="auto"`});
		const cite = `${escape(names(version).map((a) => a.name).join(', '))}. ${escape(version.title)}. ${
			say('ppCiteMark', {n: version.number})} ${v.wrote(journal.name)}. ${v.date(version.posted_at)}. ${
			escape(version.doi ? `https://doi.org/${version.doi}` : address)}`;
		const contents = [...(gone ? [] : [...(version.abstract ? [['abstract', say('abstract')]] : []),
			...(String(version.plain_language_summary ?? '').trim() ? [['plain-language-summary', say('plainLanguageSummary')]] : []),
			['checked', say('ppBadges')], ...(declared ? [['stated', say('ppStated')]] : [])]),
		['versions', say('ppVersions')], ['cite', say('ppCite')]];
		const body = `<main id="content" class="article preprint">
<nav class="contents" aria-label="${say('inThisArticle')}"><ol>${contents.map(([id, label]) => `<li><a href="#${id}">${label}</a></li>`).join('')}</ol></nav>
<article>
<p class="trail"><a href="${up}${LIST}">${say('preprints')}</a></p>
${warning()}
<p class="kind">${say(gone ? 'ppWithdrawn' : 'preprint')}. ${say('ppVersion', {n: version.number})}</p>
<h1${own}>${escape(version.title)}</h1>
${gone ? `<div class="notice retracted"><h2>${say('ppWithdrawn')}</h2><p>${say('ppWithdrawnOn', {date: v.date(p.withdrawn_at)})}</p>
<h3>${say('ppReason')}</h3><p class="text"${v.theirs} dir="auto">${escape(p.withdrawal_reason)}</p></div>` : ''}
${version.number < newest ? `<div class="notice preprint-newer"><p><strong>${say('ppNewer', {link: `<a href="${up}${preprintPath(p.id, newest)}index.html">${say('ppVersion', {n: newest})}</a>`})}</strong></p></div>` : ''}
${published(p, up)}
${byline(names(version))}
<p class="meta where">${say('ppPosted', {date: v.date(version.posted_at)})}${version.doi ? ` ${doiLink(version.doi)}` : ''}</p>
<p class="actions">${version.file_path ? `<a class="button" href="${folder}preprint.pdf">${say('ppDownload')}</a>` : ''}<a href="#cite">${say('ppCite')}</a></p>
${gone ? '' : glance(version, v)}${!gone && version.abstract ? `<section class="abstract"><h2 id="abstract">${say('abstract')}</h2>\n${paragraphs(version.abstract, true, v.record(version))}</section>` : ''}${gone ? '' : plainSummary(version, v)}
${added.map((t) => `${translated(t)}\n`).join('')}${!gone && version.keywords?.length ? `<h2 id="keywords">${say('keywords')}</h2><ul class="keywords">${version.keywords.map((word) => `<li${v.record(version)}>${escape(word)}</li>`).join('')}</ul>` : ''}
${gone ? '' : badges(p, version)}
${declared ? `<h2 id="stated">${say('ppStated')}</h2>\n<dl class="declarations">${declared}</dl>` : ''}
<p>${say('licence', {licence: v.wrote(version.licence)})}</p>
${versionList(p, version, up)}
<h2 id="cite">${say('ppCite')}</h2>
<p class="cite"${v.record(version)}>${cite}</p>
<p class="meta"><a href="${up}policies.html#preprints">${say('ppPolicyLink')}</a></p>
</article>
</main>`;
		return page({title: `${v.words.t(gone ? 'ppWithdrawnTitleMark' : 'ppTitleMark', {title: version.title})} | ${journal.name}`,
			head: head(p, version, base, up, canonicalOnly), body, up, journal: bare, links, here: LIST, v});
	}

	function listPage(links) {
		const rows = kept.map((p) => {
			const latest = p.latest;
			const marks = v.record(latest);
			return `<li><h3${marks}><a href="../${preprintPath(p.id)}index.html">${escape(latest.title)}</a></h3>
<p class="by" dir="auto">${escape(latest.authors.join(', '))}</p>
<p class="meta">${p.withdrawn_at ? `<strong class="mark">${say('ppWithdrawnMark')}</strong> ` : ''}${say('preprint')}. ${say('ppVersion', {n: latest.number})}. ${say('ppPosted', {date: v.date(latest.posted_at)})}</p></li>`;
		});
		return page({title: `${v.words.t('preprints')} | ${journal.name}`, up: '../', journal: bare, links, here: LIST, v,
			head: `<link rel="alternate" type="application/atom+xml" title="${say('ppFeed')}" href="feed.xml">\n`,
			body: `<main id="content" class="narrow preprint-list"><h1>${say('preprints')}</h1>
${warning()}
<p>${say('ppListIntro')}</p>
<p class="meta"><a href="feed.xml">${say('ppFeed')}</a> <a href="../policies.html#preprints">${say('ppPolicyLink')}</a></p>
${rows.length ? `<ul class="list">${rows.join('\n')}</ul>` : `<p>${say('ppNone')}</p>`}
</main>`});
	}

	function feed(base) {
		const entries = [...kept].sort((a, b) => changed(b) - changed(a)).slice(0, FEED_ENTRIES).map((p) => {
			const latest = p.latest;
			const summary = p.withdrawn_at ? `${v.words.t('ppWithdrawn')}. ${p.withdrawal_reason}`
				: `${v.words.t('ppNotice', {journal: journal.name})}\n\n${latest.abstract}`;
			return `<entry${languageOf(latest.language) ? ` xml:lang="${latest.language}"` : ''}>
<id>${escape(base + preprintPath(p.id))}</id>
<title>${escape(v.words.t(p.withdrawn_at ? 'ppWithdrawnTitleMark' : 'ppTitleMark', {title: latest.title}))}</title>
<updated>${stamp(changed(p))}</updated>
<published>${stamp(p.versions[0].posted_at)}</published>
<link href="${escape(base + preprintPath(p.id, latest.number))}"/>
${latest.authors.map((name) => `<author><name>${escape(name)}</name></author>`).join('')}
<summary>${escape(summary)}</summary>
</entry>`;
		});
		return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>${escape(`${base}preprints/`)}</id>
<title>${escape(`${journal.name}: ${v.words.t('preprints')}`)}</title>
<updated>${stamp(kept.length ? Math.max(...kept.map((p) => changed(p).getTime())) : 0)}</updated>
<author><name>${escape(journal.name)}</name></author>
<link href="${escape(`${base}preprints/`)}"/>
<link rel="self" href="${escape(`${base}${FEED}`)}"/>
${entries.join('\n')}
</feed>
`;
	}

	return {
		// As in site.js: [address, the key of its label]
		links: shown ? [[LIST, 'preprints']] : [],
		/** Said on the page of an article that was first posted as a preprint */
		line(article, up) {
			const p = kept.find((x) => x.article_id === article.submission_id);
			if (!p) return '';
			const link = `<a href="${up}${preprintPath(p.id)}index.html">${say(p.withdrawn_at ? 'ppWithdrawn' : 'preprint')}</a>`;
			return `<p class="meta from-preprint">${say('ppFromArticle', {link})}</p>`;
		},
		write(out, {base, links}) {
			if (!shown) return;
			out.set(LIST, listPage(links));
			out.set(FEED, feed(base));
			for (const p of kept) {
				for (const version of p.versions) {
					const folder = preprintPath(p.id, version.number);
					out.set(`${folder}index.html`, versionPage(p, version, base, '../../../', links, false));
					if (!version.file_path) continue;
					const bytes = preprintFiles.get(version.id);
					if (!bytes) throw new Error(`the file for the preprint "${version.title}" is missing`);
					out.set(`${folder}preprint.pdf`, bytes);
				}
				out.set(`${preprintPath(p.id)}index.html`,
					versionPage(p, p.latest, base, '../../', links, true));
			}
		},
		/** [address, when it last changed] for the sitemap */
		addresses: () => (shown ? [['preprints/', kept.length ? Math.max(...kept.map((p) => changed(p).getTime())) : null],
			...kept.flatMap((p) => p.versions.map((x) => [preprintPath(p.id, x.number), changed(p)]))] : []),
	};
}

export const PREPRINT_CSS = `
/* The preprint stream: marked apart from the journal's articles */
.preprint-warning{margin-block:1.25rem 1.5rem;padding:.9rem 1.25rem;background:var(--warn-mist);border:2px solid var(--warn);border-radius:.4rem}
.preprint-warning p{margin:0;font:1rem/1.55 var(--sans)}
.preprint-warning strong{color:var(--warn);font-size:1.15rem}
.preprint .kind{margin-block-start:1rem}
.badges{margin:0;border-block-start:1px solid var(--rule)}
.badge-group{display:grid;grid-template-columns:minmax(0,11rem) minmax(0,1fr);gap:.25rem 1.25rem;padding-block:.8rem;border-block-end:1px solid var(--rule)}
.badge-group dt{font:700 .95rem/1.5 var(--sans)}
.badge-group dd{margin:0;font:.95rem/1.55 var(--sans);overflow-wrap:anywhere}
.badge-group ul{list-style:none;margin:0;padding:0}
.badge-group li{padding-block-end:.5rem}
.badge-group p{margin:0}
.by-whom{display:inline-block;margin-inline-end:.35rem;padding:0 .55rem;border:1px solid currentColor;border-radius:2rem;font:700 .75rem/1.6 var(--sans);color:var(--deep)}
.looked{display:block;color:var(--soft);font-size:.85rem}
.unchecked{color:var(--soft);font-style:italic}
.preprint-versions{font:.95rem/1.6 var(--sans);padding-inline-start:1.5rem}
.preprint-versions .meta{display:block;overflow-wrap:anywhere}
@media (max-width:40rem){.badge-group{grid-template-columns:minmax(0,1fr)}}
`;
