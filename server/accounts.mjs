// Sign-in kept entirely on this server: passwords, sessions and one-time links.
import {randomBytes, randomUUID, scrypt, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';

const derive = promisify(scrypt);
// Cost 2^15: slow enough to make guessing expensive, quick enough for a person
const COST = {N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024};
const IDLE = '12 hours';
const LONGEST = '14 days';
const ADDRESS = /^[a-z0-9!#$&'*+/=^_`{|}~.-]+@[a-z0-9.-]+$/;

/** A refusal the person can be told about */
export class Refused extends Error {
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}

const sha = (token) => createHash('sha256').update(String(token)).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export function address(value) {
	const clean = String(value ?? '').trim().toLowerCase();
	if (clean.length > 254 || !ADDRESS.test(clean)) throw new Refused('check the e-mail address');
	return clean;
}

export function checkPassword(value) {
	if (typeof value !== 'string' || [...value].length < 10) {
		throw new Refused('use a password of at least 10 characters');
	}
	if (value.length > 200) throw new Refused('use a password of at most 200 characters');
	return value;
}

export async function hashPassword(password) {
	const salt = randomBytes(16);
	const key = await derive(password.normalize('NFC'), salt, 32, COST);
	return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function matches(password, stored) {
	const [, salt, key] = stored.split('$');
	const found = await derive(String(password).normalize('NFC'), Buffer.from(salt, 'base64'), 32, COST);
	return timingSafeEqual(found, Buffer.from(key, 'base64'));
}

/** Allows so many tries of one kind in a stretch of time */
export function limiter(most, minutes, now = Date.now) {
	const tries = new Map();
	return {
		take(key) {
			const since = now() - minutes * 60_000;
			const recent = (tries.get(key) ?? []).filter((t) => t > since);
			if (recent.length >= most) throw new Refused(`too many tries; wait ${minutes} minutes`, 429);
			recent.push(now());
			tries.set(key, recent);
			// Forget old keys so that the list cannot grow without end
			if (tries.size > 10_000) tries.delete(tries.keys().next().value);
		},
		forget: (key) => tries.delete(key),
	};
}

export function accounts({own, db}, {now} = {}) {
	// Per person and place, so that a stranger's wrong guesses do not lock out the
	// owner; and a wider limit per account against guessing from many places
	const guesses = limiter(8, 15, now);
	const everywhere = limiter(60, 15, now);
	// Compared against when no account exists, so both answers take as long
	const nobody = hashPassword(newToken());

	const byAddress = async (email) =>
		(await own('select id, email from auth.users where lower(trim(email)) = $1', [email]))[0];

	async function startSession(user) {
		const token = newToken();
		await own(`delete from local.sessions where seen_at < now() - interval '${IDLE}'
			or created_at < now() - interval '${LONGEST}'`);
		await own('insert into local.sessions (token_sha, user_id) values ($1, $2)', [sha(token), user.id]);
		return {token, user: {id: user.id, email: user.email}};
	}

	/** Makes an account with a proved address, inside a transaction */
	async function create(tx, email, hash) {
		const id = randomUUID();
		await tx.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, email]);
		await tx.query('insert into local.passwords (user_id, hash) values ($1, $2)', [id, hash]);
		return {id, email};
	}

	return {
		byAddress,
		create,
		startSession,

		any: async () => (await own('select 1 from local.passwords limit 1')).length > 0,

		/** Who holds this token, or null. Using it keeps it alive. */
		async session(token) {
			const [row] = await own(`
				update local.sessions s set seen_at = now() from auth.users u
				where s.token_sha = $1 and u.id = s.user_id
					and s.seen_at > now() - interval '${IDLE}' and s.created_at > now() - interval '${LONGEST}'
				returning u.id, u.email`, [sha(token)]);
			return row ?? null;
		},

		async signIn(emailTyped, password, from = '') {
			const email = address(emailTyped);
			guesses.take(`${from} ${email}`);
			everywhere.take(email);
			const user = await byAddress(email);
			const [kept] = user ? await own('select hash from local.passwords where user_id = $1', [user.id]) : [];
			const right = await matches(String(password ?? ''), kept?.hash ?? await nobody);
			if (!kept || !right) throw new Refused('the address or password is wrong', 403);
			guesses.forget(`${from} ${email}`);
			everywhere.forget(email);
			return startSession(user);
		},

		signOut: (token) => own('delete from local.sessions where token_sha = $1', [sha(token)]),

		async changePassword(userId, current, next) {
			guesses.take(userId);
			const [kept] = await own('select hash from local.passwords where user_id = $1', [userId]);
			if (!kept || !await matches(String(current ?? ''), kept.hash)) {
				throw new Refused('the present password is wrong', 403);
			}
			const hash = await hashPassword(checkPassword(next));
			await own('update local.passwords set hash = $2 where user_id = $1', [userId, hash]);
			// Everywhere else is signed out
			await own('delete from local.sessions where user_id = $1', [userId]);
			guesses.forget(userId);
		},

		/** A new one-time link; any earlier one for the same purpose stops working */
		async link(email, purpose, {role = null, name = null, invitedBy = null} = {}) {
			const token = newToken();
			const life = purpose === 'join' ? '7 days' : '1 hour';
			await own('delete from local.links where email = $1 and purpose = $2', [email, purpose]);
			await own(`insert into local.links (token_sha, email, purpose, expires_at, role, name, invited_by)
				values ($1, $2, $3, now() + interval '${life}', $4, $5, $6)`,
			[sha(token), email, purpose, role, name, invitedBy]);
			return token;
		},

		async look(token) {
			const [found] = await own(`select email, purpose from local.links
				where token_sha = $1 and used_at is null and expires_at > now()`, [sha(token)]);
			if (!found) throw new Refused('this link has been used or has run out; ask for a new one', 410);
			return found;
		},

		/**
		 * Uses a link: makes the account or replaces its password, then signs in.
		 * `grant`, if the invitation named a part to play, still has to be given.
		 */
		async accept(token, password) {
			const hash = await hashPassword(checkPassword(password));
			let grant = null;
			const user = await db.transaction(async (tx) => {
				// Marked first and in one step, so a link cannot be used twice
				const {rows: [link]} = await tx.query(`update local.links set used_at = now()
					where token_sha = $1 and used_at is null and expires_at > now()
					returning email, purpose, role, name, invited_by`, [sha(token)]);
				if (!link) throw new Refused('this link has been used or has run out; ask for a new one', 410);
				const {rows: [existing]} = await tx.query(
					'select id, email from auth.users where lower(trim(email)) = $1', [link.email]);
				if (link.purpose === 'join') {
					// A "join" link must never take over an account that exists
					if (existing) throw new Refused('this address already has an account; sign in instead', 409);
					if (link.role) grant = {role: link.role, name: link.name, email: link.email, by: link.invited_by};
					return create(tx, link.email, hash);
				}
				if (!existing) throw new Refused('there is no account for this link', 410);
				await tx.query(`insert into local.passwords (user_id, hash) values ($1, $2)
					on conflict (user_id) do update set hash = excluded.hash`, [existing.id, hash]);
				await tx.query('delete from local.sessions where user_id = $1', [existing.id]);
				return existing;
			});
			everywhere.forget(user.email);
			return {session: await startSession(user), grant};
		},
	};
}
