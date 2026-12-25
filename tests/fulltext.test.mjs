// Full text: its shape, reading it from Word files (hostile ones too), the web
// page and print layout made from it, and the rules about who may save it.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshSite, submitted, decide, publishPaper, versionOf, denied, people, tomorrow, JOURNAL}
	from './harness.mjs';
import {validateFullText, plainText, layoutRows, citationParts, figureFiles, LIMITS} from '../app/fulltext/model.js';
import {readDocx} from '../app/fulltext/docx.js';
import {parseXml} from '../app/fulltext/xml-read.js';
import {openZip} from '../app/fulltext/unzip.js';
import {picture, symbol} from '../app/fulltext/docx-parts.js';
import {articleBody, contentsOf, ARTICLE_CSS} from '../app/fulltext/html.js';
import {printPage, printParts, dataAddress} from '../app/fulltext/print.js';
import {STYLE} from '../app/site-style.js';
import {looksLike} from '../app/filetype.js';
import {createHandler} from '../supabase/functions/upload/handler.js';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {docx, zipOf, xml, png, r, p, h, tc, tr, tbl, drawing, field, sampleArticle} from './fulltext-docs.mjs';
import {statementsVia} from './harness.mjs';

const text = (words, more = {}) => ({text: words, ...more});
const para = (...content) => ({type: 'paragraph', content});
const cell = (words, colspan = 1, rowspan = 1) => ({content: words ? [text(words)] : [], colspan, rowspan});
/** A small full text with one of everything */
const sound = () => ({version: 1, acknowledgements: 'Nobody.', sections: [
	{id: 's1', title: 'Results', level: 1, blocks: [
		para(text('As shown '), {cite: ['r1', 'r2', 'r3']}, text(' in '), {ref: 't1'}, text(' and '), {ref: 'g001'},
			text(' here', {bold: true, italic: true}), text('2', {sup: true}), text('x', {sub: true}),
			text('site', {link: 'https://example.org/a?b=1&c=2'})),
		{type: 'list', ordered: true, items: [[text('One')], [{cite: ['r2']}]]},
		{type: 'table', id: 't1', label: 'Table 1', caption: [text('Counts')],
			head: [[cell('Group', 1, 2), cell('Counts', 2)], [cell('A'), cell('B')]],
			body: [[cell('All'), cell('1'), cell('2')]], notes: [text('Made up. '), {cite: ['r1']}]},
		{type: 'figure', id: 'g001', label: 'Figure 1', caption: [text('A square')], alt: 'A square',
			file: 'g001.png', width: 8, height: 6},
	]}],
references: [1, 2, 3].map((n) => ({id: `r${n}`, text: `Writer ${n}. A made-up work.`,
	doi: n === 1 ? '10.5555/a(1)<b>' : null, pmid: n === 2 ? '123' : null}))});

/** Changes that make it unsound, each with what the report should say */
const BROKEN = [
	['not an object', () => 'text', /no full text/],
	['another version', (x) => (x.version = 2), /version/],
	['an extra part', (x) => (x.html = '<p>'), /unexpected/],
	['a missing part', (x) => delete x.acknowledgements, /acknowledgements/],
	['no sections', (x) => (x.sections = []), /no sections/],
	['a level too deep', (x) => (x.sections[0].level = 4), /level/],
	['an identifier used twice', (x) => (x.references[1].id = 'r1'), /twice/],
	['an identifier with signs', (x) => (x.sections[0].id = 'S 1'), /identifier/],
	['a citation of nothing', (x) => (x.sections[0].blocks[0].content[1] = {cite: ['r9']}), /not there/],
	['a mention of nothing', (x) => (x.sections[0].blocks[0].content[3] = {ref: 't9'}), /not there/],
	['a script link', (x) => (x.sections[0].blocks[0].content[0].link = 'javascript:alert(1)'), /link/i],
	['a data link', (x) => (x.sections[0].blocks[0].content[0].link = 'data:text/html,x'), /link/i],
	['a link with a space', (x) => (x.sections[0].blocks[0].content[0].link = 'https://a b'), /link/i],
	['a link deep in a note', (x) => x.sections[0].blocks[2].notes.push(text('x', {link: 'file:///etc'})), /link/i],
	['a path for a picture', (x) => (x.sections[0].blocks[3].file = '../g001.png'), /file name/],
	['a vector picture', (x) => (x.sections[0].blocks[3].file = 'g001.svg'), /file name/],
	['a control character', (x) => (x.sections[0].title = 'A\u0007'), /control/],
	['a direction trick', (x) => (x.references[0].text = 'A\u202Eb'), /control|direction/],
	['a cell spanning nothing', (x) => (x.sections[0].blocks[2].body[0][0].colspan = 0), /columns/],
	['a DOI with a space', (x) => (x.references[0].doi = '10.5555/a b'), /DOI/],
	['a PubMed number with letters', (x) => (x.references[0].pmid = 'PMC1'), /PubMed/],
	['an empty reference', (x) => (x.references[0].text = ' '), /empty/],
];
/** Faults only the full check in JavaScript looks for */
const ONLY_HERE = [
	['an empty paragraph', (x) => x.sections[0].blocks.push(para(text('  '))), /empty/],
	['an unknown mark', (x) => (x.sections[0].blocks[0].content[0].html = '<b>'), /unexpected/],
	['raised and lowered', (x) => Object.assign(x.sections[0].blocks[0].content[0], {sup: true, sub: true}), /raised/],
	['overlapping cells', (x) => (x.sections[0].blocks[2].head[0][0].rowspan = 3), /more rows/],
	['an endless text', (x) => (x.sections[0].title = 'a'.repeat(501)), /longer/],
	['half a character', (x) => (x.sections[0].title = '\uD800'), /control/],
];
const broken = (change) => {
	const x = sound();
	const replaced = change(x);
	return typeof replaced === 'string' && replaced === 'text' ? replaced : x;
};

