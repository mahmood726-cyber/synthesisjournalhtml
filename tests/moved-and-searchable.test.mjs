// Google Scholar's rules for moved articles (a permanent redirect) and for PDFs (searchable text).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {buildSite} from '../app/site.js';
import {redirectOf} from '../server/public-site.mjs';
import {pdfText} from '../app/pdf-text.js';
import {sample, BASE} from './looks-sample.mjs';

const pdf = (...streams) => {
	let out = '%PDF-1.7\n';
	streams.forEach(({dict, body}, i) => { out += `${i + 1} 0 obj\n<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj\n`; });
	return new Uint8Array(Buffer.from(`${out}%%EOF`, 'latin1'));
};
const flate = (text) => ({dict: '/Filter /FlateDecode', body: deflateSync(Buffer.from(text)).toString('latin1')});

test('a page that only refreshes is read as a move, and an ordinary page is not', () => {
	const files = buildSite({...sample(), articles: sample().articles.map((a, i) => (i === 0 ? {...a, old_addresses: ['article/view/77']} : a))}, BASE);
	const old = files.get('article/view/77/index.html');
	assert.ok(old, 'the old address has a page');
	const to = redirectOf(Buffer.from(old));
	assert.match(to, /^https?:\/\/.+\/articles\//);
	assert.equal(redirectOf(Buffer.from(files.get('index.html'))), null);
	assert.equal(redirectOf(Buffer.from(files.get('robots.txt'))), null);
	assert.equal(redirectOf({place: 'x'}), null);
});

test('a PDF with text on its pages is searchable, one with only pictures is not', async () => {
	const words = flate('BT /F1 12 Tf (Results of the trial) Tj ET');
	assert.equal((await pdfText(pdf(words))).searchable, true);
	assert.equal((await pdfText(pdf({dict: '', body: 'BT [(Hel) -20 (lo)] TJ ET'}))).searchable, true);
	assert.equal((await pdfText(pdf({dict: '', body: 'BT <0048006500> Tj ET'}))).searchable, true);
	const scan = pdf({dict: '/Type /XObject /Subtype /Image /Filter /DCTDecode', body: 'xxxx'}, flate('q 600 0 0 800 0 0 cm /Im0 Do Q'));
	const found = await pdfText(scan);
	assert.equal(found.searchable, false);
	assert.match(found.why, /pictures/);
});

test('what cannot be read is neither passed nor refused', async () => {
	assert.equal((await pdfText(new Uint8Array(Buffer.from('not a pdf')))).searchable, null);
	assert.equal((await pdfText(pdf({dict: '', body: 'BT (x) Tj ET'}))).searchable, true);
	const locked = new Uint8Array(Buffer.from('%PDF-1.7\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj\n'));
	assert.equal((await pdfText(locked)).searchable, null);
	assert.equal((await pdfText(new Uint8Array(Buffer.from('%PDF-1.7\n%%EOF')))).searchable, null);
});

test('a PDF whose pages cannot be unpacked here is not refused, and a decompression bomb is not unpacked', async () => {
	const odd = pdf({dict: '/Filter [/ASCII85Decode /FlateDecode]', body: 'GapQh0E=F,0U'});
	assert.equal((await pdfText(odd)).searchable, null);
	assert.equal((await pdfText(pdf(flate('A'.repeat(30 * 1024 * 1024))))).searchable, null);
});

test('a crafted PDF cannot hold the program up: the work follows the size of the file', async () => {
	const time = async (bytes) => { const at = performance.now(); const found = await pdfText(bytes); return {found, ms: performance.now() - at}; };
	// Many unmatched brackets (the text check once rescanned the stream from each)
	const brackets = new Uint8Array(Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nstream\nBT ) Tj ${'['.repeat(120000)}\nendstream\n`, 'latin1'));
	assert.ok((await time(brackets)).ms < 1500, 'brackets');
	// Many streams that are skipped (the description was once searched for from the start each time)
	const images = new Uint8Array(Buffer.from(`%PDF-1.4\n<< /Subtype /Image >>\n${'stream\nx\nendstream\n'.repeat(30000)}`, 'latin1'));
	const skipped = await time(images);
	assert.ok(skipped.ms < 1500, 'streams');
	assert.equal(skipped.found.searchable, null, 'too many streams to read is not a verdict');
	const noObject = new Uint8Array(Buffer.from(`%PDF-1.4\n<< /Length1 1 >>\n${'stream\nx\nendstream\n'.repeat(30000)}`, 'latin1'));
	assert.ok((await time(noObject)).ms < 1500, 'streams without an object');
});

test('a page number or a stamp beside pictures does not make a scan searchable, but a page of words does', async () => {
	const image = {dict: '/Type /XObject /Subtype /Image /Filter /DCTDecode', body: 'xxxx'};
	const stamp = pdf(image, {dict: '', body: 'BT (1) Tj ET'});
	assert.equal((await pdfText(stamp)).searchable, false);
	const words = 'BT ' + Array.from({length: 40}, (_, i) => `(Result number ${i} was recorded) Tj`).join(' ') + ' ET';
	assert.equal((await pdfText(pdf(image, {dict: '', body: words}))).searchable, true);
	assert.equal((await pdfText(pdf({dict: '', body: 'BT (A short note) Tj ET'}))).searchable, true, 'a text-only file of a few words is still text');
});
