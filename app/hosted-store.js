// The hosted adapter: the same four verbs as store.js (select, rpc, upload,
// download), spoken to a Supabase style service over plain web requests.
import {TABLES, DATE_COLUMNS, JSON_ARGUMENTS, TABLE_FUNCTIONS} from './schema.js';
import {MAX_STORED_BYTES} from './filetype.js';
import {refusal, ServiceError} from './hosted-auth.js';

const PAGE = 1000;
const BUCKET = 'papers';
// Functions that can return more rows than one answer holds, and their order
const PAGED = {imported_articles: 'source_id', journal_people: null, reviewer_choices: null,
	withheld_submissions: null};

const name = (value) => {
	if (!/^[a-z_]+$/.test(value)) throw new Error(`bad name: ${value}`);
	return value;
};

function withDates(row) {
	for (const [key, value] of Object.entries(row)) {
		if (DATE_COLUMNS.has(key) && typeof value === 'string') row[key] = new Date(value);
	}
	return row;
}

export function createStore({url, key, auth, fetch = globalThis.fetch}) {
	/** One request as the signed-in person, or as a visitor */
	async function send(path, {method = 'GET', headers = {}, body} = {}) {
		let token = await auth.token();
		const go = () => fetch(`${url}${path}`, {method, body,
			headers: {apikey: key, Authorization: `Bearer ${token ?? key}`, ...headers}});
		let response = await go();
		// The computer's clock may be wrong: renew once if the service says so
		if (response.status === 401 && token) {
			token = await auth.refresh(token);
			response = await go();
		}
		if (!response.ok) throw await refusal(response);
		return response;
	}

	/** Collects every row of an answer that arrives in parts */
	async function every(path, query, options = {}) {
		const rows = [];
		for (;;) {
			const parameters = new URLSearchParams(query);
			parameters.set('limit', String(PAGE));
			parameters.set('offset', String(rows.length));
			const response = await send(`${path}?${parameters}`,
				{...options, headers: {...options.headers, Prefer: 'count=exact'}});
			const part = await response.json();
			if (!Array.isArray(part)) throw new ServiceError('the service sent an unexpected answer', 502);
			rows.push(...part);
			// "0-999/2400": the figure after the stroke is how many there are in all
			const total = Number(response.headers.get('content-range')?.split('/')[1]);
			if (!Number.isInteger(total)) throw new ServiceError('the service did not say how many rows there are', 502);
			if (rows.length >= total) return rows;
			if (!part.length) throw new ServiceError('the list changed while it was being read; try again', 409);
		}
	}

	async function select(table, where = {}) {
		if (!Object.hasOwn(TABLES, table)) throw new Error(`bad name: ${table}`);
		const query = [['select', '*'], ['order', TABLES[table].join(',')],
			...Object.entries(where).map(([column, value]) => [name(column), `eq.${value}`])];
		return (await every(`/rest/v1/${table}`, query)).map(withDates);
	}

	async function rpc(fn, args = {}) {
		const sent = Object.fromEntries(Object.entries(args).map(([argument, value]) =>
			// The local store takes JSON as text; this service takes it as it is
			[name(argument), JSON_ARGUMENTS.has(argument) && typeof value === 'string' ? JSON.parse(value) : value]));
		const path = `/rest/v1/rpc/${name(fn)}`;
		const options = {method: 'POST', body: JSON.stringify(sent),
			headers: {'Content-Type': 'application/json'}};
		if (Object.hasOwn(PAGED, fn)) {
			const query = PAGED[fn] ? [['order', PAGED[fn]]] : [];
			return (await every(path, query, options)).map(withDates);
		}
		const body = await (await send(path, options)).text();
		const value = body ? JSON.parse(body) : undefined;
		if (!TABLE_FUNCTIONS.has(fn)) return value;
		// A list of single values arrives bare; give it the shape of rows
		return value.map((row) => (typeof row === 'object' ? withDates(row) : {[fn]: row}));
	}

	async function upload(path, bytes) {
		if (!bytes.length) throw new Error('the file is empty');
		if (bytes.length > MAX_STORED_BYTES) throw new Error('the file is larger than 20 MB');
		await send(`/functions/v1/upload?path=${encodeURIComponent(path)}`,
			{method: 'POST', body: bytes, headers: {'Content-Type': 'application/octet-stream'}});
	}

	async function download(path) {
		const place = path.split('/').map(encodeURIComponent).join('/');
		let response;
		try {
			response = await send(`/storage/v1/object/authenticated/${BUCKET}/${place}`);
		} catch (error) {
			// A file you may not see and a file that is not there answer alike
			if (/not.?found/i.test(error.message)) throw new Error('not allowed');
			throw error;
		}
		return new Uint8Array(await response.arrayBuffer());
	}

	return {get userId() {
		return auth.user()?.id ?? null;
	}, select, rpc, upload, download};
}
