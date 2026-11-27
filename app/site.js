// Builds the public journal as plain files: one page per article with the citation
// tags Google Scholar reads, its download in the same folder, policy page,
// sitemap. The result works on any static web host.

const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
	(c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const iso = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');

export const ABOUT = [
	['publisher', 'Publisher name and address'],
	['board', 'Editorial board: one person per line, with affiliation'],
	['review', 'Peer review: type and how it works'],
	['licence', 'Licence and copyright terms'],
	['fees', 'Author charges and waivers (or state that there are none)'],
	['access', 'Open access statement'],
	['archiving', 'Long-term archiving'],
];

/** What the DOAJ application guide asks a journal website to show, and is missing */
export function missingForIndexing(journal) {
	const missing = ABOUT.filter(([key]) => !String(journal.about?.[key] ?? '').trim()).map(([, label]) => label);
	if (!journal.issn) missing.unshift('ISSN');
	if (!journal.contact_email) missing.push('Contact address');
	return missing;
}

const STYLE = `body{font:1rem/1.6 system-ui,sans-serif;max-width:44rem;margin:0 auto;padding:1rem;color:#16222e}
h1,h2{font-family:Georgia,serif;line-height:1.25}a{color:#0d5c8c}nav a{margin-inline-end:1rem}
.text{white-space:pre-wrap;overflow-wrap:anywhere}.retracted{border:3px solid #9b1c1c;padding:.5rem 1rem}`;

const page = (title, head, body, up) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title><link rel="stylesheet" href="${up}style.css">
${head}</head><body>
<nav><a href="${up}index.html">Articles</a><a href="${up}about.html">About the journal</a></nav>
${body}
</body></html>
`;

const meta = (name, value) => (value ? `<meta name="${name}" content="${escape(value)}">\n` : '');

const OLD = /^(index\.php\/)?([A-Za-z0-9][A-Za-z0-9_-]*\/)?article\/view\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** A page left at an old address, sending readers and search engines to the new one */
const redirect = (to, title) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Moved: ${escape(title)}</title>
<meta http-equiv="refresh" content="0; url=${escape(to)}"><link rel="canonical" href="${escape(to)}">
</head><body><p>This article has moved to <a href="${escape(to)}">${escape(to)}</a>.</p></body></html>
`;

export function articlePath(article) {
	return `articles/${article.submission_id}/`;
}

function articlePage(journal, article, notices, base) {
	const file = article.file_extension && `article.${article.file_extension}`;
	const authors = article.author_details?.length ? article.author_details
		: article.authors.map((name) => ({name}));
	const retracted = notices.some((n) => n.kind === 'retraction');
	const heading = retracted ? `Retracted: ${article.title}` : article.title;
	const head = meta('citation_title', heading)
		+ authors.map((a) => meta('citation_author', a.name)
			+ meta('citation_author_institution', a.affiliation) + meta('citation_author_orcid', a.orcid)).join('')
		+ meta('citation_publication_date', iso(article.published_at).replaceAll('-', '/'))
		+ meta('citation_journal_title', journal.name) + meta('citation_issn', journal.issn)
		+ meta('citation_volume', article.volume) + meta('citation_issue', article.issue)
		+ meta('citation_firstpage', article.first_page) + meta('citation_lastpage', article.last_page)
		+ meta('citation_doi', article.doi)
		// Scholar wants a full address in the same folder as this page, and reads PDF
		+ (article.file_extension === 'pdf'
			? meta('citation_pdf_url', `${base}${articlePath(article)}${file}`) : '')
		+ `<link rel="canonical" href="${escape(base + articlePath(article))}">\n`;
	const where = [article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`,
		article.first_page && `pages ${article.first_page}${article.last_page ? `–${article.last_page}` : ''}`]
		.filter(Boolean).join(', ');
	const section = (title, text) => (text ? `<h2>${title}</h2>\n<p class="text">${escape(text)}</p>\n` : '');
	const body = `<main>
<h1>${escape(heading)}</h1>
${notices.map((n) => `<div class="${n.kind === 'retraction' ? 'retracted' : ''}"><h2>${n.kind === 'retraction' ? 'Retraction' : 'Correction'}, ${iso(n.published_at)}</h2><p class="text">${escape(n.body)}</p></div>`).join('\n')}
<ul>${authors.map((a) => `<li>${escape(a.name)}${a.affiliation ? `, ${escape(a.affiliation)}` : ''}${a.orcid ? `, <a href="https://orcid.org/${escape(a.orcid)}">ORCID ${escape(a.orcid)}</a>` : ''}</li>`).join('')}</ul>
<p>${escape(journal.name)}${where ? `. ${escape(where)}` : ''}</p>
<p>${article.received_on ? `Received ${iso(article.received_on)}. ` : ''}${article.accepted_on ? `Accepted ${iso(article.accepted_on)}. ` : ''}Published ${iso(article.published_at)}.</p>
${article.doi ? `<p><a href="https://doi.org/${escape(article.doi)}">https://doi.org/${escape(article.doi)}</a></p>` : ''}
${file ? `<p><a href="${file}">Download the article (${escape(article.file_extension.toUpperCase())})</a></p>` : ''}
${article.imported ? '<p>Imported from the journal’s earlier system.</p>' : ''}
${section('Abstract', article.abstract)}${section('Competing interests', article.competing_interests)}${section('Funding', article.funding)}
<p>Licence: ${escape(article.licence ?? 'not stated')}</p>
</main>`;
	return page(`${heading} | ${journal.name}`, head, body, '../../');
}

/**
 * @param {object} data journal, articles, notices, files: Map of article id to bytes
 * @param {string} base the address the site will live at, ending in "/"
 * @returns {Map<string, string|Uint8Array>} file name to contents
 */
export function buildSite({journal, articles, notices, files}, base) {
	if (!/^https?:\/\/[^\s"<>]+\/$/.test(base)) {
		throw new Error('give the full web address of the site, ending in /');
	}
	const out = new Map([['style.css', STYLE]]);
	const ordered = [...articles].sort((a, b) => b.published_at - a.published_at);
	for (const article of ordered) {
		const own = notices.filter((n) => n.submission_id === article.submission_id)
			.sort((a, b) => a.published_at - b.published_at);
		out.set(`${articlePath(article)}index.html`, articlePage(journal, article, own, base));
		if (article.file_extension) {
			const bytes = files.get(article.submission_id);
			if (!bytes) throw new Error(`the file for "${article.title}" is missing`);
			out.set(`${articlePath(article)}article.${article.file_extension}`, bytes);
		}
		for (const old of article.old_addresses ?? []) {
			// Never outside the old system's own folders, whatever the record says
			if (!OLD.test(old)) throw new Error(`"${old}" is not an old article address`);
			out.set(`${old}/index.html`, redirect(base + articlePath(article), article.title));
		}
	}
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	out.set('index.html', page(journal.name, '', `<main><h1>${escape(journal.name)}</h1>
${journal.issn ? `<p>ISSN ${escape(journal.issn)}</p>` : ''}
<h2>Articles</h2>
<ul>${ordered.map((a) => `<li><a href="${articlePath(a)}index.html">${retracted.has(a.submission_id) ? 'Retracted: ' : ''}${escape(a.title)}</a><br>${escape(a.authors.join(', '))}. ${iso(a.published_at)}</li>`).join('\n')}</ul>
</main>`, ''));
	out.set('about.html', page(`About | ${journal.name}`, '', `<main><h1>About ${escape(journal.name)}</h1>
${journal.issn ? `<p>ISSN ${escape(journal.issn)}</p>` : ''}
${ABOUT.filter(([key]) => journal.about?.[key]).map(([key, label]) => `<h2>${escape(label.split(':')[0].split(' (')[0])}</h2><p class="text">${escape(journal.about[key])}</p>`).join('\n')}
${journal.contact_email ? `<h2>Contact</h2><p>${escape(journal.contact_email)}</p>` : ''}
</main>`, ''));
	const urls = ['', 'about.html', ...ordered.map(articlePath)];
	out.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${escape(base + u)}</loc></url>`).join('\n')}
</urlset>
`);
	out.set('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${base}sitemap.xml\n`);
	return out;
}

