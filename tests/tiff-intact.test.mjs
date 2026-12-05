// A damaged figure must not go into a PubMed Central package unremarked.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeTiff, tiffIntact} from '../app/xml/tiff.js';
import {pmcCheck} from '../app/xml/check.js';

const real = encodeTiff({width: 40, height: 30, rgba: new Uint8Array(40 * 30 * 4).fill(200), dpi: 300});

test('a TIFF made here is whole, and one cut short or without data is not', () => {
	assert.deepEqual(tiffIntact(real), {ok: true, why: ''});
	assert.equal(tiffIntact(real.slice(0, 500)).ok, false);
	assert.match(tiffIntact(real.slice(0, 500)).why, /cut short|beyond the end|runs past/);
	assert.equal(tiffIntact(real.slice(0, 12)).ok, false);
	assert.equal(tiffIntact(new Uint8Array(20)).ok, false);
	assert.equal(tiffIntact(new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0xff, 0xff, 0xff, 0xff, 0, 0])).ok, false, 'a directory pointing far outside');
});

test('the package check says so for a damaged figure, and not for a whole one', () => {
	const xml = `<?xml version="1.0"?><!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Publishing DTD v1.3 20210610//EN" "JATS-journalpublishing1-3.dtd">
<article article-type="research-article"><front><article-meta><fig id="f1"><graphic xlink:href="a.tif"/></fig></article-meta></front></article>`;
	const messages = (bytes) => pmcCheck(xml, {figures: new Map([['a.tif', bytes]])}).map((p) => p.message);
	assert.ok(messages(real.slice(0, 500)).some((m) => /a\.tif is damaged/.test(m)));
	assert.ok(!messages(real).some((m) => /damaged/.test(m)));
});

test('a PDF cut short is named, and a whole one is not', () => {
	const xml = '<?xml version="1.0"?><article article-type="research-article"><front><article-meta/></front></article>';
	const whole = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\nstartxref\n0\n%%EOF\n');
	const says = (pdf) => pmcCheck(xml, {pdf}).some((p) => /no end marker/.test(p.message));
	assert.equal(says(whole), false);
	assert.equal(says(whole.slice(0, 30)), true);
	assert.equal(says(true), false);
});

test('a TIFF with a transparency channel is named, and the dots-per-inch advice states what PubMed Central lists', async () => {
	const {tiffAlpha} = await import('../app/xml/tiff.js');
	assert.equal(tiffAlpha(real), false);
	// The same file with an ExtraSamples entry (tag 338) of 2, "unassociated alpha", added to its directory
	const withAlpha = new Uint8Array(real);
	const view = new DataView(withAlpha.buffer);
	const directory = view.getUint32(4, true);
	const entries = view.getUint16(directory, true);
	// The unused end of the entry list is the next four bytes plus the 12 of a new entry, so reuse the last entry's slot
	const slot = directory + 2 + (entries - 1) * 12;
	view.setUint16(slot, 338, true);
	view.setUint16(slot + 2, 3, true);
	view.setUint32(slot + 4, 1, true);
	view.setUint16(slot + 8, 2, true);
	assert.equal(tiffAlpha(withAlpha), true);
	const xml = '<?xml version="1.0"?><article article-type="research-article"><front><article-meta><fig id="f1"><graphic xlink:href="a.tif"/></fig></article-meta></front></article>';
	const low = encodeTiff({width: 8, height: 8, rgba: new Uint8Array(256).fill(255), dpi: 72});
	assert.ok(pmcCheck(xml, {figures: new Map([['a.tif', low]])}).some((p) => p.level === 'should' && /72 dots per inch.*800 to 1200.*intended display size/.test(p.message)));
	assert.ok(pmcCheck(xml, {figures: new Map([['a.tif', withAlpha]])}).some((p) => p.level === 'should' && /alpha/.test(p.message)));
});
