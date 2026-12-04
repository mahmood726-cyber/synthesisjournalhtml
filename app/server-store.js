// The screens' side of the self-contained server: the same four verbs as the
// other stores, plus accounts.
import {DATE_COLUMNS} from './schema.js';
import {MAX_STORED_BYTES} from './filetype.js';
import {browserStorage, ServiceError, refusal} from './hosted-auth.js';

function withDates(value) {
	if (!Array.isArray(value)) return value;
	for (const row of value) {
		for (const [key, item] of Object.entries(row ?? {})) {
			if (DATE_COLUMNS.has(key) && typeof item === 'string') row[key] = new Date(item);
		}
	}
	return value;
}

export function createServerSite({base = '', storage = browserStorage(), fetch = globalThis.fetch.bind(globalThis)} = {}) {
	const KEY = 'pj.server.session';
	const read = () => {
		try {
			const value = JSON.parse(storage.get(KEY));
			return value?.token && value.user?.id ? value : null;
		} catch {
			return null;
		}
	};
	const keep = (session) => storage.set(KEY, JSON.stringify({token: session.token, user: session.user}));

	async function send(route, {method = 'POST', input, bytes} = {}) {
		const session = read();
		const response = await fetch(`${base}/api/${route}`, {method,
			headers: {
				...(session ? {Authorization: `Bearer ${session.token}`} : {}),
				...(input ? {'Content-Type': 'application/json'} : {}),
				...(bytes ? {'Content-Type': 'application/octet-stream'} : {}),
			},
			body: bytes ?? (input && JSON.stringify(input))});
		if (!response.ok) {
			// The server no longer knows this sign-in
			if (response.status === 401 && session && read()?.token === session.token) storage.remove(KEY);
			throw await refusal(response);
		}
		return response;
	}
	const ask = async (route, input = {}) => (await send(route, {input})).json();

	const auth = {
		user: () => read()?.user ?? null,
		signIn: async (email, password) => keep(await ask('sign-in', {email, password})),
		async signOut() {
			// Signed out here even if the server cannot be reached
			await send('sign-out', {input: {}}).catch(() => {});
			storage.remove(KEY);
		},
		setup: async (details) => keep(await ask('setup', details)),
		look: (token) => ask('link', {token}),
		accept: async (token, password) => keep(await ask('link/accept', {token, password})),
		changePassword: async (current, next) => keep(await ask('password', {current, next})),
		emailLink: (email) => ask('email-link', {email}),
		invite: (email, {role = 'author', name = ''} = {}) => ask('invite', {email, role, name}),
		usage: async () => (await ask('usage')).rows,
		// Keys for programs. Making one gives its text once: it is not kept here.
		keys: {
			list: async () => (await ask('keys')).keys,
			make: (password, {name, days, readOnly}) => ask('keys/make', {password, name, days, readOnly}),
			revoke: (id) => ask('keys/revoke', {id}),
		},
		// NLM's published checks over every published article, run on the server
		pmc: {
			status: () => ask('pmc/status'),
			check: (facts = {}) => ask('pmc/check', facts),
		},
		// PDF/A copies, made on the server by Ghostscript and LibreOffice
		pdfa: {
			status: () => ask('pdfa/status'),
			async convert(path) {
				const answer = await ask('pdfa/convert', {path});
				if (!answer.ok) return answer;
				return {...answer, bytes: Uint8Array.from(atob(answer.data), (c) => c.charCodeAt(0))};
			},
		},
		// Only this server sends to Crossref; it holds the account, the screens never do
		crossref: {
			status: () => ask('crossref/status'),
			send: (system, submission = null, kind = 'articles') => ask('crossref/send', {system, submission, kind}),
			check: (id) => ask('crossref/check', {id}),
			lookup: (submission, from = 0) => ask('crossref/lookup', {submission, from}),
		},
	};

	const store = {
		get userId() {
			return read()?.user.id ?? null;
		},
		select: async (table, where = {}) => withDates((await ask('select', {table, where})).rows),
		rpc: async (fn, args = {}) => withDates((await ask('rpc', {fn, args})).value),
		async upload(path, bytes) {
			if (!bytes.length) throw new ServiceError('the file is empty', 400);
			if (bytes.length > MAX_STORED_BYTES) throw new ServiceError('the file is larger than 20 MB', 400);
			await send(`file?path=${encodeURIComponent(path)}`, {method: 'PUT', bytes});
		},
		async download(path) {
			const response = await send(`file?path=${encodeURIComponent(path)}`, {method: 'GET'});
			return new Uint8Array(await response.arrayBuffer());
		},
	};

	const site = async () => {
		const response = await send('site', {method: 'GET'});
		return response.json();
	};

	return {auth, store, site};
}
