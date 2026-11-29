// Cover pictures, announcements and special collections: what the public website
// and the screens in the app both need to know about them.
import {siteLabels} from './site-labels.js';

const english = siteLabels('en');

/**
 * The fixed words of these features that stand alone, for the app's own screens,
 * which are in English. The public website looks the same words up in the
 * journal's language (site-labels.js), where those with a date or a name are too.
 */
export const LABELS = Object.fromEntries(['announcements', 'allAnnouncements', 'announcement', 'call',
	'currentAnnouncements', 'earlierAnnouncements', 'closed', 'collection', 'collections', 'issues', 'allIssues']
	.map((key) => [key, english.t(key)]));

export const KINDS = {announcement: LABELS.announcement, call: LABELS.call};

/** How long an announcement without a closing date stays on the front page */
export const CURRENT_DAYS = 60;

const day = (value) => new Date(value).toISOString().slice(0, 10);

/** Past its last day, counted in UTC */
export const isClosed = (item, now = new Date()) => Boolean(item.closes_on) && day(item.closes_on) < day(now);

/**
 * Whether it belongs on the front page: published, not closed, and either with a
 * closing date still ahead, or a call without one, or an announcement still new.
 */
export const isCurrent = (item, now = new Date()) => Boolean(item.published_at) && !isClosed(item, now)
	&& (Boolean(item.closes_on) || item.kind === 'call'
		|| now - new Date(item.published_at) <= CURRENT_DAYS * 86400000);

/** Those readers may see, newest first; drafts are never among them */
export const publicAnnouncements = (items) => items.filter((a) => a.published_at)
	.sort((a, b) => new Date(b.published_at) - new Date(a.published_at) || String(a.id).localeCompare(String(b.id)));

/** The journal's own picture for an issue, if one has arrived */
export const coverFor = (issue, covers = []) => covers.find((c) => c.stored
	&& c.volume === issue.volume && c.number === issue.number) ?? null;

/** Where a cover lies on the public website, made only of a plain identifier and kind */
export function coverFile({storage_path: place, extension}) {
	const found = /\/([0-9a-f-]{36})$/.exec(place);
	if (!found || !/^(png|jpg|webp)$/.test(extension)) throw new Error('not a cover place');
	return `covers/${found[1]}.${extension}`;
}

/** Tells apart names whose letters and figures read the same */
function mark(text) {
	let n = 2166136261;
	for (const c of text) n = Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0;
	return n.toString(16).padStart(8, '0');
}

/** A part of a web address for a collection: small letters, figures and hyphens only */
export function collectionSlug(name) {
	const words = String(name).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
		.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
	return `${words || 'collection'}-${mark(String(name))}`;
}

/**
 * The collections that hold at least one of these published articles, by name.
 * @returns {{name: string, slug: string, articles: object[]}[]}
 */
export function collectionsOf(articles, memberships = []) {
	const named = new Map(memberships.map((m) => [m.submission_id, m.name]));
	const found = new Map();
	for (const article of articles) {
		const name = named.get(article.submission_id);
		if (!name) continue;
		if (!found.has(name)) found.set(name, {name, slug: collectionSlug(name), articles: []});
		found.get(name).articles.push(article);
	}
	return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** What these features keep, as far as the reader of `select` may see it */
export async function readPresence(select, journalId) {
	const where = {journal_id: journalId};
	const [announcements, covers, memberships] = await Promise.all([
		select('announcements', where), select('issue_covers', where), select('article_collections', where)]);
	return {announcements, covers, memberships};
}
