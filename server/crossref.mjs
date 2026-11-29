// Talking to Crossref from the server: sending a deposit, asking what became of
// it, and looking up the DOIs of references. The account is read from
// settings.json and goes nowhere but to Crossref's own addresses, over HTTPS.
// It is never stored in the database, written to the log or sent to a browser.
// Nothing here contacts anyone until a signed-in person asks.
import {createHash, randomUUID} from 'node:crypto';
import {crossrefXml, preprintXml} from '../app/deposit.js';
import {doiOf, tidy} from '../app/xml/common.js';
import {makeVerbs} from '../app/sql-verbs.js';
import {Refused, limiter} from './accounts.mjs';

/** The only addresses ever contacted, as Crossref documents them. Not settable. */
export const DEPOSIT_HOSTS = {test: 'https://test.crossref.org', live: 'https://doi.crossref.org'};
export const REST_WORKS = 'https://api.crossref.org/works';
const SYSTEM = {test: 'the test system', live: 'Crossref'};
// The most Crossref takes in one XML deposit
const MAX_DEPOSIT_BYTES = 10 * 1024 * 1024;
const WAIT = {deposit: 60_000, report: 30_000, lookup: 20_000};
// Without an address to identify itself, a program may ask one search a second
const BETWEEN_SEARCHES = 1100;
const SEARCHES_AT_ONCE = 10;
const AGENT = {'User-Agent': 'plainjournal'};
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const wrong = (what) => new Error(`settings.json: ${what}`);
const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200
	&& !/[\u0000-\u001f\u007f]/.test(value);

/**
 * Checks the "crossref" part of settings.json; null means nothing is sent from
 * here. No message repeats a value, so that a password cannot reach the log.
 *   "crossref": {"test": {"user": "…", "password": "…"},
 *     "live": {"user": "…", "password": "…"}, "site": "https://…/"}
 */
export function crossrefSettings(value) {
	if (value === null || value === undefined) return null;
	if (typeof value !== 'object' || Array.isArray(value)) throw wrong('"crossref" must be a group of settings, or null');
	if (Object.keys(value).some((k) => !['test', 'live', 'site'].includes(k))) {
		throw wrong('"crossref" takes only "test", "live" and "site"');
	}
	const out = {};
	for (const system of ['test', 'live']) {
		const account = value[system];
		if (account === null || account === undefined) continue;
		if (typeof account !== 'object' || !text(account.user) || !text(account.password)) {
			throw wrong(`"crossref.${system}" needs a "user" and a "password"`);
		}
		out[system] = {user: account.user, password: account.password};
	}
	if (value.site !== null && value.site !== undefined) {
		if (typeof value.site !== 'string' || !/^https:\/\/[^\s"<>?#@]+\/$/.test(value.site)) {
			throw wrong('"crossref.site" must be the https:// address of the public pages, ending /');
		}
		out.site = value.site;
	}
	return out;
}

/** An answer's words, no more than `most` bytes of them */
async function read(response, most) {
	const reader = response.body?.getReader();
	if (!reader) return '';
	const parts = [];
	let size = 0;
	while (size < most) {
		const {done, value} = await reader.read();
		if (done) break;
		parts.push(value);
		size += value.length;
	}
	if (size >= most) await reader.cancel().catch(() => {});
	return Buffer.concat(parts).subarray(0, most).toString('utf8');
}

/** Takes the account out of anything Crossref sends back, however it is written */
export function hidden(words, {user, password}) {
	const forms = [password, encodeURIComponent(password), new URLSearchParams({p: password}).toString().slice(2),
		password.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]),
		password.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c])];
	let out = String(words);
	for (const form of new Set(forms)) out = out.split(form).join('[hidden]');
	// The user name only where it stands as a word, so that a short one does not
	// spoil the names of the report's own parts
	for (const form of user ? new Set([user, encodeURIComponent(user)]) : []) {
		const plain = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		out = out.replace(new RegExp(`(?<![\\w<-]|</)${plain}(?![\\w>-])`, 'g'), '[hidden]');
	}
	return out.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
}

/** Why a request failed, in words that cannot hold the address asked or a password */
function failure(error) {
	const code = error?.cause?.code;
	const kind = error?.name === 'TimeoutError' ? 'no answer in time'
		: /^[A-Z][A-Z0-9_]{2,40}$/.test(code ?? '') ? code : 'the connection failed';
	return `Crossref could not be reached, or gave no complete answer (${kind}).`;
}

/** What the answer to a deposit means. "Received" is only a place in Crossref's queue. */
export function outcomeOf(status, words) {
	if (status >= 200 && status < 300 && /successfully received/i.test(words)) return 'received';
	if (status >= 400 && status < 500) return 'refused';
	return 'unclear';
}

/**
 * @param {object} p
 * @param {object} p.data  the open database
 * @param {object|null} p.settings  checked "crossref" settings
 * @param {() => string|null} p.site  the public pages' address, if the server has one
 * @param {typeof fetch} [p.fetch]  how to reach the web; tests give a stand-in
 * @param {(ms: number) => Promise<void>} [p.wait]
 * @param {(line: string) => void} [p.log]
 */