describe('the shape of full text', () => {
	test('a sound one has no problems', () => assert.deepEqual(validateFullText(sound()), []));

	test('every kind of fault is reported in plain words', () => {
		for (const [name, change, says] of [...BROKEN, ...ONLY_HERE]) {
			const problems = validateFullText(broken(change));
			assert.ok(problems.length, name);
			assert.match(problems.join(' | '), says, name);
		}
	});

	test('odd values are refused rather than crashing', () => {
		for (const value of [null, undefined, 4, [], {}, {version: 1, sections: [null], references: [null], acknowledgements: 1},
			{version: 1, sections: [{id: 's1', title: 'T', level: 1, blocks: [null, {type: 'table', head: [null], body: 'x'}]}],
				references: [], acknowledgements: null}]) {
			assert.ok(validateFullText(value).length, JSON.stringify(value));
		}
		const huge = sound();
		huge.acknowledgements = 'a'.repeat(LIMITS.bytes);
		assert.match(validateFullText(huge)[0], /too long/);
	});

	test('the words alone, with citations numbered', () => {
		const x = sound();
		assert.equal(plainText(x.sections[0].blocks[0], x), 'As shown [1\u20133] in Table 1 and Figure 1 here2xsite');
		assert.match(plainText(x), /Results\n[\s\S]*Table 1 Counts\nGroup\tCounts[\s\S]*Nobody\.\nWriter 1/);
		assert.equal(plainText([text('a'), text('b')]), 'ab');
		assert.equal(plainText(null), '');
	});

	test('numbers are shown as ranges, and cells find their places', () => {
		assert.deepEqual(citationParts([5, 1, 2, 3, 8, 9]), [[1, 3], [5], [8], [9]]);
		const {cells, width, fault} = layoutRows(sound().sections[0].blocks[2].head);
		assert.deepEqual([cells.map((c) => [c.row, c.column]), width, fault], [[[0, 0], [0, 1], [1, 1], [1, 2]], 3, null]);
		assert.deepEqual(figureFiles(sound()), ['g001.png']);
	});
});

describe('reading XML', () => {
	test('refuses document types and anything that is not well formed', () => {
		const bomb = '<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "xxxxxxxxxx"><!ENTITY y "&x;&x;&x;&x;&x;">]><a>&y;</a>';
		assert.throws(() => parseXml(bomb), /document type/);
		assert.throws(() => parseXml('<!DOCTYPE a SYSTEM "file:///etc/passwd"><a/>'), /document type/);
		for (const bad of ['<a>&unknown;</a>', '<a>& b</a>', '<a><b></a></b>', '<a>', '<a/><b/>', 'words', '<a b=c/>', '<a>&#x110000;</a>']) {
			assert.throws(() => parseXml(bad), /damaged/, bad);
		}
		assert.throws(() => parseXml(`${'<a>'.repeat(5000)}${'</a>'.repeat(5000)}`), /nested too deeply/);
		assert.throws(() => parseXml(`<a>${'<b/>'.repeat(100)}</a>`, {nodes: 50}), /too large/);
	});

	test('reads names, entities and sections, whatever prefix a file uses', () => {
		const root = parseXml('<x:document xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main" a="1 &amp; &#50;"><!-- c --><x:t><![CDATA[<&>]]>&lt;</x:t></x:document>');
		assert.equal(root.name, 'w:document');
		assert.equal(root.attrs.a, '1 & 2');
		assert.equal(root.children[0].name, 'w:t');
		assert.equal(root.children[0].children.join(''), '<&><');
		const odd = parseXml('<a __proto__="x" constructor="y"/>');
		assert.equal(Object.getPrototypeOf(odd.attrs), null);
	});
});

