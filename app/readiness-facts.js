// Facts the readiness checks rest on, held to what an index's reviewers would accept.
import {VISIBLE} from "./fulltext/model.js";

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
const doiKey = (a) => {
    let value = String(a.doi ?? '').trim().replace(/^doi:\s*/i, '');
    // Imports may represent the same DOI as a bare identifier or resolver URL.
    try {
        const u = new URL(value);
        if (['http:', 'https:'].includes(u.protocol) && ['doi.org', 'dx.doi.org'].includes(u.hostname.toLowerCase())
            && !u.username && !u.password) value = decodeURIComponent(u.pathname.slice(1));
    } catch { /* retain a bare identifier */ }
    return value.toLowerCase();
};

/**
 * A record linked to another by a nonempty normalized title or DOI is a
 * potential duplicate. Group connected matches, including bridges that appear
 * later, so the result does not depend on record order. Review flagged groups
 * before deleting anything; a shared title alone is not proof of duplication.
 * @returns {{articles: object[], duplicates: number}}
 */
export function distinctArticles(list) {
    const parents = list.map((_, i) => i);
    const root = (i) => {
        while (parents[i] !== i) {
            parents[i] = parents[parents[i]];
            i = parents[i];
        }
        return i;
    };
    const join = (a, b) => {
        const x = root(a), y = root(b);
        if (x !== y) parents[Math.max(x, y)] = Math.min(x, y);
    };
    const keys = new Map();
    list.forEach((a, index) => {
        for (const [kind, value] of [['title', titleKey(a)], ['doi', doiKey(a)]]) {
            if (!value) continue;
            const key = kind + ':' + value;
            if (keys.has(key)) join(index, keys.get(key));
            else keys.set(key, index);
        }
    });
    const articles = list.filter((_, i) => root(i) === i);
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
	const arr = (value) => Array.isArray(value) ? value : [];
    const visible = (content) => arr(content).some((run) =>
        typeof run?.text === 'string' && VISIBLE.test(run.text));
    // A blank paragraph, heading-only shell, or unrecognised block must not
    // qualify an article. Require actual textual content somewhere in the body.
    return arr(text.sections).some((s) => arr(s?.blocks).some((b) => {
        if (b?.type === 'paragraph') return visible(b.content);
        if (b?.type === 'list') return arr(b.items).some(visible);
        if (b?.type === 'table') return visible(b.caption) || [...arr(b.head), ...arr(b.body)]
            .some((row) => arr(row).some((cell) => visible(cell?.content)));
        if (b?.type === 'figure') return visible(b.caption) || (typeof b.alt === 'string' && VISIBLE.test(b.alt));
        return false;
    }));
}
