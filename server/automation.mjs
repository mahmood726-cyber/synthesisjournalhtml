// The self-contained server's part in the near-automatic journal
// (docs/automation.md). It asks the screening engine about each version waiting
// to be read, hands the reports to the database, checks the copy for reviewers
// for names and asks the database to invite and replace reviewers. Where the
// journal chose it, it also asks for the reminders, sends the invitations to
// named reviewers and prepares a manuscript for publication.
//
// It decides nothing. What follows from a report, and who may be asked, are
// rules in the database (db/migrations/0033), each of which can be run again
// without doing anything twice. Everything this program has to know after a
// restart is in the database, so it simply looks again.
import {access} from 'node:fs/promises';
import path from 'node:path';
import {rulesRunner} from './screening-rules.mjs';
import {packed} from './screening-store.mjs';
import {preparation} from './prepare.mjs';
import {converters} from './pdfa.mjs';

/** How often to look when nothing has said there is something to do */
const EVERY_MS = 5_000;
/** How often to say that the service is here, and to try the model */
const BEAT_MS = {working: 30_000, idle: 120_000};
const PROBE_MS = 60_000;
const PLACE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const brief = (error) => (error.constructor === Error ? error.message.slice(0, 300)
	: `${error.name}${error.code ? ` ${error.code}` : ''}`);

/** What the authors may be shown, as decide.js made it */
const authorReport = ({status, message, notes, items}) => ({status, message, notes, items});

/** What editors are shown. It names unpublished manuscripts by mark only */
function editorReport(status, early) {
	const {editor} = status.decision;
	const model = editor.model;
	return {outcome: editor.outcome, meaning: editor.meaning, rulesAlone: editor.rulesAlone,
		reasons: early ? [...editor.reasons.filter((r) => !r.startsWith('No language model is set up')),
			'Sent back on the rules alone, while the model was still reading.'] : editor.reasons,
		notes: editor.notes, gaps: editor.gaps,
		checks: editor.checks.map((c) => (c.result === 'review' ? c : {...c, evidence: []})),
		model: model ? {state: model.state, read: model.read, of: model.of, why: model.why, points: model.points,
			notRead: [...new Set((model.notRead ?? []).map((n) => n.why))]} : null};
}

/** The marks a report uses, and the manuscript each stands for */
function marksUsed(text, others = {}) {
	const used = [...new Set(text.match(/other-\d+/g) ?? [])];
	return Object.fromEntries(used.filter((mark) => Object.hasOwn(others, mark)).map((mark) => [mark, others[mark]]));
}

/**
 * @param {object} options
 * @param {{own: Function, dataDir: string}} options.data  from openDatabase
 * @param {object} options.engine  from screeningEngine
 * @param {number} [options.every]  in milliseconds
 * @param {(named: {email: string, full_name: string, journal: string, reminder: boolean, has_account: boolean})
 *   => Promise<unknown>} [options.nominate]  e-mails a named reviewer; left out where no e-mail is set up
 * @param {Function} [options.convert]  makes a PDF from a manuscript
 */
