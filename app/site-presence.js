// The public website's part for the journal's own cover pictures, announcements,
// calls for papers and special collections. site.js hands over its own tools for
// escaping text, writing paragraphs and listing articles, and the voice that
// gives fixed words in the journal's language and marks the journal's own.
import {cover} from './site-theme.js';
import {isClosed, isCurrent, publicAnnouncements, coverFor, coverFile,
	collectionsOf} from './presence.js';

const FEED = 10;
const FRONT = 3;

/**
 * @param {object} data journal, articles, issues, announcements, covers (their
 *   records), coverFiles (Map of a cover's place to bytes), memberships, now
 * @param {{escape: Function, paragraphs: Function, voice: object}} tools
 */
export function presence({journal, articles, issues, announcements = [], covers = [], coverFiles = new Map(),
	memberships = [], now = new Date()}, {escape, paragraphs, voice: v}) {
	const {say, date} = v;
	/** Attributes of what the journal wrote, in a language nobody recorded */
	const written = `${v.theirs} dir="auto"`;
	const number = (count) => v.number('articleCount', count);
	// Drafts are dropped here too: a manager's download reads them
	const posted = publicAnnouncements(announcements);
	const current = posted.filter((a) => isCurrent(a, now));
	const collections = collectionsOf(articles, memberships);
	const collectionNamed = new Map(collections.map((c) => [c.name, c]));
	const collectionAt = (c) => `collections/${c.slug}.html`;
	const anchor = (a) => `announcements.html#a-${a.id}`;
	const changed = (a) => new Date(a.updated_at ?? a.published_at);
	const latest = (dates) => new Date(Math.max(0, ...dates.map((d) => new Date(d).getTime())));

	/** The journal's own picture where there is one, otherwise the drawn cover */
	function face(issue, up, {lazy = false} = {}) {
		const own = coverFor(issue, covers);
		if (!own) return cover(journal, issue, escape);
		return `<img class="cover own" src="${escape(up + coverFile(own))}" alt="${escape(own.description)}"${v.theirs}${lazy ? ' loading="lazy"' : ''}>`;
	}
	const credit = (issue) => {
		const named = coverFor(issue, covers)?.credit;
		return named ? say('coverCredit', {credit: v.wrote(named)}) : '';
	};
	/** A cover standing alone, with its credit beneath */
	const framed = (issue, up) => (coverFor(issue, covers)
		? `<figure class="cover-box">${face(issue, up)}${credit(issue) ? `<figcaption dir="auto">${credit(issue)}</figcaption>` : ''}</figure>`
		: face(issue, up));
	/** The journal's name in words, where a picture may not carry it */
	const named = (issue) => (coverFor(issue, covers)
		? `<p class="meta journal-line"${written}>${escape(journal.name)}${journal.issn ? `, ISSN ${escape(journal.issn)}` : ''}</p>` : '');

	const closing = (a) => (a.closes_on
		? say(isClosed(a, now) ? 'closedOn' : 'closesOn', {date: date(a.closes_on)}) : '');
	const when = (a) => (a.closes_on ? ` <span class="meta">${closing(a)}</span>` : '');

	const strip = () => (current.length ? `<section class="news" aria-label="${say('announcements')}">
<h2>${say('announcements')}</h2>
<ul>${current.slice(0, FRONT).map((a) => `<li><span class="news-kind">${say(a.kind)}</span> <a href="${escape(anchor(a))}"${written}>${escape(a.title)}</a>${when(a)}</li>`).join('\n')}</ul>
<p><a href="announcements.html">${say('allAnnouncements')}</a></p>
</section>` : '');

	const item = (a) => {
		const held = collectionNamed.get(a.collection);
		return `<article class="item" id="a-${escape(a.id)}">
<p class="news-kind">${say(a.kind)}${isClosed(a, now) ? ` <strong class="mark">${say('closed')}</strong>` : ''}</p>
<h3${written}>${escape(a.title)}</h3>
<p class="meta">${say('postedOn', {date: date(a.published_at)})}${a.closes_on ? ` ${closing(a)}.` : ''}</p>
${paragraphs(a.body, false, written)}
${a.collection ? `<p class="meta" dir="auto">${say('collectionLine', {name: held ? `<a href="${collectionAt(held)}">${v.wrote(a.collection)}</a>` : v.wrote(a.collection)})}</p>` : ''}
</article>`;
	};

	/** Links to the collections, from a page in the top folder */
	const collectionList = () => (collections.length ? `<h2>${say('collections')}</h2>
<ul class="collections">${collections.map((c) => `<li dir="auto"><a href="${collectionAt(c)}"${v.theirs}>${escape(c.name)}</a> <span class="meta">${c.articles.length}</span></li>`).join('\n')}</ul>` : '');

	/** Said on the page of an article that belongs to a collection */
	const collectionLine = (article, up) => {
		const held = collections.find((c) => c.articles.includes(article));
		return held ? `<p class="meta in-collection" dir="auto">${say('collectionLine', {name: `<a href="${up}${collectionAt(held)}">${v.wrote(held.name)}</a>`})}</p>` : '';
	};

	/** @param {{page: Function, list: Function, links: Array}} site */
	function write(out, {page, list, links}) {
		for (const issue of issues) {
			const own = coverFor(issue, covers);
			if (!own) continue;
			const bytes = coverFiles.get(own.storage_path);
			if (!bytes) throw new Error('the picture of an issue cover is missing');
			out.set(coverFile(own), bytes);
		}
		if (posted.length) {
			const earlier = posted.filter((a) => !current.includes(a));
			const group = (title, chosen) => (chosen.length ? `<h2>${title}</h2>\n${chosen.map(item).join('\n')}` : '');
			out.set('announcements.html', page({title: `${v.words.t('announcements')} | ${journal.name}`, journal, links, v,
				here: 'announcements.html', body: `<main id="content" class="narrow"><h1>${say('announcements')}</h1>
${group(say('currentAnnouncements'), current)}
${group(say('earlierAnnouncements'), earlier)}
</main>`}));
		}
		for (const c of collections) {
			const calls = posted.filter((a) => a.collection === c.name);
			out.set(collectionAt(c), page({title: `${c.name} | ${journal.name}`, up: '../', journal, links, v,
				body: `<main id="content" class="narrow collection-page">
<p class="kind">${say('collection')}</p>
<h1${written}>${escape(c.name)}</h1>
<p class="meta">${number(c.articles.length)}</p>
${calls.length ? `<ul class="collection-calls">${calls.map((a) => `<li><span class="news-kind">${say(a.kind)}</span> <a href="../${escape(anchor(a))}"${written}>${escape(a.title)}</a>${isClosed(a, now) ? ` <strong class="mark">${say('closed')}</strong>` : when(a)}</li>`).join('\n')}</ul>` : ''}
${list(c.articles, '../')}
</main>`}));
		}
	}

	return {
		face, framed, named, credit, strip, collectionList, collectionLine, write,
		// As in site.js: [address, the key of its label]
		links: posted.length ? [['announcements.html', 'announcements']] : [],
		/** Feed entries, each with its date so that they sort among the articles */
		entries: (base) => posted.slice(0, FEED).map((a) => ({at: changed(a), xml: `<entry>
<id>${escape(`${base}${anchor(a)}`)}</id>
<title>${escape(v.words.t(isClosed(a, now) ? 'closedAnnouncementTitle' : 'announcementTitle',
	{kind: v.words.t(a.kind), title: a.title}))}</title>
<updated>${changed(a).toISOString()}</updated>
<published>${new Date(a.published_at).toISOString()}</published>
<link href="${escape(`${base}${anchor(a)}`)}"/>
<author><name>${escape(journal.name)}</name></author>
<summary>${escape(a.body)}</summary>
</entry>`})),
		/** [address, when it last changed] for the sitemap */
		addresses: () => [
			...(posted.length ? [['announcements.html', latest(posted.map(changed))]] : []),
			...collections.map((c) => [collectionAt(c), latest(c.articles.map((a) => a.published_at))])],
	};
}

