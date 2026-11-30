// Where unfinished and finished screening is kept until it has a place in the
// database: one file for each job under "screening" in the data folder. A file is
// written beside the old one and then moved into its place, so that stopping the
// program at any moment leaves either the old state or the new.
//
// The files hold manuscripts' text while they are being read, and reports that
// name unpublished work. Database backups do not include them.
import {readFile, writeFile, readdir, mkdir, rename, rm} from 'node:fs/promises';
import path from 'node:path';

const ID = /^(?:screen|review|revision)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-\d{1,4}$/;
const STATES = ['queued', 'reading', 'done', 'failed'];

/** What is remembered of each job without reading its file */
const summary = ({state, kind, submission, round, created, order}) => ({state, kind, submission, round, created, order});

export async function jobStore(dataDir, {log = console.log} = {}) {
	const folder = path.join(dataDir, 'screening', 'jobs');
	await mkdir(folder, {recursive: true, mode: 0o700});
	const index = new Map();
	const file = (id) => {
		if (!ID.test(id)) throw new Error('not a screening job');
		return path.join(folder, `${id}.json`);
	};
	const read = async (id) => {
		try {
			const job = JSON.parse(await readFile(file(id), 'utf8'));
			if (job.id !== id || job.format !== 1 || !STATES.includes(job.state)
				|| typeof job.answers !== 'object' || job.answers === null) throw new SyntaxError('not a job');
			return job;
		} catch (error) {
			if (error.code === 'ENOENT') return null;
			if (!(error instanceof SyntaxError)) throw error;
			// Set aside rather than deleted. Without its file a job counts as never done
			await rename(file(id), `${file(id)}.unreadable`);
			index.delete(id);
			log(`Screening: a job file could not be understood and was set aside (${id}).`);
			return null;
		}
	};
	for (const name of await readdir(folder)) {
		if (name.endsWith('.tmp')) await rm(path.join(folder, name), {force: true});
		else if (name.endsWith('.json') && ID.test(name.slice(0, -5))) {
			const job = await read(name.slice(0, -5));
			if (job) index.set(job.id, summary(job));
		}
	}

	let queue = Promise.resolve();
	/** Windows may hold a file for a moment after it was written */
	async function move(from, to) {
		for (let tries = 0; ; tries += 1) {
			try {
				return await rename(from, to);
			} catch (error) {
				if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
				await new Promise((resolve) => setTimeout(resolve, 25 * (tries + 1)));
			}
		}
	}

	return {
		index,
		read,
		write(job) {
			const text = JSON.stringify(job);
			const kept = summary(job);
			const turn = queue.then(async () => {
				const target = file(job.id);
				await writeFile(`${target}.tmp`, text, {mode: 0o600, flush: true});
				await move(`${target}.tmp`, target);
				index.set(job.id, kept);
			});
			queue = turn.catch(() => {});
			return turn;
		},
		/** Resolves when everything asked to be written has been */
		settled: () => queue,
	};
}
