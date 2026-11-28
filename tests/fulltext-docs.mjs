// Word files made for the tests, from invented words. Nothing here is a real study.
import {deflateRawSync, deflateSync} from 'node:zlib';

const CRC = Array.from({length: 256}, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (bytes) => {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};

/**
 * A ZIP file, compressed as Word compresses it.
 * @param {Array<[string, string|Uint8Array, object?]>} parts  name, contents, and
 *   what to say falsely about them: size, flags, method
 */
export function zipOf(parts) {
	const files = [];
	const directory = [];
	let offset = 0;
	for (const [name, content, false_ = {}] of parts) {
		const data = Buffer.from(content);
		const method = false_.method ?? 8;
		const packed = method === 8 ? deflateRawSync(data) : data;
		const path = Buffer.from(name);
		const head = Buffer.alloc(30);
		head.writeUInt32LE(0x04034b50, 0);
		head.writeUInt16LE(20, 4);
		head.writeUInt16LE(false_.flags ?? 0, 6);
		head.writeUInt16LE(method, 8);
		head.writeUInt32LE(crc32(data), 14);
		head.writeUInt32LE(packed.length, 18);
		head.writeUInt32LE(false_.size ?? data.length, 22);
		head.writeUInt16LE(path.length, 26);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(20, 4);
		entry.writeUInt16LE(20, 6);
		head.copy(entry, 8, 6, 30);
		entry.writeUInt32LE(offset, 42);
		files.push(head, path, packed);
		directory.push(entry, path);
		offset += 30 + path.length + packed.length;
	}
	const size = directory.reduce((n, p) => n + p.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(parts.length, 8);
	end.writeUInt16LE(parts.length, 10);
	end.writeUInt32LE(size, 12);
	end.writeUInt32LE(offset, 16);
	return new Uint8Array(Buffer.concat([...files, ...directory, end]));
}

/** A real PNG of one colour, so that browsers can show it */
export function png(width = 8, height = 6, [r, g, b] = [11, 89, 99]) {
	const row = Buffer.alloc(1 + width * 3);
	for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
	const chunk = (type, data) => {
		const head = Buffer.alloc(8);
		head.writeUInt32BE(data.length, 0);
		head.write(type, 4);
		const check = Buffer.alloc(4);
		check.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
		return Buffer.concat([head, data, check]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8);
	return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
		chunk('IEND', Buffer.alloc(0))]));
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
	+ 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
	+ 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
	+ 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
	+ 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" '
	+ 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
	+ 'xmlns:v="urn:schemas-microsoft-com:vml" '
	+ 'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const xml = (root, inside) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${root} ${NS}>${inside}</${root}>`;

const esc = (text) => text.replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);

/** A run of text; format is the inside of w:rPr */
export const r = (text, format = '') => `<w:r>${format ? `<w:rPr>${format}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
/** A paragraph of runs (or plain text), with a style or a list */
export function p(content = '', {style, list, level = 0} = {}) {
	const properties = `${style ? `<w:pStyle w:val="${style}"/>` : ''}${list
		? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>` : ''}`;
	return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}${content.startsWith('<') || !content ? content : r(content)}</w:p>`;
}
export const h = (level, text) => p(text, {style: `Heading${level}`});
export const tc = (content, {span, merge} = {}) => `<w:tc><w:tcPr>${span ? `<w:gridSpan w:val="${span}"/>` : ''}${
	merge ? `<w:vMerge${merge === 'start' ? ' w:val="restart"' : ''}/>` : ''}</w:tcPr>${content.startsWith('<') ? content : p(content)}</w:tc>`;
