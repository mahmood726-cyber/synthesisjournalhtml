// Manuscript files, kept in a folder. The same database rules as on a hosted
// service decide who may add or open each one.
import {rename, rm, mkdir, open, stat, readFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import path from 'node:path';
import {looksLike} from '../app/filetype.js';
import {pdfText} from '../app/pdf-text.js';
import {coverSlot, coverRefusal, COVER_LIMITS} from '../app/cover-image.js';
import {Refused} from './accounts.mjs';

// Two identifiers and nothing else, so a path can never leave the folder
const PLACE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function files({db, dataDir, asUser, own, exclusive}) {
	const folder = path.join(dataDir, 'files');
	// Outside files/, so that a backup never holds half an upload
	const incoming = path.join(dataDir, 'arriving');
	const place = (value) => {
		if (!PLACE.test(value ?? '')) throw new Refused('not a file place');
		return path.join(folder, ...value.split('/'));
	};
	const arriving = new Set();

	/** Writes what `read` hands over to a new file; says how much, and what it was */
	async function keep(target, read) {
		const hash = createHash('sha256');
		const opening = [];
		let size = 0;
		await mkdir(incoming, {recursive: true});
		const file = await open(target, 'wx');
		try {
			await read(async (part) => {
				// The first bytes show what kind of file it is
				if (size < 4000) opening.push(part.subarray(0, 4000 - size));
				size += part.length;
				hash.update(part);
				await file.writeFile(part);
			});
			await file.sync();
		} finally {
			await file.close();
		}
		return {size, start: Buffer.concat(opening), sha: hash.digest('hex')};
	}

	/** Deletes contents whose record has gone */
	async function tidy() {
		const gone = (await own('select * from public.store_removed()')).map((r) => r.store_removed);
		for (const p of gone) await rm(place(p), {force: true});
		if (gone.length) {
			await own(`delete from storage.objects where bucket_id = 'papers' and name = any ($1)`, [gone]);
			await own('select public.store_forget($1)', [gone]);
		}
	}

	return {
		/** May this person fill this place? Asked before the file is read. */
		async slot(userId, at) {
			place(at);
			if (!userId) throw new Refused('sign in first', 401);
			const [{slot}] = await asUser(userId, 'select public.upload_slot($1) as slot', [at]);
			if (!slot) throw new Refused('not allowed', 403);
			return slot;
		},

		/**
		 * Takes one file piece by piece, so that it is never all in memory.
		 * @param {(take: (part: Buffer) => Promise<void>) => Promise<void>} read  hands over the pieces
		 * @param {() => Promise<unknown>} [still]  refuses if the person has since been signed out
		 */
		async upload(userId, at, read, still) {
			const extension = await this.slot(userId, at);
			// Claimed before anything is read, so that a place takes one file at a time
			if (arriving.has(at)) throw new Refused('this file is already arriving', 409);
			arriving.add(at);
			const held = path.join(incoming, randomUUID());
			try {
				const {size, start, sha} = await keep(held, read);
				if (!size) throw new Refused('the file is empty');
				const cover = coverSlot(extension);
				if (cover) {
					// Its headers can lie anywhere in it, so a cover is read whole
					const why = size > COVER_LIMITS.bytes ? 'a cover picture may be at most 5 MB'
						: coverRefusal(await readFile(held), cover);
					if (why) throw new Refused(why);
				} else if (!looksLike(start, extension)) {
					throw new Refused(`this file does not look like a real ${extension.toUpperCase()} file`);
				} else if (extension === 'pdf') {
					// The file readers get must be one search engines can use: Google Scholar reads PDFs of up to 5 MB, with text
					const [row] = await own('select kind from public.files where storage_path = $1', [at]);
					if (row?.kind === 'published') {
						if (size > 5 * 1024 * 1024) throw new Refused('the published PDF is larger than 5 MB, which Google Scholar does not read');
						if ((await pdfText(new Uint8Array(await readFile(held)))).searchable === false) {
							throw new Refused('this PDF has no text that search engines can read, only pictures of pages');
						}
					}
				}
				await exclusive(async () => {
					// Asked again in turn: much may have changed while the file arrived
					await still?.();
					await this.slot(userId, at);
					const target = place(at);
					await mkdir(path.dirname(target), {recursive: true});
					await rename(held, target);
					try {
						await db.transaction(async (tx) => {
							await tx.query('select public.store_record_upload($1, $2, $3)', [at, size, sha]);
							await tx.query(`insert into storage.objects (bucket_id, name) values ('papers', $1)
								on conflict do nothing`, [at]);
						});
					} catch (error) {
						await rm(target, {force: true});
						throw error;
					}
					await tidy();
				});
			} finally {
				// Still there only if something went wrong
				await rm(held, {force: true}).catch(() => {});
				arriving.delete(at);
			}
		},

		async download(userId, at) {
			const target = place(at);
			// The file store's own read rules answer
			const seen = await asUser(userId,
				`select 1 from storage.objects where bucket_id = 'papers' and name = $1`, [at]);
			if (!seen.length) throw new Refused('not allowed', 403);
			const found = await stat(target).catch((error) => {
				if (error.code === 'ENOENT') throw new Refused('the file is missing', 404);
				throw error;
			});
			// Read only as fast as it is taken
			return {size: found.size, open: () => createReadStream(target)};
		},
		tidy: () => exclusive(tidy),
	};
}