const CRC = Array.from({length: 256}, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (bytes) => {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};

/** A ZIP archive without compression: enough to hand over a folder of files */
export function zip(files, now = new Date()) {
	// ZIP stores local time in two 16-bit fields
	const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
	const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
	const encoder = new TextEncoder();
	const parts = [];
	const directory = [];
	let offset = 0;
	const record = (size, fields) => {
		const view = new DataView(new ArrayBuffer(size));
		let at = 0;
		for (const [bytes, value] of fields) {
			if (bytes === 2) view.setUint16(at, value, true);
			else view.setUint32(at, value, true);
			at += bytes;
		}
		return new Uint8Array(view.buffer);
	};
	for (const [name, content] of files) {
		const data = typeof content === 'string' ? encoder.encode(content) : content;
		const path = encoder.encode(name);
		const crc = crc32(data);
		// Bit 11 says the name is UTF-8
		const shared = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, date], [4, crc],
			[4, data.length], [4, data.length], [2, path.length], [2, 0]];
		parts.push(record(30, [[4, 0x04034b50], ...shared]), path, data);
		directory.push(record(46, [[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0],
			[4, 0], [4, offset]]), path);
		offset += 30 + path.length + data.length;
	}
	const size = directory.reduce((n, p) => n + p.length, 0);
	const end = record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.size], [2, files.size],
		[4, size], [4, offset], [2, 0]]);
	const all = [...parts, ...directory, end];
	const result = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of all) {
		result.set(part, at);
		at += part.length;
	}
	return result;
}
