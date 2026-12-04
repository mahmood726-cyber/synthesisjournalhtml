// A small picture for the front page, made from an article's first figure: the
// middle of it cut to 16:9 and shrunk to at most 460 pixels wide, as a PNG.
// Only plain PNGs are read (8 bits a channel, not interlaced), which is what the
// journal's figures are; anything else gives nothing, and the page then shows no
// picture rather than a poor one. Uses only what browsers and Node both have, so
// the same code runs in the screens and in the server.

export const THUMB = {width: 460, ratio: 9 / 16, widest: 6000, pixels: 24_000_000, smallest: 160};

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const big = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const ascii = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

const TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n += 1) {
		let c = n;
		for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
function crc(bytes) {
	let c = 0xffffffff;
	for (const x of bytes) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

async function through(stream, bytes) {
	const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
	return new Uint8Array(await out.arrayBuffer());
}

/** The header and the data of a plain PNG, or null */
function parse(bytes) {
	if (bytes.length < 33 || SIGNATURE.some((x, i) => bytes[i] !== x)) return null;
	let at = 8;
	let head = null;
	let palette = null;
	const parts = [];
	while (at + 12 <= bytes.length) {
		const length = big(bytes, at);
		const kind = ascii(bytes, at + 4);
		const body = bytes.subarray(at + 8, at + 8 + length);
		if (body.length !== length) return null;
		if (kind === 'IHDR') {
			head = {width: big(body, 0), height: big(body, 4), depth: body[8], color: body[9], interlace: body[12]};
		} else if (kind === 'PLTE') {
			palette = body;
		} else if (kind === 'IDAT') {
			parts.push(body);
		} else if (kind === 'IEND') {
			break;
		}
		at += 12 + length;
	}
	if (!head || !parts.length || head.depth !== 8 || head.interlace !== 0) return null;
	if (![0, 2, 3, 4, 6].includes(head.color) || (head.color === 3 && !palette)) return null;
	if (head.width < 1 || head.height < 1 || head.width > THUMB.widest || head.height > THUMB.widest
		|| head.width * head.height > THUMB.pixels) return null;
	const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let place = 0;
	for (const p of parts) {
		data.set(p, place);
		place += p.length;
	}
	return {...head, palette, data};
}

const CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4};

/** The rows of a PNG with their filters taken off */
function unfilter(raw, {width, height, color}) {
	const bpp = CHANNELS[color];
	const stride = width * bpp;
	if (raw.length < height * (stride + 1)) return null;
	const out = new Uint8Array(height * stride);
	for (let y = 0; y < height; y += 1) {
		const filter = raw[y * (stride + 1)];
		const src = y * (stride + 1) + 1;
		const row = y * stride;
		for (let x = 0; x < stride; x += 1) {
			const a = x >= bpp ? out[row + x - bpp] : 0;
			const b = y ? out[row - stride + x] : 0;
			const c = x >= bpp && y ? out[row - stride + x - bpp] : 0;
			let add;
			switch (filter) {
				case 0: add = 0; break;
				case 1: add = a; break;
				case 2: add = b; break;
				case 3: add = (a + b) >> 1; break;
				case 4: {
					const p = a + b - c;
					const pa = Math.abs(p - a);
					const pb = Math.abs(p - b);
					const pc = Math.abs(p - c);
					add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
					break;
				}
				default: return null;
			}
			out[row + x] = (raw[src + x] + add) & 255;
		}
	}
	return out;
}

/** Red, green and blue of a pixel, laid on white where it is see-through */
function rgbAt(pixels, {color, palette}, at) {
	switch (color) {
		case 0: return [pixels[at], pixels[at], pixels[at]];
		case 2: return [pixels[at], pixels[at + 1], pixels[at + 2]];
		case 3: {
			const i = pixels[at] * 3;
			return [palette[i], palette[i + 1], palette[i + 2]];
		}
		case 4: {
			const k = pixels[at + 1] / 255;
			return [pixels[at] * k + 255 * (1 - k), pixels[at] * k + 255 * (1 - k), pixels[at] * k + 255 * (1 - k)];
		}
		default: {
			const k = pixels[at + 3] / 255;
			return [0, 1, 2].map((i) => pixels[at + i] * k + 255 * (1 - k));
		}
	}
}

function chunk(kind, body) {
	const out = new Uint8Array(12 + body.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, body.length);
	for (let i = 0; i < 4; i += 1) out[4 + i] = kind.charCodeAt(i);
	out.set(body, 8);
	view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
	return out;
}

/**
 * The thumbnail of a PNG as PNG bytes with its size, or null where the picture is
 * not one it can read, or is too small to be worth showing
 * @param {Uint8Array} bytes
 * @returns {Promise<{bytes: Uint8Array, width: number, height: number}|null>}
 */
export async function thumbnailOf(bytes) {
	let found;
	try {
		found = parse(bytes);
		if (!found || found.width < THUMB.smallest) return null;
		const raw = await through(new DecompressionStream('deflate'), found.data);
		const pixels = unfilter(raw, found);
		if (!pixels) return null;
		const channels = CHANNELS[found.color];
		// The middle band of the picture, as tall as 16:9 allows
		const cutHeight = Math.min(found.height, Math.round(found.width * THUMB.ratio));
		const top = Math.floor((found.height - cutHeight) / 2);
		const width = Math.min(THUMB.width, found.width);
		const height = Math.max(1, Math.round(width * (cutHeight / found.width)));
		const scale = found.width / width;
		const rows = new Uint8Array(height * (width * 3 + 1));
		for (let y = 0; y < height; y += 1) {
			const y0 = top + Math.floor(y * scale);
			const y1 = Math.max(y0 + 1, Math.min(found.height, top + Math.floor((y + 1) * scale)));
			rows[y * (width * 3 + 1)] = 0;
			for (let x = 0; x < width; x += 1) {
				const x0 = Math.floor(x * scale);
				const x1 = Math.max(x0 + 1, Math.min(found.width, Math.floor((x + 1) * scale)));
				let r = 0;
				let g = 0;
				let b = 0;
				let n = 0;
				for (let yy = y0; yy < y1; yy += 1) {
					for (let xx = x0; xx < x1; xx += 1) {
						const [pr, pg, pb] = rgbAt(pixels, found, (yy * found.width + xx) * channels);
						r += pr;
						g += pg;
						b += pb;
						n += 1;
					}
				}
				const at = y * (width * 3 + 1) + 1 + x * 3;
				rows[at] = Math.round(r / n);
				rows[at + 1] = Math.round(g / n);
				rows[at + 2] = Math.round(b / n);
			}
		}
		const header = new Uint8Array(13);
		const view = new DataView(header.buffer);
		view.setUint32(0, width);
		view.setUint32(4, height);
		header[8] = 8;
		header[9] = 2;
		const packed = await through(new CompressionStream('deflate'), rows);
		const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', header), chunk('IDAT', packed), chunk('IEND', new Uint8Array(0))];
		const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
		let place = 0;
		for (const p of parts) {
			out.set(p, place);
			place += p.length;
		}
		return {bytes: out, width, height};
	} catch {
		return null;
	}
}

/** The name of the picture of an article's first figure, if it has a PNG one */
export function firstFigureName(article) {
	const places = article.figure_places ?? {};
	const blocks = (article.full_text?.sections ?? []).flatMap((s) => s.blocks ?? []);
	for (const b of blocks) {
		if (b.type === 'figure' && b.file && places[b.file] !== undefined && /\.png$/i.test(b.file)) return b.file;
	}
	return null;
}

/**
 * Thumbnails for the newest articles that have a PNG figure, as a Map of article
 * id to {bytes, width, height}. The front page shows at most FRONT_THUMBS of them,
 * so only the newest few are read.
 * @param {object[]} articles
 * @param {(article: object, name: string) => Promise<Uint8Array|null>} fetchBytes
 * @param {{count?: number, cache?: Map}} [options] cache: kept between builds by the server
 */
export async function thumbnailsFor(articles, fetchBytes, {count = 8, cache = new Map()} = {}) {
	const made = new Map();
	const newest = [...articles].sort((a, b) => new Date(b.published_at) - new Date(a.published_at)).slice(0, count);
	for (const article of newest) {
		const name = firstFigureName(article);
		if (!name) continue;
		try {
			// A figure's place never holds another picture, so what was made from it is kept
			const key = String(article.figure_places[name]);
			if (!cache.has(key)) {
				const bytes = await fetchBytes(article, name);
				cache.set(key, bytes ? await thumbnailOf(bytes) : null);
			}
			const thumb = cache.get(key);
			if (thumb) made.set(article.submission_id, thumb);
		} catch {
			// The page then shows no picture for it
		}
	}
	return made;
}

/** How many articles on the front page may show a picture */
export const FRONT_THUMBS = 4;
