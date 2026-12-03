// Runs PubMed Central's published checks over every article the journal has
// published: the JATS 1.3 DTD (with xmllint) and the NLM Style Checker (with
// xsltproc), both on this machine. Nothing is sent anywhere. The two NLM files are
// not part of this program: "pmc-tools" fetches them when the owner asks, and
// refuses them unless they are byte for byte the ones named here.
//
// This is a rehearsal. PubMed Central evaluates more than the XML (images, PDF,
// packaging, its Article Previewer, and the science), so a clean result here
// promises nothing about an application.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {makeVerbs} from '../app/sql-verbs.js';
import {jatsArticle, jatsNotice, figuresOf} from '../app/xml/jats.js';
import {pmcCheck} from '../app/xml/check.js';
import {kindOf, noticeHolder, packageName} from '../app/xml/common.js';

export const CHECKER_VERSION = '5.49';

/** The two files, from NLM, and what each must be */
export const TOOL_FILES = Object.freeze([
	{name: 'style.tar.gz', url: `https://cdn.ncbi.nlm.nih.gov/pmc/cms/files/nlm-style-${CHECKER_VERSION}.tar.gz`,
		sha256: 'b8fceac21a1438534bafdb81c54b9f57f4ade94aa5ab1eaa4d36e93bfa711b7b', into: 'style',
		unpack: (file, folder) => ['tar', ['-xzf', file, '-C', folder]]},
	{name: 'jats.zip', url: 'https://public.nlm.nih.gov/projects/jats/publishing/1.3/JATS-Publishing-1-3-MathML2-DTD.zip',
		sha256: '7f0a960cf33f0d37849c298f39c778f49f9d9d4f6d8226ea415aef7a845c7cc2', into: 'jats',
		unpack: (file, folder) => ['unzip', ['-q', file, '-d', folder]]},
]);
const DTD_FOLDER = ['jats', 'JATS-Publishing-1-3-MathML2-DTD'];
const DTD = 'JATS-journalpublishing1-3.dtd';
const STYLE = 'nlm-stylechecker.xsl';
const PROGRAMS = ['xsltproc', 'xmllint'];
const INSTALL = 'sudo apt-get install xsltproc libxml2-utils unzip';
const MOST_BYTES = 30 * 1024 * 1024;
/** Lines of one kind shown for one file; the count is always the whole count */
const SHOWN = 20;

export const toolsFolder = (dataDir) => path.join(dataDir, 'pmc-tools');

/** Runs a program without a shell; a failing exit is an answer, not an error */
export function runProgram(program, args, {cwd} = {}) {
	return new Promise((resolve, reject) => {
		execFile(program, args, {cwd, timeout: 120_000, maxBuffer: 20 * 1024 * 1024, windowsHide: true},
			(error, stdout, stderr) => {
				if (error && typeof error.code !== 'number') {
					return reject(Object.assign(new Error(`${program} could not be run`), {code: error.code, program}));
				}
				return resolve({code: error?.code ?? 0, stdout: String(stdout), stderr: String(stderr)});
			});
	});
}

async function stylesheet(folder) {
	const under = path.join(folder, 'style');
	const names = await readdir(under, {recursive: true}).catch(() => []);
	const found = names.find((n) => path.basename(n) === STYLE);
	return found ? path.join(under, found) : null;
}

/**
 * Whether the checks can run, and if not, what to do about it.
 * @returns {Promise<{ready: boolean, why: string[], xsl: string|null, dtd: string}>}
 */
export async function toolsFound(dataDir, {run = runProgram} = {}) {
	const folder = toolsFolder(dataDir);
	const dtd = path.join(folder, ...DTD_FOLDER);
	const why = [];
	const absent = [];
	for (const program of PROGRAMS) {
		await run(program, ['--version']).catch(() => absent.push(program));
	}
	if (absent.length) {
		why.push(`This computer lacks ${absent.join(' and ')}. ${process.platform === 'win32'
			? 'This check needs the Linux edition of the journal: it does not run on Windows.'
			: `On Ubuntu or Debian: ${INSTALL}`}`);
	}
	const xsl = await stylesheet(folder);
	const named = await access(path.join(dtd, DTD)).then(() => true, () => false);
	if (!xsl || !named) {
		why.push('NLM’s Style Checker and JATS definition have not been fetched. On the server: sudo plainjournal pmc-tools');
	}
	return {ready: !why.length, why, xsl, dtd};
}

