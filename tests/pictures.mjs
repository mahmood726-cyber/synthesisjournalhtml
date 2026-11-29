// Invented cover pictures for tests, built byte by byte. The PNG ones are real
// pictures; the JPEG and WebP ones have sound headers and no picture to speak of.
import {deflateSync, crc32} from 'node:zlib';

const bytes = (...parts) => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));
const be = (value, length) => {
	const out = Buffer.alloc(length);
	out.writeUIntBE(value, 0, length);
	return out;
};
const le = (value, length) => {
	const out = Buffer.alloc(length);
	out.writeUIntLE(value, 0, length);
	return out;
};

const chunk = (kind, data) => {
	const named = Buffer.concat([Buffer.from(kind), Buffer.from(data)]);
	return Buffer.concat([be(data.length, 4), named, be(crc32(named), 4)]);
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const header = (width, height) => chunk('IHDR', Buffer.concat([be(width, 4), be(height, 4), Buffer.from([8, 2, 0, 0, 0])]));

/** A PNG of one colour, or painted by `paint(x, y)` giving [red, green, blue] */
export function png(width = 600, height = 800, {paint = () => [30, 90, 110], extra = [], rows = true} = {}) {
	const line = width * 3 + 1;
	// A size far beyond the limits is only ever claimed, never painted
	const painted = rows && width * height <= 4_000_000;
	const raw = Buffer.alloc(painted ? line * height : 1);
	for (let y = 0; painted && y < height; y += 1) {
		for (let x = 0; x < width; x += 1) raw.set(paint(x, y), y * line + 1 + x * 3);
	}
	return bytes(SIGNATURE, header(width, height), ...extra.map(([kind, data]) => chunk(kind, data)),
		chunk('IDAT', deflateSync(raw)), chunk('IEND', []));
}

/** A JPEG header: start, a segment of notes of a chosen size, the frame, the end */
export function jpeg(width = 600, height = 800, {notes = 6000, marker = 0xc0} = {}) {
	const segment = (kind, data) => Buffer.concat([Buffer.from([0xff, kind]), be(data.length + 2, 2), Buffer.from(data)]);
	return bytes([0xff, 0xd8], segment(0xe1, Buffer.alloc(notes, 1)),
		segment(marker, Buffer.concat([Buffer.from([8]), be(height, 2), be(width, 2), Buffer.from([1, 1, 0x11, 0])])),
		segment(0xda, [0, 0]), [0xff, 0xd9]);
}

const riff = (...chunks) => {
	const body = Buffer.concat([Buffer.from('WEBP'), ...chunks.map(([kind, data]) => Buffer.concat(
		[Buffer.from(kind), le(data.length, 4), Buffer.from(data), Buffer.alloc(data.length % 2)]))]);
	return bytes('RIFF', le(body.length, 4), body);
};
const lossless = (width, height) => Buffer.concat([Buffer.from([0x2f]),
	le(((width - 1) | ((height - 1) << 14)) >>> 0, 4), Buffer.from([0, 0, 0])]);
const lossy = (width, height) => Buffer.concat([Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a]), le(width, 2), le(height, 2)]);
const canvas = (width, height, flags = 0) => Buffer.concat([Buffer.from([flags, 0, 0, 0]), le(width - 1, 3), le(height - 1, 3)]);

export const webp = {
	lossless: (w = 600, h = 800) => riff(['VP8L', lossless(w, h)]),
	lossy: (w = 600, h = 800) => riff(['VP8 ', lossy(w, h)]),
	extended: (w = 600, h = 800, inner = [w, h], flags = 0) => riff(['VP8X', canvas(w, h, flags)], ['VP8 ', lossy(...inner)]),
};

export const text = (words) => new TextEncoder().encode(words);
export const SVG = text('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><script>alert(1)</script></svg>');
