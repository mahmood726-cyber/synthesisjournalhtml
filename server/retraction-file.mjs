// The Retraction Watch file the operator puts at the path named in the settings.
// Read once, kept in memory, and read again when the file on disk changes. If a
// newer file cannot be read, that is said, and nothing passes on the old copy.
import {readFile, stat} from 'node:fs/promises';
import {retractionIndex} from '../app/screen/retraction.js';

const MOST_BYTES = 400 * 1024 * 1024;
const stampOf = (found) => `${found.size}:${found.mtimeMs}:${found.ino}`;

/** @returns {() => Promise<{index: object|null, gap: {id: string, why: string}|null}>} */
export function retractionFile(file, {read = readFile} = {}) {
	let kept = null; // the last copy that could be read
	let failed = null; // so that a broken file is not read again and again
	const refused = (why) => ({index: kept?.index ?? null, gap: {id: 'retraction.unreadable',
		why: `The Retraction Watch file named in the settings ${why}.${
			kept ? ' The copy read earlier was used, which may be out of date.' : ''}`}});
	return async () => {
		if (!file) return {index: null, gap: null};
		let stamp;
		try {
			const found = await stat(file);
			stamp = stampOf(found);
			if (kept?.stamp === stamp) return {index: kept.index, gap: null};
			if (failed?.stamp === stamp) return refused(failed.why);
			if (found.size > MOST_BYTES) throw new Error('too large');
			const index = retractionIndex(await read(file, 'utf8'));
			if (stampOf(await stat(file)) !== stamp) return refused('changed while it was being read');
			kept = {stamp, index};
			return {index, gap: null};
		} catch (error) {
			if (!stamp) return refused('could not be found or opened');
			failed = {stamp, why: error.code ? 'could not be opened' : 'is not a complete Retraction Watch file'};
			return refused(failed.why);
		}
	};
}