describe('hostile files', () => {
	const body = xml('w:document', `<w:body>${p('Words')}</w:body>`);
	const reads = (bytes, says) => assert.rejects(async () => readDocx(bytes), says);

	test('files that are not Word files', async () => {
		await reads(new TextEncoder().encode('%PDF-1.7 not a zip'), /not a Word/);
		await reads(new Uint8Array(0), /not a Word/);
		await reads(zipOf([['hello.txt', 'hi']]), /not a Word/);
		await reads(docx({body: p('Words')}).subarray(0, 200), /cut off|damaged/);
		assert.throws(() => openZip(new Uint8Array(31 * 1024 * 1024)), /larger than 30 MB/);
	});

	test('a corrupted stored member and a disagreeing local filename cannot silently change the manuscript', async () => {
		const good = zipOf([['word/document.xml', 'Effect -0.57', {method: 0}]]);
		const damaged = good.slice();
		const dataAt = 30 + 'word/document.xml'.length;
		damaged[dataAt + 'Effect -0.'.length] = '7'.charCodeAt(0);
		await assert.rejects(openZip(damaged).read('word/document.xml'), /checksum/);
		const renamed = good.slice(); renamed[30] = 'x'.charCodeAt(0);
		await assert.rejects(openZip(renamed).read('word/document.xml'), /local name/);
	});

	test('zip bombs stop early', async () => {
		const spaces = Buffer.alloc(5 * 1024 * 1024, 32);
		// Says it is small, unpacks large
		await reads(zipOf([['word/document.xml', spaces, {size: 100}]]), /more than it says/);
		await reads(zipOf([['word/document.xml', 'x', {size: 200 * 1024 * 1024}]]), /too large/);
		// Many parts that are each allowed but together are not
		const big = Buffer.alloc(25 * 1024 * 1024, 32);
		const four = openZip(zipOf([1, 2, 3, 4].map((n) => [`p${n}`, big])));
		await four.read('p1');
		await four.read('p2');
		await four.read('p3');
		await assert.rejects(four.read('p4'), /too much/);
		await reads(zipOf(Array.from({length: 2001}, (_, n) => [`p${n}`, ''])), /too many parts/);
	});

	test('odd paths, passwords and unknown packing', async () => {
		for (const name of ['../evil', 'word/../../evil', '/etc/passwd', 'C:/x', 'a\\b']) {
			await reads(zipOf([[name, 'x']]), /unsafe name/);
		}
		await reads(zipOf([['word/document.xml', body], ['word/document.xml', body]]), /same name/);
		await reads(zipOf([['word/document.xml', body, {flags: 1}]]), /password/);
		await reads(zipOf([['word/document.xml', body, {method: 12}]]), /packed in a way/);
	});

	test('an XML entity trick inside a Word file is refused', async () => {
		await reads(zipOf([['word/document.xml', `<!DOCTYPE w [<!ENTITY a "b">]>${body}`]]), /document type/);
	});

	test('links that lead out of the file are not followed', async () => {
		for (const target of ['../../secret.png', '/../secret.png', 'file:///c:/secret.png']) {
			const made = await readDocx(docx({body: h(1, 'A') + p(drawing('rIdOut', 'x')),
				related: [['rIdOut', 'image', target]]}));
			assert.equal(made.files.size, 0, target);
			assert.match(made.problems.join('\n'), /not inside the Word file/, target);
		}
	});
});

