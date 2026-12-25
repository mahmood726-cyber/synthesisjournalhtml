// Makes PDF/A files, which PubMed Central prefers, with programs on this machine: Ghostscript turns a
// PDF into PDF/A-2b, and LibreOffice turns a Word or OpenDocument file into one. Nothing is sent
// anywhere. veraPDF, the industry's validator, checks the result when it is installed; without it the
// program still checks what it can see itself, and says that this is less.
//   node server/main.mjs pdfa <file> [out.pdf]     converts a .pdf, .docx, .doc, .odt or .rtf
//
// A converted file is never trusted: it is read again and must say it is PDF/A, carry the colour
// profile PDF/A needs, and (with veraPDF) pass. A file that fails is not returned as a success.
import {access, mkdtemp, readdir, readFile, rm, writeFile, copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runProgram} from './pmc-check.mjs';

const MOST_BYTES = 200 * 1024 * 1024;
const WORD = new Set(['.docx', '.doc', '.odt', '.rtf']);
const ICC_FOLDERS = ['/usr/share/color/icc/ghostscript', '/usr/share/ghostscript'];
const VERA = ['verapdf', '/opt/verapdf/verapdf'];

const isPdf = (b) => b.length > 8 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;
const text = (bytes) => new TextDecoder('latin1').decode(bytes);

