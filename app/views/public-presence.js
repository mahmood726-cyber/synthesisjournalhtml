// What readers see in the app of issues and their covers, announcements and
// special collections. The same records and rules as on the public website.
import {h, day, empty} from '../ui.js';
import {issuesOf, issueName, issueSlug} from '../issues.js';
import {cover, colourOf, COLOURS, COVER_CSS} from '../site-theme.js';
import {LOOK_COVER_CSS} from '../cover-looks.js';
import {COVER_TYPES} from '../cover-image.js';
import {siteLabels} from '../site-labels.js';
import {readPresence, coverFor, publicAnnouncements, isCurrent, isClosed, collectionsOf,
	LABELS, KINDS} from '../presence.js';

// The app's own screens are in English
const words = siteLabels('en');

let styled = false;
/** The covers' own style rules, added without a style element, which the page forbids */
function style() {
	if (styled) return;
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(COVER_CSS + LOOK_COVER_CSS);
	document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
	styled = true;
}

const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
	(c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

// A stored picture never changes, so each is turned into an address once
const pictures = new Map();
async function pictureAddress(store, record) {
	if (!pictures.has(record.storage_path)) {
		const bytes = await store.download(record.storage_path);
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		pictures.set(record.storage_path, `data:${COVER_TYPES[record.extension]};base64,${btoa(binary)}`);
	}
	return pictures.get(record.storage_path);
}

/** One issue's cover: the journal's own picture, or the drawn one */
export async function face(ctx, issue, covers) {
	style();
	const own = coverFor(issue, covers);
	if (own) {
		try {
			return h('img', {class: 'cover own', src: await pictureAddress(ctx.store, own), alt: own.description});
		} catch (error) {
			// A picture that cannot be fetched must not hide the page
			console.info(`cover not shown: ${error.message}`);
		}
	}
	// Safe to read as HTML: every word in it has been escaped
	const drawn = new DOMParser().parseFromString(cover(ctx.journal, issue, escape), 'text/html').body.firstElementChild;
	const node = document.adoptNode(drawn);
	node.style.setProperty('--band', COLOURS[colourOf(ctx.journal)].light[0]);
	return node;
}

const credit = (issue, covers) => {
	const named = coverFor(issue, covers)?.credit;
	return named ? h('span', {class: 'credit', dir: 'auto'}, words.t('coverCredit', {credit: named})) : null;
};

const monthOf = (issue) => new Date(Math.max(...issue.articles.map((a) => new Date(a.published_at).getTime())))
	.toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const count = (n) => `${n} ${n === 1 ? 'article' : 'articles'}`;

export async function shelf(ctx, issues, covers, all = false) {
	const items = await Promise.all(issues.map(async (issue) => h('li', {},
		h('a', {href: `#/issue/${issueSlug(issue)}`}, await face(ctx, issue, covers),
			h('strong', {dir: 'auto'}, issueName(issue)), h('span', {}, monthOf(issue)), credit(issue, covers)))));
	return h('ul', {class: all ? 'shelf all' : 'shelf'}, items);
}

export async function currentIssue(ctx, issues, covers) {
	const [current, previous] = issues;
	return h('section', {class: 'current', 'aria-label': 'Current issue'},
		h('figure', {}, await face(ctx, current, covers), credit(current, covers)),
		h('div', {},
			h('p', {class: 'muted'}, 'Current issue'),
			h('p', {class: 'issue-name', dir: 'auto'}, issueName(current)),
			h('p', {class: 'muted', dir: 'auto'}, `${ctx.journal.name}, ${monthOf(current)}, ${count(current.articles.length)}`),
			current.description && h('p', {class: 'prose', dir: 'auto'}, current.description),
			h('p', {class: 'actions'},
				h('a', {class: 'button', href: `#/issue/${issueSlug(current)}`}, 'Read this issue'),
				previous && h('a', {href: `#/issue/${issueSlug(previous)}`}, 'Previous issue'))));
}

const closing = (a) => (a.closes_on
	? ` ${words.t(isClosed(a) ? 'closedOn' : 'closesOn', {date: day(a.closes_on)})}.` : '');

export function newsStrip(announcements) {
	const current = publicAnnouncements(announcements).filter((a) => isCurrent(a));
	const all = publicAnnouncements(announcements).length;
	if (!all) return null;
	// Nothing current: only the way to the page
	if (!current.length) return h('p', {}, h('a', {href: '#/announcements'}, LABELS.allAnnouncements));
	return h('section', {class: 'news', 'aria-label': LABELS.announcements},
		h('h2', {}, LABELS.announcements),
		h('ul', {}, current.slice(0, 3).map((a) => h('li', {},
			h('span', {class: 'muted'}, `${KINDS[a.kind]}: `),
			h('a', {href: '#/announcements', dir: 'auto'}, a.title),
			h('span', {class: 'muted'}, closing(a))))),
		h('p', {}, h('a', {href: '#/announcements'}, LABELS.allAnnouncements)));
}

const back = (journal) => h('p', {}, h('a', {href: '#/', dir: 'auto'}, journal.name));
const missing = (journal, title) => [back(journal), h('h1', {}, title)];

async function everything(ctx) {
	const {store, journal} = ctx;
	const [articles, notices, notes, own] = await Promise.all([
		store.select('articles', {journal_id: journal.id}), store.select('article_notices'),
		store.select('issues', {journal_id: journal.id}), readPresence(store.select, journal.id)]);
	articles.sort((a, b) => b.published_at - a.published_at);
	return {articles, issues: issuesOf(articles, notes), ...own,
		retracted: new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id))};
}