export const PRESENCE_CSS = `
/* The journal's own cover pictures */
.cover.own{box-shadow:0 22px 34px -18px rgb(10 10 20 / .55),0 3px 10px -3px rgb(10 10 20 / .3),0 0 0 1px rgb(0 0 0 / .1)}
.cover-box{margin:0;min-width:0}
.cover-box figcaption,.shelf .credit{font:.8rem/1.45 var(--sans);color:var(--soft);overflow-wrap:anywhere}
.cover-box figcaption{margin-block-start:.9rem}
.journal-line{margin:0 0 .25rem}
@media (max-width:40rem){.cover-box{max-width:18rem}}
/* Announcements, calls for papers and special collections */
.news{margin-block-start:2rem;border-block-start:3px solid var(--deep);border-block-end:1px solid var(--rule);padding-block:.75rem;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.25rem 2rem;align-items:baseline}
.news h2{margin:0;font:600 1rem/1.5 var(--sans)}
.news>p{margin:0;font:.9rem/1.5 var(--sans);text-align:end}
.news ul{grid-column:1/-1;grid-row:2;list-style:none;margin:0;padding:0}
.news li,.collection-calls li{padding-block:.3rem}
.news li a{font-weight:700;margin-inline-end:.75rem}
.news-kind{font:600 .85rem/1.5 var(--sans);color:var(--soft);margin-inline-end:.5rem}
@media (max-width:40rem){.news{grid-template-columns:minmax(0,1fr)}.news>p{text-align:start;grid-row:3}.news li{padding-block:.5rem}.news .news-kind,.news li a{display:block}}
.item{padding-block:1.5rem;border-block-end:1px solid var(--rule);scroll-margin-top:1rem}
.item .news-kind{margin:0 0 .25rem}
.item h3{margin:0 0 .25rem;font-size:1.35rem}
.item .meta{margin-block-end:.75rem}
.item p:last-child{margin-block-end:0}
.mark{display:inline-block;margin-inline-start:.4rem;padding:.05rem .6rem;border:1px solid currentColor;border-radius:2rem;color:var(--warn);font:700 .8rem/1.6 var(--sans)}
/* The archive shows every cover at once; the front page keeps its single row */
.shelf.all{grid-auto-flow:row;grid-template-columns:repeat(auto-fill,minmax(min(100%,clamp(8.5rem,20vw,12rem)),1fr));gap:1.75rem 1.25rem;overflow:visible}
.shelf.all li{max-width:13rem;min-width:0}
.collections{list-style:none;margin:0;padding:0}
.collections li{padding-block:.25rem}
.collection-page h1{margin:0 0 .25rem;font-size:clamp(1.9rem,4vw,2.7rem)}
.collection-calls{list-style:none;margin:0 0 1rem;padding:.5rem 1.25rem;background:var(--mist)}
.in-collection{margin-block:.25rem 1rem}
@media print{.news>p{display:none}}
`;
