// Whether a PDF holds text a search engine can read, or only pictures of pages.
// Google Scholar cannot index a scan, so the published file must not be one.
// Works in the browser and in Node: no dependencies, and it never runs the file.
// Every step takes time in proportion to the file, with fixed limits on the work done,
// so that a crafted file cannot hold a server up.

const latin1 = (bytes) => { let out = ''; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };

// A page's instructions are small; what unpacks to more than this is not one, and is not unpacked further
const MOST_UNPACKED = 8 * 1024 * 1024;
// All that is unpacked in one file, and how many streams are looked at, read or not
const MOST_IN_ALL = 32 * 1024 * 1024;
const MOST_STREAMS = 4000;
const MOST_READ = 600;
// How far back from "stream" its description is looked for
const DESCRIPTION = 1500;
// Letters a PDF of pictures may carry (a page number, a stamp) without being called text
const ENOUGH = 200;

async function inflate(bytes) {
	const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
	const parts = [];
	let size = 0;
	for (;;) {
		const {done, value} = await reader.read();
		if (done) break;
		size += value.length;
		if (size > MOST_UNPACKED) {
			await reader.cancel();
			throw new Error('too large');
		}
		parts.push(value);
	}
	const whole = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		whole.set(part, at);
		at += part.length;
	}
	return whole;
}

/**
 * How many letters a page's instructions show: the strings in front of each show-text operator
 * (Tj, TJ). Each stretch of the file is read once, so the work follows its length.
 */
function lettersShown(text) {
	if (!/\bBT\b/.test(text)) return 0;
	let letters = 0;
	let last = 0;
	let operators = 0;
	const operator = /\b(?:Tj|TJ)\b/g;
	for (let found = operator.exec(text); found && ++operators <= 50000; found = operator.exec(text)) {
		const before = text.slice(Math.max(last, found.index - 4000), found.index);
		last = found.index + 2;
		for (const shown of before.matchAll(/\(((?:[^()\\]|\\.)*)\)|<([0-9A-Fa-f\s]*)>/g)) {
			letters += shown[1] === undefined ? Math.floor(shown[2].replace(/\s/g, '').length / 2) : shown[1].length;
		}
	}
	return letters;
}

/**
 * @param {Uint8Array} bytes the PDF
 * @returns {Promise<{searchable: boolean | null, why: string}>} null when it cannot be told
 *   (protected, damaged, or too unusual to read here)
 */
export async function pdfText(bytes) {
	const raw = latin1(bytes);
	if (!raw.startsWith('%PDF-')) return {searchable: null, why: 'not a PDF'};
	if (/\/Encrypt\b/.test(raw)) return {searchable: null, why: 'protected'};
	let looked = 0;
	let streams = 0;
	let inflated = 0;
	let letters = 0;
	// Streams that could not be read: with any, a lack of text proves nothing
	let unreadable = 0;
	let pictures = 0;
	let from = 0;
	for (;;) {
		const start = raw.indexOf('stream', from);
		if (start < 0) break;
		const end = raw.indexOf('endstream', start + 6);
		if (end < 0) break;
		from = end + 9;
		if (++streams > MOST_STREAMS) { unreadable++; break; }
		// The description just before the word "stream": back to the last "obj", but no further than a fixed distance
		let head = raw.slice(Math.max(0, start - DESCRIPTION), start);
		const object = head.lastIndexOf('obj');
		if (object >= 0) head = head.slice(object);
		if (/\/Subtype\s*\/Image/.test(head)) { pictures++; continue; }
		if (/\/(?:Type\s*\/(?:XRef|ObjStm|Metadata|EmbeddedFile)|Length1|FontFile|Subtype\s*\/(?:Type1C|CIDFontType0C|OpenType|XML))/.test(head)) continue;
		if (++looked > MOST_READ) { unreadable++; break; }
		let body = bytes.subarray(start + (raw[start + 6] === '\r' ? 8 : 7), end);
		if (/\/FlateDecode/.test(head)) {
			// The line ending before "endstream" is not part of the data
			if (body[body.length - 1] === 0x0a) body = body.subarray(0, body[body.length - 2] === 0x0d ? -2 : -1);
			else if (body[body.length - 1] === 0x0d) body = body.subarray(0, -1);
			try {
				body = await inflate(body);
			} catch {
				unreadable++;
				continue;
			}
			inflated += body.length;
			if (inflated > MOST_IN_ALL) { unreadable++; break; }
		} else if (/\/Filter/.test(head)) {
			unreadable++;
			continue;
		}
		letters += lettersShown(latin1(body));
		if (letters >= ENOUGH) return {searchable: true, why: 'text found'};
	}
	// Without pictures any text will do; with them a page number or a stamp does not make a scan text
	if (letters >= ENOUGH) return {searchable: true, why: 'text found'};
	if (unreadable) return {searchable: null, why: 'some of the pages could not be read here'};
	if (letters > 0) return pictures ? {searchable: false, why: 'only a little text beside pictures of pages'} : {searchable: true, why: 'text found'};
	return pictures || looked ? {searchable: false, why: pictures ? 'only pictures of pages' : 'no text on any page'}
		: {searchable: null, why: 'nothing could be read'};
}
