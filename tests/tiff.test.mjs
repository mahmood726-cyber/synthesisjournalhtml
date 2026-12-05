// TIFF files for PubMed Central: made here, read by an independent reader, and
// judged by the package check. The browser part (drawing a PNG or an SVG at a
// stated size) runs in a real browser. Everything here is invented.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {encodeTiff, tiffFacts} from '../app/xml/tiff.js';
import {pmcCheck, tiffResolution} from '../app/xml/check.js';
import {jatsArticle} from '../app/xml/jats.js';
import {png} from './fulltext-docs.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const picture = (width, height, [r, g, b, a] = [200, 100, 50, 255]) => {
	const rgba = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < rgba.length; i += 4) rgba.set([r, g, b, a], i);
	return rgba;
};

describe('the TIFF encoder', () => {
	test('writes a file that says what it holds', () => {
		const bytes = encodeTiff({width: 5, height: 3, rgba: picture(5, 3), dpi: 600});
		assert.deepEqual([...bytes.slice(0, 4)], [0x49, 0x49, 42, 0]);
		assert.deepEqual(tiffFacts(bytes), {width: 5, height: 3, dpi: 600, compression: 1, photometric: 2});
		assert.equal(tiffResolution(bytes), 600);
		// 5 x 3 pixels of 3 bytes begin at byte 8
		assert.deepEqual([...bytes.slice(8, 11)], [200, 100, 50]);
	});

	test('lays transparency on white and refuses nonsense', () => {
		const bytes = encodeTiff({width: 1, height: 1, rgba: new Uint8ClampedArray([0, 0, 0, 0]), dpi: 300});
		assert.deepEqual([...bytes.slice(8, 11)], [255, 255, 255]);
		const half = encodeTiff({width: 1, height: 1, rgba: new Uint8ClampedArray([0, 0, 0, 128]), dpi: 300});
		assert.ok(half[8] > 120 && half[8] < 135);
		for (const bad of [{width: 0, height: 1, rgba: [], dpi: 300}, {width: 1.5, height: 1, rgba: picture(1, 1), dpi: 300},
			{width: 1, height: 1, rgba: new Uint8Array(3), dpi: 300}, {width: 1, height: 1, rgba: picture(1, 1), dpi: 0},
			{width: 1, height: 1, rgba: picture(1, 1), dpi: Number.NaN}, {width: 30000, height: 1, rgba: picture(1, 1), dpi: 300}]) {
			assert.throws(() => encodeTiff(bad), /./);
		}
		assert.equal(tiffFacts(new Uint8Array([1, 2, 3])), null);
		assert.equal(tiffFacts(new Uint8Array(20)), null);
	});

	test('an independent reader opens it and finds the same pixels and resolution', async () => {
		const probe = spawnSync('python', ['-I', '-c', 'import PIL'], {encoding: 'utf8'});
		if (probe.status !== 0) return;
		const folder = await mkdtemp(path.join(tmpdir(), 'pj-tiff-'));
		try {
			const file = path.join(folder, 'one.tif');
			await writeFile(file, encodeTiff({width: 7, height: 4, rgba: picture(7, 4, [10, 20, 30, 255]), dpi: 450}));
			const script = ['from PIL import Image', 'import sys', 'i = Image.open(sys.argv[1])', 'i.load()',
				'print(i.format, i.mode, i.size[0], i.size[1], round(i.info["dpi"][0]), i.info.get("compression"), i.getpixel((3, 2)))'].join('\n');
			const out = spawnSync('python', ['-I', '-c', script, file], {encoding: 'utf8'});
			assert.equal(out.status, 0, out.stderr);
			assert.equal(out.stdout.trim(), 'TIFF RGB 7 4 450 raw (10, 20, 30)');
		} finally {
			await rm(folder, {recursive: true, force: true});
		}
	});
});

