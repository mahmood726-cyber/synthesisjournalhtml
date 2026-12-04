// The front-page picture of an article's first figure: made from a plain PNG, shown only where it keeps
// the list even, hidden from screen readers, and never a reason for a page to fail
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {thumbnailOf, thumbnailsFor, firstFigureName, THUMB, FRONT_THUMBS} from '../app/thumbnail.js';
import {buildSite} from '../app/site.js';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const crcTable = Array.from({length: 256}, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc = (bytes) => {
	let c = 0xffffffff;
	for (const x of bytes) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (kind, body) => {
	const out = new Uint8Array(12 + body.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, body.length);
	for (let i = 0; i < 4; i += 1) out[4 + i] = kind.charCodeAt(i);
	out.set(body, 8);
	view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
	return out;
};
const zlib = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
/** A plain RGB picture of a vertical gradient, with the options a test needs to make it unreadable */
async function png({width = 640, height = 480, depth = 8, color = 2, interlace = 0} = {}) {
	const channels = {0: 1, 2: 3, 4: 2, 6: 4}[color] ?? 3;
	const rows = new Uint8Array(height * (width * channels + 1));
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width * channels; x += 1) rows[y * (width * channels + 1) + 1 + x] = (y * 255 / height) | 0;
	}
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header[8] = depth;
	header[9] = color;
	header[12] = interlace;
	const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', header), chunk('IDAT', await zlib(rows)), chunk('IEND', new Uint8Array(0))];
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

describe('making the picture', () => {
	test('a large PNG becomes a 16:9 PNG at most 460 wide, much smaller than the original', async () => {
		const source = await png({width: 1600, height: 1200});
		const made = await thumbnailOf(source);
		assert.equal(made.width, THUMB.width);
		assert.equal(made.height, Math.round(THUMB.width * 9 / 16));
		assert.deepEqual([...made.bytes.subarray(0, 8)], SIGNATURE);
		assert.ok(made.bytes.length < source.length);
		// What it makes can be read again by the same code
		const again = await thumbnailOf(made.bytes);
		assert.equal(again.width, made.width);
	});

	test('a picture already small is not stretched, and one too small is left out', async () => {
		const small = await thumbnailOf(await png({width: 300, height: 300}));
		assert.equal(small.width, 300);
		assert.equal(small.height, Math.round(300 * 9 / 16));
		assert.equal(await thumbnailOf(await png({width: 100, height: 100})), null);
	});

	test('gray, gray with see-through, and RGBA pictures are read', async () => {
		for (const color of [0, 4, 6]) assert.ok(await thumbnailOf(await png({color})), `colour type ${color}`);
	});

	test('what it cannot read gives nothing, never an error', async () => {
		assert.equal(await thumbnailOf(await png({depth: 16})), null);
		assert.equal(await thumbnailOf(await png({interlace: 1})), null);
		assert.equal(await thumbnailOf(new Uint8Array([1, 2, 3])), null);
		assert.equal(await thumbnailOf(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'.repeat(5))), null);
		const cut = await png();
		assert.equal(await thumbnailOf(cut.subarray(0, 60)), null);
		const huge = await png({width: 100, height: 100});
		new DataView(huge.buffer).setUint32(16, 20000);
		assert.equal(await thumbnailOf(huge), null);
	});
});

describe('choosing the pictures', () => {
	const article = (id, file, extra = {}) => ({submission_id: id, published_at: new Date(`2026-0${id.length}-01`),
		figure_places: file ? {[file]: `place/${id}`} : {}, full_text: {sections: [{blocks: [
			{type: 'paragraph'}, ...(file ? [{type: 'figure', id: 'f1', file}] : [])]}]}, ...extra});

	test('the first figure that is a PNG with a place is the one', () => {
		assert.equal(firstFigureName(article('a', 'g1.png')), 'g1.png');
		assert.equal(firstFigureName(article('a', 'g1.jpg')), null);
		assert.equal(firstFigureName(article('a', null)), null);
		assert.equal(firstFigureName({figure_places: {'g1.png': 'x'}}), null, 'no full text');
	});

	test('only the newest are read, and a picture that fails is left out without failing the rest', async () => {
		const good = await png();
		const articles = [article('a', 'g.png'), article('bb', 'g.png'), article('ccc', 'g.png')];
		const asked = [];
		const made = await thumbnailsFor(articles, async (a) => {
			asked.push(a.submission_id);
			if (a.submission_id === 'bb') throw new Error('gone');
			return good;
		}, {count: 3});
		assert.deepEqual([...made.keys()].sort(), ['a', 'ccc']);
		const limited = await thumbnailsFor(articles, async () => good, {count: 1});
		assert.equal(limited.size, 1);
	});

	test('what was made from a place is kept and not made again', async () => {
		const good = await png();
		const cache = new Map();
		let reads = 0;
		const read = async () => { reads += 1; return good; };
		await thumbnailsFor([article('a', 'g.png')], read, {cache});
		await thumbnailsFor([article('a', 'g.png')], read, {cache});
		assert.equal(reads, 1);
	});
});

describe('on the front page', () => {
	const journal = {id: 'j', slug: 'j', name: 'Journal', issn: '2049-3630', review_model: 'double_anonymous', about: {publisher: 'A Society'}};
	const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
	const articles = Array.from({length: 6}, (_, i) => ({submission_id: id(i + 1), journal_id: 'j', title: `Article number ${i + 1}`,
		abstract: 'Background: x.\nResults: y.', authors: ['Ada Author'], author_details: [], published_at: new Date(`2026-03-0${6 - i}`),
		volume: '1', issue: '1', elocation_id: `e000${i + 1}`, licence: 'CC BY 4.0', file_extension: 'pdf', file_path: 'p', keywords: []}));
	const files = new Map(articles.map((a) => [a.submission_id, new Uint8Array(1)]));
	const picture = {bytes: new Uint8Array([137, 80]), width: 460, height: 259};
	const build = (have, extra = {}) => buildSite({journal, articles, notices: [], files,
		thumbnails: new Map(have.map((n) => [id(n), picture])), ...extra}, 'https://example.org/');

	test('the newest few that have a figure show it, beside the text, and the file is written', () => {
		const pages = build([2, 3, 4, 5]);
		const html = String(pages.get('index.html'));
		assert.equal((html.match(/class="thumb"/g) ?? []).length, 4);
		assert.match(html, /<li class="has-thumb">/);
		assert.match(html, /<img src="articles\/[^"]+\/thumb\.png" alt="" width="460" height="259" loading="lazy" decoding="async">/);
		assert.equal([...pages.keys()].filter((k) => k.endsWith('/thumb.png')).length, 4);
	});

	test('the picture says nothing of its own and cannot be tabbed to', () => {
		const html = String(build([2, 3, 4, 5]).get('index.html'));
		for (const link of html.match(/<a class="thumb"[^>]*>/g)) {
			assert.match(link, /tabindex="-1"/);
			assert.match(link, /aria-hidden="true"/);
		}
	});

	test('it is shown only where most of the first four have one, so that the list stays even', () => {
		const html = String(build([2]).get('index.html'));
		assert.doesNotMatch(html, /class="thumb"/);
		assert.doesNotMatch(html, /has-thumb/);
		assert.equal([...build([2]).keys()].filter((k) => k.endsWith('/thumb.png')).length, 0, 'no unused file');
		assert.match(String(build([2, 3, 4]).get('index.html')), /class="thumb"/, 'three of four is enough');
		assert.doesNotMatch(String(build([2, 3]).get('index.html')), /class="thumb"/, 'two of four is not');
	});

	test('only the first four of the list are pictured, and only on the front page', () => {
		const pages = build([2, 3, 4, 5, 6]);
		assert.equal((String(pages.get('index.html')).match(/class="thumb"/g) ?? []).length, FRONT_THUMBS);
		assert.doesNotMatch(String(pages.get('all.html')), /class="thumb"/);
	});

	test('with none given the page is as it was, and the style hides pictures on a narrow screen', () => {
		const pages = build([]);
		assert.doesNotMatch(String(pages.get('index.html')), /thumb/);
		const css = String(pages.get('style.css'));
		assert.match(css, /\.thumb\{display:none\}/);
		assert.match(css, /@media \(min-width:40rem\)\{\.home \.list li\.has-thumb\{display:grid/);
	});
});