export const tr = (cells, {header} = {}) => `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.join('')}</w:tr>`;
export const tbl = (rows) => `<w:tbl><w:tblPr/><w:tblGrid/>${rows.join('')}</w:tbl>`;
export const drawing = (id, alt) => `<w:r><w:drawing><wp:inline><wp:extent cx="1" cy="1"/><wp:docPr id="1" name="Picture"${
	alt ? ` descr="${esc(alt)}"` : ''}/><a:graphic><a:graphicData uri="picture"><a:blip r:embed="${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
/** A complex field: instruction, then what Word last showed for it */
export const field = (instruction, result) => '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
	+ `<w:r><w:instrText xml:space="preserve">${esc(instruction)}</w:instrText></w:r>`
	+ '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + result + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';

const STYLES = [['Normal', 'Normal'], ['Heading1', 'heading 1'], ['Heading2', 'heading 2'], ['Heading3', 'heading 3'],
	['Heading4', 'heading 4'], ['Caption', 'caption'], ['Title', 'Title'], ['TOC1', 'toc 1']];

/**
 * @param {object} d body (XML), links {id: address}, pictures {id: [name, bytes]},
 *   notes (XML of footnotes), header (text), extra (more parts), styles (more XML),
 *   related [[id, type, target]]
 */
export function docx({body, links = {}, pictures = {}, notes, header, extra = [], styles = '', related = []} = {}) {
	const relations = [['rIdStyles', 'styles', 'styles.xml'], ['rIdNumbers', 'numbering', 'numbering.xml'], ...related];
	for (const [id, address] of Object.entries(links)) relations.push([id, 'hyperlink', address, true]);
	for (const [id, [name]] of Object.entries(pictures)) relations.push([id, 'image', `media/${name}`]);
	if (notes) relations.push(['rIdNotes', 'footnotes', 'footnotes.xml']);
	if (header) relations.push(['rIdHeader', 'header', 'header1.xml']);
	const level = (n, format) => `<w:abstractNum w:abstractNumId="${n}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="${format}"/></w:lvl></w:abstractNum>`;
	return zipOf([
		['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
		['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`],
		['word/document.xml', xml('w:document', `<w:body>${body}<w:sectPr/></w:body>`)],
		['word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
			relations.map(([id, type, target, outside]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`],
		['word/styles.xml', xml('w:styles', STYLES.map(([id, name]) => `<w:style w:type="paragraph" w:styleId="${id}"${
			id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/></w:style>`).join('') + styles)],
		// List 1 is bulleted, lists 2 and 3 are numbered
		['word/numbering.xml', xml('w:numbering', `${level(0, 'bullet')}${level(1, 'decimal')}${level(2, 'decimal')}`
			+ [1, 2, 3].map((n) => `<w:num w:numId="${n}"><w:abstractNumId w:val="${n - 1}"/></w:num>`).join(''))],
		...Object.values(pictures).map(([name, bytes]) => [`word/media/${name}`, bytes]),
		...(notes ? [['word/footnotes.xml', xml('w:footnotes', notes)]] : []),
		...(header ? [['word/header1.xml', xml('w:hdr', p(header))]] : []),
		...extra,
	]);
}

const cite = (text) => field('ADDIN ZOTERO_ITEM CSL_CITATION {"made":"up"}', r(text));

/** A whole invented article, with most things a Word file holds */
export function sampleArticle() {
	const link = (text) => `<w:hyperlink r:id="rIdLink">${r(text)}</w:hyperlink>`;
	return docx({
		links: {rIdLink: 'https://example.org/protocol', rIdDoi: 'https://doi.org/10.5555/made.up.3'},
		pictures: {rIdPicture: ['image1.png', png(1200, 700)]},
		body: [
			p('An invented trial of walking after lunch', {style: 'Title'}),
			h(1, 'Introduction'),
			p(r('Walking after meals is said to lower blood sugar ') + cite('[1]') + r('. Earlier invented work disagreed [2,3] and one study found nothing [1-3].')),
			h(1, 'Methods'),
			h(2, 'People'),
			p(r('We enrolled ') + r('120', '<w:b/>') + r(' invented adults, following the ') + link('registered protocol') + r('. Glucose was measured in mmol/L over m') + r('2', '<w:vertAlign w:val="superscript"/>') + r(' of H') + r('2', '<w:vertAlign w:val="subscript"/>') + r('O, as ') + r('before', '<w:i/>') + r('.')),
			p('Adults aged 18 or over', {list: 1}),
			p('No walking programme already', {list: 1}),
			p('Measure sugar', {list: 2}),
			p('Walk for ten minutes', {list: 2}),
			h(1, 'Results'),
			p(r('The baseline is in ') + `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF _Ref1 \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('Table 1')}<w:r><w:fldChar w:fldCharType="end"/></w:r>` + r('. The mean difference was 0.4 (95% CI [1, 2]).')),
			`<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:bookmarkStart w:id="0" w:name="_Ref1"/>${r('Table ')}<w:fldSimple w:instr=" SEQ Table ">${r('1')}</w:fldSimple><w:bookmarkEnd w:id="0"/>${r('. Invented people at the start')}</w:p>`,
			tbl([
				tr([tc('Group', {merge: 'start'}), tc('Glucose, mmol/L', {span: 2})], {header: true}),
				tr([tc('', {merge: 'on'}), tc('Before'), tc('After')], {header: true}),
				tr([tc('Walked'), tc('6.1'), tc('5.2')]),
				tr([tc('Sat'), tc('6.0'), tc('5.9')]),
			]),
			p('Abbreviations: none that matter.'),
			p(drawing('rIdPicture', 'A made-up bar chart of sugar after lunch')),
			p('Figure 1. Invented sugar levels after lunch.', {style: 'Caption'}),
			h(1, 'Acknowledgements'),
			p('We thank nobody, because nobody is real.'),
			h(1, 'References'),
			p('1. Author A. An invented first study. J Imagined Med. 2020;1:1-2. doi:10.5555/made.up.1'),
			p('2. Author B. A second invented study. 2021. PMID: 12345'),
			p(r('3. Author C. A third one. ') + `<w:hyperlink r:id="rIdDoi">${r('Link')}</w:hyperlink>`),
		].join(''),
	});
}