/** What a PDF says about itself, read from its own bytes. Not a validation: veraPDF does that. */
export function pdfaFacts(bytes) {
	const raw = text(bytes);
	// Written as an element or as an attribute, in either kind of quote (Ghostscript uses single quotes)
	const part = /<pdfaid:part>\s*(\d)\s*<\/pdfaid:part>|pdfaid:part=["'](\d)["']/.exec(raw);
	const conformance = /<pdfaid:conformance>\s*([A-Za-z])\s*<\/pdfaid:conformance>|pdfaid:conformance=["']([A-Za-z])["']/.exec(raw);
	return {
		isPdf: isPdf(bytes),
		part: part ? Number(part[1] ?? part[2]) : null,
		conformance: conformance ? (conformance[1] ?? conformance[2]).toUpperCase() : null,
		outputIntent: /\/OutputIntents?\b/.test(raw) && /GTS_PDFA\d/.test(raw),
		encrypted: /\/Encrypt\b/.test(raw),
	};
}

/** Which of the programs are here */
export async function converters({run = runProgram} = {}) {
	const has = (program, args) => run(program, args).then((r) => r.code === 0, () => false);
	const vera = [];
	for (const program of VERA) if (await has(program, ['--version'])) vera.push(program);
	return {ghostscript: await has('gs', ['--version']), libreoffice: await has('soffice', ['--version']), verapdf: vera[0] ?? null};
}

const PROBLEM = /\bError\b|repair|Couldn't|could not|damaged|corrupt|xref|truncat|premature|Unrecoverable/i;

/** The number of pages, counted by Ghostscript itself; null when it cannot be told */
async function pageCount(file, run) {
	const done = await run('gs', ['-q', '-dNODISPLAY', '-dSAFER', `--permit-file-read=${file}`, '-dBATCH', '-dNOPAUSE', '-c',
		`(${file.replace(/[()\\]/g, '')}) (r) file runpdfbegin pdfpagecount = quit`]);
	const n = Number(String(done.stdout).trim().split(/\s+/).pop());
	return done.code === 0 && Number.isInteger(n) && n > 0 ? n : null;
}

async function iccProfile(find = readdir) {
	for (const folder of ICC_FOLDERS) {
		const names = await find(folder, {recursive: true}).catch(() => []);
		const found = names.find((n) => /(^|[\\/])srgb\.icc$/i.test(n));
		if (found) return path.join(folder, found);
	}
	return null;
}

/** The small PostScript file that tells Ghostscript which colour profile to attach as the output intent */
export function definitionFile(profile, title = 'Article') {
	if (/[()\\\r\n]/.test(profile)) throw new Error('the colour profile has a character in its path that is not allowed');
	const safe = String(title).replace(/[()\\\r\n]/g, ' ').slice(0, 200);
	return `%!
[ /_objdef {icc_PDFA} /type /stream /OBJ pdfmark
[ {icc_PDFA} << /N 3 >> /PUT pdfmark
[ {icc_PDFA} (${profile}) (r) file /PUT pdfmark
[ /_objdef {OutputIntent_PDFA} /type /dict /OBJ pdfmark
[ {OutputIntent_PDFA} << /Type /OutputIntent /S /GTS_PDFA1 /DestOutputProfile {icc_PDFA}
  /OutputConditionIdentifier (sRGB) /Info (${safe}) >> /PUT pdfmark
[ {Catalog} << /OutputIntents [ {OutputIntent_PDFA} ] >> /PUT pdfmark
`;
}

/** veraPDF's verdict on a file: {valid, failed, rules} or null when veraPDF is not installed */
export async function validate(file, {run = runProgram, program = null} = {}) {
	const tool = program ?? (await converters({run})).verapdf;
	if (!tool) return null;
	const done = await run(tool, ['--format', 'text', '--flavour', '2b', file]);
	const first = (done.stdout.split(/\r?\n/)[0] ?? '').trim();
	// veraPDF prints "PASS <file>" or "FAIL <file>"; anything else is not trusted as a pass
	const valid = /^PASS\b/.test(first);
	const failed = valid ? 0 : (/^FAIL\b/.test(first) ? 1 : null);
	return {valid, failed, summary: done.stdout.trim().slice(0, 4000)};
}

/**
 * Converts one file to PDF/A-2b.
 * @param {Uint8Array} bytes the file
 * @param {string} name its name, for the extension
 * @returns {Promise<{bytes: Uint8Array, facts: object, validated: object|null, notes: string[]}>}
 */
export async function toPdfA(bytes, name, {run = runProgram, title = 'Article'} = {}) {
	if (!bytes?.length || bytes.length > MOST_BYTES) throw new Error('the file is empty or larger than 200 MB');
	const extension = path.extname(String(name)).toLowerCase();
	const tools = await converters({run});
	const dir = await mkdtemp(path.join(tmpdir(), 'pdfa-'));
	const notes = [];
	try {
		let source = path.join(dir, 'in.pdf');
		if (WORD.has(extension)) {
			if (!tools.libreoffice) throw new Error('LibreOffice is not installed, so a Word file cannot be made into PDF/A. On Ubuntu: sudo apt-get install libreoffice-writer');
			const original = path.join(dir, `source${extension}`);
			await writeFile(original, bytes);
			const profile = {type: 'long', value: '2'};
			const filter = `pdf:writer_pdf_Export:${JSON.stringify({SelectPdfVersion: profile})}`;
			const out = path.join(dir, 'lo');
			const done = await run('soffice', ['--headless', '--norestore', `-env:UserInstallation=file://${dir}/profile`,
				'--convert-to', filter, '--outdir', out, original]);
			const made = (await readdir(out).catch(() => [])).find((n) => n.endsWith('.pdf'));
			if (done.code !== 0 || !made) throw new Error(`LibreOffice could not convert the file: ${done.stderr.trim().slice(0, 300)}`);
			await copyFile(path.join(out, made), source);
			notes.push('Converted from a word-processor file by LibreOffice (PDF/A-2b).');
		} else if (extension === '.pdf' || isPdf(bytes)) {
			if (!isPdf(bytes)) throw new Error('the file is not a PDF');
			await writeFile(source, bytes);
		} else {
			throw new Error('only .pdf, .docx, .doc, .odt and .rtf files can be converted');
		}
		if (pdfaFacts(await readFile(source)).encrypted) throw new Error('the PDF is protected with a password or restrictions; remove them first');

		if (!tools.ghostscript) throw new Error('Ghostscript is not installed, so PDF/A cannot be made. On Ubuntu: sudo apt-get install ghostscript');
		const profile = await iccProfile();
		if (!profile) throw new Error('Ghostscript’s sRGB colour profile was not found');
		const definition = path.join(dir, 'PDFA_def.ps');
		await writeFile(definition, definitionFile(profile, title));
		const target = path.join(dir, 'out.pdf');
		const done = await run('gs', ['-dPDFA=2', '-dBATCH', '-dNOPAUSE', '-dQUIET', '-dSAFER', `--permit-file-read=${profile}`, '-sColorConversionStrategy=RGB',
			// Ghostscript 10.03+ can compress the OutputIntent dictionary into object
			// streams; our deliberately simple byte-level fallback cannot inspect those.
			'-dWriteObjStms=false',
			'-sProcessColorModel=DeviceRGB', '-dPDFACompatibilityPolicy=1', '-dEmbedAllFonts=true', '-dSubsetFonts=true',
			'-dPDFSTOPONERROR', '-sDEVICE=pdfwrite', `-sOutputFile=${target}`, definition, source]);
		const result = await readFile(target).catch(() => null);
		// Ghostscript will quietly repair a damaged file and return what it could read, which may be
		// fewer pages. A conversion that reported any problem with the source is not used.
		const said = `${done.stderr}\n${done.stdout}`;
		if (done.code !== 0 || !result?.length || PROBLEM.test(said)) {
			throw new Error(`Ghostscript could not convert the file cleanly: ${said.trim().slice(0, 300)}`);
		}
		const before = await pageCount(source, run);
		const after = await pageCount(target, run);
		if (before === null || after === null || before !== after) {
			throw new Error(`the page count could not be confirmed (${before ?? '?'} before, ${after ?? '?'} after), so the converted file was not used`);
		}

		const facts = pdfaFacts(result);
		if (!facts.isPdf || facts.part !== 2 || facts.conformance !== 'B' || !facts.outputIntent) throw new Error('the converted file does not declare PDF/A, so it was not used');
		const validated = await validate(target, {run, program: tools.verapdf});
		if (validated && !validated.valid) throw new Error(`the converted file fails PDF/A validation: ${validated.summary.slice(0, 300)}`);
		if (!validated) notes.push('veraPDF is not installed, so the file was not fully validated; it says it is PDF/A-2b and carries the colour profile.');
		return {bytes: new Uint8Array(result), facts, validated, notes};
	} finally {
		await rm(dir, {recursive: true, force: true});
	}
}

export async function exists(file) {
	return access(file).then(() => true, () => false);
}
