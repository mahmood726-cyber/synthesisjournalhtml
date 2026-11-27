// A citation file (RIS) that reference managers such as Zotero and EndNote read.
// Names are given as the journal holds them: which part is the family name is not
// guessed.
const line = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();

export function ris(journal, article, address) {
	const date = article.published_at ? new Date(article.published_at).toISOString().slice(0, 10) : '';
	const rows = [
		['TY', 'JOUR'],
		['TI', article.title],
		...article.authors.map((name) => ['AU', name]),
		['JO', journal.name],
		['VL', article.volume],
		['IS', article.issue],
		['SP', article.first_page],
		['EP', article.last_page],
		['PY', date.slice(0, 4)],
		['DA', date.replaceAll('-', '/')],
		['DO', article.doi],
		['SN', journal.issn],
		...(article.keywords ?? []).map((word) => ['KW', word]),
		['AB', article.abstract],
		['UR', address],
	];
	return [...rows.map(([tag, value]) => [tag, line(value)]).filter(([, value]) => value)
		.map(([tag, value]) => `${tag}  - ${value}`), 'ER  - ', ''].join('\r\n');
}
