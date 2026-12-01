// Which files are accepted. Used by the screens and by the hosted upload
// function, so this file must not depend on a browser.
export const TYPES = {
	pdf: 'application/pdf',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	odt: 'application/vnd.oasis.opendocument.text',
	rtf: 'application/rtf',
	txt: 'text/plain',
};

/** The pictures of an article's figures: only kinds that web pages show */
export const IMAGE_TYPES = {png: 'image/png', jpg: 'image/jpeg'};

/** What may be attached beside a manuscript, and published with it */
export const APPENDIX_TYPES = {
	pdf: TYPES.pdf, docx: TYPES.docx,
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	csv: 'text/csv', txt: TYPES.txt, ...IMAGE_TYPES,
};

/** The most the file store takes; the screens hold submissions to less */
export const MAX_STORED_BYTES = 20 * 1024 * 1024;

// The first bytes each type begins with
const STARTS = {pdf: '%PDF-', docx: 'PK', xlsx: 'PK', odt: 'PK', rtf: '{\\rtf',
	png: String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), jpg: String.fromCharCode(0xff, 0xd8, 0xff)};

export function looksLike(bytes, extension) {
	if (![TYPES, APPENDIX_TYPES].some((known) => Object.hasOwn(known, extension))) return false;
	const start = STARTS[extension];
	if (!start) return !bytes.subarray(0, 4000).includes(0);
	return [...start].every((c, i) => bytes[i] === c.charCodeAt(0));
}
