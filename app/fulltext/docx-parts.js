// The parts of a Word file that say how things look: styles, numbering, links
// between parts, the Symbol font, and the size of a picture.
import {elements, child} from './xml-read.js';

export const value = (node) => node?.attrs['w:val'];
/** A switch such as bold: on unless it says otherwise; undefined if not there */
export const toggle = (node) => (node ? !['0', 'false', 'off', 'none'].includes(value(node) ?? '1') : undefined);

/** The formatting of text that matters here; only what is stated */
export function runFormat(rPr) {
	const found = {};
	if (!rPr) return found;
	const set = (key, answer) => {
		if (answer !== undefined) found[key] = answer;
	};
	set('bold', toggle(child(rPr, 'w:b')));
	set('italic', toggle(child(rPr, 'w:i')));
	set('vertical', value(child(rPr, 'w:vertAlign')));
	set('hidden', toggle(child(rPr, 'w:vanish')));
	set('struck', toggle(child(rPr, 'w:strike')) ?? toggle(child(rPr, 'w:dstrike')));
	set('underlined', toggle(child(rPr, 'w:u')));
	set('capitals', toggle(child(rPr, 'w:caps')));
	const fonts = child(rPr, 'w:rFonts');
	set('font', fonts?.attrs['w:ascii'] ?? fonts?.attrs['w:hAnsi']);
	return found;
}

/** Styles by identifier, each answered together with what it is based on */
export function readStyles(root) {
	const styles = new Map();
	let usual = null;
	for (const style of elements(root, 'w:style')) {
		const id = style.attrs['w:styleId'];
		const pPr = child(style, 'w:pPr');
		const numbering = child(pPr, 'w:numPr');
		styles.set(id, {
			name: String(value(child(style, 'w:name')) ?? id ?? '').toLowerCase(),
			based: value(child(style, 'w:basedOn')),
			outline: value(child(pPr, 'w:outlineLvl')),
			numId: value(child(numbering, 'w:numId')),
			level: value(child(numbering, 'w:ilvl')),
			format: runFormat(child(style, 'w:rPr')),
		});
		if (style.attrs['w:type'] === 'paragraph' && ['1', 'true'].includes(style.attrs['w:default'])) usual = id;
	}
	const defaults = runFormat(child(child(child(root, 'w:docDefaults'), 'w:rPrDefault'), 'w:rPr'));
	const known = new Map();
	const resolve = (id) => {
		if (!known.has(id)) {
			const chain = [];
			for (let next = id; styles.has(next) && chain.length < 20; next = styles.get(next).based) {
				chain.unshift(styles.get(next));
			}
			const merged = {name: chain.at(-1)?.name ?? '', format: {}};
			for (const style of chain) {
				for (const key of ['outline', 'numId', 'level']) {
					if (style[key] !== undefined) merged[key] = style[key];
				}
				Object.assign(merged.format, style.format);
			}
			known.set(id, merged);
		}
		return known.get(id);
	};
	return {resolve, usual, defaults};
}

/** How each numbered or bulleted list is numbered */
export function readNumbering(root) {
	const shapes = new Map(elements(root, 'w:abstractNum').map((shape) => [shape.attrs['w:abstractNumId'],
		new Map(elements(shape, 'w:lvl').map((level) => [level.attrs['w:ilvl'],
			{format: value(child(level, 'w:numFmt')) ?? 'decimal', start: value(child(level, 'w:start')) ?? '1'}]))]));
	const lists = new Map(elements(root, 'w:num').map((list) => [list.attrs['w:numId'], {
		shape: value(child(list, 'w:abstractNumId')),
		restarts: new Map(elements(list, 'w:lvlOverride').map((o) => [o.attrs['w:ilvl'],
			value(child(o, 'w:startOverride'))])),
	}]));
	return (numId, level = '0') => {
		const list = lists.get(numId);
		const found = shapes.get(list?.shape)?.get(level);
		const format = found?.format ?? 'bullet';
		return {format, ordered: !['bullet', 'none'].includes(format),
			start: Number(list?.restarts.get(level) ?? found?.start ?? 1)};
	};
}

