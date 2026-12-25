// Making PDF/A: what a file says about itself is read exactly, the colour-profile file cannot be bent by
// a path or title, a converted file that does not prove itself is refused, and missing programs say what
// to install. The real conversion runs only where Ghostscript is installed.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {pdfaFacts, definitionFile, toPdfA, validate, converters} from '../server/pdfa.mjs';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runProgram} from '../server/pmc-check.mjs';

const isPdfBytes = (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

const enc = (s) => new TextEncoder().encode(s);
const plain = enc('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

describe('what a file says about itself', () => {
	test('PDF/A claims are read from the XMP, in either spelling', () => {
		const a = pdfaFacts(enc('%PDF-1.7 <pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance> /OutputIntents [x] /S /GTS_PDFA1'));
		assert.deepEqual([a.isPdf, a.part, a.conformance, a.outputIntent], [true, 2, 'B', true]);
		const b = pdfaFacts(enc('%PDF-1.7 pdfaid:part="1" pdfaid:conformance="a"'));
		assert.deepEqual([b.part, b.conformance, b.outputIntent], [1, 'A', false]);
		const c = pdfaFacts(enc("%PDF-1.7 pdfaid:part='2'\npdfaid:conformance='B'/>"));
		assert.deepEqual([c.part, c.conformance], [2, 'B']);
	});
	test('an ordinary PDF, a non-PDF and an encrypted PDF are told apart', () => {
		assert.deepEqual([pdfaFacts(plain).part, pdfaFacts(plain).outputIntent, pdfaFacts(plain).encrypted], [null, false, false]);
		assert.equal(pdfaFacts(enc('hello world, not a pdf')).isPdf, false);
		assert.equal(pdfaFacts(enc('%PDF-1.4 trailer<</Encrypt 5 0 R>>')).encrypted, true);
	});
});

describe('the definition file', () => {
	test('it names the profile and the PDF/A output intent', () => {
		const ps = definitionFile('/usr/share/color/icc/ghostscript/srgb.icc', 'My article');
		assert.match(ps, /GTS_PDFA1/);
		assert.match(ps, /\(\/usr\/share\/color\/icc\/ghostscript\/srgb\.icc\) \(r\) file/);
		assert.match(ps, /\(My article\)/);
	});
	test('a path or title cannot break out of the PostScript string', () => {
		assert.throws(() => definitionFile('/x/a) (r) file pop (b'), /not allowed/);
		assert.throws(() => definitionFile('/x/a\\b'), /not allowed/);
		const ps = definitionFile('/x/srgb.icc', 'A) /Evil (B\n');
		assert.doesNotMatch(ps, /\(A\) \/Evil/);
	});
});

describe('refusals', () => {
	const absent = async () => ({code: 127, stdout: '', stderr: ''});
	test('empty, oversize and unsupported files are refused before any program runs', async () => {
		await assert.rejects(toPdfA(new Uint8Array(0), 'a.pdf', {run: absent}), /empty/);
		await assert.rejects(toPdfA(enc('x'.repeat(30)), 'a.exe', {run: absent}), /only \.pdf/);
		await assert.rejects(toPdfA(enc('not a pdf at all, really'), 'a.pdf', {run: absent}), /not a PDF/);
	});
	test('without Ghostscript the answer says what to install', async () => {
		await assert.rejects(toPdfA(plain, 'a.pdf', {run: absent}), /Ghostscript is not installed.*apt-get install ghostscript/);
	});
	test('without LibreOffice a Word file says what to install', async () => {
		await assert.rejects(toPdfA(enc('PK-word'), 'a.docx', {run: absent}), /LibreOffice is not installed/);
	});
	test('a protected PDF is refused', async () => {
		const run = async (program) => ({code: 0, stdout: 'x', stderr: ''});
		await assert.rejects(toPdfA(enc('%PDF-1.4 trailer<</Encrypt 5 0 R>>'), 'a.pdf', {run}), /password or restrictions/);
	});
	test('validation without veraPDF is not a pass or a fail but nothing', async () => {
		assert.equal(await validate('x.pdf', {run: absent}), null);
	});
	test('veraPDF output is read strictly: only a leading PASS is a pass', async () => {
		const say = (stdout) => async () => ({code: 0, stdout, stderr: ''});
		assert.equal((await validate('f', {run: say('PASS f 2b'), program: 'verapdf'})).valid, true);
		assert.equal((await validate('f', {run: say('FAIL f 2b'), program: 'verapdf'})).valid, false);
		assert.equal((await validate('f', {run: say('something PASS'), program: 'verapdf'})).valid, false);
	});
});

// The real thing, only where Ghostscript is installed (Linux or WSL)
const tools = await converters({run: runProgram}).catch(() => ({}));
describe('real conversion', {skip: tools.ghostscript ? false : 'Ghostscript is not installed here'}, () => {
	/** The words in a PDF, read by Ghostscript */
	async function wordsIn(bytes) {
		const dir = await mkdtemp(path.join(tmpdir(), 'pdfa-text-'));
		try {
			await writeFile(path.join(dir, 'x.pdf'), bytes);
			return (await runProgram('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=txtwrite', '-sOutputFile=-', path.join(dir, 'x.pdf')])).stdout.replace(/\s+/g, ' ');
		} finally {
			await rm(dir, {recursive: true, force: true});
		}
	}
	/** A real one-page PDF, made by Ghostscript from a line of PostScript */
	async function realPdf(words) {
		const dir = await mkdtemp(path.join(tmpdir(), 'pdfa-test-'));
		try {
			await writeFile(path.join(dir, 't.ps'), `%!PS\n/Helvetica findfont 24 scalefont setfont 72 700 moveto (${words}) show showpage\n`);
			await runProgram('gs', ['-q', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pdfwrite', `-sOutputFile=${path.join(dir, 'in.pdf')}`, path.join(dir, 't.ps')]);
			return new Uint8Array(await readFile(path.join(dir, 'in.pdf')));
		} finally {
			await rm(dir, {recursive: true, force: true});
		}
	}
	test('an ordinary PDF becomes one that declares PDF/A-2B with an output intent and keeps its words', async () => {
		const original = await realPdf('Findable words in the article');
		assert.equal(pdfaFacts(original).part, null);
		const calls = [];
		const made = await toPdfA(original, 'a.pdf', {title: 'Test article', run: async (program, args) => {
			if (program === 'gs' && (args.includes('-dPDFA=2') || args.includes('-dNODISPLAY'))) calls.push(args);
			return runProgram(program, args);
		}});
		assert.equal(calls.length, 3, 'conversion and both page counts');
		for (const args of calls) {
			assert.ok(args.includes('-dSAFER'));
			assert.ok(!args.includes('-dNOSAFER'));
			assert.ok(args.some((arg) => arg.startsWith('--permit-file-read=')));
		}
		assert.ok(calls[0].includes('-dWriteObjStms=false'), 'keep output-intent dictionary inspectable on Ghostscript 10.03+');
		assert.equal(made.facts.part, 2);
		assert.equal(made.facts.conformance, 'B');
		assert.equal(made.facts.outputIntent, true);
		assert.ok(isPdfBytes(made.bytes));
		assert.match(await wordsIn(made.bytes), /Findable words in the article/);
		if (tools.verapdf) assert.equal(made.validated.valid, true);
		else assert.ok(made.notes.some((n) => /veraPDF is not installed/.test(n)));
	});
	test('a file that is already PDF/A converts again without harm', async () => {
		const once = await toPdfA(await realPdf('Again'), 'a.pdf');
		const twice = await toPdfA(once.bytes, 'a.pdf');
		assert.equal(twice.facts.part, 2);
	});
	test('a Word file becomes PDF/A-2B through LibreOffice, and keeps its words', {skip: tools.libreoffice ? false : 'LibreOffice is not installed here'}, async () => {
		const dir = await mkdtemp(path.join(tmpdir(), 'pdfa-word-'));
		try {
			await writeFile(path.join(dir, 'paper.html'), '<html><body><h1>Trial of a thing</h1><p>The unmistakable sentence about methods.</p></body></html>');
			await runProgram('soffice', ['--headless', '--norestore', `-env:UserInstallation=file://${dir}/p`, '--convert-to', 'docx:MS Word 2007 XML', '--outdir', dir, path.join(dir, 'paper.html')]);
			const docx = new Uint8Array(await readFile(path.join(dir, 'paper.docx')));
			assert.equal(docx[0], 0x50, 'a real .docx (a zip) was made for the test');
			const made = await toPdfA(docx, 'paper.docx', {title: 'Trial'});
			assert.equal(made.facts.part, 2);
			assert.equal(made.facts.outputIntent, true);
			assert.ok(made.notes.some((n) => /LibreOffice/.test(n)));
			assert.match(await wordsIn(made.bytes), /unmistakable sentence about methods/);
		} finally {
			await rm(dir, {recursive: true, force: true});
		}
	});
	test('a damaged PDF is refused with a reason, not passed through', async () => {
		const original = await realPdf('Damage');
		const cut = original.subarray(0, Math.floor(original.length / 3));
		await assert.rejects(toPdfA(cut, 'a.pdf'), /could not convert the file cleanly|page count/);
	});
});
