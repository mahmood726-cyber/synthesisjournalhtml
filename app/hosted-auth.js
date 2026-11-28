// Sign-in on the hosted service: a link or a code sent by e-mail, no passwords.
// The link uses PKCE: it only works in the browser that asked for it, so nobody
// can sign you into their account by sending you a link.

const text = new TextEncoder();
const base64url = (bytes) => btoa(String.fromCharCode(...bytes))
	.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/** Keeps values in the browser, or only in memory if the browser refuses */
export function browserStorage(source = () => globalThis.localStorage) {
	const memory = new Map();
	return {
		get(key) {
			try {
				return source().getItem(key);
			} catch {
				return memory.get(key) ?? null;
			}
		},
		set(key, value) {
			memory.set(key, value);
			try {
				source().setItem(key, value);
			} catch { /* signed in until the page closes */ }
		},
		remove(key) {
			memory.delete(key);
			try {
				source().removeItem(key);
			} catch { /* nothing stored */ }
		},
	};
}

export class ServiceError extends Error {
	constructor(message, status, code) {
		super(message);
		this.name = 'ServiceError';
		this.status = status;
		this.code = code;
	}
}

/** Reads a refusal from any part of the service */
export async function refusal(response) {
	let body = {};
	try {
		body = await response.json();
	} catch { /* an error page, not data */ }
	const message = body.message ?? body.msg ?? body.error_description ?? body.error
		?? `the service answered ${response.status}`;
	return new ServiceError(String(message), response.status, body.error_code ?? body.code);
}

const ENDED = 'your sign-in has ended; sign in again';

export function createAuth({url, key, storage = browserStorage(), fetch = globalThis.fetch,
	now = Date.now, locks = globalThis.navigator?.locks}) {
	const SESSION = `pj.session.${url}`;
	const VERIFIER = `pj.verifier.${url}`;

	const read = () => {
		try {
			const value = JSON.parse(storage.get(SESSION));
			return value?.access_token && value.refresh_token && value.user?.id ? value : null;
		} catch {
			return null;
		}
	};

	async function post(path, body, token) {
		const response = await fetch(`${url}/auth/v1/${path}`, {method: 'POST',
			headers: {apikey: key, 'Content-Type': 'application/json',
				...(token ? {Authorization: `Bearer ${token}`} : {})},
			body: JSON.stringify(body)});
		if (!response.ok) throw await refusal(response);
		return response.status === 204 ? null : response.json().catch(() => null);
	}

	function keep(data) {
		if (!data?.access_token || !data.refresh_token || !data.user?.id) {
			throw new ServiceError('the service did not complete the sign-in', 502);
		}
		storage.set(SESSION, JSON.stringify({
			access_token: data.access_token,
			refresh_token: data.refresh_token,
			expires_at: Math.floor(now() / 1000) + (data.expires_in ?? 3600),
			user: {id: data.user.id, email: data.user.email ?? ''},
		}));
		storage.remove(VERIFIER);
	}

	let refreshing = null;
	/** Gets a new token; one at a time, also across tabs where the browser can */
	function refresh(stale) {
		const work = async () => {
			const session = read();
			if (!session) throw new ServiceError(ENDED, 401);
			// Another tab may have done it while this one waited
			if (session.access_token !== stale) return session.access_token;
			try {
				keep(await post('token?grant_type=refresh_token', {refresh_token: session.refresh_token}));
			} catch (error) {
				// A refused token is finished; a network or server fault is not
				if (error.status >= 400 && error.status < 500 && error.status !== 429) {
					storage.remove(SESSION);
					throw new ServiceError(ENDED, 401);
				}
				throw error;
			}
			return read().access_token;
		};
		refreshing ??= (locks ? locks.request(`pj.refresh.${url}`, work) : work())
			.finally(() => (refreshing = null));
		return refreshing;
	}

	return {
		user: () => read()?.user ?? null,

		/** The token to send, renewed if nearly spent; null for a visitor */
		async token() {
			const session = read();
			if (!session) return null;
			if (session.expires_at - now() / 1000 > 60) return session.access_token;
			return refresh(session.access_token);
		},
		refresh,

		async sendLink(email, returnTo) {
			const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
			const hash = await crypto.subtle.digest('SHA-256', text.encode(verifier));
			storage.set(VERIFIER, verifier);
			await post(`otp?redirect_to=${encodeURIComponent(returnTo)}`, {email, create_user: true,
				code_challenge: base64url(new Uint8Array(hash)), code_challenge_method: 's256'});
		},

		async useCode(email, code) {
			keep(await post('verify', {type: 'email', email, token: code}));
		},

		/**
		 * Completes a sign-in if this address is the one an e-mailed link leads to.
		 * Returns false when the address has nothing to do with signing in.
		 */
		async finishLink(address) {
			const at = new URL(address);
			const failed = at.searchParams.get('error_description')
				?? new URLSearchParams(at.hash.slice(1)).get('error_description');
			if (failed) {
				// Anyone can write an address, so its words are never shown
				throw new ServiceError(/expired/i.test(failed)
					? 'the link has expired. Ask for a new one' : 'the link did not work. Ask for a new one', 400);
			}
			const code = at.searchParams.get('code');
			if (!code) return false;
			const verifier = storage.get(VERIFIER);
			if (!verifier) {
				throw new ServiceError('open the link in the same browser you asked for it from, '
					+ 'or ask again and type the code from the e-mail', 400);
			}
			keep(await post('token?grant_type=pkce', {auth_code: code, code_verifier: verifier}));
			return true;
		},

		async signOut() {
			const session = read();
			storage.remove(SESSION);
			storage.remove(VERIFIER);
			if (!session) return;
			// Signed out here whatever the service answers
			await post('logout?scope=local', {}, session.access_token).catch(() => {});
		},
	};
}
