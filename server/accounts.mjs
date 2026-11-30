// Sign-in kept entirely on this server: passwords, sessions and one-time links.
import {randomBytes, randomUUID, scrypt, timingSafeEqual, createHash} from 'node:crypto';
import {isIPv6} from 'node:net';
import {promisify} from 'node:util';

const stretch = promisify(scrypt);
// Cost 2^15: slow enough to make guessing expensive, quick enough for a person
const COST = {N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024};
const IDLE = '12 hours';
const LONGEST = '14 days';
const ADDRESS = /^[a-z0-9!#$&'*+/=^_`{|}~.-]+@[a-z0-9.-]+$/;
const LONGEST_PASSWORD = 200;
const WRONG = 'the address or password is wrong';
const NOT_PRESENT = 'the present password is wrong';
const USED = 'this link has been used or has run out; ask for a new one';
// Wrong sign-ins allowed in 15 minutes: from one place, whatever the account; from
// one place for one account; and for one account from everywhere. Past `careful`
// an account is under attack and each place gets only `few`; past `ceiling` only
// places that have signed in to it before may try.
const LIMITS = {place: 100, pair: 8, careful: 60, few: 3, ceiling: 300};
// How many keys a limiter keeps before it makes room
const KEPT = 10_000;
/** Every API key starts with this, so that it is never taken for a sign-in */
export const KEY_PREFIX = 'pjk_';
// How long a new API key lasts, in days, and how many one person may hold
const KEY_DAYS = {usual: 90, most: 365};
const MOST_API_KEYS = 20;

/** A refusal the person can be told about */
export class Refused extends Error {
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}

const sha = (token) => createHash('sha256').update(String(token)).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
// Asked first: putting a very long text into one Unicode form can take minutes
const short = (password) => typeof password === 'string' && password.length <= LONGEST_PASSWORD;

export function address(value) {
	const clean = typeof value === 'string' && value.length <= 1000 ? value.trim().toLowerCase() : '';
	if (clean.length > 254 || !ADDRESS.test(clean)) throw new Refused('check the e-mail address');
	return clean;
}

export function checkPassword(value) {
	if (typeof value === 'string' && value.length > LONGEST_PASSWORD) {
		throw new Refused('use a password of at most 200 characters');
	}
	if (typeof value !== 'string' || [...value].length < 10) {
		throw new Refused('use a password of at least 10 characters');
	}
	return value;
}

/**
 * Does only `most` pieces of one kind of work at once. Up to `queued` more wait
 * their turn; any beyond that are refused.
 */
export function turns(most, queued) {
	let running = 0;
	const waiting = [];
	const take = async (work) => {
		if (running < most) {
			running += 1;
		} else {
			if (waiting.length >= queued) throw new Refused('the journal is busy; try again in a moment', 503);
			await new Promise((resolve) => waiting.push(resolve));
		}
		try {
			return await work();
		} finally {
			// The turn passes straight to whoever is next
			const next = waiting.shift();
			if (next) next();
			else running -= 1;
		}
	};
	take.state = () => ({running, waiting: waiting.length});
	return take;
}

// Each hashing holds 32 MB and one of Node's four background threads, which also
// read files, so two run at once
export const hashing = turns(2, 200);
const derive = (password, salt) => hashing(() => stretch(password.normalize('NFC'), salt, 32, COST));

export async function hashPassword(password) {
	if (!short(password)) throw new Refused('use a password of at most 200 characters');
	const salt = randomBytes(16);
	const key = await derive(password, salt);
	return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function matches(password, stored) {
	if (!short(password)) return false;
	const [, salt, key] = stored.split('$');
	const found = await derive(password, Buffer.from(salt, 'base64'));
	return timingSafeEqual(found, Buffer.from(key, 'base64'));
}

/** Who a network address stands for: an IPv6 one for the whole of its /64 */
export function place(ip = '') {
	const plain = ip.split('%')[0].toLowerCase();
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain);
	if (mapped) return mapped[1];
	if (!isIPv6(plain)) return plain.slice(0, 64);
	const [head, tail] = plain.split('::').map((half) => (half ? half.split(':') : []));
	// "::" stands for the zeros that are missing; an IPv4 ending fills two parts
	const zeros = tail ? 8 - head.length - tail.length - (tail.at(-1)?.includes('.') ? 1 : 0) : 0;
	const parts = [...head, ...Array(Math.max(zeros, 0)).fill('0'), ...(tail ?? [])];
	return `${parts.slice(0, 4).map((p) => parseInt(p, 16).toString(16)).join(':')}::/64`;
}

/** Allows so many tries of one kind in a stretch of time */
export function limiter(most, minutes, now = Date.now) {
	const tries = new Map();
	let full = KEPT;
	const recent = (key) => {
		const since = now() - minutes * 60_000;
		return (tries.get(key)?.times ?? []).filter((t) => t > since);
	};
	// Makes room: first what has run out, then the keys with fewest tries. A key
	// that is blocked is never forgotten, so a flood of other keys frees nobody.
	function trim() {
		const spare = [];
		for (const [key, kept] of tries) {
			const live = recent(key).length;
			if (!live) tries.delete(key);
			else if (live < kept.allowed) spare.push([live, key]);
		}
		spare.sort((a, b) => a[0] - b[0]);
		for (const [, key] of spare) {
			if (tries.size <= KEPT * 0.8) break;
			tries.delete(key);
		}
		full = Math.max(KEPT, tries.size + KEPT / 10);
	}
	return {
		take(key, allowed = most) {
			const times = recent(key);
			const blocked = times.length >= allowed;
			if (!blocked) times.push(now());
			tries.set(key, {times, allowed});
			if (blocked) throw new Refused(`too many tries; wait ${minutes} minutes`, 429);
			if (tries.size > full) trim();
		},
		count: (key) => recent(key).length,
		/** Takes back the newest try, which turned out well */
		back(key) {
			const kept = tries.get(key);
			kept?.times.pop();
			if (kept && !kept.times.length) tries.delete(key);
		},
		forget: (key) => tries.delete(key),
	};
}

export function accounts({own, db}, {now, limits} = {}) {
	const most = {...LIMITS, ...limits};
	const places = limiter(most.place, 15, now);
	// Per person and place, so that a stranger's wrong guesses do not lock out the
	// owner; and a wider limit per account against guessing from many places
	const guesses = limiter(most.pair, 15, now);
	const everywhere = limiter(most.ceiling, 15, now);
	// "place address" of those who have signed in since the program started
	const familiar = new Set();
	const remember = (pair) => {
		familiar.delete(pair);
		familiar.add(pair);
		if (familiar.size > KEPT) familiar.delete(familiar.values().next().value);
	};
	const unfamiliar = (email) => {
		for (const pair of familiar) if (pair.endsWith(` ${email}`)) familiar.delete(pair);
	};
	// Links whose password is being worked on
	const accepting = new Set();
	// Compared against when no account exists, so both answers take as long
	const nobody = `scrypt$${randomBytes(16).toString('base64')}$${randomBytes(32).toString('base64')}`;

	const byAddress = async (email) =>
		(await own('select id, email from auth.users where lower(trim(email)) = $1', [email]))[0];

	const signedIn = (token, user) => ({token, user: {id: user.id, email: user.email}});

	/** Signs in; with `hash`, only if that is still the person's password */
	async function startSession(user, hash = null) {
		const token = newToken();
		await own(`delete from local.sessions where seen_at < now() - interval '${IDLE}'
			or created_at < now() - interval '${LONGEST}'`);
		// One statement, so a new password cannot slip in between the two
		const made = await own(`insert into local.sessions (token_sha, user_id)
			select $1, user_id from local.passwords where user_id = $2 and ($3::text is null or hash = $3)
			returning user_id`, [sha(token), user.id, hash]);
		if (!made.length) throw new Refused(WRONG, 403);
		return signedIn(token, user);
	}

	/** Signs in as part of the change that sets the password */
	async function sessionIn(tx, user) {
		const token = newToken();
		await tx.query('insert into local.sessions (token_sha, user_id) values ($1, $2)', [sha(token), user.id]);
		return signedIn(token, user);
	}

	/** Makes an account with a proved address, inside a transaction */
	async function create(tx, email, hash) {
		const id = randomUUID();
		await tx.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, email]);
		await tx.query('insert into local.passwords (user_id, hash) values ($1, $2)', [id, hash]);
		return {id, email};
	}

	async function look(token) {
		const [found] = await own(`select email, purpose from local.links
			where token_sha = $1 and used_at is null and expires_at > now()`, [sha(token)]);
		if (!found) throw new Refused(USED, 410);
		return found;
	}

	return {
		byAddress,
		create,
		startSession,
		look,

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
			// What could not be a password is neither worked on nor counted
			if (!short(password)) throw new Refused(WRONG, 403);
			const pair = `${from} ${email}`;
			const known = familiar.has(pair);
			// Counted before the check, so that many at once cannot pass the limit
			const undo = [];
			const count = (rule, key, allowed) => {
				rule.take(key, allowed);
				undo.push(() => rule.back(key));
			};
			try {
				count(places, from);
				count(guesses, pair, !known && everywhere.count(email) >= most.careful ? most.few : most.pair);
				if (!known) count(everywhere, email);
			} catch (error) {
				undo.forEach((back) => back());
				throw error;
			}
			let session;
			try {
				const user = await byAddress(email);
				const [kept] = user ? await own('select hash from local.passwords where user_id = $1', [user.id]) : [];
				const right = await matches(password, kept?.hash ?? nobody);
				if (!kept || !right) throw new Refused(WRONG, 403);
				session = await startSession(user, kept.hash);
			} catch (error) {
				// A wrong password stays counted; a busy or broken server does not
				if (error.status !== 403) undo.forEach((back) => back());
				throw error;
			}
			undo.forEach((back) => back());
			guesses.forget(pair);
			remember(pair);
			return session;
		},

		signOut: (token) => own('delete from local.sessions where token_sha = $1', [sha(token)]),

		/** Changes the password, signs out everywhere and gives this device a new session */
		async changePassword(userId, current, next) {
			if (!short(current)) throw new Refused(NOT_PRESENT, 403);
			guesses.take(userId);
			const [kept] = await own('select hash from local.passwords where user_id = $1', [userId]);
			if (!kept || !await matches(current, kept.hash)) throw new Refused(NOT_PRESENT, 403);
			const hash = await hashPassword(checkPassword(next));
			const session = await db.transaction(async (tx) => {
				// Only if nobody has changed it since it was checked
				const {rows: [user]} = await tx.query(`update local.passwords p set hash = $2 from auth.users u
					where p.user_id = $1 and p.hash = $3 and u.id = p.user_id returning u.id, u.email`,
				[userId, hash, kept.hash]);
				if (!user) throw new Refused(NOT_PRESENT, 403);
				await tx.query('delete from local.sessions where user_id = $1', [userId]);
				// Whoever knew the old password may have made keys
				await tx.query('delete from local.api_keys where user_id = $1', [userId]);
				// Links stay: otherwise someone who knows the old password could keep
				// cancelling the owner's way back
				return sessionIn(tx, user);
			});
			guesses.forget(userId);
			unfamiliar(session.user.email.trim().toLowerCase());
			return session;
		},

		/** Who holds this API key, or null. `readOnly` says it may change nothing. */
		async apiKey(token) {
			const [row] = await own(`
				update local.api_keys k set used_at = now() from auth.users u
				where k.token_sha = $1 and u.id = k.user_id and k.expires_at > now()
				returning u.id, u.email, k.read_only as "readOnly"`, [sha(token)]);
			return row ?? null;
		},

		/** This person's keys that still work, oldest first; never the keys themselves */
		apiKeys: (userId) => own(`select id, name, hint, read_only, created_at, expires_at, used_at
			from local.api_keys where user_id = $1 and expires_at > now() order by created_at, id`, [userId]),

		/**
		 * Makes a key, which is returned once and cannot be shown again. The
		 * password is asked for, so that a computer left signed in cannot be used to
		 * make a lasting way in.
		 */
		async makeApiKey(userId, password, {name, days = KEY_DAYS.usual, readOnly = false} = {}) {
			const label = typeof name === 'string' ? name.trim() : '';
			if (!label || label.length > 100) throw new Refused('name the key, in at most 100 characters');
			if (!Number.isInteger(days) || days < 1 || days > KEY_DAYS.most) {
				throw new Refused(`a key lasts from 1 to ${KEY_DAYS.most} days`);
			}
			if (typeof readOnly !== 'boolean') throw new Refused('say whether the key may only read');
			if (!short(password)) throw new Refused(NOT_PRESENT, 403);
			guesses.take(userId);
			const [kept] = await own('select hash from local.passwords where user_id = $1', [userId]);
			if (!kept || !await matches(password, kept.hash)) throw new Refused(NOT_PRESENT, 403);
			guesses.forget(userId);
			const key = KEY_PREFIX + newToken();
			return db.transaction(async (tx) => {
				await tx.query('delete from local.api_keys where expires_at <= now()');
				const {rows: [{held}]} = await tx.query(
					'select count(*)::int as held from local.api_keys where user_id = $1', [userId]);
				if (held >= MOST_API_KEYS) {
					throw new Refused(`you have ${MOST_API_KEYS} keys; revoke one you no longer use`, 409);
				}
				// Only if the password has not been changed since it was checked
				const {rows: [made]} = await tx.query(`insert into local.api_keys
					(user_id, name, token_sha, hint, read_only, expires_at)
					select user_id, $3, $4, $5, $6, now() + make_interval(days => $7)
					from local.passwords where user_id = $1 and hash = $2
					returning id, name, hint, read_only, created_at, expires_at`,
				[userId, kept.hash, label, sha(key), key.slice(-4), readOnly, days]);
				if (!made) throw new Refused(NOT_PRESENT, 403);
				return {key, record: made};
			});
		},

		/** Ends one of this person's keys at once */
		async revokeApiKey(userId, id) {
			const gone = await own('delete from local.api_keys where user_id = $1 and id::text = $2 returning name',
				[userId, String(id ?? '')]);
			if (!gone.length) throw new Refused('there is no such key', 404);
			return gone[0].name;
		},

		/** Whether a manager's invitation is waiting for this address */
		invited: async (email) => (await own(`select 1 from local.links where email = $1 and purpose = 'join'
			and invited_by is not null and used_at is null and expires_at > now()`, [email])).length > 0,

		/**
		 * A new one-time link; any earlier one for the same purpose stops working.
		 * With `keep`, a waiting invitation is sent again as it was: the same part,
		 * name, inviter and end. With `session`, only while that sign-in lasts.
		 */
		async link(email, purpose, {role = null, name = null, invitedBy = null, keep = false, session} = {}) {
			const token = newToken();
			const life = purpose === 'join' ? '7 days' : '1 hour';
			await db.transaction(async (tx) => {
				if (session !== undefined && !(await tx.query(`select 1 from local.sessions where token_sha = $1
					union all select 1 from local.api_keys where token_sha = $1 and expires_at > now()`,
				[sha(session)])).rows.length) {
					throw new Refused('your sign-in has ended; sign in again', 401);
				}
				const {rows} = await tx.query(`delete from local.links where email = $1 and purpose = $2
					returning role, name, invited_by, expires_at, used_at is null and expires_at > now() as open`,
				[email, purpose]);
				const old = keep ? rows.find((r) => r.open && r.invited_by) : undefined;
				await tx.query(`insert into local.links (token_sha, email, purpose, expires_at, role, name, invited_by)
					values ($1, $2, $3, coalesce($7, now() + interval '${life}'), $4, $5, $6)`,
				[sha(token), email, purpose, old ? old.role : role, old ? old.name : name,
					old ? old.invited_by : invitedBy, old?.expires_at ?? null]);
			});
			return token;
		},

		/**
		 * Uses a link: makes the account or replaces its password, then signs in.
		 * `grant`, if the invitation named a part to play, still has to be given.
		 */
		async accept(token, password, from = '') {
			checkPassword(password);
			// A link that cannot be used costs no hashing, nor does a second try at once
			await look(token);
			const id = sha(token);
			if (accepting.has(id)) throw new Refused('this link is being used; wait a moment', 409);
			accepting.add(id);
			let grant = null;
			let session;
			try {
				const hash = await hashPassword(password);
				session = await db.transaction(async (tx) => {
					// Marked first and in one step, so a link cannot be used twice
					const {rows: [link]} = await tx.query(`update local.links set used_at = now()
						where token_sha = $1 and used_at is null and expires_at > now()
						returning email, purpose, role, name, invited_by`, [id]);
					if (!link) throw new Refused(USED, 410);
					const {rows: [existing]} = await tx.query(
						'select id, email from auth.users where lower(trim(email)) = $1', [link.email]);
					if (link.purpose === 'join') {
						// A "join" link must never take over an account that exists
						if (existing) throw new Refused('this address already has an account; sign in instead', 409);
						if (link.role) grant = {role: link.role, name: link.name, email: link.email, by: link.invited_by};
						return sessionIn(tx, await create(tx, link.email, hash));
					}
					if (!existing) throw new Refused('there is no account for this link', 410);
					await tx.query(`insert into local.passwords (user_id, hash) values ($1, $2)
						on conflict (user_id) do update set hash = excluded.hash`, [existing.id, hash]);
					await tx.query('delete from local.sessions where user_id = $1', [existing.id]);
					await tx.query('delete from local.api_keys where user_id = $1', [existing.id]);
					// Whoever knew the old password may have made, or be waiting for, links
					await tx.query(`delete from local.links where used_at is null and (email = $1 or invited_by = $2)`,
						[link.email, existing.id]);
					unfamiliar(link.email);
					return sessionIn(tx, existing);
				});
			} finally {
				accepting.delete(id);
			}
			const email = session.user.email.trim().toLowerCase();
			everywhere.forget(email);
			if (from) remember(`${from} ${email}`);
			return {session, grant};
		},
	};
}
