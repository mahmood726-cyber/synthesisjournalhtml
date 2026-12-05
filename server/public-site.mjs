// The public journal as plain web pages, served by the program itself at
// /journal/, so that readers and search engines need no JavaScript. Built from
// what a visitor may read, and rebuilt after changes.
import path from 'node:path';
import {buildSite, articlePath} from '../app/site.js';
import {TYPES as FILE_TYPES, IMAGE_TYPES, APPENDIX_TYPES} from '../app/filetype.js';
import {numbered} from '../app/appendices.js';
import {COVER_TYPES} from '../app/cover-image.js';
import {readPresence} from '../app/presence.js';
import {makeVerbs} from '../app/sql-verbs.js';
import {thumbnailsFor} from '../app/thumbnail.js';

const PAGE_TYPES = {'.epub': 'application/epub+zip',
	'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
	'.bib': 'application/x-bibtex; charset=utf-8',
	'.json': 'application/vnd.citationstyles.csl+json; charset=utf-8', '.woff': 'font/woff', '.png': 'image/png'};
// Its own styles only, and no scripts at all
const POLICY = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

/** Where a page of the built site says the article has moved to, or null when it is not such a page */
export function redirectOf(content) {
	if (!Buffer.isBuffer(content) && !(content instanceof Uint8Array)) return null;
	const head = Buffer.from(content.subarray(0, 800)).toString('utf8');
	const found = /^<!doctype html>[\s\S]*?<meta http-equiv="refresh" content="0; url=([^"]+)"/i.exec(head);
	if (!found) return null;
	const plain = found[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&apos;', "'").replaceAll('&amp;', '&');
	try {
		// Characters outside plain ASCII are written as percent codes, as a header must have them
		const place = new URL(plain);
		return place.protocol === 'https:' || place.protocol === 'http:' ? place.href : null;
	} catch {
		return null;
	}
}

export function publicSite({data, store, base}) {
	let built = null;
	// Front-page pictures already made, by the place of the figure they come from
	const thumbCache = new Map();
	// The day the pages were made: a call for papers closes when the day changes
	let made = '';

	async function build() {
		// Read exactly as a visitor, so nothing private can reach these pages
		const {select} = makeVerbs((sql, params) => data.asUser(null, sql, params));
		const [journal] = await select('journals');
		if (!journal) return new Map();
		const [articles, notices, issues, sections] = await Promise.all([
			select('articles', {journal_id: journal.id}), select('article_notices'),
			select('issues', {journal_id: journal.id}), select('sections', {journal_id: journal.id})]);
		// Files are fetched when asked for; here only their places
		const files = new Map(articles.filter((a) => a.file_path)
			.map((a) => [a.submission_id, {place: a.file_path}]));
		// The pictures of each article's figures, by the names its full text gives them
		const figures = new Map(articles.map((a) => [a.submission_id,
			new Map(Object.entries(a.figure_places ?? {}).map(([name, place]) => [name, {place}]))]));
		const appendixFiles = new Map(articles.map((a) => [a.submission_id,
			new Map(numbered(a.appendices).map((x) => [x.file, {place: x.place}]))]));
		const thumbnails = await thumbnailsFor(articles, async (a, name) => {
			const parts = [];
			for await (const part of (await store.download(null, a.figure_places[name])).open()) parts.push(part);
			return new Uint8Array(Buffer.concat(parts));
		}, {cache: thumbCache});
		const own = await readPresence(select, journal.id);
		const [preprints, preprintVersions] = await Promise.all([
			select('preprints', {journal_id: journal.id}), select('preprint_versions')]);
		const preprintFiles = new Map(preprintVersions.filter((v) => v.file_path)
			.map((v) => [v.id, {place: v.file_path}]));
		const coverFiles = new Map(own.covers.map((c) => [c.storage_path, {place: c.storage_path}]));
		// These pages lie in journal/, one folder below the journal's own screens
		const pages = buildSite({journal, articles, notices, issues, sections, app: '../', files, figures, appendixFiles,
			coverFiles, preprints, thumbnails,
			preprintVersions, preprintFiles, ...own}, base());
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

	/** A book is made when first asked for, from the pictures as stored, and kept */
	function book(entry) {
		entry.made ??= (async () => {
			const files = new Map();
			for (const [name, {place}] of entry.pictures) {
				const parts = [];
				for await (const part of (await store.download(null, place)).open()) parts.push(part);
				files.set(name, new Uint8Array(Buffer.concat(parts)));
			}
			return Buffer.from(entry.make(files));
		})().catch((error) => {
			entry.made = null;
			throw error;
		});
		return entry.made;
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
			let content = pages.get(name);
			// An old address without its closing slash still finds its page
			if (content === undefined && !name.endsWith('.html') && !path.extname(name)) content = pages.get(`${name}/index.html`);
			if (content === undefined) return null;
			// A moved article answers with a permanent redirect, which is what search engines follow
			const moved = redirectOf(content);
			if (moved) return {redirect: moved, type: 'text/plain', content: Buffer.alloc(0), headers: {}};
			const extension = path.extname(name);
			// What to count: an article page seen, or its file taken
			const article = /^articles\/([0-9a-f-]{36})\/(index\.html|article\.[a-z]+)$/.exec(name);
			const count = article && {id: article[1], kind: article[2] === 'index.html' ? 'views' : 'downloads'};
			if (extension === '.epub') {
				return {count, content: content.make ? await book(content) : content, type: PAGE_TYPES['.epub'],
					headers: {'Content-Security-Policy': POLICY, 'Content-Disposition': 'attachment'}};
			}
			if (content.place) {
				const picture = IMAGE_TYPES[extension.slice(1)] ?? COVER_TYPES[extension.slice(1)];
				return {count, content: await store.download(null, content.place),
					type: picture ?? FILE_TYPES[extension.slice(1)] ?? APPENDIX_TYPES[extension.slice(1)],
					headers: {'Content-Security-Policy': POLICY,
						// A PDF or a picture opens in the browser; anything else is saved
						'Content-Disposition': picture || extension === '.pdf' ? 'inline' : 'attachment'}};
			}
			return {count, content, type: PAGE_TYPES[extension] ?? 'application/x-research-info-systems',
				headers: {'Content-Security-Policy': POLICY, 'Cross-Origin-Resource-Policy': 'cross-origin'}};
		},
	};
}
