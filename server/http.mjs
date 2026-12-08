// The web server: the pages, and a small interface the pages talk to. It listens
// on this computer only. To put it on the internet, run it behind an HTTPS proxy
// that forwards to it, as the server install does.
import {createServer} from 'node:http';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {readFile, writeFile, rm} from 'node:fs/promises';
import {finished, pipeline} from 'node:stream';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {makeVerbs, name} from '../app/sql-verbs.js';
import {MAX_STORED_BYTES} from '../app/filetype.js';
import {TABLES} from '../app/schema.js';
import {accounts, address as checkAddress, checkPassword, hashPassword, limiter, place, Refused, KEY_PREFIX}
	from './accounts.mjs';
import {crossref} from './crossref.mjs';
import {checkPublished, toolsFound} from './pmc-check.mjs';
import {converters, toPdfA} from './pdfa.mjs';
import {brief} from './database.mjs';
import {files} from './files.mjs';
import {publicSite} from './public-site.mjs';
import {oai} from './oai.mjs';

const app = fileURLToPath(new URL('../app/', import.meta.url));
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8', '.woff': 'font/woff'};
// The most one request may send: someone signed in asking for or changing data; a
// visitor doing the same; and the routes for accounts and links
const MAX_JSON_BYTES = 1024 * 1024;
const VISITOR_BYTES = 16 * 1024;
const ACCOUNT_BYTES = 8 * 1024;
const DATA_ROUTES = new Set(['POST select', 'POST rpc']);
// An API key cannot change the password or manage keys: a key that leaks must not
// be able to make itself last, or lock its owner out
const NOT_BY_KEY = new Set(['POST password', 'POST keys', 'POST keys/make', 'POST keys/revoke']);
// All that a key which may only read can ask for. Its "rpc" runs where the
// database refuses changes.
const READING = new Set(['POST select', 'POST rpc', 'GET file', 'POST usage', 'POST crossref/status',
	'POST functions', 'POST pmc/status', 'POST pmc/check']);
const KEY_ENDED = 'this API key is not valid: it may have been revoked or have run out';
// How long to wait, in milliseconds: for the whole of a small request; between two
// pieces of a larger one; and for a reader to take more of an answer
const PATIENCE = {small: 15_000, stall: 30_000, send: 120_000};
// Programs that fetch pages without a person reading them
const ROBOT = /bot|crawl|spider|slurp|preview|fetch|curl|wget|python|monitor|^$/i;
const HEADERS = {
	'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'no-referrer',
	'Cross-Origin-Resource-Policy': 'same-origin',
};
// Database refusals whose words are meant for the person: raised by a rule, a
// broken constraint, bad input, no permission, an unknown name, or a change made
// meanwhile
const TELLABLE = /^(P0001|42501|42883|40001|23\d{3}|22\w{3})$/;

/**
 * Hands each piece of a request to `take`. Refuses more than `most` bytes, a gap
 * longer than `stall` and, with `within`, a whole that lasts longer than that.
 */
function receive(request, most, take, {stall, within}) {
	const tooMuch = () => new Refused(most === MAX_STORED_BYTES
		? 'the file is larger than 20 MB' : 'too much was sent at once', 413);
	return new Promise((resolve, reject) => {
		if (Number(request.headers['content-length']) > most) {
			request.resume();
			reject(tooMuch());
			return;
		}
		let size = 0;
		let taken = Promise.resolve();
		let over = false;
		let idle;
		let deadline;
		let unwatch;
		const stop = (error) => {
			if (over) return;
			over = true;
			clearTimeout(idle);
			clearTimeout(deadline);
			unwatch?.();
			request.off('data', arrived);
			// Whatever is still coming is thrown away
			request.resume();
			// Not until the last piece has been dealt with
			taken.then(() => (error ? reject(error) : resolve()), reject);
		};
		const late = () => stop(new Refused('that took too long to arrive; try again', 408));
		const wait = () => (idle = setTimeout(late, stall));
		function arrived(part) {
			clearTimeout(idle);
			size += part.length;
			if (size > most) {
				stop(tooMuch());
				return;
			}
			// One piece at a time
			request.pause();
			taken = taken.then(() => take(part)).then(() => {
				if (over) return;
				wait();
				request.resume();
			});
			taken.catch(stop);
		}
		if (within) deadline = setTimeout(late, within);
		wait();
		request.on('data', arrived);
		unwatch = finished(request, (error) => stop(error && new Refused('the connection was lost', 400)));
	});
}

