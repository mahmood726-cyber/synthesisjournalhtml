// Reads a manuscript file for screening, in Node or in the browser. Word (.docx)
// and plain text are read. PDF, ODT and RTF are not: what could not be read is
// listed in `gaps`, and a manuscript with a gap is never passed (decide.js).
//
// From a Word file two things are taken. The full text, as a reader would see it,
// for the checks. And everything else the file holds (hidden text, headers,
// comments, descriptions of pictures, document properties), which is looked at
// only for text written to steer a machine reader, and for text a reader would
// not see.
import {readDocx} from '../fulltext/docx.js';
import {openZip} from '../fulltext/unzip.js';
import {parseXml, xmlText, elements, child, textIn} from '../fulltext/xml-read.js';
import {value, toggle} from '../fulltext/docx-parts.js';
import {plainText} from '../fulltext/model.js';

/** As much of one manuscript as the checks read (text.js) */
export const MOST_CHARACTERS = 600_000;

const gap = (id, why) => ({id, why});
const nothing = (id, why) => ({fullText: null, pasted: '', unshown: null, note: why, gaps: [gap(id, why)]});

/** Parts of a Word file that hold settings and looks, not words */
const NOT_WORDS = /(^\[Content_Types\]\.xml$|(^|\/)_rels\/|(^|\/)theme\/|(styles|stylesWithEffects|numbering|fontTable|settings|webSettings)\.xml$)/i;

/** The colour and size each style gives, following what it is based on */
function looks(root) {
	const styles = new Map(elements(root, 'w:style').map((s) => [s.attrs['w:styleId'], s]));
	return (id) => {
		const found = {};
		for (let next = id, n = 0; styles.has(next) && n < 20; n += 1) {
			const style = styles.get(next);
			const rPr = child(style, 'w:rPr');
			found.vanish ??= toggle(child(rPr, 'w:vanish'));
			found.colour ??= value(child(rPr, 'w:color'));
			found.size ??= value(child(rPr, 'w:sz'));
			next = value(child(style, 'w:basedOn'));
		}
		return found;
	};
}

const shaded = (properties) => {
	const fill = child(properties, 'w:shd')?.attrs['w:fill'];
	return Boolean(fill && !/^(auto|ffffff)$/i.test(fill)) || Boolean(child(properties, 'w:highlight'));
};

