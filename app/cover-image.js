// What a journal's own cover picture must be. The kind and size are read from the
// bytes, never from a file name. Used by the screens, the self-contained server
// and the hosted upload function, so this file must not depend on a browser.
//
// Only the headers are read: the picture itself is not decoded here, and what it
// carries inside (such as a camera's notes on place and time) is left in it.

export const COVER_TYPES = {png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp'};

export const COVER_LIMITS = {bytes: 5 * 1024 * 1024, width: 400, height: 500, side: 6000,
	pixels: 24_000_000, flattest: 1, tallest: 1.8};

export const COVER_ADVICE = 'PNG, JPEG or WebP, up to 5 MB. Upright: at least 400 by 500 pixels, '
	+ 'at most 6000 on a side and 24 million in all, and no more than 1.8 times as tall as wide.';

const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const big = (bytes, at, length) => {
	let n = 0;
	for (let i = 0; i < length; i += 1) n = n * 256 + bytes[at + i];
	return n;
};
const little = (bytes, at, length) => {
	let n = 0;
	for (let i = length - 1; i >= 0; i -= 1) n = n * 256 + bytes[at + i];
	return n;
};

function png(bytes) {
	if (bytes.length < 33 || big(bytes, 8, 4) !== 13 || ascii(bytes, 12, 4) !== 'IHDR') return null;
	const found = {extension: 'png', width: big(bytes, 16, 4), height: big(bytes, 20, 4), animated: false};
	for (let at = 33; at + 12 <= bytes.length;) {
		const length = big(bytes, at, 4);
		const kind = ascii(bytes, at + 4, 4);
		if (at + 12 + length > bytes.length || kind === 'IHDR') return null;
		if (kind === 'acTL') found.animated = true;
		// Picture data is present and whole
		if (kind === 'IDAT') return found;
		at += 12 + length;
	}
	return null;
}

function jpeg(bytes) {
	for (let at = 2; at + 4 <= bytes.length;) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1];
		// Filling between segments, and markers that stand alone
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			at += 2;
			continue;
		}
		// The end, or the picture data, before any frame header
		if (marker === 0xd9 || marker === 0xda) return null;
		const length = big(bytes, at + 2, 2);
		if (length < 2 || at + 2 + length > bytes.length) return null;
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
			if (length < 8) return null;
			return {extension: 'jpg', width: big(bytes, at + 7, 2), height: big(bytes, at + 5, 2), animated: false};
		}
		at += 2 + length;
	}
	return null;
}

/** The size a WebP picture chunk gives, or null */
function frame(bytes, kind, at, length) {
	if (kind === 'VP8 ' && length >= 10 && bytes[at + 3] === 0x9d && bytes[at + 4] === 0x01 && bytes[at + 5] === 0x2a) {
		return {width: little(bytes, at + 6, 2) & 0x3fff, height: little(bytes, at + 8, 2) & 0x3fff};
	}
	if (kind === 'VP8L' && length >= 5 && bytes[at] === 0x2f) {
		const both = little(bytes, at + 1, 4);
		return {width: (both & 0x3fff) + 1, height: ((both >>> 14) & 0x3fff) + 1};
	}
	return null;
}

function webp(bytes) {
	const end = little(bytes, 4, 4) + 8;
	if (end > bytes.length) return null;
	let canvas = null;
	for (let at = 12; at + 8 <= end;) {
		const kind = ascii(bytes, at, 4);
		const length = little(bytes, at + 4, 4);
		if (at + 8 + length > end) return null;
		if (kind === 'VP8X') {
			if (at !== 12 || length < 10) return null;
			canvas = {width: little(bytes, at + 12, 3) + 1, height: little(bytes, at + 15, 3) + 1};
			if (bytes[at + 8] & 0x02) return {extension: 'webp', ...canvas, animated: true};
		} else if (kind === 'ANIM' || kind === 'ANMF') {
			return canvas && {extension: 'webp', ...canvas, animated: true};
		} else if (kind === 'VP8 ' || kind === 'VP8L') {
			const found = frame(bytes, kind, at + 8, length);
			// A stated size that differs from the picture's own is not believed
			if (!found || (canvas && (canvas.width !== found.width || canvas.height !== found.height))) return null;
			return {extension: 'webp', ...found, animated: false};
		}
		// Each chunk starts on an even byte
		at += 8 + length + (length % 2);
	}
	return null;
}

/**
 * @param {Uint8Array} bytes
 * @returns {{extension: string, width: number, height: number, animated: boolean}|null}
 *   what the bytes say they are, or null if they are none of the three kinds
 */
export function readPicture(bytes) {
	if (!bytes || bytes.length < 16) return null;
	if (big(bytes, 0, 4) === 0x89504e47 && big(bytes, 4, 4) === 0x0d0a1a0a) return png(bytes);
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpeg(bytes);
	if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return webp(bytes);
	return null;
}

/** Why these bytes cannot be a cover, in words for the person, or null */
export function coverProblem(bytes) {
	const limit = COVER_LIMITS;
	if (!bytes?.length) return 'the file is empty';
	if (bytes.length > limit.bytes) return 'a cover picture may be at most 5 MB';
	const found = readPicture(bytes);
	if (!found) return 'this file is not a whole PNG, JPEG or WebP picture';
	if (found.animated) return 'a cover must be a still picture';
	const {width, height} = found;
	const size = `the picture is ${width} by ${height} pixels`;
	if (width < limit.width || height < limit.height) {
		return `${size}; a cover needs at least ${limit.width} by ${limit.height}`;
	}
	if (width > limit.side || height > limit.side || width * height > limit.pixels) {
		return `${size}; a cover may be at most ${limit.side} on a side and ${limit.pixels / 1e6} million in all`;
	}
	if (height < width * limit.flattest || height > width * limit.tallest) {
		return `${size}; a cover is upright, from as tall as wide to ${limit.tallest} times as tall`;
	}
	return null;
}

/** The kind a cover's place expects ("cover.png" gives "png"), or null for other places */
export const coverSlot = (slot) => (/^cover\.(png|jpg|webp)$/.exec(slot ?? '')?.[1] ?? null);

/** Why these bytes cannot fill a cover's place that expects this kind, or null */
export function coverRefusal(bytes, extension) {
	return coverProblem(bytes) ?? (readPicture(bytes).extension === extension ? null
		: `this file does not look like a real ${extension.toUpperCase()} file`);
}