const list = (articles, retracted) => h('ul', {class: 'articles'}, articles.map((a) => h('li', {},
	h('h3', {class: 'title', dir: 'auto'}, h('a', {href: `#/article/${a.submission_id}`},
		retracted.has(a.submission_id) ? `Retracted: ${a.title}` : a.title)),
	h('p', {class: 'by', dir: 'auto'}, a.authors.join(', ')),
	h('p', {class: 'muted'}, `${a.section ? `${a.section}. ` : ''}Published ${day(a.published_at)}`))));

export async function issuesPage(ctx) {
	const {issues, covers} = await everything(ctx);
	const volumes = [...new Set(issues.map((issue) => issue.volume))];
	const shelves = await Promise.all(volumes.map(async (volume) => [
		h('h2', {dir: 'auto'}, volume ? `Volume ${volume}` : 'Other issues'),
		await shelf(ctx, issues.filter((issue) => issue.volume === volume), covers, true)]));
	return [back(ctx.journal), h('h1', {}, LABELS.issues),
		issues.length === 0 && empty('No published article has a volume or issue number yet.'), shelves];
}

export async function issuePage(ctx, slug) {
	const {issues, covers, retracted} = await everything(ctx);
	const at = issues.findIndex((issue) => issueSlug(issue) === slug);
	if (at < 0) return missing(ctx.journal, 'Issue not found');
	const issue = issues[at];
	// The list runs newest first, so the earlier issue is the next one along
	const older = issues[at + 1];
	const newer = issues[at - 1];
	const way = (to, label, kind) => (to ? h('a', {class: kind, rel: kind, href: `#/issue/${issueSlug(to)}`},
		h('span', {}, label), h('strong', {dir: 'auto'}, issueName(to))) : h('span', {}));
	const turn = () => (older || newer) && h('nav', {class: 'pager', 'aria-label': 'Move between issues'},
		way(older, 'Previous issue', 'prev'), way(newer, 'Next issue', 'next'));
	const sections = new Map();
	for (const article of issue.articles) {
		const name = article.section || 'Articles';
		sections.set(name, [...sections.get(name) ?? [], article]);
	}
	return [
		h('p', {}, h('a', {href: '#/', dir: 'auto'}, ctx.journal.name), ' / ',
			h('a', {href: '#/issues'}, LABELS.allIssues)),
		turn(),
		h('div', {class: 'issue-head'},
			h('figure', {}, await face(ctx, issue, covers), credit(issue, covers)),
			h('div', {},
				h('p', {class: 'muted', dir: 'auto'}, ctx.journal.name),
				h('h1', {dir: 'auto'}, issueName(issue)),
				h('p', {class: 'muted'}, `${monthOf(issue)}, ${count(issue.articles.length)}`),
				issue.description && h('p', {class: 'prose', dir: 'auto'}, issue.description))),
		[...sections].map(([name, chosen]) => [h('h2', {dir: 'auto'}, name), list(chosen, retracted)]),
		turn(),
	].filter(Boolean);
}

export async function announcementsPage(ctx) {
	const {articles, announcements, memberships} = await everything(ctx);
	const posted = publicAnnouncements(announcements);
	const current = posted.filter((a) => isCurrent(a));
	const collections = collectionsOf(articles, memberships);
	const item = (a) => {
		const held = collections.find((c) => c.name === a.collection);
		return h('article', {class: 'announced'},
			h('p', {class: 'muted'}, KINDS[a.kind], isClosed(a) && h('strong', {class: 'status'}, LABELS.closed)),
			h('h3', {dir: 'auto'}, a.title),
			h('p', {class: 'muted'}, `${words.t('postedOn', {date: day(a.published_at)})}${closing(a)}`),
			h('p', {class: 'prose', dir: 'auto'}, a.body),
			a.collection && h('p', {dir: 'auto'}, `${LABELS.collection}: `,
				held ? h('a', {href: `#/collection/${held.slug}`}, a.collection) : a.collection));
	};
	const group = (title, chosen) => chosen.length > 0 && [h('h2', {}, title), chosen.map(item)];
	return [back(ctx.journal), h('h1', {}, LABELS.announcements),
		posted.length === 0 && empty('There are no announcements.'),
		group(LABELS.currentAnnouncements, current),
		group(LABELS.earlierAnnouncements, posted.filter((a) => !current.includes(a))),
		collections.length > 0 && [h('h2', {}, LABELS.collections),
			h('ul', {}, collections.map((c) => h('li', {dir: 'auto'},
				h('a', {href: `#/collection/${c.slug}`}, c.name))))]];
}

export async function collectionPage(ctx, slug) {
	const {articles, memberships, retracted} = await everything(ctx);
	const found = collectionsOf(articles, memberships).find((c) => c.slug === slug);
	if (!found) return missing(ctx.journal, 'Collection not found');
	return [back(ctx.journal), h('p', {class: 'muted'}, LABELS.collection),
		h('h1', {dir: 'auto'}, found.name), h('p', {class: 'muted'}, count(found.articles.length)),
		list(found.articles, retracted)];
}