/**
 * Lets each key have only `each` things in hand, and all keys together `all`.
 * Returns what to call when one is done with.
 */
function gate(each, all = Infinity) {
	const held = new Map();
	let total = 0;
	return (key) => {
		const mine = held.get(key) ?? 0;
		if (mine >= each) throw new Refused('too much at once; wait a moment and try again', 429);
		if (total >= all) throw new Refused('the journal is busy; try again in a moment', 503);
		held.set(key, mine + 1);
		total += 1;
		return () => {
			total -= 1;
			if (held.get(key) > 1) held.set(key, held.get(key) - 1);
			else held.delete(key);
		};
	};
}

/**
 * @param {object} site
 * @param {object} site.data  the open database
 * @param {string} [site.publicAddress]  the address people use, if not this computer's
 * @param {object} [site.post]  the mail sender, if e-mail is set up
 * @param {object} [site.patience]  other waiting times than the usual ones
 * @param {object} [site.registry]  how Crossref is reached: its checked "settings",
 *   and for tests another "fetch" and "wait"
 * @param {() => void} [site.changed]  told after anything that may have changed the records
 */
export async function serve({data, port = 8321, publicAddress, post, log = console.error, patience, registry,
	changed = () => {}}) {
	const waits = {...PATIENCE, ...patience};
	const people = accounts(data);
	const store = files(data);
	// E-mail allowances for an hour. Each kind has its own, so that strangers asking
	// for links cannot use up the room for new passwords and invitations.
	const asking = limiter(20, 60); // links asked for from one place
	const asked = limiter(5, 60); // and for one address
	const toStrangers = limiter(30, 60); // sent to addresses the journal does not know
	const toKnown = limiter(100, 60); // new passwords, and invitations sent again
	const invited = limiter(5, 60); // invitations to one address
	const inviting = limiter(100, 60); // and by one manager
	// Wrong set-up codes from one place
	const codes = limiter(10, 15);
	// Requests still arriving, from visitors (by place) and from people signed in.
	// No shared total, so that a few places cannot use up everybody's room.
	const fromVisitors = gate(100);
	const fromPeople = gate(100);
	// Large requests being dealt with, and files arriving, for each person
	const large = gate(8, 48);
	const uploading = gate(4, 40);
	const codeFile = path.join(data.dataDir, 'setup-code');
	let setupCode = null;
	let hosts;
	let own;
	let home;
	let pages;
	let harvest;
	// Deposits and reference searches, for people signed in
	const doi = crossref({data, log, ...registry,
		site: () => (publicAddress ? `${publicAddress}journal/` : null)});

	/** Adds one to an article's views or downloads for today; no reader is recorded */
	async function counted(request, {id, kind}) {
		if (request.method !== 'GET' || ROBOT.test(request.headers['user-agent'] ?? '')) return;
		const column = kind === 'views' ? 'views' : 'downloads';
		await data.own(`insert into local.usage (day, submission_id, ${column}) values (current_date, $1, 1)
			on conflict (day, submission_id) do update set ${column} = local.usage.${column} + 1`, [id]);
	}
	const journal = async () => (await data.own('select id, slug, name from public.journals order by slug limit 1'))[0];
	/** Who is asking. A forwarding proxy on this computer says; nobody else can. */
	const from = (request) => place((publicAddress && request.headers['x-forwarded-for']?.split(',').at(-1).trim())
		|| request.socket.remoteAddress);
	const linkFor = (token) => `${home}#/link/${token}`;

	/**
	 * The person asking, signed in or holding an API key, or null for a visitor.
	 * A stale token or key is refused, and so is a key asking for more than a key
	 * may.
	 */
	async function who(request) {
		const header = request.headers.authorization;
		if (!header) return null;
		const token = header.startsWith('Bearer ') ? header.slice(7) : '';
		const byKey = token.startsWith(KEY_PREFIX);
		const user = !token ? null : await (byKey ? people.apiKey(token) : people.session(token));
		if (!user) throw new Refused(byKey ? KEY_ENDED : 'your sign-in has ended; sign in again', 401);
		if (byKey) {
			const route = `${request.method} ${new URL(request.url, home).pathname.slice(5)}`;
			if (NOT_BY_KEY.has(route)) throw new Refused('sign in with your password to do this', 403);
			if (user.readOnly && !READING.has(route)) throw new Refused('this API key may only read', 403);
		}
		return user;
	}
	/** The database as this person may use it */
	const verbs = (user) => makeVerbs((sql, params) =>
		data.asUser(user?.id, sql, params, {readOnly: Boolean(user?.readOnly)}));
	/** Notes in the journal's history what was done to somebody's keys */
	async function noted(user, action) {
		const found = await journal();
		if (found) {
			await data.own('insert into public.audit_log (actor, journal_id, action) values ($1, $2, $3)',
				[user.id, found.id, action]);
		}
	}
	const signedIn = async (request) => {
		const user = await who(request);
		if (!user) throw new Refused('sign in first', 401);
		return user;
	};

	/** Stops anyone who is not a manager or an editor of the journal */
	async function staffOnly(request) {
		const user = await signedIn(request);
		const found = await journal();
		const [may] = await data.asUser(user.id, 'select app.has_role($1, $2) as ok', [found.id, ['manager', 'editor']]);
		if (!may?.ok) throw new Refused('not allowed', 403);
	}
	// One check of the published XML at a time: it runs other programs
	let checking = false;
	// And one conversion to PDF/A at a time, for the same reason
	let converting = false;

	/** Gives a part in the journal, as the inviter and under the usual rules */
	async function give({role, name: fullName, email, by}) {
		const found = await journal();
		const {rpc} = makeVerbs((sql, params) => data.asUser(by, sql, params));
		if (role === 'reviewer') {
			await rpc('add_reviewer', {p_journal: found.id, p_email: email, p_name: fullName});
		} else {
			await rpc('appoint', {p_journal: found.id, p_email: email, p_role: role});
		}
	}

	async function sendLink(email, purpose, token) {
		const title = (await journal()).name;
		await post.send({to: email,
			subject: purpose === 'join' ? `Make your account for ${title}` : `New password for ${title}`,
			text: `${purpose === 'join' ? 'To make your account' : 'To choose a new password'}, open this link:\n\n`
				+ `${linkFor(token)}\n\nIt works once and for a limited time. If you did not expect it, ignore this message.\n`});
	}

	const actions = {
		'GET site': async () => {
			const found = await journal();
			return {setup: !found, code: Boolean(!found && publicAddress),
				journal: found && {slug: found.slug, name: found.name}, mail: Boolean(post),
				public: found ? '/journal/' : null, ...(publicAddress && {address: publicAddress})};
		},

		// Only once: afterwards a journal exists and this is refused
		'POST setup': async ({request, input}) => {
			// Whoever sets up becomes the manager. On a public address they must show
			// the code only the installer can read; otherwise they must be here.
			if (publicAddress) {
				const here = from(request);
				codes.take(here);
				const given = Buffer.from(String(input.code ?? '').replace(/[\s-]/g, '').toLowerCase());
				const wanted = Buffer.from(String(setupCode ?? '').replaceAll('-', ''));
				if (!setupCode || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
					throw new Refused('the set-up code is wrong', 403);
				}
				// Only wrong codes count
				codes.back(here);
			} else if (!own.has(request.headers.host)) {
				throw new Refused('set the journal up from the computer it runs on', 403);
			}
			// Refused before any hashing
			if (await journal()) throw new Refused('this journal is already set up', 409);
			const email = checkAddress(input.email);
			const hash = await hashPassword(checkPassword(input.password));
			const user = await data.db.transaction(async (tx) => {
				if ((await tx.query('select 1 from public.journals')).rows.length) {
					throw new Refused('this journal is already set up', 409);
				}
				const {rows: [made]} = await tx.query(
					'insert into public.journals (slug, name, review_model) values ($1, $2, $3) returning id',
					[String(input.slug ?? ''), String(input.journal ?? '').trim(), String(input.review_model ?? '')]);
				const account = await people.create(tx, email, hash);
				await tx.query(`insert into public.journal_roles (journal_id, user_id, role)
					values ($1, $2, 'manager'), ($1, $2, 'editor')`, [made.id, account.id]);
				return account;
			});
			setupCode = null;
			await rm(codeFile, {force: true});
			return people.startSession(user);
		},

		'POST sign-in': ({request, input}) => people.signIn(input.email, input.password, from(request)),
		'POST sign-out': async ({request}) => {
			const header = request.headers.authorization ?? '';
			if (header.startsWith('Bearer ')) await people.signOut(header.slice(7));
			return {};
		},
		'POST password': async ({request, input}) => {
			const user = await signedIn(request);
			return people.changePassword(user.id, input.current, input.next);
		},

		'POST keys': async ({request}) => ({keys: await people.apiKeys((await signedIn(request)).id)}),
		'POST keys/make': async ({request, input}) => {
			const user = await signedIn(request);
			const made = await people.makeApiKey(user.id, input.password,
				{name: input.name, days: input.days, readOnly: input.readOnly});
			await noted(user, `API key made${made.record.read_only ? ' (may only read)' : ''}: ${made.record.name}`);
			return made;
		},
		'POST keys/revoke': async ({request, input}) => {
			const user = await signedIn(request);
			await noted(user, `API key revoked: ${await people.revokeApiKey(user.id, input.id)}`);
			return {};
		},

		// What "select" and "rpc" will take, so that a program can find out
		'POST functions': async ({request}) => {
			const user = await signedIn(request);
			const functions = await data.asUser(user.id, `select p.proname as name,
					pg_get_function_arguments(p.oid) as arguments, pg_get_function_result(p.oid) as returns
				from pg_proc p join pg_namespace n on n.oid = p.pronamespace
				where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
					and has_function_privilege(p.oid, 'execute')
				order by p.proname, 2`);
			return {tables: Object.keys(TABLES), functions};
		},

		'POST invite': async ({request, input}) => {
			const user = await signedIn(request);
			const found = await journal();
			const [manages] = await data.asUser(user.id,
				`select 1 from public.journal_roles where journal_id = $1 and user_id = $2 and role = 'manager'`,
				[found.id, user.id]);
			if (!manages) throw new Refused('not allowed', 403);
			const email = checkAddress(input.email);
			const role = String(input.role ?? 'author');
			if (!['author', 'reviewer', 'editor', 'manager'].includes(role)) throw new Refused('choose what they will do');
			const fullName = String(input.name ?? '').trim();
			if (role === 'reviewer' && (!fullName || fullName.length > 200)) throw new Refused('give the reviewer’s name');
			const part = role === 'author' ? {} : {role, name: fullName.slice(0, 200) || null, invitedBy: user.id};
			if (await people.byAddress(email)) {
				if (role === 'author') throw new Refused('this address already has an account', 409);
				await give({role, name: fullName, email, by: user.id});
				return {added: true};
			}
			if (post) {
				invited.take(email);
				inviting.take(user.id);
			}
			// Not made if this sign-in has been ended meanwhile
			const token = await people.link(email, 'join',
				{...part, invitedBy: user.id, session: request.headers.authorization.slice(7)});
			await data.own('insert into public.audit_log (actor, journal_id, action) values ($1, $2, $3)',
				[user.id, found.id, `account invitation (${role}): ${email}`]);
			if (!post) return {link: linkFor(token)};
			// E-mailed only, so that the person who invites cannot use it themselves
			try {
				await sendLink(email, 'join', token);
			} catch (error) {
				log(brief(error));
				throw new Refused('the invitation could not be e-mailed; check the mail settings', 502);
			}
			return {sent: true};
		},

		// Asking for a link: to join, or for a new password. The answer is the same.
		'POST email-link': async ({request, input}) => {
			if (!post) throw new Refused('this journal cannot send e-mail; ask its manager for a link', 409);
			const email = checkAddress(input.email);
			asking.take(from(request));
			asked.take(email);
			const account = await people.byAddress(email);
			const known = Boolean(account) || await people.invited(email);
			try {
				(known ? toKnown : toStrangers).take('all');
			} catch {
				// Answered as usual: a refusal would tell who has an account
				log(`No link was sent: this hour's e-mails to ${known ? 'known' : 'new'} addresses are used up`);
				return {};
			}
			const purpose = account ? 'reset' : 'join';
			// A waiting invitation is sent again with the part it named
			const token = await people.link(email, purpose, {keep: true});
			// Not awaited, so that the time taken tells nothing
			sendLink(email, purpose, token).catch((error) => log(brief(error)));
			return {};
		},

		'POST link': ({input}) => people.look(input.token),
		'POST link/accept': async ({request, input}) => {
			const {session, grant} = await people.accept(input.token, input.password, from(request));
			// The account stands even if the inviter may no longer give the part
			if (grant) await give(grant).catch((error) => log(`Could not make ${grant.email} ${grant.role}: ${error.message}`));
			return session;
		},

		'POST usage': async ({request}) => {
			const user = await signedIn(request);
			const found = await journal();
			const [staff] = await data.asUser(user.id,
				'select 1 from public.journal_roles where journal_id = $1 and user_id = $2 limit 1', [found.id, user.id]);
			if (!staff) throw new Refused('not allowed', 403);
			return {rows: await data.own(`select submission_id, sum(views)::int as views, sum(downloads)::int as downloads,
				coalesce(sum(views) filter (where day > current_date - 30), 0)::int as recent
				from local.usage group by submission_id`)};
		},

		'POST pmc/status': async ({request}) => {
			await staffOnly(request);
			const {ready, why} = await toolsFound(data.dataDir);
			return {ready, why};
		},
		'POST pmc/check': async ({request, input}) => {
			await staffOnly(request);
			const language = String(input.language ?? '');
			const noticeLicence = String(input.noticeLicence ?? '');
			if (!/^[a-z]{0,3}$/.test(language) || noticeLicence.length > 200) throw new Refused('those facts are not understood');
			if (checking) throw new Refused('a check is already running; try again when it has finished', 409);
			checking = true;
			try {
				return await checkPublished(data, {facts: {language, noticeLicence}});
			} finally {
				checking = false;
			}
		},

		// PDF/A copies of the journal's own PDFs and Word files, made by Ghostscript and LibreOffice here
		'POST pdfa/status': async ({request}) => {
			await staffOnly(request);
			const found = await converters();
			return {ready: found.ghostscript, word: found.libreoffice, validator: Boolean(found.verapdf)};
		},
		'POST pdfa/convert': async ({request, input}) => {
			await staffOnly(request);
			const user = await signedIn(request);
			const at = String(input.path ?? '');
			if (!at || at.length > 300) throw new Refused('that file is not understood');
			if (converting) throw new Refused('a conversion is already running; try again in a moment', 409);
			converting = true;
			try {
				const file = await store.download(user.id, at);
				const parts = [];
				for await (const part of file.open()) parts.push(part);
				try {
					const made = await toPdfA(new Uint8Array(Buffer.concat(parts)), at);
					return {ok: true, data: Buffer.from(made.bytes).toString('base64'), notes: made.notes,
						validated: made.validated?.valid === true};
				} catch (error) {
					// Why a file could not be converted is for the person to read; the file itself is untouched
					return {ok: false, message: String(error.message).slice(0, 500)};
				}
			} finally {
				converting = false;
			}
		},

		'POST crossref/status': async ({request}) => doi.status(await signedIn(request)),
		'POST crossref/send': async ({request, input}) => doi.send(await signedIn(request), input),
		'POST crossref/check': async ({request, input}) => doi.check(await signedIn(request), input),
		'POST crossref/lookup': async ({request, input}) => doi.lookup(await signedIn(request), input),

		'POST select': async ({request, input}) => {
			const {select} = verbs(await who(request));
			return {rows: await select(input.table, input.where ?? {})};
		},
		'POST rpc': async ({request, input}) => {
			const {rpc} = verbs(await who(request));
			Object.keys(input.args ?? {}).forEach(name);
			return {value: await rpc(input.fn, input.args ?? {})};
		},

		'PUT file': async ({request, url}) => {
			const user = await signedIn(request);
			const at = url.searchParams.get('path');
			const done = uploading(user.id);
			try {
				// Permission is asked and the place claimed before the file is read
				await store.upload(user.id, at,
					(take) => receive(request, MAX_STORED_BYTES, take, {stall: waits.stall}),
					() => signedIn(request));
			} finally {
				done();
			}
			return {};
		},
		'GET file': async ({request, url}) => {
			const user = await who(request);
			return store.download(user?.id ?? null, url.searchParams.get('path'));
		},
	};

	async function page(pathname) {
		if (pathname === '/') return path.join(app, 'local.html');
		if (!pathname.startsWith('/app/')) return null;
		const file = path.resolve(app, pathname.slice(5));
		return file.startsWith(app) && TYPES[path.extname(file)] ? file : null;
	}

	/** The whole of a small request; only so many are taken in at a time */
	async function whole(request, most, user) {
		const done = user ? fromPeople(user.id) : fromVisitors(from(request));
		const parts = [];
		try {
			await receive(request, most, (part) => parts.push(part),
				{stall: waits.stall, within: user ? 0 : waits.small});
		} finally {
			done();
		}
		return Buffer.concat(parts);
	}

	const server = createServer(async (request, response) => {
		// A broken connection is dealt with where the request is read
		request.on('error', () => {});
		/** @param content  text, bytes, or a file: {size, open()} */
		const send = (status, type, content, extra = {}) => {
			const file = content?.open ? content : null;
			response.writeHead(status, {...HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra,
				...(file ? {'Content-Length': file.size} : {}),
				...(status === 408 ? {Connection: 'close'} : {})});
			// Answered before everything arrived: not much longer is given for the rest
			if (!request.complete) {
				setTimeout(() => request.complete || request.socket.destroy(), 30_000).unref();
			}
			// A reader who takes nothing for a long time is let go
			response.setTimeout(waits.send, () => response.destroy());
			if (!file) return response.end(content);
			if (request.method === 'HEAD' || response.destroyed) return response.end();
			return pipeline(file.open(), response, (error) => {
				// A reader going away is not a fault
				if (error && !['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'EPIPE'].includes(error.code)) {
					log(brief(error));
				}
			});
		};
		const json = (status, value) => send(status, 'application/json', JSON.stringify(value));
		// Gives back this request's share of the room for large ones
		let release;
		try {
			// A web page elsewhere must not reach this server under another name
			if (!hosts.has(request.headers.host)) return json(421, {message: 'unknown address'});
			const url = new URL(request.url, home);
			// The harvesting protocol allows a form to be posted as well as a GET
			if (url.pathname === '/robots.txt') {
				return send(200, 'text/plain; charset=utf-8', `User-agent: *\nAllow: /journal/\nDisallow: /api/\nSitemap: ${home}journal/sitemap.xml\n`);
			}
			if (url.pathname === '/sitemap.xml') return send(301, 'text/plain', '', {Location: '/journal/sitemap.xml'});
			if (url.pathname === '/oai') {
				let parameters = url.searchParams;
				if (request.method === 'POST') {
					parameters = new URLSearchParams(String(await whole(request, 10_000)));
				} else if (request.method !== 'GET' && request.method !== 'HEAD') {
					return json(405, {message: 'GET or POST'});
				}
				const answered = await harvest(parameters);
				return answered ? send(200, 'text/xml; charset=utf-8', answered)
					: send(404, 'text/plain', 'The journal needs a contact address before indexes can collect its records.');
			}
			if (!url.pathname.startsWith('/api/')) {
				if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, {message: 'GET only'});
				if (url.pathname === '/journal' || url.pathname.startsWith('/journal/')) {
					if (url.pathname === '/journal') return send(308, 'text/plain', '', {Location: '/journal/'});
					const found = await pages.get(url.pathname.slice('/journal/'.length));
					if (found?.redirect) return send(301, 'text/plain', '', {Location: found.redirect});
					if (found?.count) await counted(request, found.count);
					return found ? send(200, found.type, found.content, found.headers)
						: send(404, 'text/plain', 'not found');
				}
				let pathname = null;
				try {
					pathname = decodeURIComponent(url.pathname);
				} catch { /* not a real address */ }
				const file = pathname && await page(pathname);
				const content = file && await readFile(file).catch(() => null);
				return content ? send(200, TYPES[path.extname(file)], content)
					: send(404, 'text/plain', 'not found');
			}
			const route = `${request.method} ${url.pathname.slice(5)}`;
			if (!Object.hasOwn(actions, route)) return json(404, {message: 'not found'});
			const origin = request.headers.origin;
			if (origin && !hosts.has(origin.replace(/^https?:\/\//, ''))) {
				return json(403, {message: 'not allowed'});
			}
			let input = {};
			if (request.method === 'POST') {
				// A plain web form cannot send this type, so it cannot act here
				if (!request.headers['content-type']?.startsWith('application/json')) {
					return json(415, {message: 'send JSON'});
				}
				// Who is asking decides how much is read, so it is settled first
				const forData = DATA_ROUTES.has(route);
				const user = forData ? await who(request) : null;
				const most = !forData ? ACCOUNT_BYTES : user ? MAX_JSON_BYTES : VISITOR_BYTES;
				// A size not given in advance counts as large
				if (user && !(Number(request.headers['content-length']) <= VISITOR_BYTES)) {
					release = large(user.id);
				}
				const sent = await whole(request, most, user);
				try {
					input = JSON.parse(sent.toString() || '{}');
				} catch {
					return json(400, {message: 'not understood'});
				}
				if (!input || typeof input !== 'object') return json(400, {message: 'not understood'});
			}
			const result = await actions[route]({request, url, input});
			// Anything that may change what readers see
			if (route === 'POST rpc' || route === 'POST setup' || route === 'PUT file') {
				pages.changed();
				// A manuscript may now wait to be checked, or a reviewer be needed
				changed();
			}
			if (route === 'GET file') {
				// A reader taking a published article inside the app counts too
				if (!request.headers.authorization) {
					const [article] = await data.own('select submission_id as id from public.articles where file_path = $1',
						[url.searchParams.get('path')]);
					if (article) await counted(request, {id: article.id, kind: 'downloads'});
				}
				return send(200, 'application/octet-stream', result, {'Content-Disposition': 'attachment'});
			}
			return json(200, result);
		} catch (error) {
			if (error instanceof Refused) return json(error.status, {message: error.message});
			// A key that may only read tried to change something
			if (error.code === '25006') return json(403, {message: 'this API key may only read', code: error.code});
			if (TELLABLE.test(error.code ?? '') || /^bad name/.test(error.message)) {
				const status = error.code === '42501' ? 403 : error.code === '40001' ? 409 : 400;
				return json(status, {message: error.message, code: error.code});
			}
			// Anything else is ours to look at, not the visitor's
			log(`${request.method} ${request.url.split('?')[0].slice(0, 100)} failed: ${brief(error)}`);
			if (response.headersSent) return response.destroy();
			return json(500, {message: 'something went wrong on the server'});
		} finally {
			release?.();
		}
	});
	// A browser or the proxy sends the headers at once; a whole upload may be slow
	server.headersTimeout = 20_000;
	server.requestTimeout = 300_000;
	server.maxConnections = 2000;

	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', resolve);
	});
	const actual = server.address().port;
	home = publicAddress ?? `http://127.0.0.1:${actual}/`;
	own = new Set([`127.0.0.1:${actual}`, `localhost:${actual}`]);
	hosts = new Set([...own, new URL(home).host]);
	pages = publicSite({data, store, base: () => `${home}journal/`});
	harvest = oai({data, base: () => home});
	if (publicAddress && !await journal()) {
		setupCode = (await readFile(codeFile, 'utf8').catch(() => '')).trim();
		if (!setupCode) {
			setupCode = randomBytes(8).toString('hex').match(/.{4}/g).join('-');
			await writeFile(codeFile, `${setupCode}\n`, {mode: 0o600});
		}
	}
	post?.start({own: data.own, address: home});

	return {server, address: home, people,
		async close() {
			await new Promise((resolve) => {
				server.close(resolve);
				server.closeAllConnections();
			});
			await post?.stop();
		}};
}
