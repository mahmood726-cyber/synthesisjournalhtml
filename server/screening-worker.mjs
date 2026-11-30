// Runs apart from the server, in its own thread, so that reading files and
// comparing a manuscript with everything the journal holds does not stop the
// server answering. It reads files and runs the rules; it opens no database and
// no network connection.
import {parentPort} from 'node:worker_threads';
import {readFile, stat} from 'node:fs/promises';
import {readManuscript} from '../app/screen/read.js';
import {screen} from '../app/screen/report.js';
import {manuscript} from '../app/screen/text.js';
import {writingChecks} from '../app/screen/writing.js';
import {namesIn} from '../app/screen/names.js';
import {plainText} from '../app/fulltext/model.js';
import {retractionFile} from './retraction-file.mjs';

const MOST_KEPT = 80_000_000; // characters of other documents kept between jobs
const texts = new Map();
let held = 0;
let retraction = null;

async function readStored(file) {
	return readManuscript(new Uint8Array(await readFile(file.path)), file.extension);
}

/** The words of another document the journal holds; null where its file cannot be read */
async function textOf(file) {
	try {
		const found = await stat(file.path);
		const stamp = `${found.size}:${found.mtimeMs}`;
		const kept = texts.get(file.path);
		if (kept?.stamp === stamp) return kept.text;
		const read = await readStored(file);
		const text = read.fullText ? plainText(read.fullText) : read.pasted || null;
		if (held > MOST_KEPT) {
			texts.clear();
			held = 0;
		}
		texts.set(file.path, {stamp, text});
		held += text?.length ?? 0;
		return text;
	} catch {
		return null;
	}
}

/**
 * One version of a manuscript, from its files. What could not be read is listed:
 * reading something else in its place does not remove the gap.
 */
async function version({files, savedFullText, anonymousReview}) {
	const read = {};
	for (const [role, file] of Object.entries(files)) {
		if (!file) continue;
		try {
			read[role] = await readStored(file);
		} catch {
			read[role] = {fullText: null, pasted: '', unshown: null, note: 'The file could not be opened.',
				gaps: [{id: 'damaged', why: 'A stored file could not be opened.'}]};
		}
	}
	const usable = (r) => Boolean(r && (r.fullText || r.pasted.trim()));
	const gaps = [];
	const notes = [];
	const main = read.manuscript;
	if (!main) gaps.push({id: 'text', why: 'No manuscript file has arrived.'});
	else gaps.push(...main.gaps);
	if (read.anonymised && (anonymousReview || !usable(main)) && read.anonymised.gaps.length) {
		gaps.push({id: 'anonymised', why: `The file without names was not fully read. ${read.anonymised.gaps[0].why}`});
	}
	let source = usable(main) ? main : null;
	if (source) notes.push(source.note);
	else if (savedFullText) {
		source = {fullText: savedFullText, pasted: ''};
		notes.push('The checks read the saved full text, not the manuscript file.');
	} else if (usable(read.anonymised)) {
		source = read.anonymised;
		notes.push('The checks read the file without names, not the manuscript file.');
	}
	// Everything held in any of the files, for text written to steer a machine
	const held = Object.values(read).flatMap((r) => r.unshown?.all
		?? (r.pasted ? [{label: 'A file of this version', text: r.pasted}] : []));
	const unshown = held.length ? {all: held, hidden: Object.values(read).flatMap((r) => r.unshown?.hidden ?? [])} : null;
	return {fullText: source?.fullText ?? null, pasted: source?.pasted ?? '', unshown, gaps, notes, read};
}

async function screenJob(job) {
	const {record} = job;
	const mine = await version(record);
	if (!retraction || retraction.path !== job.retractionPath) {
		retraction = {path: job.retractionPath, load: retractionFile(job.retractionPath)};
	}
	const found = await retraction.load();
	let titleOnly = 0;
	const others = [];
	for (const other of job.others) {
		let body = other.fullText ? plainText(other.fullText) : null;
		if (!body && other.file) body = await textOf(other.file);
		if (!body) titleOnly += 1;
		// An unpublished manuscript is called by its mark alone; its words are
		// compared but never repeated
		others.push({id: other.id, kind: other.kind, title: other.title,
			label: other.mark ? `Manuscript [${other.mark}]` : `Published “${other.title}”`,
			text: `${other.title}\n${other.abstract}\n${body ?? ''}`});
	}
	const {doc, checks, report} = screen({title: record.title, abstract: record.abstract, keywords: record.keywords,
		fullText: mine.fullText, pasted: mine.pasted, unshown: mine.unshown, design: '', authors: record.authors,
		statements: record.statements, language: record.language, others, retractions: found.index});
	const notes = [...mine.notes];
	if (titleOnly) {
		notes.push(`${titleOnly} of ${others.length} other documents held here could be compared by title and abstract only: their text is in no form that is read.`);
	}
	return {doc, checks, report, gaps: [...mine.gaps, ...(found.gap ? [found.gap] : [])], notes};
}

/** The text of one or two versions, for the model alone: no rules are run */
async function documentsJob(job) {
	const out = [];
	for (const record of job.versions) {
		const mine = await version(record);
		// Where review is anonymous only the file without names is used, never the
		// other in its place: what the model quotes may be shown to reviewers
		const chosen = !record.preferAnonymised ? mine : mine.read.anonymised
			?? {fullText: null, pasted: '', gaps: [{id: 'anonymised', why: 'There is no file without names.'}]};
		const doc = manuscript({title: record.title, abstract: record.abstract, keywords: record.keywords,
			fullText: chosen.fullText, pasted: chosen.pasted});
		const concerns = writingChecks(doc, {unshown: mine.unshown})
			.filter((c) => ['writing.steering', 'writing.hidden'].includes(c.id) && c.result === 'review');
		out.push({doc, gaps: chosen.gaps,
			alsoHeld: (mine.unshown?.all ?? []).map((p) => p.text),
			tainted: concerns.length
				? 'The files hold hidden text or wording written to steer a machine reader; an editor should look first.' : null});
	}
	return {versions: out};
}

/** Whether the copy for reviewers names an author, wherever in the file */
async function namesJob(job) {
	const read = await readStored(job.file);
	if (read.gaps.length) return {read: false, found: []};
	const doc = manuscript({title: job.title, abstract: job.abstract, keywords: job.keywords,
		fullText: read.fullText, pasted: read.pasted});
	if (!doc.read) return {read: false, found: []};
	return {read: true, found: namesIn(doc, read.unshown?.all ?? [], job.authors)};
}

const JOBS = {screen: screenJob, documents: documentsJob, names: namesJob};

parentPort.on('message', async ({id, job}) => {
	try {
		parentPort.postMessage({id, result: await JOBS[job.type](job)});
	} catch (error) {
		// The message of a fault can repeat words of a manuscript, so only its kind is told
		parentPort.postMessage({id, error: `the checks failed (${error?.name ?? 'Error'}${error?.code ? ` ${error.code}` : ''})`});
	}
});
