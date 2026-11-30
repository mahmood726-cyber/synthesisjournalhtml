// Screening on the server, as slow, unattended work (docs/server-model.md).
//
// Asking for a manuscript to be screened writes a job down and returns at once:
// nobody's request waits for the model. Two queues then work through the jobs,
// each doing one thing at a time. One runs the rules, in a separate thread. The
// other puts the model its questions, one passage at a time, however long each
// takes, and writes every answer down before the next question, so that after a
// restart no finished passage is read again.
//
// Until a job is done it is "still being read", which is never a pass. The
// engine decides nothing about a manuscript: server/automation.mjs takes its
// reports to the database, whose rules say what follows.
import {createHash} from 'node:crypto';
import {decide, undecided, DEFAULT_POLICY} from '../app/screen/decide.js';
import {submissionTask} from '../app/screen/model-submission.js';
import {reviewTask} from '../app/screen/model-review.js';
import {revisionTask, checkPoints} from '../app/screen/model-revision.js';
import {versionRecord, corpus} from './screening-inputs.mjs';
import {jobStore} from './screening-store.mjs';
import {rulesRunner} from './screening-rules.mjs';
import {modelClient} from './model.mjs';

export const KINDS = ['screen', 'review', 'revision'];
/** How long to leave an unreachable model before asking again, in seconds */
const PAUSES = [30, 60, 120, 300, 600, 900];
const MOST_PENDING = 500;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Our own faults say what is wrong; any other could repeat stored text, so only its kind is told */
const brief = (error) => (error.constructor === Error ? error.message.slice(0, 300)
	: `${error.name}${error.code ? ` ${error.code}` : ''}`);
const NOT_SET = 'no language model is set up';

const pending = (entry) => entry.state === 'queued' || entry.state === 'reading';

/**
 * @param {object} options
 * @param {object} options.data  from openDatabase
 * @param {object|null} options.settings  from screeningSettings
 * @param {object} [options.client]  asks the model; made from the settings if not given
 * @param {object} [options.runner]  runs the rules
 * @param {number[]} [options.pauses]  in milliseconds
 * @param {() => void} [options.changed]  told when a job has something new to say
 */