/** Parts a reader sees: if one cannot be read, something was missed */
const BODY_PART = /^word\/(document\d*|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/i;

/** All the words of one part, and those a reader would not see */
function scan(root, styleOf) {
	const all = [];
	const hidden = [];
	let line = '';
	let unseen = '';
	const end = () => {
		if (line.trim()) all.push(line);
		if (unseen.trim()) hidden.push(unseen);
		line = '';
		unseen = '';
	};
	const walk = (node, around) => {
		let inside = around;
		if (node.name === 'w:p') {
			end();
			const pPr = child(node, 'w:pPr');
			inside = {...around, paragraph: value(child(pPr, 'w:pStyle')), shaded: around.shaded || shaded(pPr)};
		} else if (node.name === 'w:tc') {
			inside = {...around, shaded: around.shaded || shaded(child(node, 'w:tcPr'))};
		} else if (node.name === 'w:r') {
			const rPr = child(node, 'w:rPr');
			const style = {...styleOf(inside.paragraph), ...styleOf(value(child(rPr, 'w:rStyle')))};
			const vanish = toggle(child(rPr, 'w:vanish')) ?? style.vanish;
			const colour = value(child(rPr, 'w:color')) ?? style.colour;
			const size = Number(value(child(rPr, 'w:sz')) ?? style.size ?? NaN);
			inside = {...inside, unseen: Boolean(vanish) || size <= 4
				|| (/^ffffff$/i.test(colour ?? '') && !inside.shaded && !shaded(rPr))};
		}
		for (const name of ['descr', 'title', 'alt']) {
			if (node.attrs[name]) all.push(String(node.attrs[name]));
		}
		if (['w:t', 'w:delText', 'a:t', 'm:t'].includes(node.name)) {
			const text = textIn(node);
			line += text;
			if (inside.unseen) unseen += text;
			return;
		}
		if (node.name === 'w:instrText') {
			line += textIn(node);
			return;
		}
		if (['w:tab', 'w:br', 'w:cr'].includes(node.name)) {
			line += ' ';
			if (inside.unseen) unseen += ' ';
		}
		for (const part of node.children) {
			if (typeof part !== 'string') walk(part, inside);
		}
		if (node.name === 'w:p') end();
	};
	walk(root, {paragraph: undefined, shaded: false, unseen: false});
	end();
	return {all, hidden};
}

const named = (part) => (/footnotes|endnotes/.test(part) ? 'Notes'
	: /comments/.test(part) ? 'A comment' : /header|footer/.test(part) ? 'A header or footer'
		: /docProps/.test(part) ? 'The file’s properties' : /document\d*\.xml$/.test(part) ? 'The Word file’s text'
			: 'Another part of the file');

/** @returns {Promise<{all: {label, text}[], hidden: {label, text}[], skipped: number}>} */
export async function everythingInDocx(bytes) {
	const zip = openZip(bytes);
	const budget = {nodes: 1_500_000};
	const styles = await zip.read('word/styles.xml');
	const styleOf = styles ? looks(parseXml(xmlText(styles), budget)) : () => ({});
	const all = [];
	const hidden = [];
	let skipped = 0;
	for (const part of zip.names()) {
		if (!/\.xml$/i.test(part) || NOT_WORDS.test(part)) continue;
		try {
			const root = parseXml(xmlText(await zip.read(part)), budget);
			const label = named(part);
			if (part.startsWith('docProps/')) {
				const said = elements(root).map(textIn).filter((t) => t.trim());
				if (said.length) all.push({label, text: said.join('\n')});
				continue;
			}
			const found = scan(root, styleOf);
			if (found.all.length) all.push({label, text: found.all.join('\n')});
			// Comments are not part of the text, and the glossary holds Word's own stock wording
			if (found.hidden.length && part.startsWith('word/') && !/comments|glossary/.test(part)) {
				hidden.push({label: `Not seen by a reader (${label.toLowerCase()})`, text: found.hidden.join(' ')});
			}
		} catch {
			// A fault elsewhere, as in data another program keeps in the file, hides no text
			if (BODY_PART.test(part)) skipped += 1;
		}
	}
	return {all, hidden, skipped};
}

function asText(bytes) {
	const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
		: bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
	const text = new TextDecoder(wide, {fatal: true}).decode(bytes);
	if (text.includes('\u0000')) throw new Error('this is not a text file');
	return text;
}

/**
 * @param {Uint8Array} bytes
 * @param {string} extension  without the dot
 * @returns {Promise<{fullText: object|null, pasted: string, note: string,
 *   unshown: {all, hidden}|null, gaps: {id: string, why: string}[]}>}
 */
export async function readManuscript(bytes, extension) {
	const kind = String(extension).toLowerCase();
	if (kind === 'pdf') {
		return nothing('pdf', 'The file is a PDF. PDF text is not read, so the manuscript’s text was not checked.');
	}
	if (!['docx', 'txt'].includes(kind)) {
		return nothing('format', `A .${kind.replace(/[^a-z0-9]/g, '').slice(0, 8)} file is not read; only Word (.docx) and plain text are.`);
	}
	const gaps = [];
	try {
		if (kind === 'txt') {
			const text = asText(bytes);
			if (text.length > MOST_CHARACTERS) {
				gaps.push(gap('truncated', 'The manuscript is longer than the checks read; its end was not checked.'));
			}
			return {fullText: null, pasted: text, unshown: null, note: 'Read from the text file.', gaps};
		}
		const {fullText, problems} = await readDocx(bytes);
		const {all, hidden, skipped} = await everythingInDocx(bytes);
		if (problems.some((p) => /text after it may be missing|held in another file/.test(p)) || skipped) {
			gaps.push(gap('partial', 'Part of the Word file could not be read.'));
		}
		if (plainText(fullText).length > MOST_CHARACTERS) {
			gaps.push(gap('truncated', 'The manuscript is longer than the checks read; its end was not checked.'));
		}
		return {fullText, pasted: '', unshown: {all, hidden}, note: 'Read from the Word file.', gaps};
	} catch (error) {
		return nothing('damaged', `The file could not be read: ${String(error.message).slice(0, 200)}`);
	}
}