/**
 * Fetches NLM's two files into the journal's data folder. Anything that is not
 * exactly the expected file is refused, and what was there before is kept.
 */
export async function fetchTools(dataDir, {fetch = globalThis.fetch, run = runProgram, files = TOOL_FILES,
	log = console.log} = {}) {
	await mkdir(dataDir, {recursive: true});
	const fresh = await mkdtemp(path.join(dataDir, 'pmc-tools-new-'));
	try {
		for (const file of files) {
			log(`Fetching ${file.url}`);
			const answer = await fetch(file.url, {signal: AbortSignal.timeout(120_000)});
			if (!answer.ok) throw new Error(`NLM answered ${answer.status} for ${file.url}`);
			const bytes = Buffer.from(await answer.arrayBuffer());
			if (bytes.length > MOST_BYTES || createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
				throw new Error(`${file.url} is not the expected file, so it was not used. NLM may have issued a new `
					+ 'version: update the journal program.');
			}
			const kept = path.join(fresh, file.name);
			await writeFile(kept, bytes);
			const into = path.join(fresh, file.into);
			await mkdir(into);
			const [program, args] = file.unpack(kept, into);
			const done = await run(program, args).catch((error) => {
				throw new Error(error.code === 'ENOENT' ? `This computer lacks ${program}. On Ubuntu or Debian: ${INSTALL}`
					: error.message);
			});
			if (done.code !== 0) throw new Error(`${file.name} could not be unpacked`);
			await rm(kept);
		}
		await rm(toolsFolder(dataDir), {recursive: true, force: true});
		await rename(fresh, toolsFolder(dataDir));
	} finally {
		await rm(fresh, {recursive: true, force: true});
	}
}

const ENTITY = {lt: '<', gt: '>', amp: '&', quot: '"', apos: '\''};
const readable = (markup) => markup.replace(/<tlink\b[\s\S]*?<\/tlink>/g, '').replace(/<[^>]*>/g, '')
	.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (all, hex, decimal, name) => {
		if (name) return ENTITY[name.toLowerCase()];
		const code = parseInt(hex ?? decimal, hex ? 16 : 10);
		return code <= 0x10ffff ? String.fromCodePoint(code) : all;
	}).replace(/\s+/g, ' ').trim();

/** What the Style Checker wrote into its copy of the file */
export function reported(output) {
	const found = {error: [], warning: []};
	for (const [, kind, words] of output.matchAll(/<(error|warning)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)) {
		found[kind].push(readable(words));
	}
	return {errors: found.error, warnings: found.warning};
}

/**
 * @param {{name: string, xml: string}[]} files
 * @param {{xsl: string, dtd: string}} tools  from toolsFound
 * @returns {Promise<{name, valid: boolean, invalid: string[], errors: string[], warnings: string[],
 *   failed: string|null}[]>}  "failed": a check that did not run, which is not a pass
 */
