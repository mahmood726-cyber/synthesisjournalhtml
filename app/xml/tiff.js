// TIFF files for PubMed Central: uncompressed, 8 bits for each of red, green and
// blue, with the dots per inch said. Made here so that a picture in the article
// can go into the package in the form PubMed Central asks for. A TIFF cannot
// hold more detail than the picture it came from: this changes the form, never
// the resolution, and the dots per inch it states are what the picture's size
// at its printed width gives.

const MOST_SIDE = 20000;
const MOST_BYTES = 400_000_000;

/**
 * An uncompressed RGB TIFF.
 * @param {object} picture
 * @param {number} picture.width  pixels across
 * @param {number} picture.height  pixels down
 * @param {Uint8ClampedArray|Uint8Array} picture.rgba  four bytes for each pixel, row by row; transparency is laid on white
 * @param {number} picture.dpi  dots per inch to state
 * @returns {Uint8Array}
 */
export function encodeTiff({width, height, rgba, dpi}) {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
		|| width > MOST_SIDE || height > MOST_SIDE) throw new Error('the picture has no sensible size');
	if (rgba.length !== width * height * 4) throw new Error('the picture does not hold four bytes for each pixel');
	if (!Number.isFinite(dpi) || dpi < 1 || dpi > 10000) throw new Error('the dots per inch are not sensible');
	const data = width * height * 3;
	// Header (8), the pixels, then the directory and what it points to
	const entries = 12;
	const directory = 8 + data + (data % 2);
	const extra = directory + 2 + entries * 12 + 4;
	const total = extra + 6 + 16;
	if (total > MOST_BYTES) throw new Error('the picture is too large to make a TIFF of');
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	out.set([0x49, 0x49, 42, 0]);
	view.setUint32(4, directory, true);
	// Transparency is laid on white, as paper would show it
	let at = 8;
	for (let i = 0; i < rgba.length; i += 4) {
		const alpha = rgba[i + 3] / 255;
		for (let c = 0; c < 3; c++) out[at++] = Math.round(rgba[i + c] * alpha + 255 * (1 - alpha));
	}
	view.setUint16(directory, entries, true);
	const SHORT = 3;
	const LONG = 4;
	const RATIONAL = 5;
	let slot = directory + 2;
	const entry = (tag, type, count, value) => {
		view.setUint16(slot, tag, true);
		view.setUint16(slot + 2, type, true);
		view.setUint32(slot + 4, count, true);
		if (type === SHORT && count === 1) view.setUint16(slot + 8, value, true);
		else view.setUint32(slot + 8, value, true);
		slot += 12;
	};
	// Tags in increasing order, as the format asks
	entry(256, LONG, 1, width);
	entry(257, LONG, 1, height);
	entry(258, SHORT, 3, extra);
	entry(259, SHORT, 1, 1);
	entry(262, SHORT, 1, 2);
	entry(273, LONG, 1, 8);
	entry(277, SHORT, 1, 3);
	entry(278, LONG, 1, height);
	entry(279, LONG, 1, data);
	entry(282, RATIONAL, 1, extra + 6);
	entry(283, RATIONAL, 1, extra + 14);
	entry(296, SHORT, 1, 2);
	view.setUint32(slot, 0, true);
	// 8, 8, 8 bits for each pixel, and the resolution as a fraction
	view.setUint16(extra, 8, true);
	view.setUint16(extra + 2, 8, true);
	view.setUint16(extra + 4, 8, true);
	const scaled = Math.round(dpi * 100);
	view.setUint32(extra + 6, scaled, true);
	view.setUint32(extra + 10, 100, true);
	view.setUint32(extra + 14, scaled, true);
	view.setUint32(extra + 18, 100, true);
	return out;
}

/**
 * What a TIFF says about itself, or null if it is not one that can be read.
 * @returns {{width: number|null, height: number|null, dpi: number|null, compression: number|null}|null}
 */
