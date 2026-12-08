// A citation file (RIS) that reference managers such as Zotero and EndNote read.
// A name is written "family, given" only where both are recorded; otherwise as
// the journal holds it: which part is the family name is not guessed.
import {authorsOf, nameParts} from './xml/common.js';
import {languageOf} from './languages.js';
const line = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();

const author = (record) => {
	const {kind, family, given} = nameParts(record);
	if (kind === 'both') return `${family}, ${given}`;
	return kind === 'single' ? family : record.name;
};

export function ris(journal, article, address) {
	const date = article.published_at ? new Date(article.published_at).toISOString().slice(0, 10) : '';
	const rows = [
		['TY', 'JOUR'],
		['TI', article.title],
		...authorsOf(article).map((record) => ['AU', author(record)]),
		['JO', journal.name],
		['VL', article.volume],
		['IS', article.issue],
		['SP', article.first_page || article.elocation_id],
		['EP', article.last_page],
		['PY', date.slice(0, 4)],
		['DA', date.replaceAll('-', '/')],
		['DO', article.doi],
		['SN', journal.issn],
		['LA', languageOf(article.language)?.code],
		...(article.keywords ?? []).map((word) => ['KW', word]),
		['AB', article.abstract],
		['UR', address],
	];
	return [...rows.map(([tag, value]) => [tag, line(value)]).filter(([, value]) => value)
		.map(([tag, value]) => `${tag}  - ${value}`), 'ER  - ', ''].join('\r\n');
}
