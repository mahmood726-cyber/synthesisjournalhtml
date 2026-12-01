// One shape for whatever can be read of a manuscript: named parts in order, and
// the reference list. From a full text (a Word file already read) or from plain
// text pasted in. What cannot be read is recorded as not read, never guessed.
import {plainText} from '../fulltext/model.js';

const LIMIT = 600_000;
const DOI_IN = /\b10\.\d{4,9}\/[^\s"<>]+/;
const clean = (value) => String(value ?? '').replace(/\r\n?/g, '\n').slice(0, LIMIT);
export const doiIn = (text) => DOI_IN.exec(text)?.[0].replace(/[.,;:)\]}]+$/, '').toLowerCase() ?? null;

const HEADING = /^(?:\d{1,2}(?:\.\d{1,2})?\.?\s+)?(abstract|summary|introduction|background|aims?|objectives?|methods?|materials and methods|patients and methods|methodology|results|findings|discussion|conclusions?|limitations|acknowledge?ments?|references|bibliography|funding|competing interests|conflicts? of interests?|declaration of interests?|ethics(?: approval| statement)?(?: and consent(?: to participate)?)?|data (?:availability|sharing)(?: statement)?|authors?['’]? contributions|case (?:report|presentation|description)|search strategy|statistical analysis)\s*:?$/i;

function headed(text) {
	const parts = [];
	let current = {label: 'Opening text', lines: []};
	for (const line of text.split('\n')) {
		const heading = HEADING.exec(line.trim());
		if (heading) {
			parts.push(current);
			current = {label: line.trim().replace(/\s*:$/, ''), heading: true, lines: []};
		} else current.lines.push(line);
	}
	parts.push(current);
	return parts.map((p) => ({label: p.label, heading: p.heading, text: p.lines.join('\n').trim()})).filter((p) => p.text);
}

const isReferences = (label) => /^(?:\d+\.?\s*)?(references|bibliography)$/i.test(label.trim());

/**
 * @param {object} source
 * @param {string} source.title
 * @param {string} [source.abstract]
 * @param {string[]} [source.keywords]
 * @param {object} [source.fullText]  the shape in docs/fulltext-model.md
 * @param {string} [source.pasted]    plain text of the manuscript
 */
export function manuscript({title, abstract = '', keywords = [], fullText = null, pasted = ''}) {
	const parts = [{label: 'Title', text: clean(title)}];
	if (abstract.trim()) parts.push({label: 'Abstract', text: clean(abstract)});
	if (keywords.length) parts.push({label: 'Keywords', text: keywords.join('; ')});
	let references = [];
	let body = [];
	if (fullText) {
		body = fullText.sections.map((section) => ({label: section.title || 'Text',
			heading: Boolean(section.title), text: clean(plainText({version: 1, sections: [{...section, title: ''}],
				references: [], acknowledgements: null}, fullText).trim() || ' '),
			cites: section.blocks.flatMap(citesOf)}));
		if (fullText.acknowledgements) body.push({label: 'Acknowledgements', text: clean(fullText.acknowledgements)});
		references = fullText.references.map((r, i) => ({n: i + 1, id: r.id, text: r.text,
			doi: r.doi?.toLowerCase() ?? doiIn(r.text)}));
	} else if (pasted.trim()) {
		for (const part of headed(clean(pasted))) {
			if (isReferences(part.label)) {
				references = part.text.split('\n').map((line) => line.trim()).filter(Boolean)
					.map((line, i) => ({n: i + 1, id: null, text: line, doi: doiIn(line)}));
			} else body.push(part);
		}
	}
	parts.push(...body);
	return {parts, body, references, read: body.some((p) => p.text.trim().length > 0),
		words: body.reduce((n, p) => n + (p.text.match(/\S+/g)?.length ?? 0), 0),
		structured: Boolean(fullText)};
}

/** The references one block of a full text cites */
function citesOf(block) {
	const found = [];
	const walk = (value) => {
		if (Array.isArray(value)) value.forEach(walk);
		else if (value && typeof value === 'object') {
			if (value.cite) found.push(...value.cite);
			else Object.values(value).forEach(walk);
		}
	};
	walk(block);
	return found;
}

export const everything = (doc) => doc.parts.map((p) => p.text).join('\n');
export const partsNamed = (doc, pattern) => doc.body.filter((p) => pattern.test(p.label));
