// Facts the readiness checks rest on, held to what an index's reviewers would accept.

// Names that can never be a public journal's address
const RESERVED = /\.(?:test|example|invalid|local|localhost|localdomain|internal|lan|home|corp|intranet|onion|arpa)$/i;
// Names kept for examples (RFC 2606): never a real journal
const EXAMPLES = /(?:^|\.)example\.(?:com|org|net)$/i;

/**
 * Whether an address is a public website over HTTPS: not a test or private name, not an IP
 * number, and with no password in it. A site shown to indexes cannot be reached otherwise.
 */
export function publicAddress(address) {
	let url;
	try {
		url = new URL(String(address ?? '').trim());
	} catch {
		return false;
	}
	if (url.protocol !== 'https:' || url.username || url.password) return false;
	const host = url.hostname.toLowerCase().replace(/\.$/, '');
	if (!host.includes('.') || RESERVED.test(host) || EXAMPLES.test(host) || host === 'localhost') return false;
	// An IP number (v4 in dots, or v6 in brackets) is not a name an index can hold
	return !(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('['));
}

const titleKey = (a) => String(a.title ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const doiKey = (a) => String(a.doi ?? '').toLowerCase().trim();

/**
 * One of each article: a second record with the same title, or the same DOI, is the same article
 * entered twice and does not count again.
 * @returns {{articles: object[], duplicates: number}}
 */
export function distinctArticles(list) {
	const titles = new Set();
	const dois = new Set();
	const articles = [];
	for (const a of list) {
		const t = titleKey(a);
		const d = doiKey(a);
		if ((t && titles.has(t)) || (d && dois.has(d))) continue;
		if (t) titles.add(t);
		if (d) dois.add(d);
		articles.push(a);
	}
	return {articles, duplicates: list.length - articles.length};
}

/** Whether an article has been published by `now`: one dated later is not yet published */
export function publishedBy(article, now) {
	const at = new Date(article.published_at).getTime();
	return Number.isFinite(at) && at <= now.getTime();
}

/** Whether the recorded full text has any content: an empty shell makes no body in the XML */
export function hasFullText(article) {
	const text = article.full_text;
	if (!text || typeof text !== 'object') return false;
	return (text.sections ?? []).some((s) => (s.blocks ?? []).length > 0);
}
