// Turns an author's Word file into the full text (docs/fulltext-model.md), in the
// browser or in Node. Words are copied, never written for the author. Whatever
// cannot be carried over is said in `problems`; nothing is dropped quietly.
import {openZip} from './unzip.js';
import {parseXml, xmlText, elements, child, below, textIn} from './xml-read.js';
import {value, toggle, runFormat, readStyles, readNumbering, readRelations, partName, symbol, picture}
	from './docx-parts.js';
import {LIMITS, FORBIDDEN, VISIBLE, LINK, DOI} from './model.js';
import {fromOmml} from './omml.js';
import {mathText} from './math.js';

const MAIN = 'word/document.xml';
const EVERY_FORBIDDEN = new RegExp(FORBIDDEN.source, 'g');
const CAPTION = /^(?:(?:supplementary|supplemental)\s+)?(?:table|figure|fig\.?)\s*(?:[A-Z]?\d{1,3}[A-Za-z]?|[IVXL]{1,6})\s*(?:[.:|\u2013\u2014]|$)/i;
const LABEL = /^((?:(?:supplementary|supplemental)\s+)?(?:table|figure|fig\.?)\s*(?:[A-Z]?\d{1,3}[A-Za-z]?|[IVXL]{1,6})(?![A-Za-z0-9]))\s*[.:|\u2013\u2014-]?\s*/i;
const TABLE_NOTE = /^(?:notes?\s*[:.]|abbreviations?\s*[:.]|[*†‡§¶]|data (?:are|is) |values (?:are|in) )/i;
const REFERENCE_NUMBER = /^\s*(?:\[(\d{1,4})\]|\((\d{1,4})\)|(\d{1,4})\s*[.)\]]|(\d{1,4})(?=\s{1,3}\p{Lu}))\s*/u;
const CITATION = /\[\s*(\d{1,4}(?:\s*[-\u2013\u2014]\s*\d{1,4})?(?:\s*[,;]\s*\d{1,4}(?:\s*[-\u2013\u2014]\s*\d{1,4})?){0,60})\s*\]/g;
// Words after which two figures in brackets are more likely a range than a citation
const INTERVAL = /\b(?:CI|CrI|PI|IQR|ranges?|intervals?|limits|quartiles)\b[^.[\]]{0,15}$/i;
const KNOWN_HEADING = /^(abstract|structured abstract|references|reference list|bibliography|acknowledge?ments?)$/i;
// A first heading that is a part of an article, not its title
const STANDARD_FIRST = /^(abstract|introduction|background|methods?|materials and methods|summary|objectives?|purpose)\b/i;
// What a title page holds besides the title: keywords, who to write to, where people work
const FRONT = {keywords: /^\s*(?:key ?words?|index terms)\s*[:.]/i,
	writer: /^\s*\*?\s*(?:corresponding author|correspondence|e-?mail)\b|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/i,
	place: /^\s*[\d*†‡§¶a-d]{0,3}\s*(?:department|dept\.?|school|faculty|division|university|college|institute|hospital|centre|center|clinic|laborator)/i};

const excerpt = (text) => {
	const whole = String(text).replace(/\s+/g, ' ').trim();
	return whole.length > 70 ? `${whole.slice(0, 70).trimEnd()}…` : whole;
};

/** The problems found; the same kind of thing is counted rather than repeated */
function problemList() {
	const found = new Map();
	const say = (key, message, example) => {
		const entry = found.get(key) ?? {message, count: 0, examples: []};
		entry.count += 1;
		if (example && entry.examples.length < 3 && !entry.examples.includes(excerpt(example))) {
			entry.examples.push(excerpt(example));
		}
		found.set(key, entry);
	};
	return {
		/** One of a kind, listed in its own words */
		say: (message) => say(message, message),
		count: say,
		list: () => [...found.values()].map(({message, count, examples}) => `${message}${
			count > 1 && examples.length ? ` (${count} places)` : ''}${
			examples.length ? `: ${examples.map((e) => `“${e}”`).join(', ')}` : ''}`),
	};
}

const words = (pieces) => pieces.map((p) => (p.math ? '[equation]' : p.text ?? (p.brk ? ' ' : ''))).join('');
const visible = (pieces) => pieces.some((p) => p.note || p.math || VISIBLE.test(p.text ?? ''));
const marks = (run) => [run.bold, run.italic, run.sup, run.sub, run.link].join('|');

/** Runs with single spaces, none at either end, and like joined to like */
function tidy(pieces) {
	const out = [];
	let spaced = true;
	for (const piece of pieces) {
		// A note's mark is kept as it is until the notes are numbered
		if (piece.note) {
			out.push({...piece, text: ''});
			spaced = false;
			continue;
		}
		let text = (piece.brk ? ' ' : piece.text ?? '').replace(/[ \t\r\n\f\v]+/g, ' ');
		if (spaced && text.startsWith(' ')) text = text.slice(1);
		if (!text) continue;
		spaced = text.endsWith(' ');
		const {brk, ...rest} = piece;
		const last = out.at(-1);
		if (last && !last.note && !last.math && !rest.math && last.xref === rest.xref && marks(last) === marks(rest)) last.text += text;
		else out.push({...rest, text});
	}
	while (out.length && out.at(-1).text.endsWith(' ')) {
		out.at(-1).text = out.at(-1).text.slice(0, -1);
		if (!out.at(-1).text) out.pop();
	}
	return out;
}

/** Runs without their first `n` characters */
function drop(runs, n) {
	const out = [];
	let left = n;
	for (const run of runs) {
		if (left && left >= run.text.length) left -= run.text.length;
		else {
			out.push({...run, text: run.text.slice(left)});
			left = 0;
		}
	}
	return tidy(out);
}

/** A paragraph followed by those from text boxes beside it */
const unfolded = (paragraph) => [paragraph, ...paragraph.after.flatMap(unfolded)];