describe('reading a Word file', () => {
	test('headings, formatting, lists, tables, figures, references and citations', async () => {
		const {fullText, files, problems} = await readDocx(sampleArticle());
		assert.deepEqual(validateFullText(fullText), []);
		assert.deepEqual(fullText.sections.map((s) => [s.title, s.level]),
			[['Introduction', 1], ['Methods', 1], ['People', 2], ['Results', 1]]);
		assert.deepEqual(fullText.sections[0].blocks[0].content.filter((c) => c.cite).map((c) => c.cite),
			[['r1'], ['r2', 'r3'], ['r1', 'r2', 'r3']]);
		const [people, bullets, numbers] = fullText.sections[2].blocks;
		assert.deepEqual(people.content.filter((c) => Object.keys(c).length > 1), [
			{text: '120', bold: true}, {text: 'registered protocol', link: 'https://example.org/protocol'},
			{text: '2', sup: true}, {text: '2', sub: true}, {text: 'before', italic: true}]);
		assert.deepEqual([bullets.ordered, bullets.items.length, numbers.ordered], [false, 2, true]);
		const [results, table, figure] = fullText.sections[3].blocks;
		assert.deepEqual(results.content[1], {ref: 't1'});
		// The interval is not a citation
		assert.match(plainText(results, fullText), /95% CI \[1, 2\]/);
		assert.ok(!results.content.some((c) => c.cite));
		assert.deepEqual([table.label, plainText(table.caption), plainText(table.notes)],
			['Table 1', 'Invented people at the start', 'Abbreviations: none that matter.']);
		assert.deepEqual(table.head.map((row) => row.map((c) => [plainText(c.content), c.colspan, c.rowspan])),
			[[['Group', 1, 2], ['Glucose, mmol/L', 2, 1]], [['Before', 1, 1], ['After', 1, 1]]]);
		assert.equal(table.body.length, 2);
		assert.deepEqual({...figure, caption: plainText(figure.caption)}, {type: 'figure', id: 'g001', label: 'Figure 1',
			caption: 'Invented sugar levels after lunch.', alt: 'A made-up bar chart of sugar after lunch',
			file: 'g001.png', width: 1200, height: 700});
		assert.deepEqual([...files.keys()], ['g001.png']);
		assert.deepEqual(fullText.references.map((x) => [x.doi, x.pmid]),
			[['10.5555/made.up.1', null], [null, '12345'], ['10.5555/made.up.3', null]]);
		assert.match(fullText.references[0].text, /^Author A\./);
		assert.equal(fullText.acknowledgements, 'We thank nobody, because nobody is real.');
		assert.match(problems.join('\n'), /title in the Word file was left out/);
		assert.match(problems.join('\n'), /may be a range/);
	});

	test('what cannot be carried over is reported and marked, never dropped quietly', async () => {
		const run = (inside) => `<w:r>${inside}</w:r>`;
		const body = [
			p('Zebra comes before any heading'),
			h(1, 'Abstract'), p('Walrus abstract words'), tbl([tr([tc('Ibex in an abstract table')])]),
			h(1, 'Findings'),
			p(r('Kept') + `<w:del><w:r><w:delText>Deleted</w:delText></w:r></w:del><w:ins>${r(' inserted')}</w:ins>`),
			p(r('Energy ') + '<m:oMath><m:r><m:t>E=mc2</m:t></m:r></m:oMath>'),
			p(r('Dose 5 ') + r('m', '<w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/>') + r('g and ')
				+ run('<w:sym w:font="Symbol" w:char="F0B3"/>') + run('<w:sym w:font="Wingdings" w:char="F04A"/>')),
			p(r('Seen') + r('Secret', '<w:vanish/>') + r(' Struck', '<w:strike/>') + r(' under', '<w:u w:val="single"/>')),
			p(r('Noted') + run('<w:footnoteReference w:id="2"/>') + run('<w:commentReference w:id="1"/>')),
			p(run(`<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:inline><a:graphic><a:graphicData uri="shape"><wps:txbx><w:txbxContent>${p('Giraffe in a box')}</w:txbxContent></wps:txbx></a:graphicData></a:graphic></wp:inline></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${p('Giraffe in a box')}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent>`) + r('Beside the box')),
			p(r('Here ') + run('<w:object/>')),
			p(`<w:hyperlink r:id="rIdBad">${r('a bad link')}</w:hyperlink>` + r(' and ') + field('HYPERLINK "mailto:someone@example.org"', r('write'))),
			p(drawing('rIdEmf')),
			p(r('Contents entry'), {style: 'TOC1'}),
			p(r('A bold line', '<w:b/>')),
			p(field('SYMBOL 177 \\f "Symbol"', '')),
			tbl([tr([tc('Name'), tc(p('Two') + p('lines'))]), tr([tc(tbl([tr([tc('Nested okapi')])])), tc('2')])]),
		].join('');
		const {fullText, problems} = await readDocx(docx({body, links: {rIdBad: 'javascript:alert(1)'},
			pictures: {rIdEmf: ['image1.emf', new Uint8Array([1, 0, 0, 0, 9, 9, 9, 9])]},
			notes: `<w:footnote w:id="2">${p('Pangolin footnote')}</w:footnote>`, header: 'Draft of the lemur team'}));
		assert.deepEqual(validateFullText(fullText), []);
		const kept = plainText(fullText);
		const said = problems.join('\n');
		for (const word of ['Zebra', 'inserted', 'Energy E=mc2','\u03BCg', '\u2265',
			'[symbol not carried over]', 'Struck', 'under', 'Pangolin footnote', 'Giraffe in a box', 'Beside the box',
			'[embedded object not carried over]', 'a bad link', 'write', 'A bold line', '[field not carried over]',
			'Two lines', 'Nested okapi', 'Ibex in an abstract table']) {
			assert.ok(kept.includes(word), `kept: ${word}\n${kept}`);
		}
		assert.equal(kept.split('Giraffe').length, 2, 'the fallback copy of a text box is not read twice');
		for (const word of ['Deleted', 'Secret', 'Walrus', 'Contents entry']) assert.ok(!kept.includes(word), word);
		for (const says of [/Walrus/, /before the first heading.*Zebra/, /tracked changes/,
			/picture font|special font/, /Hidden text was left out.*Secret/, /Struck-through/, /Underlining/,
			/footnote.*Notes/i, /Comments are not carried over/, /text box/, /embedded object/,
			/link was left out.*javascript/, /EMF/, /no description/, /table of contents.*Contents entry/,
			/looks like a heading.*A bold line/, /no stored result/, /no row is marked as headings/, /several lines/,
			/table inside a table/, /headers and footers.*lemur/i, /No reference list/]) {
			assert.match(said, says);
		}
		const figure = fullText.sections.flatMap((s) => s.blocks).find((b) => b.type === 'figure');
		assert.equal(figure.file, null);
		assert.equal(fullText.sections.at(-1).title, 'Notes');
		const links = JSON.stringify(fullText).match(/"link":"[^"]+"/g);
		assert.deepEqual(links, ['"link":"mailto:someone@example.org"']);
	});

	test('citations are linked only where the numbers can mean nothing else', async () => {
		const references = (lines) => [h(1, 'References'), ...lines.map((line) => p(line))].join('');
		const content = async (words, lines = ['[1] A.', '[2] B.', '[3] C.', '[4] D.']) => {
			const made = await readDocx(docx({body: h(1, 'Text') + p(words) + references(lines)}));
			return {made, cites: made.fullText.sections[0].blocks[0].content.filter((c) => c.cite).map((c) => c.cite.join())};
		};
		assert.deepEqual((await content('Seen [1], [2\u20134] and [1; 3].')).cites, ['r1', 'r2,r3,r4', 'r1,r3']);
		assert.deepEqual((await content('Mortality was 30% [4].')).cites, ['r4']);
		for (const words of ['Age 54 [2, 4] years', 'a 95% CI [1, 3]', 'median (IQR) [2-4]', 'Reference [9] is none',
			'Backwards [4-2]', 'A decimal [1.5, 2]', 'Zero [0]']) {
			assert.deepEqual((await content(words)).cites, [], words);
		}
		const unnumbered = await content('Seen [1].', ['Zed. A work.', 'Ahmed. Another.']);
		assert.deepEqual(unnumbered.cites, []);
		assert.match(unnumbered.made.problems.join('\n'), /not numbered[\s\S]*left as typed/);
		const gaps = await content('Seen [1].', ['1. A.', '3. C.']);
		assert.deepEqual(gaps.cites, []);
		assert.deepEqual(gaps.made.fullText.references.map((x) => x.text), ['1. A.', '3. C.']);
		const automatic = await readDocx(docx({body: [h(1, 'Text'), p('Seen [2].'), h(1, 'References'),
			p('First.', {list: 2}), p('Second.', {list: 2})].join('')}));
		assert.deepEqual(automatic.fullText.references.map((x) => x.text), ['First.', 'Second.']);
		assert.deepEqual(automatic.fullText.sections[0].blocks[0].content[1], {cite: ['r2']});
	});

	test('a citation split over several runs of text is still one', async () => {
		const made = await readDocx(docx({body: [h(1, 'Text'), p(r('Seen [') + r('1', '<w:i/>') + r('] here.')),
			h(1, 'References'), p('1. A.')].join('')}));
		assert.deepEqual(made.fullText.sections[0].blocks[0].content,
			[{text: 'Seen '}, {cite: ['r1']}, {text: ' here.'}]);
	});

	test('captions above or below are matched, and nothing is numbered by guesswork unsaid', async () => {
		const table = tbl([tr([tc(p(r('Head', '<w:b/>')))]), tr([tc('1')])]);
		const below = await readDocx(docx({pictures: {rIdA: ['a.png', png()], rIdB: ['b.png', png()]}, body: [h(2, 'Only'),
			p(drawing('rIdA', 'a')), p('Figure 1. First.'), p(drawing('rIdB', 'b')), p('Figure 2. Second.'),
			p('Table 1 shows nothing of note.'), table].join('')}));
		const blocks = below.fullText.sections[0].blocks;
		assert.deepEqual(blocks.filter((b) => b.type === 'figure').map((b) => [b.label, plainText(b.caption)]),
			[['Figure 1', 'First.'], ['Figure 2', 'Second.']]);
		// A sentence that begins with "Table 1" is not a caption
		assert.equal(blocks.filter((b) => b.type === 'paragraph').length, 1);
		assert.equal(below.fullText.sections[0].level, 1);
		assert.match(below.problems.join('\n'), /Table 1 has no caption/);
		assert.match(below.problems.join('\n'), /all bold, was taken as them/);
		const above = await readDocx(docx({pictures: {rIdA: ['a.png', png()], rIdB: ['b.png', png()]}, body: [h(1, 'Only'),
			p('Figure 1. First.'), p(drawing('rIdA', 'a')), p('Figure 2. Second.'), p(drawing('rIdB', 'b'))].join('')}));
		assert.deepEqual(above.fullText.sections[0].blocks.map((b) => plainText(b.caption)), ['First.', 'Second.']);
	});

	test('Word files made by other tools: strict names and no styles', async () => {
		const strict = '<?xml version="1.0"?><document xmlns="http://purl.oclc.org/ooxml/wordprocessingml/main"><body><p><pPr><outlineLvl xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main" w:val="0"/></pPr><r><t>Head</t></r></p><p><r><t>Body</t></r></p></body></document>';
		const made = await readDocx(zipOf([['word/document.xml', strict]]));
		assert.deepEqual(validateFullText(made.fullText), []);
		assert.equal(plainText(made.fullText), 'Head\nBody');
	});

	test('picture kinds and the Symbol font', () => {
		assert.deepEqual(picture(png(30, 20)), {kind: 'png', name: 'PNG', width: 30, height: 20});
		const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 20, 0, 30, 1, 1, 0x11, 0]);
		assert.deepEqual([picture(jpg).kind, picture(jpg).width, picture(jpg).height], ['jpg', 30, 20]);
		assert.equal(picture(new TextEncoder().encode('GIF89a')).kind, null);
		assert.deepEqual([symbol(0x6d), symbol(0xf06d), symbol(0xb1), symbol(0x1)], ['\u03BC', '\u03BC', '\u00B1', null]);
		assert.ok(looksLike(png(), 'png') && looksLike(jpg, 'jpg'));
		assert.ok(!looksLike(jpg, 'png') && !looksLike(png(), 'svg'));
	});
});

