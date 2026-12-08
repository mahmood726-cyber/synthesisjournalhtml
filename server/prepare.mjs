// What the server makes ready when every report on a manuscript is content
// (docs/automation.md): the full text read from the Word file, a PDF for readers
// where the converters are installed, and a proof for the authors. It publishes
// nothing. Whatever it cannot do is written down for the editor to do by hand.
import {mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import path from 'node:path';
import {readDocx} from '../app/fulltext/docx.js';
import {validateFullText} from '../app/fulltext/model.js';
import {pdfText} from '../app/pdf-text.js';
import {packed} from './screening-store.mjs';
import {toPdfA} from './pdfa.mjs';

const PLACE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const short = (error) => String(error.message).slice(0, 300);

/**
 * @param {object} options
 * @param {{own: Function, dataDir: string}} options.data  from openDatabase
 * @param {typeof toPdfA} [options.convert]
 */
export function preparation({data, convert = toPdfA}) {
	const folder = (submission) => path.join(data.dataDir, 'files', submission);

	/** Keeps the bytes, then records them; removed again if the record refuses */
	async function keep(submission, parts, record) {
		await mkdir(folder(submission), {recursive: true});
		for (const part of parts) await writeFile(path.join(folder(submission), part.id), part.bytes, {flag: 'wx'});
		let kept = false;
		try {
			kept = await record();
		} finally {
			if (!kept) for (const part of parts) await rm(path.join(folder(submission), part.id), {force: true});
		}
		return kept;
	}

	async function text(wanted, manuscript, notes) {
		if (wanted.extension !== 'docx') {
			notes.push('No full text was made: the manuscript is not a Word (.docx) file.');
			return;
		}
		const made = await readDocx(manuscript);
		const problems = validateFullText(made.fullText);
		if (problems.length) {
			notes.push(`No full text was made: ${problems.slice(0, 3).join(' ')}`);
			return;
		}
		const figures = [...made.files].map(([name, bytes]) => ({name, id: randomUUID(), bytes}));
		const saved = await keep(wanted.submission_id, figures, async () => (await data.own(
			'select app.system_prepared_text($1, $2, $3::jsonb, $4::jsonb) as done',
			[wanted.submission_id, wanted.round, packed(made.fullText),
				packed(figures.map((f) => ({name: f.name, id: f.id, bytes: f.bytes.length, sha256: sha(f.bytes)})))]))[0].done);
		if (!saved) notes.push('No full text was saved; add it from the manuscript’s page.');
		else if (made.problems.length) {
			notes.push(`Check the full text against the manuscript: ${made.problems.slice(0, 5).join(' ')}`.slice(0, 1000));
		}
	}

	async function file(wanted, manuscript, notes) {
		let bytes;
		if (wanted.extension === 'pdf') bytes = manuscript;
		else {
			const made = await convert(manuscript, `manuscript.${wanted.extension}`);
			bytes = made.bytes;
			notes.push('The file for readers was made from the manuscript as the authors sent it. Read it before publishing.');
		}
		if (bytes.length > 5 * 1024 * 1024) throw new Error('the PDF is larger than 5 MB');
		if ((await pdfText(new Uint8Array(bytes))).searchable === false) throw new Error('the PDF has no readable text');
		const id = randomUUID();
		await keep(wanted.submission_id, [{id, bytes}], async () => (await data.own(
			'select app.system_prepared_file($1, $2, $3, $4, $5) as done',
			[wanted.submission_id, wanted.round, id, bytes.length, sha(bytes)]))[0].done);
	}

	async function one(wanted) {
		const notes = [];
		const part = async (what, work) => {
			try {
				await work();
			} catch (error) {
				notes.push(`${what}: ${short(error)}`);
			}
		};
		if (!PLACE.test(wanted.path)) return;
		let manuscript;
		await part('The manuscript could not be read', async () => {
			manuscript = new Uint8Array(await readFile(path.join(data.dataDir, 'files', ...wanted.path.split('/'))));
		});
		if (manuscript) {
			if (!wanted.has_text) await part('No full text was made', () => text(wanted, manuscript, notes));
			if (!wanted.has_file) {
				await part('No file for readers was made, so upload the PDF by hand', () => file(wanted, manuscript, notes));
			}
		}
		await part('No proof was sent', async () => {
			const [{why}] = await data.own('select app.system_prepared_proof($1, $2) as why',
				[wanted.submission_id, wanted.round]);
			if (why) notes.push(why);
		});
		await data.own('select app.system_prepared($1, $2, $3::jsonb)', [wanted.submission_id, wanted.round, packed(notes)]);
	}

	return {one};
}
