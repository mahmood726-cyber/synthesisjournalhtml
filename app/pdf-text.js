// Whether a PDF holds text a search engine can read, or only pictures of pages.
// Google Scholar cannot index a scan, so the published file must not be one.
// Works in the browser and in Node: no dependencies, and it never runs the file.

const latin1 = (bytes) => { let out = ''; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };

// A page's instructions are small; what unpacks to more than this is not one, and is not unpacked further
const MOST_UNPACKED = 8 * 1024 * 1024;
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

// A string shown by the page: (…) Tj, <…> Tj, […] TJ, or the two quote operators
const SHOWN = /(?:\)|>|\])\s*(?:Tj|TJ|'|")/;
const HAS_LETTERS = /\((?:[^()\\]|\\.){1,}\)\s*(?:Tj|'|")|\[[^\]]*(?:\((?:[^()\\]|\\.)+\)|<[0-9A-Fa-f]{2,}>)[^\]]*\]\s*TJ|<[0-9A-Fa-f]{2,}>\s*Tj/;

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
		// The dictionary just before the word "stream"
		const head = raw.slice(Math.max(0, raw.lastIndexOf('obj', start) - 0), start);
		if (/\/Subtype\s*\/Image/.test(head)) { pictures++; continue; }
		if (/\/(?:Type\s*\/(?:XRef|ObjStm|Metadata|EmbeddedFile)|Length1|FontFile|Subtype\s*\/(?:Type1C|CIDFontType0C|OpenType|XML))/.test(head)) continue;
		if (++looked > 600) { unreadable++; break; }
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
		} else if (/\/Filter/.test(head)) {
			unreadable++;
			continue;
		}
		const text = latin1(body);
		if (/\bBT\b/.test(text) && SHOWN.test(text) && HAS_LETTERS.test(text)) return {searchable: true, why: 'text found'};
	}
	if (unreadable) return {searchable: null, why: 'some of the pages could not be read here'};
	return pictures || looked ? {searchable: false, why: pictures ? 'only pictures of pages' : 'no text on any page'}
		: {searchable: null, why: 'nothing could be read'};
}