export function automation({data, engine, log = console.log, every = EVERY_MS, probeEvery = PROBE_MS,
	runner = rulesRunner({minutes: 15}), nominate = null, convert, found = converters}) {
	const prepare = preparation({data, ...(convert && {convert})});
	let converter = null;
	let running = null;
	let again = false;
	let timer = null;
	let stopped = false;
	let beaten = 0;
	let said = null;
	let probed = 0;
	let probe = null;
	const faults = new Map(); // so that one lasting fault is not logged at every turn
	// What has been done about each unfinished job, so that its text is not read
	// again until something about it changes
	const looked = new Map();

	/** One manuscript's fault must not stop the others */
	async function attempt(what, work) {
		try {
			await work();
			faults.delete(what);
		} catch (error) {
			if (stopped) return;
			const why = brief(error);
			if (faults.get(what) !== why) log(`Automation could not ${what}: ${why}`);
			faults.set(what, why);
		}
	}

	async function beat(working) {
		const {model, retraction, unanswered} = engine.service();
		if (model && working && Date.now() - probed >= probeEvery) {
			probed = Date.now();
			probe = await engine.reachable();
		}
		const asking = engine.unfinished().length > 0;
		const reachable = !model ? null : asking && unanswered ? false : probe?.reachable ?? null;
		const why = reachable === false ? (asking && unanswered) || probe?.why || null : null;
		const listed = retraction ? await access(retraction).then(() => true, () => false) : false;
		const now = JSON.stringify([model, listed, reachable, why]);
		if (now === said && Date.now() - beaten < (working ? BEAT_MS.working : BEAT_MS.idle)) return;
		await data.own('select app.system_service($1, $2, $3, $4, $5)', [Boolean(model), model, listed, reachable, why]);
		// Looked for once: installing a converter takes effect at the next start
		converter ??= await found().then((c) => Boolean(c.ghostscript && c.libreoffice), () => false);
		await data.own('select app.system_means($1, $2)', [Boolean(nominate), converter]);
		said = now;
		beaten = Date.now();
	}

	/** Hands a report to the database; says what followed */
	async function record(wanted, version, status, early) {
		const editor = editorReport(status, early);
		const [{done}] = await data.own(`select app.system_screening_result($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb,
			$8::jsonb) as done`, [wanted.submission_id, wanted.round, version, early, status.decision.outcome,
			packed(authorReport(status.decision.author)), packed(editor),
			packed(marksUsed(packed(editor), status.others))]);
		return done;
	}

	async function screenOne(wanted, held) {
		// Read first: the database refuses a report if the manuscript changes after this
		const [paper] = await data.own('select version from public.submissions where id = $1', [wanted.submission_id]);
		const key = `${wanted.submission_id} ${wanted.round}`;
		const now = held && JSON.stringify([paper.version, wanted, held.state, held.waiting]);
		if (held && looked.get(key) === now) return;
		looked.delete(key);
		const status = await engine.request({submission: wanted.submission_id, round: wanted.round,
			disputed: wanted.disputed, policy: {modelMayReturn: wanted.model_returns, modelAdvice: wanted.model_advice}, tag: wanted.attempt});
		if (status.state === 'done' || status.state === 'failed') {
			await record(wanted, paper.version, status, false);
			return;
		}
		if (status.state !== 'reading' && status.state !== 'waiting') return;
		if (held?.state === 'reading') looked.set(key, now);
		await data.own('select app.system_waiting($1, $2, $3)',
			[wanted.submission_id, wanted.round, status.state === 'waiting']);
		if (wanted.return_early && status.early?.outcome === 'RETURN') {
			const done = await record(wanted, paper.version, {...status, decision: status.early}, true);
			// The authors will send a new version: the model need not finish this one
			if (done === 'returned') await engine.drop(status.id);
		}
	}

	/** Reads the copy for reviewers for the authors' names */
	async function namesFound(submission, asked) {
		const unread = [{unread: true, who: '', where: '', quote: 'The copy could not be read.'}];
		if (!PLACE.test(asked.path) || !['docx', 'txt'].includes(asked.extension)) return unread;
		const [paper] = await data.own('select title, abstract, keywords from public.submissions where id = $1',
			[submission]);
		const authors = await data.own(`select full_name, given_names, family_name, email, orcid
			from public.submission_authors where submission_id = $1 order by position`, [submission]);
		const result = await runner.run({type: 'names', title: paper.title, abstract: paper.abstract,
			keywords: paper.keywords ?? [], authors,
			file: {path: path.join(data.dataDir, 'files', ...asked.path.split('/')), extension: asked.extension}});
		return result.read ? result.found : unread;
	}

	async function inviteOne(submission) {
		const ask = async () => (await data.own('select app.system_invite($1) as said', [submission]))[0].said;
		const first = await ask();
		if (first.state !== 'check') return;
		const found = await namesFound(submission, first);
		await data.own('select app.system_copy_check($1, $2, $3, $4::jsonb)',
			[submission, first.round, first.sha256, packed(found)]);
		await ask();
	}

	async function turn() {
		const [{working}] = await data.own('select exists (select 1 from public.automation where active) as working');
		await attempt('say that it is here', () => beat(working));
		const held = new Map(engine.unfinished().map((j) => [`${j.submission} ${j.round}`, j]));
		for (const wanted of await data.own('select * from app.system_wanted()')) {
			if (stopped) return;
			await attempt(`screen ${wanted.submission_id}`,
				() => screenOne(wanted, held.get(`${wanted.submission_id} ${wanted.round}`)));
		}
		for (const job of engine.unfinished()) {
			if (stopped) return;
			await attempt(`give up ${job.id}`, async () => {
				const [{moved}] = await data.own('select app.system_moved_on($1, $2) as moved', [job.submission, job.round]);
				if (moved) await engine.drop(job.id);
			});
		}
		await attempt('end unanswered invitations', () => data.own('select app.system_expire()'));
		for (const row of await data.own('select * from app.system_invitable() as x (id)')) {
			if (stopped) return;
			await attempt(`invite reviewers for ${row.id}`, () => inviteOne(row.id));
		}
		if (stopped) return;
		await attempt('keep the dates', () => data.own('select app.system_clock()'));
		await attempt('remind about proofs', () => data.own('select app.system_proof_reminders()'));
		for (const wanted of await data.own('select * from app.system_to_prepare()')) {
			if (stopped) return;
			await attempt(`prepare ${wanted.submission_id}`, () => prepare.one(wanted));
		}
		await attempt('invite named reviewers', async () => {
			// Asked even without e-mail: this is also where unanswered names are deleted
			const named = await data.own('select * from app.system_nominations()');
			if (!nominate) return;
			for (const one of named.slice(0, 20)) {
				if (stopped) return;
				// Recorded first, so that a fault can never send it again
				await data.own('select app.system_nomination_sent($1, $2)', [one.email, one.reminder]);
				await nominate(one);
			}
		});
	}

	/** Looks now, or once more after the look in progress; resolves when done */
	function kick() {
		if (stopped) return Promise.resolve();
		if (running) {
			again = true;
			return running;
		}
		running = (async () => {
			do {
				again = false;
				await attempt('look for work', turn);
			} while (again && !stopped);
		})().finally(() => (running = null));
		return running;
	}

	return {
		kick,
		/** Takes up whatever waits, now and from now on */
		start() {
			timer = setInterval(kick, every);
			timer.unref();
			return kick();
		},
		async close() {
			stopped = true;
			clearInterval(timer);
			await running;
			await runner.close();
		},
	};
}