describe('the package check of a TIFF', () => {
	const journal = {slug: 'sample', name: 'Invented Journal', issn: '1234-5679', language: 'en', copyright_holder: 'Invented Society',
		about: {publisher: 'Invented Society'}};
	const fullText = {version: 1, acknowledgements: null, references: [], sections: [{id: 's1', title: 'Results', level: 1, blocks: [
		{type: 'paragraph', content: [{text: 'See '}, {ref: 'g001'}, {text: '.'}]},
		{type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'A square'}], alt: 'A square', file: 'g001.png', width: 8, height: 6}]}]};
	const article = {submission_id: '00000000-0000-4000-8000-000000000777', title: 'An invented study', abstract: 'Background: Invented.',
		authors: ['Ada Author'], author_details: [{name: 'Ada Author', given_names: 'Ada', family_name: 'Author'}], section: 'Original research',
		keywords: ['invented'], volume: '1', issue: '1', first_page: '1', last_page: '4', licence: 'CC BY 4.0', received_on: new Date('2025-10-01'),
		accepted_on: new Date('2025-12-01'), competing_interests: 'None.', funding: 'None.', copyright_holder: 'Invented Society',
		published_at: new Date('2026-01-02'), full_text: fullText};
	const {xml} = jatsArticle({journal, article, graphics: new Map([['g001', 'tif']])});
	const name = /xlink:href="([^"]+\.tif)"/.exec(xml)[1];
	// Only what is said about the picture; other advice about the article is not the matter here
	const judge = (bytes) => pmcCheck(xml, {pdf: true, figures: new Map([[name, bytes]])})
		.filter((p) => p.message.includes(name)).map((p) => `${p.level}: ${p.message}`);

	test('a good one passes, a low resolution is advised against, a compressed one is refused', () => {
		const good = encodeTiff({width: 4, height: 4, rgba: picture(4, 4), dpi: 600});
		assert.deepEqual(judge(good), []);
		assert.match(judge(encodeTiff({width: 4, height: 4, rgba: picture(4, 4), dpi: 96})).join('\n'), /should: .*96 dots per inch/);
		// The compression tag, set to LZW
		const packed = good.slice();
		const view = new DataView(packed.buffer);
		const directory = view.getUint32(4, true);
		for (let i = 0; i < view.getUint16(directory, true); i++) {
			const entry = directory + 2 + i * 12;
			if (view.getUint16(entry, true) === 259) view.setUint16(entry + 8, 5, true);
		}
		assert.match(judge(packed).join('\n'), /must: .*is compressed/);
	});
});

describe('drawing a picture at a stated size, in a browser', () => {
	let server;
	let browser;
	let address;
	before(async () => {
		server = createServer(async (request, response) => {
			try {
				if (request.url === '/') {
					response.setHeader('content-type', 'text/html');
					response.end('<!doctype html><meta charset="utf-8"><title>t</title><body></body>');
					return;
				}
				const file = path.join(root, decodeURIComponent(request.url.split('?')[0]));
				if (!file.startsWith(root)) throw new Error('outside');
				response.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
				response.end(await readFile(file));
			} catch {
				response.statusCode = 404;
				response.end();
			}
		});
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		address = `http://127.0.0.1:${server.address().port}/`;
		browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	});
	after(async () => {
		await browser?.close();
		await new Promise((resolve) => server.close(resolve));
	});

	const run = async (bytes, name, options) => {
		const page = await browser.newPage();
		try {
			await page.goto(address);
			return await page.evaluate(async ([list, file, extra, where]) => {
				const {toTiff} = await import(where);
				const made = await toTiff(new Uint8Array(list), file, extra);
				return {width: made.width, height: made.height, dpi: made.dpi, bytes: [...made.tiff.slice(0, 4)], size: made.tiff.length};
			}, [[...bytes], name, options, `${address}app/xml/raster.js`]);
		} finally {
			await page.close();
		}
	};

	test('a PNG keeps its pixels and states the dots per inch of its printed width', async () => {
		const made = await run(png(650, 300), 'g001.png');
		assert.equal(made.width, 650);
		assert.equal(made.height, 300);
		assert.equal(made.dpi, 100);
		assert.deepEqual(made.bytes, [0x49, 0x49, 42, 0]);
		assert.equal(made.size, 8 + 650 * 300 * 3 + 0 + 2 + 12 * 12 + 4 + 22);
	});

	test('an SVG is drawn as sharp as the dots per inch ask', async () => {
		const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><rect width="100" height="50" fill="#0b5963"/></svg>');
		const made = await run(svg, 'plot.svg', {dpi: 300});
		assert.equal(made.dpi, 300);
		assert.equal(made.width, 1950);
		assert.equal(made.height, 975);
	});

	test('something that is not a picture is refused', async () => {
		await assert.rejects(run(new Uint8Array([1, 2, 3]), 'g001.png'), /could not read|not a PNG/);
		await assert.rejects(run(new Uint8Array([1]), 'g001.bmp'), /not a PNG, JPEG or SVG/);
	});
});
