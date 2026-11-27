// Manuscript files, kept in a folder. The same database rules as on a hosted
// service decide who may add or open each one.
import {writeFile, rename, rm, mkdir, readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {looksLike} from '../app/filetype.js';
import {Refused} from './accounts.mjs';

// Two identifiers and nothing else, so a path can never leave the folder
const PLACE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function files({db, dataDir, asUser, own, exclusive}) {
	const folder = path.join(dataDir, 'files');
	const place = (value) => {
		if (!PLACE.test(value ?? '')) throw new Refused('not a file place');
		return path.join(folder, ...value.split('/'));
	};
	const arriving = new Set();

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

		async upload(userId, at, bytes) {
			const extension = await this.slot(userId, at);
			if (!bytes.length) throw new Refused('the file is empty');
			if (!looksLike(bytes, extension)) {
				throw new Refused(`this file does not look like a real ${extension.toUpperCase()} file`);
			}
			if (arriving.has(at)) throw new Refused('this file is already arriving', 409);
			arriving.add(at);
			try {
				await exclusive(async () => {
					// Asked again in turn: another upload may just have filled the place
					await this.slot(userId, at);
					const target = place(at);
					await mkdir(path.dirname(target), {recursive: true});
					await writeFile(`${target}.part`, bytes, {flush: true});
					await rename(`${target}.part`, target);
					try {
						await db.transaction(async (tx) => {
							await tx.query('select public.store_record_upload($1, $2, $3)',
								[at, bytes.length, createHash('sha256').update(bytes).digest('hex')]);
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
				arriving.delete(at);
			}
		},

		async download(userId, at) {
			const target = place(at);
			// The file store's own read rules answer
			const seen = await asUser(userId,
				`select 1 from storage.objects where bucket_id = 'papers' and name = $1`, [at]);
			if (!seen.length) throw new Refused('not allowed', 403);
			try {
				return await readFile(target);
			} catch (error) {
				if (error.code === 'ENOENT') throw new Refused('the file is missing', 404);
				throw error;
			}
		},
		tidy: () => exclusive(tidy),
	};
}
