// The fonts the sites carry: real files, under a licence that lets them be shared,
// the same in the module a browser builds a site from as on disk, named by the
// style sheets and sent with every published site.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {fontFiles, FONT_NAMES} from '../app/fonts-data.js';
import {STYLE} from '../app/site-style.js';
import {buildSite} from '../app/site.js';
import {sample} from './looks-sample.mjs';

const folder = fileURLToPath(new URL('../app/fonts/', import.meta.url));

test('the module a browser builds from holds exactly the files on disk', async () => {
	const files = fontFiles();
	assert.deepEqual([...files.keys()].sort(), [...FONT_NAMES].sort());
	for (const [name, bytes] of files) {
		const onDisk = await readFile(path.join(folder, name));
		assert.equal(Buffer.compare(Buffer.from(bytes), onDisk), 0, name);
		// A WOFF file begins "wOFF" ("wOF2" for WOFF2), and these are variable fonts of a sensible size
		assert.equal(Buffer.from(bytes.slice(0, 4)).toString('latin1'), name.endsWith('.woff2') ? 'wOF2' : 'wOFF', name);
		assert.ok(bytes.length > 30_000 && bytes.length < 400_000, `${name} is ${bytes.length} bytes`);
	}
	const names = (await readdir(folder)).filter((n) => /\.woff2?$/.test(n)).sort();
	assert.deepEqual(names, [...FONT_NAMES].sort(), 'a font file on disk that the module does not carry, or the other way round');
});

test('each font comes with the licence that allows sharing it', async () => {
	for (const [file, words] of [['LICENSE-SourceSerif4.md', /SIL Open Font License, Version 1\.1/], ['LICENSE-Inter.txt', /SIL OPEN FONT LICENSE Version 1\.1/i], ['LICENSE-NotoNaskhArabic.txt', /SIL Open Font License, Version 1\.1/]]) {
		const text = await readFile(path.join(folder, file), 'utf8');
		assert.match(text, words, file);
		assert.match(text, /Permission is hereby granted|PERMISSION & CONDITIONS|Permission is hereby granted, free of charge/i, file);
	}
});

test('the style sheet names each file once, and a published site carries them all', () => {
	for (const name of FONT_NAMES) assert.equal(STYLE.split(`url(fonts/${name})`).length - 1, 1, name);
	const files = buildSite(sample(), 'https://j.example.org/');
	for (const name of FONT_NAMES) assert.ok(files.get(`fonts/${name}`) instanceof Uint8Array, name);
	// No preload: a site opened from a folder on a computer must stay free of errors
	assert.doesNotMatch(files.get('index.html'), /rel="preload"/);
	assert.match(files.get('style.css'), /--serif:"Source Serif 4",/);
	assert.match(files.get('style.css'), /--sans:Inter,/);
});