/** Reads the body of the document into a flat list of paragraphs and tables */
function reader({styles, numbering, relations, problems}) {
	// Fields (links, cross-references, citation managers) may run across paragraphs
	const fields = [];
	let items = 0;
	const clean = (text) => {
		EVERY_FORBIDDEN.lastIndex = 0;
		if (!FORBIDDEN.test(text)) return text;
		problems.count('control', 'Hidden control or direction-changing characters were removed');
		return text.replace(EVERY_FORBIDDEN, '');
	};

	/** The address of a link, if it is a kind the journal publishes */
	function address(target) {
		const link = String(target).trim().replace(/^(https?|mailto):/i, (s) => s.toLowerCase());
		if (LINK.test(link) && link.length <= LIMITS.link && !FORBIDDEN.test(link)) return link;
		problems.count('link', 'A link was left out and its words kept: only web and e-mail addresses are published', link);
		return null;
	}

	function readInstruction(field) {
		const text = field.instruction.trim();
		field.kind = (/^\s*([A-Za-z=]+)/.exec(text)?.[1] ?? '').toUpperCase();
		if (field.kind === 'HYPERLINK') {
			const outside = /^HYPERLINK\s+"([^"]*)"/i.exec(text)?.[1];
			const inside = /\\l\s+"([^"]*)"/.exec(text)?.[1];
			if (outside) field.link = address(inside ? `${outside}#${inside}` : outside);
			else if (inside) field.xref = {bookmark: inside};
		} else if (field.kind === 'REF' || field.kind === 'NOTEREF') {
			const bookmark = /^\S+\s+"?([^\s"\\]+)/.exec(text)?.[1];
			if (bookmark) field.xref = {bookmark};
		}
	}

	function endField(field) {
		if (!field.kind) readInstruction(field);
		if (!field.written && ['SYMBOL', 'EQ', '='].includes(field.kind)) {
			problems.count('field', 'A Word field with no stored result was not carried over; it is marked in the text',
				field.instruction);
			field.paragraph?.pieces.push({text: '[field not carried over]'});
		}
	}

	function add(paragraph, context, format, raw) {
		const text = clean(raw);
		if (!text) return;
		if (fields.some((f) => f.kind === 'TOC')) {
			if (/\S/.test(text)) problems.count('contents', 'A table of contents was left out', text);
			return;
		}
		if (format.hidden) {
			if (/\S/.test(text)) problems.count('hidden', 'Hidden text was left out', text);
			return;
		}
		const piece = {text};
		if (format.bold) piece.bold = true;
		if (format.italic) piece.italic = true;
		if (format.vertical === 'superscript') piece.sup = true;
		if (format.vertical === 'subscript') piece.sub = true;
		let {link, xref} = context;
		for (const field of fields) {
			field.written = true;
			link = field.link ?? link;
			xref = field.xref ?? xref;
		}
		if (link) piece.link = link;
		if (xref) piece.xref = xref;
		if (/\S/.test(text)) {
			if (format.struck) problems.count('struck', 'Struck-through text was carried over as ordinary text; delete it in Word if it should go', text);
			if (format.underlined && !link) problems.count('underline', 'Underlining is not carried over', text);
			if (format.capitals) problems.count('capitals', 'Text shown in capitals by Word formatting is carried over as it was typed', text);
		}
		paragraph.pieces.push(piece);
	}

	/** Characters typed in the Symbol font mean something else than they look */
	function typed(paragraph, context, format, text) {
		const symbols = /^symbol$/i.test(format.font ?? '');
		if (/^(wingdings|webdings)/i.test(format.font ?? '')) {
			problems.count('dingbat', 'Characters in a picture font could not be carried over; they are marked in the text', text);
			add(paragraph, context, format, '[symbol not carried over]');
			return;
		}
		if (!symbols && !/[\uF000-\uF0FF]/.test(text)) {
			add(paragraph, context, format, text);
			return;
		}
		add(paragraph, context, format, [...text].map((c) => {
			const code = c.codePointAt(0);
			if (!symbols && (code < 0xf000 || code > 0xf0ff)) return c;
			const meant = symbol(code);
			if (meant !== null) return meant;
			problems.count('symbol', 'A character from a special font could not be carried over; it is marked in the text', text);
			return '[symbol not carried over]';
		}).join(''));
	}

	/** Pictures, charts, text boxes and shapes drawn in the text */
	function drawing(node, paragraph) {
		const found = {blips: [], boxes: [], chart: false, diagram: false, linked: false};
		const look = (at) => {
			for (const part of elements(at)) {
				if (part.name === 'w:txbxContent') {
					found.boxes.push(part);
					continue;
				}
				if (part.name === 'mc:AlternateContent') {
					look(child(part, 'mc:Choice') ?? child(part, 'mc:Fallback') ?? {children: []});
					continue;
				}
				if (part.name === 'a:blip') {
					if (part.attrs['r:embed']) found.blips.push(part.attrs['r:embed']);
					else found.linked = true;
				}
				if (part.name === 'v:imagedata' && part.attrs['r:id']) found.blips.push(part.attrs['r:id']);
				if (part.name === 'c:chart') found.chart = true;
				if (part.name === 'a:graphicData' && /diagram/.test(part.attrs.uri ?? '')) found.diagram = true;
				look(part);
			}
		};
		look(node);
		const described = [...below(node, 'wp:docPr')][0] ?? [...below(node, 'v:shape')][0];
		const alt = clean(String(described?.attrs.descr || described?.attrs.alt || described?.attrs.title || '')).trim();
		for (const id of found.blips) paragraph.images.push({id, alt});
		if (!found.blips.length && (found.chart || found.diagram)) {
			const kind = found.chart ? 'chart' : 'diagram (SmartArt)';
			paragraph.images.push({missing: kind, alt});
		}
		if (found.linked) problems.count('linked', 'A picture kept outside the Word file (linked, not inserted) was not carried over; insert it in Word');
		for (const box of found.boxes) {
			for (const p of below(box, 'w:p')) {
				const inside = readParagraph(p);
				if (visible(inside.pieces) || inside.images.length) {
					problems.count('textbox', 'Text from a text box was placed after the paragraph it was beside; check it',
						words(inside.pieces));
					paragraph.after.push(inside);
				}
			}
		}
		if (!found.blips.length && !found.boxes.length && !found.chart && !found.diagram && !found.linked) {
			problems.count('shape', 'A drawn shape or line was not carried over; if it matters, save the drawing as a picture');
		}
	}

	function readRun(run, paragraph, context) {
		const rPr = child(run, 'w:rPr');
		const own = runFormat(rPr);
		const format = {...styles.defaults, ...styles.resolve(paragraph.style).format,
			...styles.resolve(value(child(rPr, 'w:rStyle'))).format, ...own};
		const inside = (node) => {
			for (const part of elements(node)) {
				if (part.name === 'w:fldChar') {
					const type = part.attrs['w:fldCharType'];
					if (type === 'begin') {
						if (fields.length > 20) throw new Error('this Word file nests too many fields to read');
						fields.push({instruction: '', result: false, written: false, paragraph});
					} else if (type === 'separate' && fields.length) {
						fields.at(-1).result = true;
						readInstruction(fields.at(-1));
					} else if (type === 'end' && fields.length) endField(fields.pop());
					continue;
				}
				if (part.name === 'w:instrText') {
					const field = fields.at(-1);
					if (field && !field.result && field.instruction.length < 100_000) field.instruction += textIn(part);
					continue;
				}
				// Between a field's start and its result lies only its instruction
				if (fields.some((f) => !f.result)) continue;
				if (part.name === 'w:t') typed(paragraph, context, format, textIn(part));
				else if (part.name === 'w:tab' || part.name === 'w:ptab') add(paragraph, context, format, ' ');
				else if (part.name === 'w:br' || part.name === 'w:cr') {
					if (!format.hidden) paragraph.pieces.push({brk: true});
				} else if (part.name === 'w:noBreakHyphen') add(paragraph, context, format, '\u2011');
				else if (part.name === 'w:sym') {
					const code = Number.parseInt(part.attrs['w:char'] ?? '', 16);
					const meant = /^symbol$/i.test(part.attrs['w:font'] ?? '') ? symbol(code) : null;
					if (meant === null) {
						problems.count('symbol', 'A character from a special font could not be carried over; it is marked in the text',
							words(paragraph.pieces).slice(-40));
					}
					add(paragraph, context, format, meant ?? '[symbol not carried over]');
				} else if (part.name === 'w:drawing') drawing(part, paragraph);
				else if (part.name === 'w:pict') drawing(part, paragraph);
				else if (part.name === 'w:object') {
					problems.count('object', 'An embedded object (such as an old-style equation or spreadsheet) was not carried over; it is marked in the text',
						words(paragraph.pieces).slice(-40));
					add(paragraph, context, format, '[embedded object not carried over]');
				} else if (part.name === 'mc:AlternateContent') {
					inside(child(part, 'mc:Choice') ?? child(part, 'mc:Fallback') ?? {children: []});
				} else if (part.name === 'w:footnoteReference' || part.name === 'w:endnoteReference') {
					paragraph.pieces.push({note: {kind: part.name === 'w:footnoteReference' ? 'footnote' : 'endnote',
						id: part.attrs['w:id']}});
				} else if (part.name === 'w:commentReference') {
					problems.count('comment', 'Comments are not carried over', words(paragraph.pieces).slice(-40));
				} else if (part.name === 'w:delText') {
					problems.count('tracked', 'The file has tracked changes. It was read as if all were accepted; check it in Word');
				} else if (part.name !== 'w:rPr') inside(part);
			}
		};
		inside(run);
	}

	function walkInline(node, paragraph, context) {
		for (const part of elements(node)) {
			switch (part.name) {
				case 'w:pPr': case 'w:rPr': case 'w:sdtPr': case 'w:sdtEndPr': break;
				case 'w:r': readRun(part, paragraph, context); break;
				case 'w:hyperlink': {
					const relation = relations.get(part.attrs['r:id']);
					const anchor = part.attrs['w:anchor'];
					let next = context;
					if (relation) {
						const link = address(anchor ? `${relation.target}#${anchor}` : relation.target);
						if (link) next = {...context, link};
					} else if (anchor) next = {...context, xref: {bookmark: anchor}};
					walkInline(part, paragraph, next);
					break;
				}
				case 'w:fldSimple': {
					const field = {instruction: part.attrs['w:instr'] ?? '', result: true, written: false, paragraph};
					readInstruction(field);
					fields.push(field);
					walkInline(part, paragraph, context);
					endField(fields.pop());
					break;
				}
				case 'w:ins': case 'w:moveTo': case 'w:del': case 'w:moveFrom':
					problems.count('tracked', 'The file has tracked changes. It was read as if all were accepted; check it in Word');
					if (part.name === 'w:ins' || part.name === 'w:moveTo') walkInline(part, paragraph, context);
					break;
				case 'w:bookmarkStart': paragraph.bookmarks.push(part.attrs['w:name']); break;
				case 'm:oMath': case 'm:oMathPara': {
					const made = fromOmml(part);
					if (!made.node) {
						const letters = [...below(part, 'm:t')].map(textIn).join('');
						problems.count('equation', 'An equation was not carried over; it is marked in the text. Put it in as a picture, or type it as ordinary text', letters);
						add(paragraph, context, {}, '[equation not carried over]');
						break;
					}
					if (made.simplified) {
						problems.count('equationsimple', 'An equation uses a structure, such as a matrix, that was reduced to its words; check it against the Word file', mathText(made.node));
					}
					if (!fields.some((f) => f.kind === 'TOC')) {
						// The mark stands in the text so that nothing joins or splits it
						paragraph.pieces.push({math: made.node, display: part.name === 'm:oMathPara', text: '￼'});
					}
					break;
				}
				case 'mc:AlternateContent':
					walkInline(child(part, 'mc:Choice') ?? child(part, 'mc:Fallback') ?? {children: []}, paragraph, context);
					break;
				case 'w:subDoc': case 'w:altChunk': case 'w:contentPart':
					problems.count('embedded', 'Content held in another file inside or outside the document was not carried over');
					break;
				default: walkInline(part, paragraph, context);
			}
		}
	}

	function readParagraph(node) {
		items += 1;
		if (items > 30_000) throw new Error('this Word file has too many paragraphs to read');
		const pPr = child(node, 'w:pPr');
		const id = value(child(pPr, 'w:pStyle')) ?? styles.usual;
		const style = styles.resolve(id);
		const numbered = child(pPr, 'w:numPr');
		const numId = value(child(numbered, 'w:numId')) ?? style.numId;
		const level = value(child(numbered, 'w:ilvl')) ?? style.level ?? '0';
		const outline = Number(value(child(pPr, 'w:outlineLvl')) ?? style.outline ?? 9);
		const heading = /^heading ?([1-9])$/.exec(style.name) ?? /^heading([1-9])$/i.exec(id ?? '');
		const paragraph = {kind: 'p', style: id, styleName: style.name,
			heading: heading ? Number(heading[1]) : outline >= 0 && outline < 9 ? outline + 1 : null,
			list: numId && numId !== '0' ? {numId, level, ...numbering(numId, level)} : null,
			contents: /^toc/.test(style.name),
			pieces: [], images: [], after: [], bookmarks: []};
		walkInline(node, paragraph, {});
		return paragraph;
	}

	function readTable(node) {
		const table = {kind: 'table', rows: [], images: [], after: [], bookmarks: []};
		const within = (at, name, take) => {
			for (const part of elements(at)) {
				if (part.name === name) take(part);
				else if (['w:sdt', 'w:sdtContent', 'w:customXml', 'w:ins', 'w:smartTag'].includes(part.name)) within(part, name, take);
				else if (part.name === 'w:bookmarkStart') table.bookmarks.push(part.attrs['w:name']);
			}
		};
		const cellPieces = (cell, pieces) => {
			let paragraphs = 0;
			const read = (at) => {
				for (const part of elements(at)) {
					if (part.name === 'w:p') {
						const p = readParagraph(part);
						table.bookmarks.push(...p.bookmarks);
						for (const found of unfolded(p)) {
							table.images.push(...found.images);
							if (!visible(found.pieces)) continue;
							if (paragraphs) pieces.push({text: ' '});
							paragraphs += 1;
							if (found.list) problems.count('celllist', 'Bullets or numbers inside table cells are not carried over', words(found.pieces));
							pieces.push(...found.pieces);
						}
					} else if (part.name === 'w:tbl') {
						problems.count('nested', 'A table inside a table cell was run together into that cell; check it', textIn(part));
						read(part);
					} else if (part.name === 'w:del') {
						problems.count('tracked', 'The file has tracked changes. It was read as if all were accepted; check it in Word');
					} else if (part.name !== 'w:tcPr') read(part);
				}
			};
			read(cell);
			if (paragraphs > 1) problems.count('cellparagraphs', 'Cells with several lines were joined into one line', words(pieces));
		};
		within(node, 'w:tr', (tr) => {
			const trPr = child(tr, 'w:trPr');
			if (child(trPr, 'w:del')) {
				problems.count('tracked', 'The file has tracked changes. It was read as if all were accepted; check it in Word');
				return;
			}
			const row = {header: Boolean(toggle(child(trPr, 'w:tblHeader'))), cells: []};
			const gap = (name) => {
				const n = Math.min(Number(value(child(trPr, name)) ?? 0) || 0, LIMITS.columns);
				if (n > 0) row.cells.push({pieces: [], across: n, merge: null});
			};
			gap('w:gridBefore');
			within(tr, 'w:tc', (tc) => {
				const tcPr = child(tc, 'w:tcPr');
				if (child(tcPr, 'w:cellDel')) return;
				const merge = child(tcPr, 'w:vMerge');
				const cell = {pieces: [], across: Math.max(1, Number(value(child(tcPr, 'w:gridSpan')) ?? 1) || 1),
					merge: merge ? (value(merge) === 'restart' ? 'start' : 'on') : null};
				cellPieces(tc, cell.pieces);
				// The older way of merging cells side by side
				const side = child(tcPr, 'w:hMerge');
				const before = row.cells.at(-1);
				if (side && value(side) !== 'restart' && before) {
					before.across += cell.across;
					if (visible(cell.pieces)) before.pieces.push({text: ' '}, ...cell.pieces);
				} else row.cells.push(cell);
			});
			gap('w:gridAfter');
			table.rows.push(row);
		});
		return table;
	}

	/** The document body (or any run of paragraphs and tables) in order */
	function body(node) {
		const found = [];
		let waiting = [];
		const push = (item) => {
			item.bookmarks.push(...waiting);
			waiting = [];
			found.push(item);
		};
		const walk = (at) => {
			for (const part of elements(at)) {
				switch (part.name) {
					case 'w:p': push(readParagraph(part)); break;
					case 'w:tbl': push(readTable(part)); break;
					case 'w:sectPr': case 'w:sdtPr': case 'w:sdtEndPr': break;
					case 'w:bookmarkStart': waiting.push(part.attrs['w:name']); break;
					case 'w:ins': case 'w:moveTo': case 'w:del': case 'w:moveFrom':
						problems.count('tracked', 'The file has tracked changes. It was read as if all were accepted; check it in Word');
						if (part.name === 'w:ins' || part.name === 'w:moveTo') walk(part);
						break;
					case 'mc:AlternateContent':
						walk(child(part, 'mc:Choice') ?? child(part, 'mc:Fallback') ?? {children: []});
						break;
					case 'm:oMathPara': case 'm:oMath': {
						const holder = {kind: 'p', pieces: [], images: [], after: [], bookmarks: []};
						walkInline({children: [part]}, holder, {});
						push(holder);
						break;
					}
					case 'w:altChunk': case 'w:subDoc':
						problems.count('embedded', 'Content held in another file inside or outside the document was not carried over');
						break;
					default: walk(part);
				}
			}
		};
		walk(node);
		return found;
	}

	return {body,
		/** Whether a field was left open, which hides the text after it */
		open: () => fields.some((f) => !f.result)};
}