describe('the web page', () => {
	const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

	test('headings, tables, figures and references with ways back', () => {
		const html = articleBody(sound(), {escape, fileAddress: (name) => `files/${name}`});
		for (const part of ['<h2 id="ft-s1" dir="auto">Results</h2>', '<span class="ft-cite" id="ft-c1">[<span class="ft-range"><a href="#ft-r1">1</a>',
			'<a href="#ft-t1">Table 1</a>', 'colspan="2"', 'rowspan="2"', '<thead>', 'scope="colgroup"',
			'<img src="files/g001.png" alt="A square" width="8" height="6"', '<li id="ft-r1">', 'href="#ft-c1"',
			'https://pubmed.ncbi.nlm.nih.gov/123/', 'https://doi.org/10.5555/a(1)%3Cb%3E', 'id="ft-acknowledgements"']) {
			assert.ok(html.includes(part), part);
		}
		// Every link back or forth lands somewhere
		const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
		for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(target), target);
		assert.equal(ids.size, [...html.matchAll(/ id="([^"]+)"/g)].length);
		assert.deepEqual(contentsOf(sound()).map(([id]) => id), ['ft-s1', 'ft-acknowledgements', 'ft-references']);
	});

	test('all words are escaped; no scripts or style attributes; nothing unsound is shown', () => {
		const x = sound();
		const nasty = '<img src=x onerror=alert(1)></p><script>"\'';
		x.sections[0].title = nasty;
		x.sections[0].blocks[0].content[0].text = nasty;
		x.sections[0].blocks[2].label = nasty.slice(0, 40);
		x.sections[0].blocks[3].alt = nasty;
		x.references[0].text = nasty;
		x.acknowledgements = nasty;
		assert.deepEqual(validateFullText(x), []);
		for (const html of [articleBody(x, {fileAddress: () => '"><script>'}), articleBody(x, {escape, fileAddress: (n) => n})]) {
			assert.doesNotMatch(html, /<script|<img src=x|onerror=alert\(1\)>| style=/);
		}
		assert.match(articleBody(sound()), /picture is not available/);
		const bad = sound();
		bad.sections[0].blocks[0].content[0].link = 'javascript:alert(1)';
		assert.equal(articleBody(bad), '');
		assert.equal(articleBody(null), '');
		assert.deepEqual(contentsOf(bad), []);
	});

	test('the style rules use the site’s own colours', () => {
		for (const [, name] of ARTICLE_CSS.matchAll(/var\((--[a-z-]+)\)/g)) assert.ok(STYLE.includes(`${name}:`), name);
		assert.doesNotMatch(ARTICLE_CSS, /url\(|@import/);
	});
});

describe('the print layout', () => {
	const journal = {name: 'Journal "of" </style><script>x</script>', issn: '1234-5678', about: {colour: 'burgundy'}};
	const article = {title: 'A title with } and " quote\\', abstract: 'Background: Made up.\n\nResults: None.',
		authors: ['Ada & Co'], doi: '10.5555/x', licence: 'CC BY 4.0', volume: '3', first_page: '1', last_page: '4',
		published_at: new Date('2026-03-04'), received_on: null, competing_interests: 'None.', funding: ''};

	test('one self-contained page with running heads, and nothing made up', () => {
		const html = printPage({journal, article, fullText: sound(), files: new Map([['g001.png', png()]])});
		assert.doesNotMatch(html, /<script|<link| src="(?!data:)/);
		assert.equal(html.split('</style>').length, 2);
		for (const part of ['@page{size:A4', 'counter(page)', 'counter(pages)', 'columns:2', 'column-span:all',
			'#7a2435', 'data:image/png;base64,', 'Published</strong> 4 March 2026', 'CC BY 4.0',
			'creativecommons.org/licenses/by/4.0/', 'Competing interests', '<strong>Background:</strong>',
			'Ada &amp; Co. A title', '2026;3:1\u20134', 'Content-Security-Policy']) {
			assert.ok(html.includes(part), part);
		}
		assert.doesNotMatch(html, /Received<|Accepted<|Funding\.|loading="lazy"|undefined|null/);
	});

	test('what is missing is left out, and an unsound text is refused', () => {
		const {body} = printParts({journal: {name: 'J', about: {}}, article: {title: 'T', authors: []}, fullText: sound()});
		assert.match(body, /Licence<\/strong> not stated/);
		assert.match(body, /picture is not available/);
		assert.doesNotMatch(body, /DOI<\/strong>|Published<|ISSN|undefined|null/);
		assert.throws(() => printParts({journal, article, fullText: {version: 1}}), /cannot be laid out/);
		const retracted = printPage({journal, article, fullText: sound(),
			notices: [{kind: 'retraction', body: 'Withdrawn.', published_at: new Date()}]});
		assert.match(retracted, /content:"RETRACTED"[\s\S]*<h1 dir="auto">Retracted: /);
		assert.equal(dataAddress('a.svg', png()), null);
	});
});

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const accepted = async (site) => {
	const paper = await submitted(site);
	await decide(site, 'editor', paper, 'accept', 'Yes');
	return paper;
};
const save = async (site, who, paper, fullText = sound()) => site.call(who, 'save_full_text', paper,
	await versionOf(site, paper), fullText === null ? null : JSON.stringify(fullText));
const rows = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
const asService = (site, sql, params = []) => site.db.transaction(async (tx) => {
	await tx.exec('set local role service_role');
	return (await tx.query(sql, params)).rows;
});

describe('the rules about full text', () => {
	test('only an editor of the paper saves it, from acceptance until publication', withSite(async (site) => {
		const paper = await submitted(site);
		await denied(save(site, 'editor', paper));
		await decide(site, 'editor', paper, 'accept', 'Yes');
		for (const who of ['author', 'editorAuthor', 'emailEditor', 'otherEditor', 'reviewer1', 'stranger', null]) {
			await denied(save(site, who, paper));
		}
		await assert.rejects(site.call('editor', 'save_full_text', paper, 1, JSON.stringify(sound())), /changed by someone else/);
		await save(site, 'editor', paper);
		await save(site, 'manager', paper);
		for (const who of ['author', 'editorAuthor', 'otherEditor', 'reviewer1', 'stranger']) {
			assert.equal(await site.count(who, 'full_texts'), 0, who);
			assert.equal(await site.count(who, 'full_text_figures'), 0, who);
		}
		await denied(site.count(null, 'full_texts'));
		assert.equal(await site.count('editor', 'full_texts'), 1);
		for (const who of ['editor', 'author']) {
			await denied(site.run(who, `update public.full_texts set body = body`));
			await denied(site.run(who, `delete from public.full_texts`));
			await denied(site.run(who, `update public.full_text_figures set stored = true`));
			await denied(site.run(who, 'select * from app.figure_uploads'));
		}
		await assert.rejects(publishPaper(site, 'editor', paper), /picture of the full text/);
		await save(site, 'editor', paper, null);
		await publishPaper(site, 'editor', paper);
		await denied(save(site, 'editor', paper));
		await denied(save(site, 'editor', paper, null));
		assert.equal((await rows(site, 'select full_text from public.articles'))[0].full_text, null);
	}));

	test('an editor who declares a conflict, or is asked to review, can no longer touch it', withSite(async (site) => {
		const paper = await accepted(site);
		const places = await save(site, 'editor', paper);
		await site.call('editor', 'declare_conflict', paper);
		await denied(save(site, 'editor', paper));
		assert.equal(await site.count('editor', 'full_texts'), 0);
		// The place they were given is of no more use to them
		await assert.rejects(site.upload('editor', places['g001.png']), /not allowed/);
		await assert.rejects(site.db.query('select app.record_upload($1, 3, md5($1))', [places['g001.png']]), /not allowed/);
	}));

	test('the database refuses what the screens refuse', withSite(async (site) => {
		const paper = await accepted(site);
		const problem = async (value) => (await rows(site, 'select app.full_text_problem($1) as found',
			[JSON.stringify(value)]))[0].found;
		assert.equal(await problem(sound()), null);
		assert.equal(await problem((await readDocx(sampleArticle())).fullText), null);
		for (const [name, change] of BROKEN) {
			assert.ok(await problem(broken(change)), name);
			await assert.rejects(save(site, 'editor', paper, broken(change)), name);
		}
		for (const odd of [{}, [], 'x', {version: 1, sections: [{}], references: [], acknowledgements: null},
			{...sound(), sections: [{id: 's1', title: 'T', level: 1, blocks: [{type: 'html', html: '<p>'}]}]},
			{...sound(), sections: [{id: 's1', title: 'T', level: 1, blocks: [5]}]},
			{...sound(), sections: [{id: 's1', title: 'T', level: 1, blocks: [{type: 'figure', id: 'g001',
				label: 'Figure 1', caption: [], alt: '', width: null, height: null}]}], references: []}]) {
			assert.ok(await problem(odd), JSON.stringify(odd));
		}
		const long = sound();
		long.acknowledgements = 'a'.repeat(1_300_000);
		assert.match(await problem(long), /too long/);
		assert.equal(await site.count('editor', 'full_texts'), 0);
		// Not even by whoever runs the database
		await assert.rejects(site.db.query(`insert into public.full_texts (submission_id, round, body) values ($1, 1, '{}')`,
			[paper]), /check constraint/);
	}));

	test('pictures go to places only the saving editor may fill, once', withSite(async (site) => {
		const paper = await accepted(site);
		const places = await save(site, 'editor', paper);
		assert.deepEqual(Object.keys(places), ['g001.png']);
		const place = places['g001.png'];
		assert.equal(await site.call('editor', 'upload_slot', place), 'png');
		for (const who of ['manager', 'author', 'otherEditor', 'stranger']) {
			assert.equal(await site.call(who, 'upload_slot', place), null, who);
			await assert.rejects(site.upload(who, place), /not allowed/);
		}
		await denied(site.call(null, 'upload_slot', place));
		await denied(site.run('editor', 'select app.record_upload($1, 3, $2)', [place, 'a'.repeat(64)]));
		await denied(site.run('editor', 'select app.may_upload_file($1)', [place]));
		await assert.rejects(site.db.query('select app.record_upload($1, 10485761, $2)', [place, 'a']), /at most 10 MB/);
		await site.upload('editor', place);
		await assert.rejects(site.upload('editor', place), /not allowed/);
		assert.deepEqual(await rows(site, 'select name, stored from public.full_text_figures'), [{name: 'g001.png', stored: true}]);
		// Saving again gives new places; the old contents are listed for deletion
		const again = await save(site, 'editor', paper);
		assert.notEqual(again['g001.png'], place);
		const gone = (await asService(site, 'select * from public.store_removed()')).map((x) => x.store_removed);
		assert.ok(gone.includes(place));
		assert.equal((await rows(site, 'select stored from public.full_text_figures'))[0].stored, false);
		await save(site, 'editor', paper, null);
		assert.equal((await rows(site, 'select count(*)::int n from public.full_text_figures'))[0].n, 0);
		assert.equal((await rows(site, 'select count(*)::int n from app.figure_uploads'))[0].n, 0);
	}));

	test('publication waits for the pictures, then copies text and places into the public record', withSite(async (site) => {
		const paper = await accepted(site);
		const places = await save(site, 'editor', paper);
		const place = places['g001.png'];
		await site.db.query(`insert into storage.objects values ('papers', $1)`, [place]);
		const seen = async (who) => (await site.run(who, `select 1 from storage.objects where name = $1`, [place])).length;
		assert.deepEqual([await seen('editor'), await seen('author'), await seen('stranger'), await seen(null)], [1, 0, 0, 0]);
		await assert.rejects(publishPaper(site, 'editor', paper), /picture of the full text has not arrived/);
		assert.equal((await rows(site, 'select count(*)::int n from public.articles'))[0].n, 0);
		await site.upload('editor', place);
		await publishPaper(site, 'editor', paper);
		const [article] = await site.run(null, 'select full_text, figure_places from public.articles');
		assert.deepEqual(article.full_text, sound());
		assert.deepEqual(article.figure_places, {'g001.png': place});
		assert.deepEqual([await seen(null), await seen('stranger'), await seen('author')], [1, 1, 1]);
		await assert.rejects(site.upload('editor', place), /not allowed/);
	}));

	test('a full text made for an earlier version is not published', withSite(async (site) => {
		const paper = await accepted(site);
		await save(site, 'editor', paper, {...sound(), sections: [{id: 's1', title: 'Old', level: 1, blocks: [para(text('x'))]}], references: []});
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		await denied(save(site, 'editor', paper));
		await decide(site, 'editor', paper, 'revisions', 'Change it');
		await site.addFile('author', paper, 'manuscript', 'second');
		await site.addFile('author', paper, 'anonymised_manuscript', 'second blind');
		await site.call('author', 'submit_revision', paper, 'A made-up trial', 'Abstract', 'Changed.');
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await publishPaper(site, 'editor', paper);
		const [article] = await rows(site, 'select full_text, figure_places from public.articles');
		assert.deepEqual(article, {full_text: null, figure_places: {}});
	}));
});

describe('the hosted upload function', () => {
	test('takes a picture where one is expected, and nothing else', async () => {
		const stored = [];
		const handler = createHandler({url: 'https://x', secretKey: 's', fetch: async (url, options) => {
			if (url.endsWith('upload_slot')) return new Response('"png"');
			if (url.includes('/storage/')) stored.push(options.headers['Content-Type']);
			return new Response(url.endsWith('store_removed') ? '[]' : 'null');
		}});
		const send = (bytes) => handler(new Request(
			'https://f/upload?path=00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002',
			{method: 'POST', body: bytes, headers: {authorization: 'Bearer t'}}));
		assert.equal((await send(new TextEncoder().encode('<svg onload=x>'))).status, 400);
		assert.equal((await send(png())).status, 200);
		assert.deepEqual(stored, ['image/png']);
	});
});

describe('the self-contained server', () => {
	const PASSWORD = 'a long made-up password';
	let folder;
	let running;
	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-fulltext-'));
		await mkdir(path.join(folder, 'data'));
		await writeFile(path.join(folder, 'data', 'settings.json'), '{"port": 0}');
		running = await start({dataDir: path.join(folder, 'data'), log: () => {}});
	});
	after(async () => {
		await running.close();
		await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});
	const visitor = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};

	test('stores a large full text and serves its pictures to readers only after publication', async () => {
		const manager = visitor();
		await manager.auth.setup({journal: 'Pictures', slug: 'pictures', review_model: 'open',
			email: 'manager@example.org', password: PASSWORD});
		const [journal] = await manager.store.select('journals');
		const {link} = await manager.auth.invite('author@example.org');
		const author = visitor();
		await author.auth.accept(link.split('#/link/')[1], PASSWORD);
		const paper = await author.store.rpc('create_submission', {p_journal: journal.id, p_title: 'With a picture',
			p_abstract: 'Made up.', p_author_name: 'Ada'});
		const place = await author.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'});
		await author.store.upload(place, new TextEncoder().encode('%PDF-1.7 m'));
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Yes', p_reviews_seen: [], p_requests_seen: []});
		// Close to the largest allowed, with many quotes, to pass the request limit
		const large = sound();
		while (JSON.stringify(large).length < LIMITS.bytes - 30_000) {
			large.sections[0].blocks.push(para(text('"quoted" words and "more" of them. '.repeat(400))));
		}
		assert.deepEqual(validateFullText(large), []);
		const places = await manager.store.rpc('save_full_text', {p_submission: paper,
			p_expected_version: await version(), p_full_text: JSON.stringify(large)});
		const figure = places['g001.png'];
		await assert.rejects(manager.store.upload(figure, new TextEncoder().encode('<svg/>')), /real PNG/);
		await manager.store.upload(figure, png());
		const [saved] = await manager.store.select('full_texts');
		assert.ok(saved.saved_at instanceof Date);
		await assert.rejects(visitor().store.download(figure));
		await assert.rejects(author.store.download(figure));
		const address = `${running.address}journal/articles/${paper}/g001.png`;
		assert.equal((await fetch(address)).status, 404);
		const final = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(final, new TextEncoder().encode('%PDF-1.7 final'));
		await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(),
			p_details: JSON.stringify({proof_reason: 'Made-up test paper; no proof was sent.'})});
		const answer = await fetch(address);
		assert.equal(answer.status, 200);
		assert.equal(answer.headers.get('content-type'), 'image/png');
		assert.equal(answer.headers.get('x-content-type-options'), 'nosniff');
		assert.match(answer.headers.get('content-security-policy'), /default-src 'none'/);
		assert.deepEqual(new Uint8Array(await answer.arrayBuffer()), png());
		assert.deepEqual(await visitor().store.download(figure), png());
		const [article] = await visitor().store.select('articles');
		assert.equal(article.full_text.sections[0].blocks.length, large.sections[0].blocks.length);
		for (const bad of ['g002.png', '../g001.png', 'g001.jpg']) {
			assert.equal((await fetch(`${running.address}journal/articles/${paper}/${bad}`)).status, 404, bad);
		}
	});
});
