// The public journal as plain web pages, served by the program itself at
// /journal/, so that readers and search engines need no JavaScript. Built from
// what a visitor may read, and rebuilt after changes.
import path from 'node:path';
import {buildSite, articlePath} from '../app/site.js';
import {TYPES as FILE_TYPES, IMAGE_TYPES} from '../app/filetype.js';
import {COVER_TYPES} from '../app/cover-image.js';
import {readPresence} from '../app/presence.js';
import {makeVerbs} from '../app/sql-verbs.js';

const PAGE_TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
	'.bib': 'application/x-bibtex; charset=utf-8',
	'.json': 'application/vnd.citationstyles.csl+json; charset=utf-8'};
// Its own styles only, and no scripts at all
const POLICY = "default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

export function publicSite({data, store, base}) {
	let built = null;
	// The day the pages were made: a call for papers closes when the day changes
	let made = '';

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
		// The pictures of each article's figures, by the names its full text gives them
		const figures = new Map(articles.map((a) => [a.submission_id,
			new Map(Object.entries(a.figure_places ?? {}).map(([name, place]) => [name, {place}]))]));
		const own = await readPresence(select, journal.id);
		const coverFiles = new Map(own.covers.map((c) => [c.storage_path, {place: c.storage_path}]));
		const pages = buildSite({journal, articles, notices, issues, files, figures, coverFiles, ...own}, base());
		// Each lies beside its article's page
		for (const article of articles) {
			for (const [name, content] of figures.get(article.submission_id)) {
				pages.set(`${articlePath(article)}${name}`, content);
			}
		}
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
			const today = new Date().toISOString().slice(0, 10);
			if (made !== today) built = null;
			made = today;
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
				const picture = IMAGE_TYPES[extension.slice(1)] ?? COVER_TYPES[extension.slice(1)];
				return {count, content: await store.download(null, content.place),
					type: picture ?? FILE_TYPES[extension.slice(1)],
					headers: {'Content-Security-Policy': POLICY,
						// A PDF or a picture opens in the browser; anything else is saved
						'Content-Disposition': picture || extension === '.pdf' ? 'inline' : 'attachment'}};
			}
			return {count, content, type: PAGE_TYPES[extension] ?? 'application/x-research-info-systems',
				headers: {'Content-Security-Policy': POLICY, 'Cross-Origin-Resource-Policy': 'cross-origin'}};
		},
	};
}