export async function checkXml(files, tools, {run = runProgram} = {}) {
	const work = await mkdtemp(path.join(tmpdir(), 'pj-pmc-'));
	try {
		// Both programs read the file beside the definition it names, in a copy, so
		// that nothing is written into the fetched files
		const beside = path.join(work, 'dtd');
		await cp(tools.dtd, beside, {recursive: true});
		const results = [];
		for (const {name, xml} of files) {
			try {
				const file = path.join(beside, 'under-check.xml');
				const out = path.join(work, 'out.xml');
				// The checker reads the definition kept beside the file, not the address the XML names
				await writeFile(file, xml.replace(/(<!DOCTYPE article PUBLIC "[^"]*") "[^"]*"/, `$1 "${DTD}"`));
				await rm(out, {force: true});
				const valid = await run('xmllint', ['--noout', '--nonet', '--dtdvalid', path.join(beside, DTD), file]);
				const style = await run('xsltproc', ['--nonet', '--stringparam', 'style', 'article', '-o', out, tools.xsl, file]);
				const written = style.code === 0 ? await readFile(out, 'utf8').catch(() => null) : null;
				const ran = Boolean(written?.includes('<article'));
				results.push({name, valid: valid.code === 0,
					invalid: valid.code === 0 ? [] : valid.stderr.split('\n').map((line) => line.replaceAll(file, name).trim())
						.filter((line) => line && !/^\^$/.test(line)).slice(0, SHOWN),
					...(ran ? reported(written) : {errors: [], warnings: []}),
					failed: ran ? null : 'The Style Checker did not finish for this file.'});
			} catch (error) {
				// One program that stops must not lose what the others found
				if (error.code === 'ENOENT') throw error;
				results.push({name, valid: false, invalid: [], errors: [], warnings: [],
					failed: 'The check did not finish for this file.'});
			}
		}
		return results;
	} finally {
		await rm(work, {recursive: true, force: true});
	}
}

/**
 * The files PubMed Central would be sent for everything published, read as any
 * visitor reads the journal.
 * @param {{language?: string, noticeLicence?: string}} [facts]  as on the
 *   "Indexing files" page
 */
export async function publishedFiles(data, {language = '', noticeLicence = ''} = {}) {
	const {select} = makeVerbs((sql, params) => data.asUser(null, sql, params));
	const [found] = await select('journals');
	if (!found) return [];
	const journal = {...found, language};
	const [articles, notices] = await Promise.all([
		select('articles', {journal_id: journal.id}), select('article_notices')]);
	// Oldest first; those published at the same moment, by title, so the list does not move
	articles.sort((a, b) => a.published_at - b.published_at || String(a.title).localeCompare(String(b.title)));
	const files = [];
	for (const article of articles) {
		// Others are served between one article and the next
		await new Promise(setImmediate);
		const add = (notice, make) => {
			const about = {title: article.title, notice: notice?.kind ?? null,
				figures: notice ? 0 : figuresOf(article.full_text).length,
				research: !notice && kindOf(article).jats === 'research-article'};
			try {
				const name = `${packageName(journal, article, notice)}.xml`;
				const {xml} = make();
				// Image files and the PDF are chosen when the package is made, not here
				const missing = pmcCheck(xml, {pdf: true, imagesLater: true})
					.filter((p) => p.level === 'must').map((p) => p.message);
				files.push({...about, name, xml, missing});
			} catch (error) {
				files.push({...about, name: article.submission_id, xml: null, missing: [],
					failed: `The file could not be made: ${error.message}`});
			}
		};
		add(null, () => jatsArticle({journal, article, notices,
			graphics: new Map(figuresOf(article.full_text).map((figure) => [figure.id, 'tif']))}));
		for (const notice of notices.filter((n) => n.submission_id === article.submission_id)) {
			add(notice, () => jatsNotice({journal: {...journal, copyright_holder: noticeHolder(found, notice)},
				article, notice, licence: noticeLicence || null}));
		}
	}
	return files;
}

/** Whether nothing at all was found against one file */
export const clean = (result) => !result.failed && result.valid && !result.errors.length && !result.missing.length;

/**
 * Everything published, checked.
 * @returns {Promise<{ready: false, why: string[]} | {ready: true, version: string, ran_at: string,
 *   research: number, files: object[], clean: number}>}
 */
export async function checkPublished(data, {facts, run = runProgram} = {}) {
	const tools = await toolsFound(data.dataDir, {run});
	if (!tools.ready) return {ready: false, why: tools.why};
	const made = await publishedFiles(data, facts);
	const checked = await checkXml(made.filter((f) => f.xml), tools, {run});
	const results = new Map(checked.map((r) => [r.name, r]));
	const files = made.map(({xml, ...file}) => {
		const result = {valid: false, invalid: [], errors: [], warnings: [], failed: null, ...file, ...results.get(file.name)};
		return {...result, errorCount: result.errors.length, warningCount: result.warnings.length,
			errors: result.errors.slice(0, SHOWN), warnings: result.warnings.slice(0, SHOWN), clean: clean(result)};
	});
	return {ready: true, version: CHECKER_VERSION, ran_at: new Date().toISOString(),
		research: files.filter((f) => f.research).length, files, clean: files.filter((f) => f.clean).length};
}