/** Gives every table and figure its label and caption, taken from the text beside it */
function captions(items, problems) {
	const text = (item) => words(item.runs ?? []);
	const isCaption = (item, kind) => {
		if (!item || item.kind !== 'p' || item.heading || item.used || !item.runs.length) return false;
		if (item.styleName !== 'caption' && !CAPTION.test(text(item))) return false;
		const named = /^(?:(?:supplementary|supplemental)\s+)?(table|fig)/i.exec(text(item))?.[1].toLowerCase();
		return !named || (kind === 'table') === (named === 'table');
	};
	// Neighbouring pictures with nothing between them share one caption
	const groups = [];
	for (let i = 0; i < items.length; i += 1) {
		if (items[i].kind === 'table') groups.push({kind: 'table', first: i, last: i});
		else if (items[i].kind === 'image') {
			const last = groups.at(-1);
			if (last?.kind === 'figure' && last.last === i - 1) last.last = i;
			else groups.push({kind: 'figure', first: i, last: i});
		}
	}
	// Whether this document puts captions above or below, judged where only one side has one
	const side = {table: null, figure: null};
	for (const group of groups) {
		const above = isCaption(items[group.first - 1], group.kind);
		const under = isCaption(items[group.last + 1], group.kind);
		if (above !== under) side[group.kind] ??= above ? 'above' : 'below';
	}
	const used = new Set();
	const order = {table: 0, figure: 0};
	for (const group of groups) {
		const places = [group.first - 1, group.last + 1];
		if ((side[group.kind] ?? (group.kind === 'table' ? 'above' : 'below')) === 'below') places.reverse();
		const at = places.find((i) => isCaption(items[i], group.kind));
		const caption = at === undefined ? null : items[at];
		if (caption) caption.used = true;
		order[group.kind] += 1;
		const word = group.kind === 'table' ? 'Table' : 'Figure';
		const match = caption && LABEL.exec(text(caption));
		let label = match ? match[1].replace(/\s+/g, ' ') : `${word} ${order[group.kind]}`;
		if (!match) {
			problems.say(caption ? `The caption “${excerpt(text(caption))}” has no number, so it was labelled ${label} by its order.`
				: `${label} has no caption beside it in Word. It was labelled by its order.`);
		}
		if (used.has(label.toLowerCase())) {
			problems.say(`The label “${label}” is used twice; check the captions.`);
			label = `${label} (${order[group.kind]})`;
		}
		used.add(label.toLowerCase());
		const target = items[group.first];
		target.label = label;
		target.caption = caption ? (match ? drop(caption.runs, match[0].length) : caption.runs) : [];
		target.bookmarks.push(...caption?.bookmarks ?? []);
		for (let i = group.first + 1; i <= group.last; i += 1) {
			items[i].label = `${label}, part ${i - group.first + 1}`;
			items[i].caption = [];
		}
		if (group.last > group.first) {
			problems.say(`${label} is made of ${group.last - group.first + 1} pictures. Join them into one picture in Word, or check the parts.`);
		}
		if (group.kind === 'table') {
			target.notes = [];
			for (let i = group.last + 1; i < items.length; i += 1) {
				const next = items[i];
				if (next.used) continue;
				if (next.kind !== 'p' || next.heading || next.list || !next.runs.length
					|| !(TABLE_NOTE.test(text(next)) || /table ?(foot)?note|table ?legend/.test(next.styleName ?? ''))) break;
				next.used = true;
				if (target.notes.length) target.notes.push({text: ' '});
				target.notes.push(...next.runs);
				problems.count('tablenote', 'A paragraph after a table was taken as the table’s note', text(next));
			}
		}
	}
	return items.filter((item) => !item.used);
}

