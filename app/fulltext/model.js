// The shape of an article's full text (docs/fulltext-model.md): the one check made
// before full text is stored or used, and what every reader of it needs. Used in
// the browser and in Node.

import {mathProblems, mathText} from './math.js';

export const LIMITS = Object.freeze({
	// The whole full text written as JSON. Held below the server's request limit.
	bytes: 700_000,
	sections: 300,
	blocks: 3000,
	references: 1000,
	tables: 100,
	figures: 50,
	// In one table
	rows: 500,
	columns: 40,
	cells: 5000,
	// In one list, and in one piece of text
	items: 500,
	inlines: 2000,
	cited: 200,
	// Characters
	run: 20_000,
	title: 500,
	label: 60,
	alt: 2000,
	reference: 4000,
	acknowledgements: 10_000,
	link: 2000,
	// Pictures
	figureBytes: 10 * 1024 * 1024,
	pixels: 100_000,
	// Problems listed at most
	problems: 50,
});

export const ID = /^[a-z][a-z0-9]{0,15}$/;
export const FIGURE_FILE = /^[a-z][a-z0-9]{0,15}\.(png|jpg)$/;
export const LINK = /^(?:https?:\/\/|mailto:)[^\s<>"\\\u0000-\u001F\u007F-\u009F]+$/;
export const DOI = /^10\.[0-9]{4,9}\/[!-~]+$/;
export const PMID = /^[1-9][0-9]{0,8}$/;

// Characters that XML cannot hold, control characters, characters that change the
// direction of the text around them, and halves of a surrogate pair
export const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
// Something a reader would see
export const VISIBLE = /[^\s\u00AD\u200B-\u200F\u2060\uFEFF]/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const MARKS = ['bold', 'italic', 'sup', 'sub'];

/**
 * @returns {string[]} what is wrong, in plain English; empty when the full text is sound
 */
export function validateFullText(x) {
	const problems = [];
	const report = (message) => {
		if (problems.length < LIMITS.problems) problems.push(message);
	};
	if (!isObject(x)) return ['There is no full text, or it is not in the expected shape.'];
	let size;
	try {
		size = new TextEncoder().encode(JSON.stringify(x)).length;
	} catch {
		return ['The full text cannot be written down as plain data.'];
	}
	if (size > LIMITS.bytes) {
		return [`The full text is too long: ${Math.ceil(size / 1000)} KB, and the most is ${LIMITS.bytes / 1000} KB.`];
	}

	/** The thing must be an object with exactly these keys, and may have the others */
	const shaped = (value, where, needed, allowed = []) => {
		if (!isObject(value)) {
			report(`${where} is not in the expected shape.`);
			return false;
		}
		for (const key of needed) {
			if (!Object.hasOwn(value, key)) report(`${where} has no "${key}".`);
		}
		for (const key of Object.keys(value)) {
			if (!needed.includes(key) && !allowed.includes(key)) {
				report(`${where} has something unexpected called "${key.slice(0, 40)}".`);
			}
		}
		return needed.every((key) => Object.hasOwn(value, key));
	};
	const list = (value, where, most) => {
		if (!Array.isArray(value)) {
			report(`${where} is not a list.`);
			return [];
		}
		if (value.length > most) {
			report(`${where} holds ${value.length} entries; the most is ${most}.`);
			return [];
		}
		return value;
	};
	const text = (value, where, most, {empty = false} = {}) => {
		if (typeof value !== 'string') report(`${where} is not text.`);
		else if (value.length > most) report(`${where} is longer than ${most} characters.`);
		else if (FORBIDDEN.test(value)) report(`${where} holds a hidden control or direction-changing character.`);
		else if (!empty && !VISIBLE.test(value)) report(`${where} is empty.`);
		else return true;
		return false;
	};

	if (!shaped(x, 'The full text', ['version', 'sections', 'references', 'acknowledgements'])) return problems;
	if (x.version !== 1) report('The full text is of an unknown version; version 1 is understood.');
	const sections = list(x.sections, 'The list of sections', LIMITS.sections);
	if (Array.isArray(x.sections) && !x.sections.length) report('The full text has no sections.');
	const references = list(x.references, 'The reference list', LIMITS.references);

	// First every identifier, so that citations can point forwards
	const ids = new Set();
	const cited = new Set();
	const shown = new Set();
	const claim = (id, where, kind) => {
		if (typeof id !== 'string' || !ID.test(id)) {
			report(`${where} needs an identifier of small letters and figures, starting with a letter.`);
			return;
		}
		if (ids.has(id)) report(`The identifier "${id}" is used twice.`);
		ids.add(id);
		kind?.add(id);
	};
	let blocks = 0;
	for (const [i, section] of sections.entries()) {
		if (!isObject(section)) continue;
		claim(section.id, `Section ${i + 1}`);
		for (const block of Array.isArray(section.blocks) ? section.blocks.slice(0, LIMITS.blocks) : []) {
			blocks += 1;
			if (block?.type === 'table' || block?.type === 'figure') claim(block.id, `A ${block.type}`, shown);
		}
	}
	if (blocks > LIMITS.blocks) report(`The full text holds more than ${LIMITS.blocks} paragraphs, lists, tables and figures.`);
	for (const [i, reference] of references.entries()) {
		if (isObject(reference)) claim(reference.id, `Reference ${i + 1}`, cited);
	}

	const inline = (item, where) => {
		if (!isObject(item)) {
			report(`${where} holds something that is not text, a citation or a mention.`);
			return false;
		}
		if (Object.hasOwn(item, 'cite')) {
			if (!shaped(item, `A citation in ${where}`, ['cite'])) return false;
			const targets = list(item.cite, `A citation in ${where}`, LIMITS.cited);
			if (!targets.length) report(`A citation in ${where} cites nothing.`);
			if (new Set(targets).size !== targets.length) report(`A citation in ${where} names a reference twice.`);
			for (const id of targets) {
				if (!cited.has(id)) report(`A citation in ${where} points to a reference that is not there (${String(id).slice(0, 20)}).`);
			}
			return true;
		}
		if (Object.hasOwn(item, 'ref')) {
			if (!shaped(item, `A mention in ${where}`, ['ref'])) return false;
			if (!shown.has(item.ref)) report(`${where} mentions a table or figure that is not there (${String(item.ref).slice(0, 20)}).`);
			return true;
		}
		if (Object.hasOwn(item, 'math')) {
			if (!shaped(item, `An equation in ${where}`, ['math'], ['display'])) return false;
			if (Object.hasOwn(item, 'display') && typeof item.display !== 'boolean') report(`An equation in ${where}: "display" may only be true or false.`);
			for (const say of mathProblems(item.math)) report(`${say} (${where})`);
			return true;
		}
		if (!shaped(item, `Text in ${where}`, ['text'], [...MARKS, 'link'])) return false;
		if (!text(item.text, `Text in ${where}`, LIMITS.run, {empty: true})) return false;
		for (const mark of MARKS) {
			if (Object.hasOwn(item, mark) && item[mark] !== true) report(`Text in ${where}: "${mark}" may only be true or absent.`);
		}
		if (item.sup && item.sub) report(`Text in ${where} cannot be both raised and lowered.`);
		if (Object.hasOwn(item, 'link') && (typeof item.link !== 'string' || item.link.length > LIMITS.link
			|| !LINK.test(item.link) || FORBIDDEN.test(item.link))) {
			report(`A link in ${where} is not a web (http, https) or e-mail (mailto) address.`);
		}
		return VISIBLE.test(item.text);
	};
	/** A piece of text made of runs, citations and mentions */
	const content = (value, where, {empty = false} = {}) => {
		let seen = false;
		for (const item of list(value, where, LIMITS.inlines)) seen = inline(item, where) || seen;
		if (!empty && !seen && Array.isArray(value)) report(`${where} is empty.`);
	};

	const rows = (value, where) => {
		const found = list(value, where, LIMITS.rows);
		let cells = 0;
		for (const row of found) {
			for (const cell of list(row, `A row of ${where}`, LIMITS.columns)) {
				cells += 1;
				if (!shaped(cell, `A cell of ${where}`, ['content', 'colspan', 'rowspan'])) continue;
				content(cell.content, `a cell of ${where}`, {empty: true});
				if (!Number.isInteger(cell.colspan) || cell.colspan < 1 || cell.colspan > LIMITS.columns) {
					report(`A cell of ${where} spans an impossible number of columns.`);
				}
				if (!Number.isInteger(cell.rowspan) || cell.rowspan < 1 || cell.rowspan > LIMITS.rows) {
					report(`A cell of ${where} spans an impossible number of rows.`);
				}
			}
		}
		return {found, cells};
	};

	const files = new Set();
	let tables = 0;
	let figures = 0;
	for (const [i, section] of sections.entries()) {
		const at = `section ${i + 1}`;
		if (!shaped(section, `Section ${i + 1}`, ['id', 'title', 'level', 'blocks'])) continue;
		text(section.title, `The title of ${at}`, LIMITS.title, {empty: true});
		if (![1, 2, 3].includes(section.level)) report(`The level of ${at} must be 1, 2 or 3.`);
		const inside = list(section.blocks, `The contents of ${at}`, LIMITS.blocks);
		if (!inside.length && !(typeof section.title === 'string' && VISIBLE.test(section.title))) {
			report(`Section ${i + 1} has neither a title nor any contents.`);
		}
		for (const block of inside) {
			if (!isObject(block)) {
				report(`Something in ${at} is not in the expected shape.`);
			} else if (block.type === 'paragraph') {
				if (shaped(block, `A paragraph in ${at}`, ['type', 'content'])) content(block.content, `a paragraph in ${at}`);
			} else if (block.type === 'list') {
				if (!shaped(block, `A list in ${at}`, ['type', 'ordered', 'items'])) continue;
				if (typeof block.ordered !== 'boolean') report(`A list in ${at} must say whether it is numbered.`);
				const items = list(block.items, `A list in ${at}`, LIMITS.items);
				if (!items.length) report(`A list in ${at} is empty.`);
				for (const item of items) content(item, `a list item in ${at}`);
			} else if (block.type === 'table') {
				tables += 1;
				if (!shaped(block, `A table in ${at}`, ['type', 'id', 'label', 'caption', 'head', 'body', 'notes'])) continue;
				const name = typeof block.label === 'string' ? block.label.slice(0, LIMITS.label) : `a table in ${at}`;
				text(block.label, `The label of a table in ${at}`, LIMITS.label);
				content(block.caption, `the caption of ${name}`, {empty: true});
				content(block.notes, `the notes of ${name}`, {empty: true});
				const head = rows(block.head, `the headings of ${name}`);
				const body = rows(block.body, name);
				if (!head.cells && !body.cells) report(`${name} has no cells.`);
				if (head.cells + body.cells > LIMITS.cells) report(`${name} has more than ${LIMITS.cells} cells.`);
				for (const part of [head.found, body.found]) {
					if (!part.every((row) => Array.isArray(row) && row.every(isObject))) continue;
					const {fault} = layoutRows(part);
					if (fault) report(`${name}: ${fault}.`);
				}
			} else if (block.type === 'figure') {
				figures += 1;
				if (!shaped(block, `A figure in ${at}`,
					['type', 'id', 'label', 'caption', 'alt', 'file', 'width', 'height'])) continue;
				const name = typeof block.label === 'string' ? block.label.slice(0, LIMITS.label) : `a figure in ${at}`;
				text(block.label, `The label of a figure in ${at}`, LIMITS.label);
				content(block.caption, `the caption of ${name}`, {empty: true});
				text(block.alt, `The description of ${name}`, LIMITS.alt, {empty: true});
				if (block.file !== null) {
					if (typeof block.file !== 'string' || !FIGURE_FILE.test(block.file)) {
						report(`The picture of ${name} needs a plain file name ending .png or .jpg.`);
					} else if (files.has(block.file)) report(`The picture file "${block.file}" is used twice.`);
					else files.add(block.file);
				}
				for (const side of ['width', 'height']) {
					const n = block[side];
					if (n !== null && (!Number.isInteger(n) || n < 1 || n > LIMITS.pixels)) {
						report(`The ${side} of ${name} is not a sensible number of pixels.`);
					}
				}
			} else {
				report(`Something in ${at} is of an unknown kind.`);
			}
		}
	}
	if (tables > LIMITS.tables) report(`There are more than ${LIMITS.tables} tables.`);
	if (figures > LIMITS.figures) report(`There are more than ${LIMITS.figures} figures.`);

	for (const [i, reference] of references.entries()) {
		const at = `Reference ${i + 1}`;
		if (!shaped(reference, at, ['id', 'text', 'doi', 'pmid'])) continue;
		text(reference.text, at, LIMITS.reference);
		if (reference.doi !== null && (typeof reference.doi !== 'string' || reference.doi.length > 300
			|| !DOI.test(reference.doi))) report(`${at}: the DOI must start with 10. and have no spaces.`);
		if (reference.pmid !== null && (typeof reference.pmid !== 'string' || !PMID.test(reference.pmid))) {
			report(`${at}: a PubMed number is figures only.`);
		}
	}
	if (x.acknowledgements !== null) {
		text(x.acknowledgements, 'The acknowledgements', LIMITS.acknowledgements);
	}
	return problems;
}

/**
 * Where each cell of a table's rows sits, allowing for cells that span.
 * @returns {{cells: {cell: object, row: number, column: number}[], width: number, fault: string|null}}
 */
export function layoutRows(rows) {
	const taken = rows.map(() => []);
	const cells = [];
	let width = 0;
	let fault = null;
	for (const [r, row] of rows.entries()) {
		let c = 0;
		for (const cell of row) {
			while (taken[r][c]) c += 1;
			const across = Number.isInteger(cell.colspan) && cell.colspan > 0 ? cell.colspan : 1;
			const down = Number.isInteger(cell.rowspan) && cell.rowspan > 0 ? cell.rowspan : 1;
			if (c + across > LIMITS.columns) return {cells, width, fault: `a row is wider than ${LIMITS.columns} columns`};
			if (r + down > rows.length) fault ??= 'a cell spans more rows than there are';
			for (let y = r; y < Math.min(r + down, rows.length); y += 1) {
				for (let x = c; x < c + across; x += 1) {
					if (taken[y][x]) fault ??= 'two cells overlap';
					taken[y][x] = true;
				}
			}
			cells.push({cell, row: r, column: c});
			c += across;
			width = Math.max(width, c);
		}
	}
	return {cells, width, fault};
}

/** Every block, in reading order */
export const blocksOf = (fullText) => fullText.sections.flatMap((section) => section.blocks);

/** The picture files the full text calls for */
export const figureFiles = (fullText) => blocksOf(fullText)
	.filter((block) => block.type === 'figure' && block.file).map((block) => block.file);

/** The number each reference carries: its place in the list, from 1 */
export const referenceNumbers = (fullText) => new Map((fullText?.references ?? []).map((r, i) => [r.id, i + 1]));

/** The label ("Table 1") of each table and figure */
export const labels = (fullText) => new Map(fullText ? blocksOf(fullText)
	.filter((block) => block.type === 'table' || block.type === 'figure')
	.map((block) => [block.id, block.label]) : []);

/**
 * Numbers as a citation shows them: three or more in a row become one range.
 * @returns {number[][]} each part is [number] or [first, last]
 */
export function citationParts(numbers) {
	const sorted = [...new Set(numbers)].sort((a, b) => a - b);
	const parts = [];
	for (let i = 0; i < sorted.length;) {
		let j = i;
		while (sorted[j + 1] === sorted[j] + 1) j += 1;
		if (j - i >= 2) parts.push([sorted[i], sorted[j]]);
		else for (let k = i; k <= j; k += 1) parts.push([sorted[k]]);
		i = j + 1;
	}
	return parts;
}

/**
 * The words alone, without formatting.
 * @param {object|object[]} value  a full text, a block, a list of inline pieces or one piece
 * @param {object} [fullText]  the whole, so that citations and mentions can be named
 */
export function plainText(value, fullText) {
	const whole = fullText ?? (Array.isArray(value?.sections) ? value : null);
	const numbers = referenceNumbers(whole);
	const names = labels(whole);
	const inline = (item) => {
		if (Array.isArray(item)) return item.map(inline).join('');
		if (item.cite) {
			const found = item.cite.map((id) => numbers.get(id)).filter(Boolean);
			return found.length ? `[${citationParts(found).map((p) => p.join('–')).join(',')}]` : '';
		}
		if (item.ref) return names.get(item.ref) ?? '';
		if (item.math) return mathText(item.math);
		return item.text ?? '';
	};
	const rows = (list) => list.map((row) => row.map((cell) => inline(cell.content)).join('\t'));
	const block = (b) => {
		if (b.type === 'paragraph') return [inline(b.content)];
		if (b.type === 'list') return b.items.map(inline);
		if (b.type === 'table') return [`${b.label} ${inline(b.caption)}`.trim(), ...rows(b.head), ...rows(b.body), inline(b.notes)];
		return [`${b.label} ${inline(b.caption)}`.trim()];
	};
	if (value === null || value === undefined) return '';
	if (Array.isArray(value)) return inline(value);
	if (Array.isArray(value.sections)) {
		return [...value.sections.flatMap((s) => [s.title, ...s.blocks.flatMap(block)]),
			value.acknowledgements, ...value.references.map((r) => r.text)].filter(Boolean).join('\n');
	}
	if (value.type) return block(value).filter(Boolean).join('\n');
	return inline(value);
}
