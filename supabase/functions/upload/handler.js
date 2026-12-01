// The only way into the file store. It asks the database, with the person's own
// sign-in, whether they may fill this place; checks what arrived; stores it; and
// records its size and fingerprint. Plain JavaScript so the tests can run it.
import {TYPES, IMAGE_TYPES, APPENDIX_TYPES, MAX_STORED_BYTES, looksLike} from '../../../app/filetype.js';
import {COVER_TYPES, coverSlot, coverRefusal} from '../../../app/cover-image.js';

const PATH = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BUCKET = 'papers';
// No cookies are used, so allowing any site to call gives that site nothing
const CORS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
	'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const answer = (status, body) => new Response(JSON.stringify(body),
	{status, headers: {...CORS, 'Content-Type': 'application/json'}});
const refuse = (status, message) => answer(status, {message});

/** Reads the body, giving up as soon as it is too large; null if it is */
async function readBody(request) {
	const parts = [];
	let size = 0;
	for await (const part of request.body ?? []) {
		size += part.length;
		if (size > MAX_STORED_BYTES) return null;
		parts.push(part);
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		bytes.set(part, at);
		at += part.length;
	}
	return bytes;
}

export function createHandler({url, secretKey, fetch = globalThis.fetch, log = console.error}) {
	const service = {apikey: secretKey, Authorization: `Bearer ${secretKey}`};
	const rpc = (fn, args, headers) => fetch(`${url}/rest/v1/rpc/${fn}`, {method: 'POST',
		headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(args)});
	const remove = (paths) => fetch(`${url}/storage/v1/object/${BUCKET}`, {method: 'DELETE',
		headers: {...service, 'Content-Type': 'application/json'},
		body: JSON.stringify({prefixes: paths})});

	/** Deletes contents whose record has gone. Failing here harms no upload. */
	async function tidy() {
		const listed = await rpc('store_removed', {}, service);
		if (!listed.ok) throw new Error(`listing removed files: ${listed.status}`);
		const paths = await listed.json();
		if (!paths.length) return;
		const removed = await remove(paths);
		if (!removed.ok) throw new Error(`deleting removed files: ${removed.status}`);
		await rpc('store_forget', {p_paths: paths}, service);
	}

	async function store(request) {
		const authorization = request.headers.get('authorization') ?? '';
		if (!authorization.startsWith('Bearer ')) return refuse(401, 'sign in first');
		const path = new URL(request.url).searchParams.get('path') ?? '';
		if (!PATH.test(path)) return refuse(400, 'not a file place');

		/** What this person may put at this place now, or the answer that refuses them */
		async function permitted() {
			const asked = await rpc('upload_slot', {p_path: path},
				{apikey: request.headers.get('apikey') ?? '', Authorization: authorization});
			if (asked.status === 401) return {refused: refuse(401, 'sign in again')};
			if (asked.status === 403) return {refused: refuse(403, 'not allowed')};
			if (!asked.ok) throw new Error(`checking permission: ${asked.status}`);
			const extension = await asked.json();
			return extension ? {extension} : {refused: refuse(403, 'not allowed')};
		}

		// Asked before reading the file, so that strangers cannot make us do work
		const {extension, refused} = await permitted();
		if (refused) return refused;

		const bytes = await readBody(request);
		if (!bytes) return refuse(413, 'the file is larger than 20 MB');
		if (!bytes.length) return refuse(400, 'the file is empty');
		// A cover's place says so, and has limits of its own
		const cover = coverSlot(extension);
		if (cover) {
			const why = coverRefusal(bytes, cover);
			if (why) return refuse(400, why);
		} else if (!looksLike(bytes, extension)) {
			return refuse(400, `this file does not look like a real ${extension.toUpperCase()} file`);
		}
		const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
			(b) => b.toString(16).padStart(2, '0')).join('');

		// Asked again: a slow upload can outlast the permission to make it
		const still = await permitted();
		if (still.refused) return still.refused;
		if (still.extension !== extension) return refuse(403, 'not allowed');

		// Never overwrites: a second arrival at the same place is refused
		const stored = await fetch(`${url}/storage/v1/object/${BUCKET}/${path}`, {method: 'POST',
			headers: {...service, 'Content-Type': cover ? COVER_TYPES[cover] : TYPES[extension] ?? IMAGE_TYPES[extension]
					?? APPENDIX_TYPES[extension],
				'x-upsert': 'false'},
			body: bytes});
		if (!stored.ok) {
			const detail = await stored.text();
			if (stored.status === 409 || /already exists|duplicate/i.test(detail)) {
				return refuse(409, 'a file already arrived here; choose your file again');
			}
			throw new Error(`storing: ${stored.status} ${detail}`);
		}
		// If no clear answer comes back, the record may exist, so the contents stay:
		// a file without a record is harmless, a record without its file is not
		const recorded = await rpc('store_record_upload',
			{p_path: path, p_bytes: bytes.length, p_sha256: sha256}, service);
		if (!recorded.ok) {
			const detail = await recorded.text();
			// Refused outright: contents without a record are of no use to anyone
			if (recorded.status >= 400 && recorded.status < 500) await remove([path]);
			if (/not allowed/.test(detail)) return refuse(403, 'not allowed');
			throw new Error(`recording: ${recorded.status} ${detail}`);
		}
		await tidy().catch((error) => log(error));
		return answer(200, {stored: true});
	}

	return async (request) => {
		if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
		if (request.method !== 'POST') return refuse(405, 'POST only');
		try {
			return await store(request);
		} catch (error) {
			log(error);
			return refuse(502, 'the file could not be stored; try again');
		}
	};
}
