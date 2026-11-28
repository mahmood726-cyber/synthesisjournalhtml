// The public journal as plain web pages, served by the program itself at
// /journal/, so that readers and search engines need no JavaScript. Built from
// what a visitor may read, and rebuilt after changes.
import path from 'node:path';
import {buildSite} from '../app/site.js';
import {TYPES as FILE_TYPES} from '../app/filetype.js';
import {makeVerbs} from '../app/sql-verbs.js';

const PAGE_TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8'};
// Its own styles only, and no scripts at all
const POLICY = "default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

export function publicSite({data, store, base}) {
	let built = null;

	async function build() {
		// Read exactly as a visitor, so nothing private can reach these pages
		const {select} = makeVerbs((sql, params) => data.asUser(null, sql, params));
		const [journal] = await select('journals');
		if (!journal) return new Map();
		const [articles, notices, issues] = await Promise.all([
			select('articles', {journal_id: journal.id}), select('article_notices'),
			select('issues', {journal_id: journal.id})]);
		// Files are fetched when asked for; here only their places
		const files = new Map(articles.filter((a) => a.file_path)
			.map((a) => [a.submission_id, {place: a.file_path}]));
		const pages = buildSite({journal, articles, notices, issues, files}, base());
		// Kept as bytes, so that slow readers share one copy
		return new Map([...pages].map(([name, content]) =>
			[name, typeof content === 'string' ? Buffer.from(content) : content]));
	}

	return {
		changed() {
			built = null;
		},
		/** One page or file of the public journal, or null */
		async get(address) {
			built ??= build().catch((error) => {
				built = null;
				throw error;
			});
			const pages = await built;
			const name = address === '' || address.endsWith('/') ? `${address}index.html` : address;
			const content = pages.get(name);
			if (content === undefined) return null;
			const extension = path.extname(name);
			// What to count: an article page seen, or its file taken
			const article = /^articles\/([0-9a-f-]{36})\/(index\.html|article\.[a-z]+)$/.exec(name);
			const count = article && {id: article[1], kind: article[2] === 'index.html' ? 'views' : 'downloads'};
			if (content.place) {
				return {count, content: await store.download(null, content.place),
					type: FILE_TYPES[extension.slice(1)],
					headers: {'Content-Security-Policy': POLICY,
						// A PDF opens in the browser; anything else is saved
						'Content-Disposition': extension === '.pdf' ? 'inline' : 'attachment'}};
			}
			return {count, content, type: PAGE_TYPES[extension] ?? 'application/x-research-info-systems',
				headers: {'Content-Security-Policy': POLICY, 'Cross-Origin-Resource-Policy': 'cross-origin'}};
		},
	};
}