export function crossref({data, settings = null, site = () => null, fetch = globalThis.fetch,
	wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = console.error}) {
	const sends = limiter(20, 60);
	const reports = limiter(60, 60);
	const lookups = limiter(30, 60);
	let searching = false;
	let searched = false;

	const verbs = (user) => makeVerbs((sql, params) => data.asUser(user.id, sql, params));
	const journal = async () => (await data.own('select id from public.journals order by slug limit 1'))[0];
	/** The journal, if this person has one of these roles in it */
	async function staff(user, roles = ['manager']) {
		const found = await journal();
		const [may] = await data.asUser(user.id, 'select app.has_role($1, $2) as ok', [found.id, roles]);
		if (!may?.ok) throw new Refused('not allowed', 403);
		return found;
	}
	const address = () => settings?.site ?? site();
	const accountFor = (system) => {
		if (!Object.hasOwn(DEPOSIT_HOSTS, system)) throw new Refused('choose the test system or the live one');
		const account = settings?.[system];
		if (!account) {
			throw new Refused(`no account for ${SYSTEM[system]} is in settings.json on the computer that runs the journal`, 409);
		}
		return account;
	};

	/** What this server can do, with nothing secret in it */
	async function status(user) {
		await staff(user, ['manager', 'editor']);
		return {test: Boolean(settings?.test), live: Boolean(settings?.live), site: address()};
	}

	/** Builds the deposit from the public record, as this person, and sends it */
	async function send(user, {system, submission = null, kind = 'articles'}) {
		const {id: journalId} = await staff(user);
		const account = accountFor(system);
		if (submission !== null && !ID.test(String(submission))) throw new Refused('that article is not known');
		if (!['articles', 'preprints'].includes(kind)) throw new Refused('choose articles or preprints');
		const base = address();
		if (!base?.startsWith('https://')) {
			throw new Refused('give the https:// address of the public pages: "crossref.site" in settings.json', 409);
		}
		const {select} = verbs(user);
		const [[found], published, notices, [rules], funders, referenceDois, preprints, preprintVersions] = await Promise.all([
			select('journals', {id: journalId}), select('articles', {journal_id: journalId}), select('article_notices'),
			select('doi_settings', {journal_id: journalId}), select('deposit_funders'), select('reference_dois'),
			select('preprints', {journal_id: journalId}), select('preprint_versions')]);
		const articles = submission ? published.filter((a) => a.submission_id === submission) : published;
		if (kind === 'articles' && !articles.length) throw new Refused('there is no published article to send');
		const batch = `pj-${randomUUID()}`;
		const who = {depositor: rules?.depositor_name, email: rules?.depositor_email, registrant: rules?.registrant, batch};
		let made;
		try {
			// Crossref takes preprints and journal articles in separate files
			made = kind === 'preprints'
				? preprintXml({journal: found, preprints, versions: preprintVersions, articles: published, settings: rules},
					base, who)
				: crossrefXml({journal: found, articles, notices, settings: rules, funders, referenceDois, preprints,
					preprintVersions}, base, who);
		} catch (error) {
			throw new Refused(error.message);
		}
		const bytes = Buffer.from(made.xml);
		if (bytes.length > MAX_DEPOSIT_BYTES) {
			throw new Refused('the file is larger than the 10 MB Crossref takes; send articles one at a time');
		}
		sends.take(journalId);
		// Recorded first: if this fails, nothing leaves
		const [{id}] = await data.own('select app.deposit_started($1, $2, $3, $4, $5, $6) as id',
			[user.id, journalId, system, batch, JSON.stringify(made.items),
				createHash('sha256').update(bytes).digest('hex')]);
		const form = new FormData();
		form.set('operation', 'doMDUpload');
		form.set('login_id', account.user);
		form.set('login_passwd', account.password);
		form.set('fname', new Blob([bytes], {type: 'application/xml'}), `${batch}.xml`);
		let outcome = 'unclear';
		let code = null;
		let answer;
		try {
			// A redirect is refused: the account must not follow it anywhere
			const response = await fetch(`${DEPOSIT_HOSTS[system]}/servlet/deposit`, {method: 'POST', body: form,
				headers: AGENT, redirect: 'error', signal: AbortSignal.timeout(WAIT.deposit)});
			code = response.status;
			const words = hidden(await read(response, 64 * 1024), account);
			outcome = outcomeOf(code, words);
			answer = tidy(words.replace(/<[^>]*>/g, ' ')).slice(0, 4000) || '(an empty answer)';
		} catch (error) {
			answer = failure(error);
		}
		await data.own('select app.deposit_answered($1, $2, $3, $4)', [id, outcome, code, answer]);
		log(`Crossref deposit ${batch} to ${SYSTEM[system]}: ${outcome}${code ? ` (HTTP ${code})` : ''}`);
		return {id, outcome, status: code, answer, count: made.count, left: made.left, notes: made.notes};
	}

	/**
	 * Asks Crossref what became of a deposit. Its documented address for this
	 * takes the account as part of the address, so the address is never logged.
	 */
	async function check(user, {id}) {
		const {id: journalId} = await staff(user);
		if (!ID.test(String(id))) throw new Refused('that deposit is not known');
		const [deposit] = await data.asUser(user.id,
			'select system, batch_id from public.crossref_deposits where id = $1 and journal_id = $2', [id, journalId]);
		if (!deposit) throw new Refused('that deposit is not known', 404);
		const account = accountFor(deposit.system);
		reports.take(journalId);
		const query = new URLSearchParams({usr: account.user, pwd: account.password,
			file_name: `${deposit.batch_id}.xml`, type: 'result'});
		let report;
		try {
			const response = await fetch(`${DEPOSIT_HOSTS[deposit.system]}/servlet/submissionDownload?${query}`,
				{method: 'GET', headers: AGENT, redirect: 'error', signal: AbortSignal.timeout(WAIT.report)});
			const words = hidden(await read(response, 256 * 1024), account);
			if (!response.ok) throw new Refused(`Crossref answered with an error (HTTP ${response.status})`, 502);
			report = words.slice(0, 20000);
		} catch (error) {
			if (error instanceof Refused) throw error;
			throw new Refused(failure(error), 502);
		}
		await data.own('select app.deposit_checked($1, $2, $3)', [user.id, id, report]);
		const count = (name) => {
			const found = new RegExp(`<${name}>\\s*(\\d{1,7})\\s*</${name}>`).exec(report)?.[1];
			return found === undefined ? null : Number(found);
		};
		return {report, records: count('record_count'), succeeded: count('success_count'),
			warnings: count('warning_count'), failed: count('failure_count')};
	}

	/** One suggestion as Crossref describes it, with only plain, short words kept */
	function candidate(item) {
		const short = (value) => tidy(typeof value === 'string' ? value : '').slice(0, 300);
		const doi = doiOf(item?.DOI);
		if (!doi || doi.length > 210) return null;
		const year = item.issued?.['date-parts']?.[0]?.[0];
		return {doi, title: short(item.title?.[0]), journal: short(item['container-title']?.[0]),
			authors: (Array.isArray(item.author) ? item.author : []).slice(0, 3)
				.map((a) => short(a?.family ?? a?.name)).filter(Boolean).join(', '),
			year: Number.isInteger(year) ? year : null};
	}

	/**
	 * Searches Crossref for the references of one published article that have no
	 * DOI. Only the words of those references are sent, and nothing is saved: a
	 * person confirms each DOI afterwards.
	 */
	async function lookup(user, {submission, from = 0}) {
		const {id: journalId} = await staff(user, ['manager', 'editor']);
		if (!ID.test(String(submission))) throw new Refused('that article is not known');
		const [may] = await data.asUser(user.id, 'select app.can_edit($1) as ok', [submission]);
		if (!may?.ok) throw new Refused('not allowed', 403);
		const {select} = verbs(user);
		const [rules] = await select('doi_settings', {journal_id: journalId});
		if (!rules?.lookup_references) throw new Refused('looking up reference DOIs is switched off', 409);
		const [article] = await select('articles', {submission_id: submission, journal_id: journalId});
		if (!article) throw new Refused('that article is not published', 409);
		const saved = new Set((await select('reference_dois', {submission_id: submission})).map((r) => r.reference_id));
		const lacking = (article.full_text?.references ?? [])
			.filter((r) => tidy(r.text) && !r.doi && !saved.has(r.id));
		const start = Number.isInteger(from) && from > 0 ? from : 0;
		const asked = lacking.slice(start, start + SEARCHES_AT_ONCE);
		if (searching) throw new Refused('a search is already running; wait a moment', 429);
		searching = true;
		const found = [];
		let problem = null;
		try {
			if (asked.length) lookups.take(user.id);
			for (const reference of asked) {
				if (searched) await wait(BETWEEN_SEARCHES);
				searched = true;
				const query = new URLSearchParams({rows: '3', select: 'DOI,title,author,issued,container-title',
					'query.bibliographic': tidy(reference.text).slice(0, 1000)});
				try {
					const response = await fetch(`${REST_WORKS}?${query}`, {method: 'GET', redirect: 'error',
						headers: {...AGENT, Accept: 'application/json'}, signal: AbortSignal.timeout(WAIT.lookup)});
					if (response.status === 429) problem = 'Crossref asks for fewer searches; try again later.';
					else if (!response.ok) problem = `Crossref answered with an error (HTTP ${response.status}).`;
					if (problem) {
						await response.body?.cancel().catch(() => {});
						break;
					}
					const items = JSON.parse(await read(response, 512 * 1024))?.message?.items;
					found.push({reference: reference.id, text: reference.text,
						candidates: (Array.isArray(items) ? items.slice(0, 3) : []).map(candidate).filter(Boolean)});
				} catch (error) {
					problem = error instanceof SyntaxError ? 'Crossref’s answer could not be read.' : failure(error);
					break;
				}
			}
		} finally {
			searching = false;
		}
		const next = start + found.length;
		return {found, total: lacking.length, next: next < lacking.length ? next : null, problem};
	}

	return {status, send, check, lookup};
}
