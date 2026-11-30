// Where unfinished and finished screening is kept: the journal's database, in
// tables no app user can read (db/migrations/0033). Each change is one
// transaction, so that stopping the program at any moment leaves either the old
// state or the new.
//
// While a manuscript is being read its text is there; afterwards the reports,
// which name no unpublished manuscript. Database backups include them.

const ID = /^(?:screen|review|revision)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-\d{1,4}$/;
const STATES = ['queued', 'reading', 'done', 'failed'];

/** What is remembered of each job without reading it */
const summary = ({state, kind, submission, round, created, order, waiting}) =>
	({state, kind, submission, round, created, order, waiting: Boolean(waiting)});
const unfinished = (job) => job.state === 'queued' || job.state === 'reading';

/** A model or a file may hold characters a database refuses to keep */
const clean = (key, value) => (typeof value === 'string' ? value.toWellFormed().replaceAll('\u0000', '\uFFFD') : value);
export const packed = (value) => JSON.stringify(value, clean);

/** @param {{own: Function, db: object}} data  from openDatabase */
export async function jobStore(data, {log = console.log} = {}) {
	const index = new Map();
	// What is already written of each unfinished job, so that a long text is not
	// written again after every answer
	const written = new Map();

	const read = async (id) => {
		if (!ID.test(id)) throw new Error('not a screening job');
		const [row] = await data.own('select job, prepared from app.screening_jobs where id = $1 and not set_aside', [id]);
		if (!row) return null;
		try {
			const job = JSON.parse(row.job);
			if (job?.id !== id || job.format !== 1 || !STATES.includes(job.state)) throw new SyntaxError('not a job');
			if (row.prepared !== null) job.prepared = JSON.parse(row.prepared);
			const kept = await data.own('select name, answer from app.screening_answers where job_id = $1', [id]);
			job.answers = Object.fromEntries(kept.map((a) => [a.name, JSON.parse(a.answer)]));
			return job;
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			// Set aside rather than deleted. Set aside, a job counts as never done
			await data.own('update app.screening_jobs set set_aside = true where id = $1', [id]);
			index.delete(id);
			written.delete(id);
			log(`Screening: a job could not be understood and was set aside (${id}).`);
			return null;
		}
	};

	for (const {id} of await data.own('select id from app.screening_jobs where not set_aside order by id')) {
		const job = await read(id);
		if (job) index.set(id, summary(job));
	}

	let queue = Promise.resolve();
	const inTurn = (work) => {
		const turn = queue.then(work);
		queue = turn.catch(() => {});
		return turn;
	};

	return {
		index,
		read,
		write(job) {
			// Taken now: the job may change while this waits its turn
			const {answers, prepared, ...rest} = job;
			const text = packed(rest);
			const now = new Map(Object.entries(answers).map(([name, answer]) => [name, packed(answer)]));
			const kept = summary(job);
			const order = job.order;
			return inTurn(async () => {
				const before = written.get(job.id);
				const same = before?.order === order;
				const fresh = !same || before.prepared !== prepared;
				const preparedText = fresh && prepared !== undefined ? packed(prepared) : null;
				await data.db.transaction(async (tx) => {
					await tx.query(`insert into app.screening_jobs (id, submission_id, kind, round, job, prepared)
						values ($1, $2, $3, $4, $5, $6)
						on conflict (id) do update set job = excluded.job, set_aside = false, saved_at = clock_timestamp(),
							prepared = case when $7 then excluded.prepared else app.screening_jobs.prepared end`,
					[job.id, job.submission, job.kind, job.round, text, preparedText, fresh]);
					await tx.query('delete from app.screening_answers where job_id = $1 and not (name = any ($2))',
						[job.id, [...now.keys()]]);
					for (const [name, answer] of now) {
						if (same && before.answers.get(name) === answer) continue;
						await tx.query(`insert into app.screening_answers (job_id, name, answer) values ($1, $2, $3)
							on conflict (job_id, name) do update set answer = excluded.answer`, [job.id, name, answer]);
					}
				});
				if (unfinished(job)) written.set(job.id, {order, prepared, answers: now});
				else written.delete(job.id);
				index.set(job.id, kept);
			});
		},
		remove(id) {
			index.delete(id);
			return inTurn(async () => {
				await data.db.transaction(async (tx) => {
					await tx.query('delete from app.screening_answers where job_id = $1', [id]);
					await tx.query('delete from app.screening_jobs where id = $1', [id]);
				});
				written.delete(id);
				index.delete(id);
			});
		},
		/** Resolves when everything asked to be written has been */
		settled: () => queue,
	};
}