export function tiffFacts(bytes) {
	const little = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0;
	const big = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a;
	if ((!little && !big) || bytes.length < 8) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const short = (o) => view.getUint16(o, little);
	const long = (o) => view.getUint32(o, little);
	const directory = long(4);
	if (directory + 2 > bytes.length) return null;
	const facts = {width: null, height: null, dpi: null, compression: null, photometric: null};
	let across = null;
	let unit = 2;
	for (let i = 0; i < short(directory); i++) {
		const entry = directory + 2 + i * 12;
		if (entry + 12 > bytes.length) return null;
		const tag = short(entry);
		const here = short(entry + 2) === 3 ? short(entry + 8) : long(entry + 8);
		if (tag === 256) facts.width = here;
		if (tag === 257) facts.height = here;
		if (tag === 259) facts.compression = here;
		if (tag === 262) facts.photometric = here;
		if (tag === 296) unit = short(entry + 8);
		if (tag === 282 && here + 8 <= bytes.length && long(here + 4)) across = long(here) / long(here + 4);
	}
	if (across !== null && unit !== 1) {
		const dpi = Math.round(unit === 3 ? across * 2.54 : across);
		facts.dpi = Number.isFinite(dpi) && dpi >= 1 && dpi <= 100000 ? dpi : null;
	}
	return facts;
}

/**
 * Whether a TIFF holds all its picture: it has a size, says where the picture's data is, and that data
 * lies within the file. A file cut short, or one with a header and nothing else, fails.
 * @returns {{ok: boolean, why: string}}
 */
export function tiffIntact(bytes) {
	const little = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0;
	const big = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a;
	if ((!little && !big) || bytes.length < 8) return {ok: false, why: 'it is not a TIFF'};
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const short = (o) => view.getUint16(o, little);
	const long = (o) => view.getUint32(o, little);
	const directory = long(4);
	if (directory < 8 || directory + 2 > bytes.length) return {ok: false, why: 'its description lies beyond the end of the file'};
	const count = short(directory);
	if (directory + 2 + count * 12 > bytes.length) return {ok: false, why: 'its description is cut short'};
	const entries = new Map();
	for (let i = 0; i < count; i++) entries.set(short(directory + 2 + i * 12), directory + 2 + i * 12);
	// The numbers an entry holds: in the entry itself when they fit in four bytes, otherwise where it points
	const numbers = (tag) => {
		const at = entries.get(tag);
		if (at === undefined) return null;
		const size = short(at + 2) === 3 ? 2 : 4;
		const n = long(at + 4);
		if (n < 1 || n > 1_000_000 || ![3, 4].includes(short(at + 2))) return null;
		const start = n * size <= 4 ? at + 8 : long(at + 8);
		if (start + n * size > bytes.length) return null;
		return Array.from({length: n}, (_, i) => (size === 2 ? short(start + i * 2) : long(start + i * 4)));
	};
	const [across, down] = [numbers(256)?.[0], numbers(257)?.[0]];
	if (!across || !down) return {ok: false, why: 'it does not state its size'};
	const places = numbers(273) ?? numbers(324);
	const lengths = numbers(279) ?? numbers(325);
	if (!places || !lengths || places.length !== lengths.length) return {ok: false, why: 'it holds no picture data'};
	for (let i = 0; i < places.length; i++) {
		if (places[i] + lengths[i] > bytes.length) return {ok: false, why: 'its picture data runs past the end of the file, so it was probably cut short'};
	}
	return {ok: true, why: ''};
}

/** Whether a TIFF carries a transparency (alpha) channel: an extra sample that is not "unspecified" */
export function tiffAlpha(bytes) {
	const little = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0;
	const big = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a;
	if ((!little && !big) || bytes.length < 8) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const short = (o) => view.getUint16(o, little);
	const long = (o) => view.getUint32(o, little);
	const directory = long(4);
	if (directory + 2 > bytes.length) return false;
	for (let i = 0; i < short(directory); i++) {
		const entry = directory + 2 + i * 12;
		if (entry + 12 > bytes.length) return false;
		if (short(entry) !== 338) continue;
		const n = long(entry + 4);
		const start = n * 2 <= 4 ? entry + 8 : long(entry + 8);
		for (let k = 0; k < Math.min(n, 8) && start + k * 2 + 2 <= bytes.length; k++) {
			if ([1, 2].includes(short(start + k * 2))) return true;
		}
	}
	return false;
}
