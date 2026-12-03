// The website in more than one language. The journal's own language is built as
// ever, at the top; each extra language is the same site built again in that
// language under its own folder (fr/, pt/, ar/), with its own labels and
// direction. What the authors and the journal wrote is as they wrote it.
//
// Only pages are repeated. Files that are not pages (the articles' PDFs and
// figures, covers, style sheet, fonts, citations, the news feed) stay once, at the
// top, and every copy links to them there. Each page lists its versions in the
// head (canonical, hreflang) and at the foot (a plain list of the languages'
// own names), and the sitemap lists them all.
import {siteLabels, LABELS} from './site-labels.js';
import {languageOf, autonym} from './languages.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'})[c]);

/** The language the website's own words are in, as chosen */
export const mainLanguage = (journal) => siteLabels(journal.about?.site_language).code;

/**
 * The further languages a journal has asked for ("fr, pt"), in the order asked;
 * only those the website can speak, and never the main one.
 */
export function extraLanguages(journal) {
	const asked = journal.about?.site_languages;
	const main = mainLanguage(journal);
	const list = Array.isArray(asked) ? asked : String(asked ?? '').split(/[\s,;]+/);
	return [...new Set(list.map((code) => String(code).trim().toLowerCase())
		.filter((code) => code && code !== main && Object.hasOwn(LABELS, code)))];
}

/** A page: an HTML file that is not a redirect */
const isPage = (name, content) => name.endsWith('.html') && typeof content === 'string'
	&& !/http-equiv="refresh"/i.test(content);
/** The address a page is known by: its folder, where it is the folder's index */
const addressOf = (file) => (file === 'index.html' ? '' : file.endsWith('/index.html') ? file.slice(0, -'index.html'.length) : file);
/** The file an address stands for */
const fileOf = (address) => (address === '' ? 'index.html' : address.endsWith('/') ? `${address}index.html` : address);

/** The way from one file to another, both as paths from the top folder */
function relative(from, to) {
	const here = from.split('/').slice(0, -1);
	const there = to.split('/');
	let same = 0;
	while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++;
	return [...here.slice(same).map(() => '..'), ...there.slice(same)].join('/');
}

/**
 * A copy's page, whose links to what is not a page are to be pointed at the top
 * folder, one folder further up than the copy's own.
 * @param {string} html
 * @param {string} file the page's path within the copy
 */
function pointToTop(html, file) {
	const inside = file.split('/').slice(0, -1);
	return html.replace(/(\s(?:href|src)=")([^"]*)"/g, (all, lead, value) => {
		if (!value || value.startsWith('#') || value.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(value)) return all;
		const path = value.split(/[?#]/)[0];
		const rest = value.slice(path.length);
		const parts = [...inside];
		for (const part of path.split('/')) {
			if (part === '' || part === '.') continue;
			if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
			else parts.push(part);
		}
		const target = parts.join('/');
		const page = !target.startsWith('..') && (path === '' || path.endsWith('/') || target.endsWith('.html'));
		return page ? all : `${lead}${'../'.repeat(inside.length + 1)}${target}${rest}"`;
	});
}

/**
 * @param {Map<string, string|Uint8Array>} out the site in the main language
 * @param {(code: string) => Map} build the site in another language
 * @param {{journal: object}} data
 * @param {string} base the address of the site, ending in "/"
 * @param {string[]} extra codes of the further languages
 * @returns {Map<string, string|Uint8Array>} the whole site
 */
export function withLanguages(out, build, {journal}, base, extra) {
	const main = mainLanguage(journal);
	const languages = [main, ...extra];
	const copies = new Map(extra.map((code) => [code, build(code)]));
	const whole = new Map(out);
	const folder = (code) => (code === main ? '' : `${code}/`);
	const textOf = (code, file) => (code === main ? out : copies.get(code)).get(file);
	const pages = [...out].filter(([name, content]) => isPage(name, content)).map(([name]) => name);
	const versions = new Map();
	for (const file of pages) {
		versions.set(file, languages.filter((code) => typeof textOf(code, file) === 'string'));
	}
	const url = (code, file) => escape(`${base}${folder(code)}${addressOf(file)}`);

	for (const file of pages) {
		const present = versions.get(file);
		for (const code of present) {
			let html = textOf(code, file);
			if (code !== main) html = pointToTop(html, file);
			// Each page names itself, and every version of itself
			html = html.replace(/<link rel="canonical"[^>]*>\n?/g, '');
			const tags = `<link rel="canonical" href="${url(code, file)}">\n${present.map((other) =>
				`<link rel="alternate" hreflang="${other}" href="${url(other, file)}">\n`).join('')}<link rel="alternate" hreflang="x-default" href="${url(main, file)}">\n`;
			html = html.replace('</head>', () => `${tags}</head>`);
			if (present.length > 1) {
				const words = siteLabels(code);
				const names = present.map((other) => {
					const own = autonym(languageOf(other));
					const marks = `lang="${other}" dir="${languageOf(other).dir}"`;
					return other === code ? `<li><span ${marks} aria-current="true">${escape(own)}</span></li>`
						: `<li><a href="${escape(relative(`${folder(code)}${file}`, `${folder(other)}${file}`))}" hreflang="${other}" ${marks} rel="alternate">${escape(own)}</a></li>`;
				}).join('');
				const list = `<nav class="languages" aria-label="${escape(words.t('languagesNav'))}"><ul>${names}</ul></nav>`;
				const end = html.lastIndexOf('</footer>');
				// The standard footer keeps its columns in a box of its own
				const at = end < 0 ? html.lastIndexOf('</body>') : html.slice(end - 6, end) === '</div>' ? end - 6 : end;
				html = `${html.slice(0, at)}${list}\n${html.slice(at)}`;
			}
			whole.set(`${folder(code)}${file}`, html);
		}
	}

	// Every version is in the sitemap, each saying where the others are
	const listed = String(out.get('sitemap.xml')).replace('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">');
	whole.set('sitemap.xml', listed.replace(/<url><loc>([^<]*)<\/loc>(.*?)<\/url>/g, (all, loc, more) => {
		const address = loc.replaceAll('&amp;', '&');
		const file = fileOf(address.slice(base.length));
		const present = address.startsWith(base) ? versions.get(file) : null;
		if (!present || present.length < 2) return all;
		const alternates = `${present.map((code) => `<xhtml:link rel="alternate" hreflang="${code}" href="${url(code, file)}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${url(main, file)}"/>`;
		return present.map((code) => `<url><loc>${url(code, file)}</loc>${more}${alternates}</url>`).join('\n');
	}));
	return whole;
}