export async function screeningEngine({data, settings = null, log = console.log, client, runner,
	pauses = PAUSES.map((s) => s * 1000), mostPending = MOST_PENDING, changed = () => {}}) {
	const config = settings ?? {model: null, rulesMinutes: 15, retractionWatch: null, policy: DEFAULT_POLICY};
	const store = await jobStore(data, {log});
	const model = config.model ? client ?? modelClient(config.model, {log}) : null;
	const rules = runner ?? rulesRunner({minutes: config.rulesMinutes});
	// Which writing of each job is the current one, so that an old one is not put back
	const latest = new Map([...store.index].map(([id, entry]) => [id, entry.order]));
	let order = Math.max(0, ...latest.values());
	const stop = new AbortController();
	const asking = new Map(); // job -> the question now with the model, to withdraw it
	const tasks = new Map(); // job -> its task and the names of its questions
	let preparing = null;
	let pausedUntil = 0;
	let outages = 0;
	let outageSince = null;
	let timer = null;
	let idle = [];
	let unanswered = null; // why the model last did not answer; null once it has
	const policyOf = (job) => ({...config.policy, ...job.policy});

	const current = (job) => latest.get(job.id) === job.order;
	const save = (job) => (current(job) ? store.write(job) : Promise.resolve());
	const oldest = (state) => [...store.index].filter(([, e]) => e.state === state).sort((a, b) => a[1].order - b[1].order)[0]?.[0];

	function taskFor(job) {
		const kept = tasks.get(job.id);
		if (kept?.order === job.order) return kept;
		const options = config.model
			? {passageChars: config.model.passageChars, maxPassages: config.model.maxPassages} : {};
		let task;
		if (job.kind === 'screen') task = submissionTask(job.prepared.doc, options);
		else if (job.kind === 'review') task = reviewTask(job.prepared.versions[0].doc, options);
		else {
			const [old, now] = job.prepared.versions;
			task = revisionTask({oldDoc: old.doc, newDoc: now.doc, points: job.points, alsoOld: old.alsoHeld,
				unreadable: old.gaps.length || now.gaps.length ? 'Part of one version could not be read.' : null,
				tainted: now.tainted}, {passageChars: config.model?.passageChars});
		}
		// An answer is kept under everything that was asked, and of which model
		const names = new Map(task.requests.map((r) => [r.id, sha([config.model?.model ?? null, r.name, r.system, r.user, r.schema])]));
		const made = {order: job.order, task, names};
		tasks.set(job.id, made);
		return made;
	}
	const answersOf = (job) => {
		const {names} = taskFor(job);
		return Object.fromEntries([...names].filter(([, name]) => Object.hasOwn(job.answers, name))
			.map(([id, name]) => [id, job.answers[name]]));
	};

	/** The fingerprint of what a job is about, as it stands now */
	async function inputs(kind, submission, round, points) {
		const now = await versionRecord(data, submission, round);
		if (kind !== 'revision') return {round: now.round, versions: [now], fingerprint: now.fingerprint};
		if (now.round < 2) throw new Error('a first version is not a revision');
		const before = await versionRecord(data, submission, now.round - 1);
		return {round: now.round, versions: [before, now], fingerprint: sha([before.fingerprint, now.fingerprint, points])};
	}

	async function fail(job, why) {
		job.state = 'failed';
		job.error = why;
		delete job.prepared;
		tasks.delete(job.id);
		log(`Screening: ${job.id} could not be done: ${why}`);
		await save(job);
		changed();
	}

	// --- The rules ------------------------------------------------------------

	async function rulesStep() {
		const id = oldest('queued');
		if (!id) return false;
		const job = await store.read(id);
		if (!job) return true;
		preparing = id;
		try {
			const found = await inputs(job.kind, job.submission, job.round, job.points);
			const [first] = found.versions;
			if (job.kind === 'screen') {
				const held = await corpus(data, first.journalId, job.submission);
				// An unpublished manuscript goes to the rules under a mark, never its
				// name: no report holds it, and who may learn it is decided when read
				job.others = {};
				const others = held.map((other, i) => {
					if (other.kind === 'published') return other;
					const mark = `other-${i + 1}`;
					job.others[mark] = other.id;
					return {...other, id: mark, mark};
				});
				const made = await rules.run({type: 'screen', record: first.record, others,
					retractionPath: config.retractionWatch});
				job.prepared = {title: first.record.title, ...made, references: made.doc.references};
			} else {
				const made = await rules.run({type: 'documents', versions: found.versions.map((v) => ({...v.record,
					preferAnonymised: v.record.anonymousReview}))});
				job.prepared = {title: found.versions.at(-1).record.title, ...made};
			}
			if (stop.signal.aborted || !current(job)) return true;
			job.fingerprint = found.fingerprint;
			job.state = 'reading';
			tasks.delete(job.id);
			if (!model || !taskFor(job).task.next(answersOf(job))) await finish(job);
			else {
				await save(job);
				reading.kick();
				changed();
			}
		} catch (error) {
			// Stopped by the program closing: the job is taken up again next time
			if (stop.signal.aborted) return false;
			await fail(job, brief(error));
		} finally {
			preparing = null;
		}
		return true;
	}

	// --- Finishing ------------------------------------------------------------

	/** @param {string|null} [without]  why the questions still unanswered never will be */
	async function finish(job, without = null) {
		let found;
		try {
			found = await inputs(job.kind, job.submission, job.round, job.points);
		} catch (error) {
			await fail(job, brief(error));
			return;
		}
		if (found.fingerprint !== job.fingerprint) {
			// Something changed while it was read: start again from what is there now
			job.state = 'queued';
			delete job.prepared;
			tasks.delete(job.id);
			await save(job);
			checking.kick();
			return;
		}
		try {
			conclude(job, without);
		} catch (error) {
			await fail(job, brief(error));
			return;
		}
		job.state = 'done';
		job.finished = new Date().toISOString();
		job.waiting = null;
		job.waitingSince = null;
		delete job.prepared;
		tasks.delete(job.id);
		await save(job);
		changed();
	}

	/** What the answers come to */
	function conclude(job, without) {
		const {task} = taskFor(job);
		const answers = answersOf(job);
		const missing = model ? without : NOT_SET;
		if (missing) {
			for (const request of task.requests) answers[request.id] ??= {failed: missing};
		}
		const made = task.result(answers);
		if (job.kind === 'screen') {
			const {checks, report, references, gaps, notes, title} = job.prepared;
			const found = model ? {...made, why: [...(without ? [`Given up: ${without}.`] : []), ...made.why]} : null;
			job.result = {model: found, decision: decide({checks, report, references, gaps, notes, title,
				model: found, disputed: job.disputed, policy: policyOf(job)})};
		} else {
			const why = [...(missing ? [`${missing[0].toUpperCase()}${missing.slice(1)}.`] : []), ...made.why];
			job.result = {...made, why, ...(missing && made.state !== 'complete' && {state: 'not_run'})};
			const tainted = job.kind === 'review' ? job.prepared.versions[0].tainted : null;
			// Points drafted from a manuscript that tries to steer the model are not given to a reviewer
			if (tainted) {
				job.result = {...job.result, state: 'incomplete', points: [],
					heldBack: [...job.result.points, ...job.result.heldBack], why: [tainted, ...job.result.why]};
			}
		}
	}

	// --- The model ------------------------------------------------------------

	async function modelStep() {
		const id = oldest('reading');
		if (!id) return false;
		if (Date.now() < pausedUntil) {
			clearTimeout(timer);
			timer = setTimeout(() => reading.kick(), pausedUntil - Date.now());
			return false;
		}
		const job = await store.read(id);
		if (!job) return true;
		let task;
		let names;
		let request;
		try {
			({task, names} = taskFor(job));
			request = model ? task.next(answersOf(job)) : null;
		} catch (error) {
			await fail(job, brief(error));
			return true;
		}
		if (!request) {
			await finish(job);
			return true;
		}
		const withdraw = new AbortController();
		asking.set(id, withdraw);
		const {name, system, user, schema} = request;
		const answer = await model.ask({name, system, user, schema},
			{signal: AbortSignal.any([stop.signal, withdraw.signal])});
		asking.delete(id);
		if (stop.signal.aborted) return false;
		if (!current(job) || answer.kind === 'aborted') return true;
		const asked = names.get(request.id);
		if (answer.ok) {
			job.answers[asked] = {data: answer.data};
			delete job.tries[asked];
		} else if (answer.kind === 'unavailable' || answer.kind === 'busy') {
			// Not the passage's fault, so not counted against it
			outageSince ??= job.waitingSince ?? Date.now();
			job.waitingSince ??= Date.now();
			job.waiting = answer.why;
			unanswered = answer.why;
			pausedUntil = Date.now() + pauses[Math.min(outages, pauses.length - 1)];
			outages += 1;
			await save(job);
			changed();
			await giveUp(answer.why);
			return true;
		} else {
			job.tries[asked] = (job.tries[asked] ?? 0) + 1;
			if (job.tries[asked] >= config.model.attempts) job.answers[asked] = {failed: answer.why};
		}
		outages = 0;
		outageSince = null;
		const back = job.waiting !== null;
		unanswered = null;
		job.waiting = null;
		job.waitingSince = null;
		await save(job);
		if (!task.next(answersOf(job))) await finish(job);
		else if (back) changed();
		return true;
	}

	/** Jobs that have waited too long for an unreachable model go to an editor */
	async function giveUp(why) {
		const most = config.model.giveUpAfterHours * 3_600_000;
		for (const [id, entry] of store.index) {
			if (entry.state !== 'reading' || Date.now() - Math.max(outageSince, Date.parse(entry.created)) < most) continue;
			const job = await store.read(id);
			if (job) await finish(job, `${why}, for ${config.model.giveUpAfterHours} hours`);
		}
	}

	// --- The two queues -------------------------------------------------------

	const settle = () => {
		if (checking.running || reading.running || [...store.index.values()].some(pending)) return;
		idle.splice(0).forEach((done) => done());
	};
	function queue(step) {
		let again = false;
		const lane = {
			running: null,
			kick() {
				if (stop.signal.aborted) return;
				if (lane.running) {
					again = true;
					return;
				}
				lane.running = (async () => {
					try {
						do {
							again = false;
							while (!stop.signal.aborted && await step()) await new Promise((next) => setImmediate(next));
						} while (again && !stop.signal.aborted);
					} catch (error) {
						// For example a full disk. Try again later rather than spin
						log(`Screening stopped for a minute: ${brief(error)}`);
						setTimeout(() => lane.kick(), 60_000).unref();
					} finally {
						lane.running = null;
						settle();
					}
				})();
			},
		};
		return lane;
	}
	const checking = queue(rulesStep);
	const reading = queue(modelStep);

	// --- What the rest of the program may ask ---------------------------------

	async function status({kind = 'screen', submission, round = null}) {
		if (!KINDS.includes(kind) || !UUID.test(submission ?? '')) throw new Error('not a screening job');
		const wanted = round ?? (await versionRecord(data, submission)).round;
		const id = `${kind}-${submission}-${wanted}`;
		const job = store.index.has(id) ? await store.read(id) : null;
		const said = (state, more = {}) => ({id, kind, submission, round: wanted, state, passed: false,
			progress: null, waiting: null, decision: null, result: null, ...more});
		const without = (state, outcome, why, title, more) => said(state,
			{...(kind === 'screen' && {decision: undecided(outcome, {title, why})}), ...more});
		if (!job) return without('none', 'NOT_ENOUGH_INFO', 'This version has not been screened.');
		if (job.state === 'queued') {
			return without(preparing === id ? 'checking' : 'queued', 'STILL_READING', 'The rules have not finished.');
		}
		if (job.state === 'failed') {
			return without('failed', 'NOT_ENOUGH_INFO', `The manuscript could not be screened: ${job.error}.`, '', {error: job.error});
		}
		if (job.state === 'reading') {
			const progress = taskFor(job).task.progress(answersOf(job));
			const {title} = job.prepared;
			const more = {progress, waiting: job.waiting};
			if (kind !== 'screen') return said(job.waiting ? 'waiting' : 'reading', more);
			const {checks, report, references, gaps, notes} = job.prepared;
			const found = {checks, report, references, gaps, notes, title, disputed: job.disputed, policy: policyOf(job)};
			return said(job.waiting ? 'waiting' : 'reading', {...more, others: job.others,
				decision: decide({...found, reading: {...progress, ...(job.waiting && {waiting: job.waiting})}}),
				// What the rules alone would say, for a journal that returns at once
				early: decide(found)});
		}
		const now = await inputs(kind, submission, wanted, job.points).catch(() => null);
		if (now?.fingerprint !== job.fingerprint) {
			return without('stale', 'NOT_ENOUGH_INFO', 'The manuscript or its record has changed since it was screened.');
		}
		if (kind !== 'screen') return said('done', {result: job.result});
		return said('done', {passed: job.result.decision.passed, decision: job.result.decision, result: job.result.model,
			others: job.others});
	}

	let asked = Promise.resolve();
	async function add({kind = 'screen', submission, round = null, points = null, disputed = [], again = false,
		policy = {}, tag = 0}) {
		if (!KINDS.includes(kind) || !UUID.test(submission ?? '')) throw new Error('not a screening job');
		if (!Array.isArray(disputed) || disputed.length > 200 || disputed.some((d) => typeof d !== 'string' || d.length > 200)) {
			throw new Error('the disputed points are not understood');
		}
		const numbered = kind === 'revision' ? checkPoints(points) : null;
		const found = await inputs(kind, submission, round, numbered);
		const id = `${kind}-${submission}-${found.round}`;
		const old = store.index.has(id) ? await store.read(id) : null;
		if (old && !again && old.fingerprint === found.fingerprint && sha(old.disputed) === sha(disputed)
			&& sha(old.policy ?? {}) === sha(policy) && (old.tag ?? 0) === tag) {
			return status({kind, submission, round: found.round});
		}
		if (!(old && pending(old)) && [...store.index.values()].filter(pending).length >= mostPending) {
			const why = 'Too many manuscripts are already waiting to be screened.';
			return {id, kind, submission, round: found.round, state: 'refused', passed: false, progress: null, waiting: null,
				decision: kind === 'screen' ? undecided('NOT_ENOUGH_INFO', {why}) : null, result: null};
		}
		order += 1;
		const job = {format: 1, id, kind, submission, round: found.round, order, created: new Date().toISOString(),
			state: 'queued', fingerprint: found.fingerprint, points: numbered, disputed, policy, tag, tries: {},
			waiting: null, waitingSince: null,
			// Answers already given are kept; questions that failed are put again
			answers: Object.fromEntries(Object.entries(old?.answers ?? {}).filter(([, a]) => a.failed === undefined))};
		latest.set(id, order);
		tasks.delete(id);
		asking.get(id)?.abort();
		await store.write(job);
		checking.kick();
		return status({kind, submission, round: found.round});
	}

	return {
		/** Takes up whatever was unfinished */
		open() {
			checking.kick();
			reading.kick();
		},
		/**
		 * Asks for a job and returns at once with its state; it never waits for the
		 * rules or the model.
		 * @param {{kind?: 'screen'|'review'|'revision', submission: string, round?: number,
		 *   points?: {n: number, text: string}[], disputed?: string[], again?: boolean,
		 *   policy?: object, tag?: number}} wanted  policy: this journal's choices over
		 *   those in the settings; tag: a new number asks for a new reading
		 */
		request(wanted) {
			const turn = asked.then(() => add(wanted));
			asked = turn.catch(() => {});
			return turn;
		},
		status,
		/** Unfinished screening of manuscripts */
		unfinished: () => [...store.index].filter(([, e]) => e.kind === 'screen' && pending(e))
			.map(([id, e]) => ({id, submission: e.submission, round: e.round, state: e.state, waiting: e.waiting})),
		/** Gives up a job whose manuscript has moved on, withdrawing its question */
		async drop(id) {
			latest.delete(id);
			tasks.delete(id);
			asking.get(id)?.abort();
			await store.remove(id);
			reading.kick();
			settle();
		},
		/** What can be said of the checks without reading any manuscript */
		service: () => ({model: config.model?.model ?? null, retraction: config.retractionWatch, unanswered}),
		/** Whether the model answers at all; null where none is set up */
		reachable: async () => (model?.reachable ? model.reachable({signal: stop.signal}) : null),
		/** Resolves when no job is unfinished. For tests and scripts */
		whenIdle: () => new Promise((resolve) => {
			idle.push(resolve);
			settle();
		}),
		async close() {
			stop.abort();
			clearTimeout(timer);
			await asked;
			await rules.close();
			await Promise.all([checking.running, reading.running]);
			await store.settled();
		},
	};
}