/** The links from one part to others: identifier to {type, target, outside} */
export function readRelations(root) {
	return new Map(elements(root).filter((e) => e.name === 'Relationship').map((e) => [e.attrs.Id, {
		type: String(e.attrs.Type ?? '').split('/').at(-1),
		target: String(e.attrs.Target ?? ''),
		outside: e.attrs.TargetMode === 'External',
	}]));
}

/** Where a link leads inside the file; null if it would leave it */
export function partName(folder, target) {
	const steps = target.startsWith('/') ? [] : folder.split('/').filter(Boolean);
	for (const step of target.split('/')) {
		if (step === '..') {
			if (!steps.length) return null;
			steps.pop();
		} else if (step && step !== '.') steps.push(step);
	}
	return steps.join('/') || null;
}

// The Symbol font puts its own characters where letters usually are. Read as
// letters, "m" (micro) would become an m and change what a dose means.
const GREEK = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
const SMALL = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
const SIGNS = {0x20: ' ', 0x21: '!', 0x23: '#', 0x25: '%', 0x26: '&', 0x28: '(', 0x29: ')', 0x2b: '+', 0x2c: ',',
	0x2d: '−', 0x2e: '.', 0x2f: '/', 0x3a: ':', 0x3b: ';', 0x3c: '<', 0x3d: '=', 0x3e: '>', 0x3f: '?',
	0x5b: '[', 0x5d: ']', 0x7b: '{', 0x7c: '|', 0x7d: '}', 0x7e: '∼', 0xa2: '′', 0xa3: '≤', 0xa5: '∞',
	0xab: '↔', 0xac: '←', 0xad: '↑', 0xae: '→', 0xaf: '↓', 0xb0: '°', 0xb1: '±', 0xb2: '″', 0xb3: '≥', 0xb4: '×',
	0xb5: '∝', 0xb6: '∂', 0xb7: '•', 0xb8: '÷', 0xb9: '≠', 0xba: '≡', 0xbb: '≈', 0xbc: '…', 0xd6: '√', 0xd7: '⋅',
	0xd8: '¬', 0xd9: '∧', 0xda: '∨', 0xde: '⇒', 0xe5: '∑', 0xf2: '∫'};

/** The character meant by a code in the Symbol font, or null */
export function symbol(code) {
	const low = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
	if (low >= 0x30 && low <= 0x39) return String.fromCharCode(low);
	if (low >= 0x41 && low <= 0x5a) return GREEK[low - 0x41];
	if (low >= 0x61 && low <= 0x7a) return SMALL[low - 0x61];
	return SIGNS[low] ?? null;
}

/**
 * What a picture's first bytes say it is.
 * @returns {{kind: 'png'|'jpg'|null, name: string, width: number|null, height: number|null}}
 */
export function picture(bytes) {
	const starts = (...first) => first.every((b, i) => bytes[i] === b);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const sized = (kind, width, height) => ({kind, name: kind.toUpperCase(),
		width: width > 0 && width <= 100_000 ? width : null, height: height > 0 && height <= 100_000 ? height : null});
	if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
		return bytes.length >= 24 ? sized('png', view.getUint32(16), view.getUint32(20)) : sized('png', 0, 0);
	}
	if (starts(0xff, 0xd8, 0xff)) {
		let at = 2;
		// Walks the markers to the one that gives the size
		while (at + 9 < bytes.length && bytes[at] === 0xff) {
			const marker = bytes[at + 1];
			if (marker === 0xff) {
				at += 1;
				continue;
			}
			if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
				return sized('jpg', view.getUint16(at + 7), view.getUint16(at + 5));
			}
			at += marker >= 0xd0 && marker <= 0xd9 ? 2 : 2 + view.getUint16(at + 2);
		}
		return sized('jpg', 0, 0);
	}
	const name = starts(0x47, 0x49, 0x46) ? 'GIF' : starts(0x49, 0x49, 0x2a) || starts(0x4d, 0x4d, 0, 0x2a) ? 'TIFF'
		: starts(0xd7, 0xcd, 0xc6, 0x9a) ? 'WMF' : starts(1, 0, 0, 0) ? 'EMF' : starts(0x42, 0x4d) ? 'BMP'
			: starts(0x3c) ? 'SVG' : 'unknown';
	return {kind: null, name, width: null, height: null};
}