/** The reference list, taken out of the text. Says whether it is numbered 1, 2, 3 */
function takeReferences(items, problems) {
	const start = items.findIndex((item) => item.kind === 'p' && item.heading
		&& /^(references|reference list|bibliography|literature cited|works cited)$/i.test(item.title));
	if (start < 0) {
		problems.say('No reference list was found. It needs a heading such as “References”, with one reference in each paragraph.');
		return {rest: items, references: [], numbered: false};
	}
	let end = start + 1;
	const found = [];
	while (end < items.length && items[end].kind === 'p' && !items[end].heading
		&& !(CAPTION.test(words(items[end].runs)) || items[end].styleName === 'caption')) {
		const item = items[end];
		// Several numbered references kept in one paragraph by line breaks
		const lines = [[]];
		for (const piece of item.pieces) {
			if (piece.brk) lines.push([]);
			else lines.at(-1).push(piece);
		}
		const separate = lines.map(tidy).filter((line) => line.length);
		if (separate.length > 1 && separate.every((line) => REFERENCE_NUMBER.test(words(line)))) {
			found.push(...separate.map((runs) => ({runs, list: item.list})));
		} else if (VISIBLE.test(words(item.runs))) found.push(item);
		else if (item.runs.length) problems.say('A footnote mark standing alone in the reference list was left out, with its note.');
		end += 1;
	}
	const rest = [...items.slice(0, start), ...items.slice(end)];
	if (!found.length) {
		problems.say('The heading for the reference list has no references under it. A list kept in a table cannot be read as references.');
		return {rest: items, references: [], numbered: false};
	}
	const leads = found.map((item) => REFERENCE_NUMBER.exec(words(item.runs)));
	const typed = leads.every((lead, i) => lead && Number(lead.slice(1).find(Boolean)) === i + 1);
	const automatic = !typed && leads.every((lead) => !lead)
		&& found.every((item) => item.list?.ordered && item.list.numId === found[0].list.numId);
	if (!typed && !automatic) {
		problems.say(leads.some(Boolean)
			? 'The numbers in the reference list do not run 1, 2, 3 in order. The references were kept as typed.'
			: 'The reference list is not numbered. The references were kept in their order.');
	}
	if (found.some((item) => item.runs.some((run) => run.note))) {
		problems.say('A footnote mark in the reference list was left out, with its note.');
	}
	if (found.some((item) => item.runs.some((run) => run.italic || run.bold || run.sup || run.sub))) {
		problems.say('Italics and other formatting inside the reference list are not carried over.');
	}
	const references = found.map((item, i) => {
		const whole = words(item.runs);
		const text = typed ? whole.slice(leads[i][0].length).trim() : whole;
		const links = item.runs.map((run) => run.link).filter(Boolean).map((link) => {
			try {
				return decodeURIComponent(link);
			} catch {
				return link;
			}
		});
		const dois = new Map();
		for (const source of [text, ...links]) {
			for (const [match] of source.matchAll(/\b10\.\d{4,9}\/[^\s"<>]+/g)) {
				let doi = match.replace(/[.,;:]+$/, '');
				// A closing bracket that was never opened belongs to the sentence
				while (/[)\]]$/.test(doi) && doi.split(/[([]/).length < doi.split(/[)\]]/).length) {
					doi = doi.slice(0, -1).replace(/[.,;:]+$/, '');
				}
				if (DOI.test(doi)) dois.set(doi.toLowerCase(), doi);
			}
		}
		if (dois.size > 1) problems.count('twodoi', 'A reference holds two different DOIs, so none was recorded for it', text);
		const pmid = /\bPMID:?\s*([1-9]\d{0,8})\b/i.exec(text)?.[1]
			?? links.map((link) => /pubmed\.ncbi\.nlm\.nih\.gov\/([1-9]\d{0,8})\b/.exec(link)?.[1]).find(Boolean) ?? null;
		for (const link of links) {
			if (!/doi\.org\/|pubmed\./.test(link) && !text.includes(link)) {
				problems.count('referencelink', 'A link behind the words of a reference is not carried over', link);
			}
		}
		return {id: `r${i + 1}`, text, doi: dois.size === 1 ? [...dois.values()][0] : null, pmid};
	});
	return {rest, references, numbered: typed || automatic};
}

/**
 * Turns bracketed numbers into citations, where they can only mean that.
 * @returns {object[]} runs and citations
 */
function cite(runs, {count, inTable, problems, cited, where}) {
	const whole = words(runs);
	const found = [];
	for (const match of whole.matchAll(CITATION)) {
		const numbers = [];
		let sound = true;
		const parts = match[1].split(/[,;]/).map((part) => part.split(/[-\u2013\u2014]/).map(Number));
		for (const [from, to = from] of parts) {
			if (from < 1 || to > count || from > to || to - from > 100) sound = false;
			else for (let n = from; n <= to; n += 1) numbers.push(n);
		}
		if (!sound) {
			problems.count('badcite', 'Numbers in brackets that do not match the reference list were left as typed', match[0]);
			continue;
		}
		const before = whole.slice(Math.max(0, match.index - 30), match.index).trimEnd();
		// Two figures can be an interval: "54 [45, 62]" or "95% CI [2, 4]"
		const pair = parts.length === 2 ? parts.every((p) => p.length === 1) : parts.length === 1 && parts[0].length === 2;
		if (pair && (INTERVAL.test(before) || /[\d%=]$/.test(before) || (inTable && !/[\p{L}.,;:)"'”’]$/u.test(before)))) {
			problems.count(`maybecite ${where}`, `Left as typed, because it may be a range rather than a citation (${where})`,
				`${before.slice(-30).replace(/^\S*\s+/, '')} ${match[0]}`);
			continue;
		}
		found.push({from: match.index, to: match.index + match[0].length, ids: [...new Set(numbers)].map((n) => `r${n}`)});
	}
	if (!found.length) return runs;
	const out = [];
	let at = 0;
	let next = 0;
	for (const run of runs) {
		const start = at;
		const end = at + run.text.length;
		at = end;
		let from = start;
		while (next < found.length && found[next].from < end) {
			const hit = found[next];
			if (hit.from > from) out.push({...run, text: run.text.slice(from - start, hit.from - start)});
			if (hit.from >= start) {
				out.push({cite: hit.ids});
				hit.ids.forEach((id) => cited.add(id));
			}
			from = Math.min(hit.to, end);
			if (hit.to > end) break;
			next += 1;
		}
		if (from < end) out.push({...run, text: run.text.slice(from - start)});
	}
	return out;
}

/**
 * @param {Uint8Array|ArrayBuffer} source  the .docx file
 * @returns {Promise<{fullText: object, files: Map<string, Uint8Array>, problems: string[]}>}
 *   files holds each figure's picture under the name the full text gives it
 */
export async function readDocx(source) {
	const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
	const zip = openZip(bytes);
	const problems = problemList();
	const budget = {nodes: 1_500_000};
	const part = async (name) => {
		const content = await zip.read(name);
		return content && parseXml(xmlText(content), budget);
	};
	const relationsOf = async (name) => {
		const slash = name.lastIndexOf('/') + 1;
		const found = await part(`${name.slice(0, slash)}_rels/${name.slice(slash)}.rels`);
		return found ? readRelations(found) : new Map();
	};
	const top = await part('_rels/.rels');
	const main = [...(top ? readRelations(top) : new Map()).values()].find((r) => r.type === 'officeDocument');
	const name = (main && partName('', main.target)) || MAIN;
	const document = await part(name);
	if (document?.name !== 'w:document') throw new Error('this is not a Word (.docx) document');
	const folder = name.slice(0, name.lastIndexOf('/') + 1);
	const relations = await relationsOf(name);
	const related = async (type) => {
		const relation = [...relations.values()].find((r) => r.type === type && !r.outside);
		const at = relation && partName(folder, relation.target);
		return at ? {at, root: await part(at)} : null;
	};
	const empty = {name: '', attrs: {}, children: []};
	const styles = readStyles((await related('styles'))?.root ?? empty);
	const numbering = readNumbering((await related('numbering'))?.root ?? empty);
	const read = reader({styles, numbering, relations, problems});
	const raw = read.body(child(document, 'w:body') ?? empty);
	if (read.open()) {
		problems.say('A Word field is not closed, so text after it may be missing. In Word, select all, press Ctrl+Shift+F9 to turn fields into plain text, save and choose the file again.');
	}

	// Footnotes and endnotes, each read with its own links
	const noteParts = {};
	for (const kind of ['footnote', 'endnote']) {
		const found = await related(`${kind}s`);
		if (found?.root) {
			noteParts[kind] = {entries: new Map(elements(found.root, `w:${kind}`).map((n) => [n.attrs['w:id'], n])),
				read: reader({styles, numbering, relations: await relationsOf(found.at), problems})};
		}
	}
	for (const relation of relations.values()) {
		if (!['header', 'footer'].includes(relation.type) || relation.outside) continue;
		const at = partName(folder, relation.target);
		const root = at && await part(at);
		const said = root && [...below(root, 'w:p')].map((p) => [...below(p, 'w:t')].map(textIn).join('')).join(' ').trim();
		if (said && !/^[\d\s|/–-]*(page)?[\d\s|/–-]*(of)?[\d\s]*$/i.test(said)) {
			problems.count('headers', 'Running headers and footers are not carried over', said);
		}
	}

	// One list in reading order: paragraphs, tables and pictures
	const items = [];
	const place = (item) => {
		if (item.kind === 'table') {
			items.push(item);
		} else {
			item.runs = tidy(item.pieces);
			item.title = words(item.runs).replace(/^\s*(\d+(\.\d+)*\.?|[IVX]+\.)\s+/, '').replace(/\s*[:.]$/, '');
			// Words left out here, though any picture beside them stays
			const left = item.contents ? ['contents', 'A table of contents was left out']
				: ['title', 'subtitle'].includes(item.styleName)
					? ['title', 'The title in the Word file was left out; the page uses the title in the manuscript’s record'] : null;
			if (left) {
				if (item.runs.length) problems.count(...left, words(item.runs));
				item.runs = [];
				item.pieces = [];
			}
			// Some authors make these headings by hand
			if (!item.heading && KNOWN_HEADING.test(item.title) && item.runs.every((r) => r.bold)) {
				item.heading = 1;
				problems.count('handheading', 'A bold line was taken as a heading', item.title);
			}
			if (item.heading && !visible(item.pieces)) item.heading = null;
			if (visible(item.pieces)) items.push(item);
			else item.waiting = item.bookmarks;
		}
		const bookmarks = item.waiting ?? [];
		for (const image of item.images ?? []) items.push({kind: 'image', image, bookmarks: bookmarks.splice(0)});
		for (const next of item.after ?? []) place(next);
	};
	raw.forEach(place);

	let rest = captions(items, problems);
	const referenceList = takeReferences(rest, problems);
	rest = referenceList.rest;

	// The abstract belongs to the manuscript's record
	const abstract = rest.findIndex((item) => item.kind === 'p' && item.heading
		&& /^(abstract|structured abstract)$/i.test(item.title));
	if (abstract >= 0) {
		const level = rest[abstract].heading;
		const after = rest.findIndex((item, i) => i > abstract && item.kind === 'p' && item.heading
			&& (item.heading <= level || /^(introduction)$/i.test(item.title)));
		if (after < 0) {
			problems.say('The part headed “Abstract” was kept, because no later heading shows where it ends. The page already shows the abstract from the manuscript’s record.');
		} else {
			// Only its words go: a table or picture found there stays in the text
			const part = rest.slice(abstract + 1, after);
			const kept = part.filter((item) => item.kind !== 'p');
			const gone = part.filter((item) => item.kind === 'p' && !item.heading);
			rest.splice(abstract, after - abstract, ...kept);
			problems.say(`The part headed “Abstract” (${gone.length} ${gone.length === 1 ? 'paragraph' : 'paragraphs'}, beginning “${
				excerpt(gone.map((item) => words(item.runs)).join(' '))}”) was left out: the page uses the abstract in the manuscript’s record.`);
			if (kept.length) problems.say('A table or picture inside the part headed “Abstract” was kept.');
		}
	}

	// A title typed as the only first-level heading would wrap the whole article in one section
	const firstHeading = rest.findIndex((item) => item.kind === 'p' && item.heading);
	const firsts = rest.filter((item) => item.kind === 'p' && item.heading === 1);
	if (firsts.length === 1 && rest[firstHeading] === firsts[0] && !STANDARD_FIRST.test(firsts[0].title)
		&& rest.some((item) => item.kind === 'p' && item.heading === 2)) {
		problems.say(`The first heading, “${excerpt(firsts[0].title)}”, looks like the title, so it was left out: the page uses the title in the manuscript’s record.`);
		rest.splice(firstHeading, 1);
	}
	const levels = rest.filter((item) => item.kind === 'p' && item.heading).map((item) => item.heading);
	const shift = levels.length ? Math.min(...levels) - 1 : 0;
	if (shift) problems.say(`The highest heading in the file is Heading ${shift + 1}; it was treated as the first level.`);
	if (!levels.length) problems.say('No headings were found. Mark each heading in Word with the styles Heading 1, 2 or 3.');
	let before = rest.findIndex((item) => item.kind === 'p' && item.heading);
	// The title page of a typical manuscript: names, places, a writing address, keywords
	if (before > 0) {
		const lead = rest.slice(0, before);
		const said = (item) => words(item.runs ?? []).trim();
		const gone = lead.filter((item) => item.kind === 'p' && !item.heading && said(item)
			&& (FRONT.keywords.test(said(item)) || FRONT.writer.test(said(item)) || FRONT.place.test(said(item))
				|| (said(item).length < 300 && item.runs.some((run) => run.sup && /^[\d,*†‡§¶\s]+$/.test(run.text)))));
		if (gone.length) {
			// The title above them, if it is set in bold
			const top = lead.find((item) => item.kind === 'p' && !gone.includes(item) && said(item));
			if (top && lead.indexOf(top) < lead.indexOf(gone[0]) && top.runs.every((run) => run.bold) && said(top).length < 300) gone.unshift(top);
			for (const item of gone) rest.splice(rest.indexOf(item), 1);
			problems.say(`The title page (${gone.length} ${gone.length === 1 ? 'line' : 'lines'}, beginning “${excerpt(gone.map(said).join(' '))}”) was left out: the page shows the title, authors and keywords from the manuscript’s record.`);
			before = rest.findIndex((item) => item.kind === 'p' && item.heading);
		}
	}
	if (before > 0) {
		const lead = rest.slice(0, before);
		problems.say(`Text comes before the first heading (${lead.length} ${lead.length === 1 ? 'part' : 'parts'}, beginning “${
			excerpt(lead.map((item) => words(item.runs ?? [])).join(' '))}”) and was kept. If it is the title, authors or abstract, delete it in Word and choose the file again.`);
	}

	// Numbers for notes, in the order they appear
	const notes = [];
	const marked = (runs) => runs.map((run) => {
		if (!run.note) return run;
		notes.push(run.note);
		return {text: String(notes.length), sup: true};
	});

	const files = new Map();
	const bookmarks = new Map();
	const sections = [];
	const cited = new Set();
	let tables = 0;
	let figures = 0;
	let current = null;
	let list = null;
	const listed = new Set();
	const section = (title, level) => {
		current = {id: `s${sections.length + 1}`, title, level, blocks: []};
		sections.push(current);
		return current;
	};
	const addBlock = (block) => (current ?? section('', 1)).blocks.push(block);
	/** Runs as they will be stored: notes numbered, citations found */
	const finish = (pieces, {inTable = false, where} = {}) => {
		const runs = tidy(marked(pieces));
		const at = where ?? (current?.title ? `in “${excerpt(current.title)}”` : 'before the first heading');
		const linked = referenceList.numbered
			? cite(runs, {count: referenceList.references.length, inTable, problems, cited, where: at}) : runs;
		// An equation is stored as itself, without the mark that kept it in place
		return linked.map((run) => (run.math ? {math: run.math, ...(run.display ? {display: true} : {})} : run));
	};

	for (const item of rest) {
		if (item.kind === 'p' && item.heading) {
			list = null;
			const level = Math.min(3, item.heading - shift);
			if (item.heading - shift > 3) problems.count('deep', 'Headings below the third level are shown as third-level headings', item.title);
			if (item.list) problems.count('headingnumber', 'Numbers that Word puts before headings are not carried over', words(item.runs));
			if (item.pieces.some((p) => p.note)) problems.count('headingnote', 'A footnote mark in a heading was left out; its note was not carried over', words(item.runs));
			if (item.runs.some((r) => r.sup || r.sub || r.link)) {
				problems.count('headingformat', 'Raised or lowered characters and links in headings are carried over as ordinary text', words(item.runs));
			}
			section(words(item.runs), level);
			continue;
		}
		if (item.kind === 'p') {
			const runs = finish(item.pieces);
			if (!runs.some((run) => run.cite || run.math || VISIBLE.test(run.text))) continue;
			if (!item.list) {
				list = null;
				const text = words(item.runs);
				if (text && text.length < 80 && item.runs.every((r) => r.bold) && !/[.:;,]$/.test(text)) {
					problems.count('fakeheading', 'A short bold line looks like a heading but has no heading style, so it was kept as a paragraph', text);
				}
				addBlock({type: 'paragraph', content: runs});
				continue;
			}
			const {numId, level, ordered, format, start} = item.list;
			if (level !== '0') problems.count('nestedlist', 'Lists within lists were joined into one list', words(item.runs));
			if (list && current.blocks.at(-1) === list.block && (level !== '0' || (numId === list.numId && ordered === list.block.ordered))) {
				list.block.items.push(runs);
				continue;
			}
			if (ordered && (listed.has(numId) || start !== 1)) {
				problems.count('restart', 'A numbered list that continued from earlier, or began above 1, starts again at 1', words(item.runs));
			}
			if (ordered && format !== 'decimal') {
				problems.count('format', 'Lists numbered with letters or Roman numerals are shown with figures', words(item.runs));
			}
			listed.add(numId);
			list = {numId, block: {type: 'list', ordered, items: [runs]}};
			addBlock(list.block);
			continue;
		}
		list = null;
		if (item.kind === 'table') {
			if (!item.rows.some((row) => row.cells.length)) {
				problems.say(`${item.label} has no cells and was left out.`);
				continue;
			}
			tables += 1;
			const id = `t${tables}`;
			for (const mark of item.bookmarks) bookmarks.set(mark, id);
			const where = `in ${item.label}`;
			// Cells joined downwards: the first of them takes the height of all
			const open = new Map();
			const grid = item.rows.map((row) => {
				const cells = [];
				let column = 0;
				for (const cell of row.cells) {
					const above = cell.merge === 'on' ? open.get(column) : null;
					if (above) {
						above.rowspan += 1;
						if (visible(cell.pieces)) above.source.push({text: ' '}, ...cell.pieces);
					} else {
						const made = {source: [...cell.pieces], colspan: cell.across, rowspan: 1};
						cells.push(made);
						if (cell.merge === 'start') open.set(column, made);
						else open.delete(column);
					}
					column += cell.across;
				}
				return {header: row.header, cells};
			});
			let headed = grid.findIndex((row) => !row.header);
			if (headed < 0) headed = grid.length;
			const bold = (cell) => cell.source.filter((p) => /\S/.test(p.text ?? '')).every((p) => p.bold);
			if (!headed && grid.length > 1 && grid[0].cells.some((c) => visible(c.source)) && grid[0].cells.every(bold)) {
				headed = 1;
				problems.say(`${item.label}: no row is marked as headings in Word, so the first row, which is all bold, was taken as them.`);
			} else if (!headed) {
				problems.say(`${item.label}: no row is marked as headings. In Word, select the heading rows and turn on “Repeat Header Rows”.`);
			}
			// Cells that reach down from the headings take their rows with them
			for (let r = 0; r < headed; r += 1) {
				for (const cell of grid[r].cells) headed = Math.max(headed, r + cell.rowspan);
			}
			const rows = grid.map((row) => row.cells.map(({source: pieces, colspan, rowspan}) => ({
				content: finish(pieces, {inTable: true, where}), colspan, rowspan})));
			const caption = finish(item.caption, {where});
			addBlock({type: 'table', id, label: item.label, caption, head: rows.slice(0, headed),
				body: rows.slice(headed), notes: finish(item.notes, {where})});
			continue;
		}
		figures += 1;
		const id = `g${String(figures).padStart(3, '0')}`;
		for (const mark of item.bookmarks) bookmarks.set(mark, id);
		const {image, label} = item;
		const block = {type: 'figure', id, label, caption: finish(item.caption, {where: `in ${label}`}),
			alt: image.alt ?? '', file: null, width: null, height: null};
		if (image.missing) {
			problems.say(`${label} is a ${image.missing}, which cannot be carried over. In Word, copy it and paste it back as a PNG picture.`);
		} else {
			const relation = relations.get(image.id);
			const at = relation && !relation.outside ? partName(folder, relation.target) : null;
			const data = at ? await zip.read(at) : null;
			if (!data) problems.say(`${label}: its picture is not inside the Word file.`);
			else {
				const found = picture(data);
				if (!found.kind) {
					problems.say(`${label} is a picture of a kind web pages here do not show (${found.name}). Replace it in Word with a PNG or JPEG picture.`);
				} else if (data.length > LIMITS.figureBytes) {
					problems.say(`${label} is larger than ${LIMITS.figureBytes / 1024 / 1024} MB and was not carried over. Make the picture smaller in Word.`);
				} else if (files.size >= LIMITS.figures) {
					problems.say(`${label}: there are more than ${LIMITS.figures} pictures, so this one was not carried over.`);
				} else {
					Object.assign(block, {file: `${id}.${found.kind}`, width: found.width, height: found.height});
					files.set(block.file, data);
				}
			}
		}
		if (!block.alt) {
			problems.count('alt', 'A figure has no description for readers who cannot see it (in Word, right-click the picture and choose “View Alt Text”)', label);
		} else if (/automatically generated|AI-generated/i.test(block.alt)) {
			problems.count('autoalt', 'A figure’s description was written automatically by Word; check that it is right', label);
		}
		addBlock(block);
	}

	if (notes.length) {
		const gathered = [];
		// The list may grow while it is read, if a note holds another
		for (let i = 0; i < notes.length && i < 500; i += 1) {
			const {kind, id} = notes[i];
			const source = noteParts[kind];
			const entry = source?.entries.get(id);
			const parts = (entry ? source.read.body(entry) : []).flatMap((item) => (item.kind === 'p'
				? unfolded(item) : [{pieces: item.rows.flatMap((row) => row.cells.flatMap((c) => [...c.pieces, {text: ' '}])),
					images: item.images}]));
			if (parts.some((part) => part.images.length)) problems.say(`A picture in note ${i + 1} was not carried over.`);
			const pieces = parts.flatMap((part) => [...part.pieces, {text: ' '}]);
			if (!visible(pieces)) {
				problems.say(`Note ${i + 1} is empty or missing in the Word file.`);
				continue;
			}
			gathered.push({n: i + 1, pieces});
		}
		if (gathered.length) {
			section('Notes', 1);
			for (const {n, pieces} of gathered) {
				current.blocks.push({type: 'paragraph', content: [{text: `${n}. `}, ...finish(pieces, {where: 'in the notes'})]});
			}
			problems.say(`The ${gathered.length === 1 ? 'footnote or endnote was' : `${gathered.length} footnotes or endnotes were`} gathered in a section called “Notes” at the end, with numbers in the text. Check them, or move the words into the text in Word.`);
		}
	}

	// Word's cross-references to a table or figure become mentions of it
	const labelled = new Map(sections.flatMap((s) => s.blocks).filter((b) => b.id).map((b) => [b.id, b.label]));
	// A mention typed as "Table 1" or "Fig. 2" leads to the table or figure it names
	const normLabel = (text) => text.toLowerCase().replace(/^fig(?:ure)?\.?\s*/, 'figure ').replace(/\s+/g, ' ').trim();
	const byLabel = new Map([...labelled].map(([id, label]) => [normLabel(label), id]));
	const typed = (run) => {
		if (run.text === undefined || run.link || run.ref || run.cite || run.math) return [run];
		const out = [];
		let last = 0;
		for (const found of run.text.matchAll(/\b(Table|Figure|Fig\.?)\s+(\d{1,3}[A-Za-z]?)(?![\d.]\d)/g)) {
			const target = byLabel.get(normLabel(`${found[1]} ${found[2]}`));
			if (!target) continue;
			if (found.index > last) out.push({...run, text: run.text.slice(last, found.index)});
			out.push({ref: target});
			last = found.index + found[0].length;
		}
		if (!out.length) return [run];
		if (last < run.text.length) out.push({...run, text: run.text.slice(last)});
		return out;
	};
	const mention = (runs) => {
		const out = [];
		for (let i = 0; i < runs.length; i += 1) {
			const run = runs[i];
			if (run.cite) {
				out.push(run);
				continue;
			}
			const {xref, ...plain} = run;
			if (xref) {
				let text = run.text;
				let j = i;
				while (runs[j + 1]?.xref === xref) text += runs[++j].text;
				const target = bookmarks.get(xref.bookmark);
				if (target && text.trim().toLowerCase() === labelled.get(target).toLowerCase()) {
					if (/^\s/.test(text)) out.push({text: ' '});
					out.push({ref: target});
					if (/\s$/.test(text)) out.push({text: ' '});
					i = j;
					continue;
				}
				if (!target) problems.count('internal', 'A link to another place in the document is shown as ordinary text', text);
			}
			out.push(...typed(plain));
		}
		// Joined again where taking away a link's mark left two alike side by side
		return out.reduce((all, run) => {
			const last = all.at(-1);
			if (run.text !== undefined && last?.text !== undefined && marks(last) === marks(run)) last.text += run.text;
			else all.push(run.text === undefined ? run : {...run});
			return all;
		}, []);
	};
	for (const block of sections.flatMap((s) => s.blocks)) {
		if (block.type === 'paragraph') block.content = mention(block.content);
		else if (block.type === 'list') block.items = block.items.map(mention);
		else {
			block.caption = mention(block.caption);
			if (block.type === 'table') {
				block.notes = mention(block.notes);
				for (const cell of [...block.head, ...block.body].flat()) cell.content = mention(cell.content);
			}
		}
	}

	if (!referenceList.numbered && sections.some((s) => /\[\d{1,3}([,\u2013-] ?\d{1,3})*\]/.test(JSON.stringify(s.blocks)))) {
		problems.say('Numbers in brackets such as [1] were left as typed, because there is no reference list numbered 1, 2, 3 to link them to.');
	} else if (referenceList.numbered && !cited.size) {
		problems.say('No citation in brackets, such as [1], was found, so none is linked. Raised numbers are left as they are.');
	} else if (referenceList.numbered) {
		const unused = referenceList.references.map((r, i) => (cited.has(r.id) ? null : i + 1)).filter(Boolean);
		if (unused.length) {
			problems.say(`No citation was found for ${unused.length === 1 ? 'reference' : 'references'} ${unused.slice(0, 30).join(', ')}${unused.length > 30 ? '…' : ''}.`);
		}
	}

	// "Acknowledgements" has its own place, if it is plain paragraphs
	let acknowledgements = null;
	const thanks = sections.findIndex((s) => /^(\d+\.?\s*)?acknowledge?ments?\s*:?$/i.test(s.title));
	const found = sections[thanks];
	if (found?.blocks.length && found.blocks.every((b) => b.type === 'paragraph' && b.content.every((c) => c.text !== undefined))
		&& !(sections[thanks + 1]?.level > found.level)) {
		acknowledgements = found.blocks.map((b) => b.content.map((c) => c.text).join('')).join('\n\n');
		if (found.blocks.some((b) => b.content.some((c) => c.link || c.italic || c.bold || c.sup || c.sub))) {
			problems.say('Links and formatting in the acknowledgements are not carried over.');
		}
		sections.splice(thanks, 1);
	}
	for (const s of sections) {
		if (/^(funding|competing interests?|conflicts? of interest|declaration of (competing )?interests?|disclosures?|data availability|availability of data|ethic\w*|consent|author(?:s['’])? contributions?|trial registration|(?:use of )?(?:artificial intelligence|ai)\b)/i.test(s.title)) {
			problems.say(`The section “${excerpt(s.title)}” was kept. The page also shows the statements in the manuscript’s record, so delete it in Word if they repeat.`);
		}
	}
	// Identifiers run in order after anything was removed
	sections.forEach((s, i) => (s.id = `s${i + 1}`));
	if (!sections.some((s) => s.blocks.length)) problems.say('No text was found to carry over.');

	return {fullText: {version: 1, sections, references: referenceList.references, acknowledgements},
		files, problems: problems.list()};
}
