// Hands one job at a time to the worker thread, with a limit on how long it may
// take. A worker that fails or overruns is stopped and a new one made.
import {Worker} from 'node:worker_threads';

export function rulesRunner({minutes = 15} = {}) {
	let worker = null;
	let waiting = null;
	let count = 0;
	let closed = false;
	let queue = Promise.resolve();

	const settle = ({result, error}) => {
		const current = waiting;
		waiting = null;
		if (!current) return;
		clearTimeout(current.timer);
		if (error) current.reject(new Error(error));
		else current.resolve(result);
	};
	const discard = () => {
		const old = worker;
		worker = null;
		return old?.terminate();
	};
	function start() {
		const made = new Worker(new URL('./screening-worker.mjs', import.meta.url));
		made.on('message', (message) => message.id === waiting?.id && settle(message));
		const gone = (why) => {
			if (worker !== made) return;
			worker = null;
			settle({error: why});
		};
		made.on('error', (error) => gone(`the checks stopped (${error.code ?? error.name})`));
		made.on('exit', () => gone('the checks stopped'));
		return made;
	}
	const one = (job) => new Promise((resolve, reject) => {
		if (closed) {
			reject(new Error('closed'));
			return;
		}
		count += 1;
		waiting = {id: count, resolve, reject, timer: setTimeout(() => {
			discard();
			settle({error: `the checks took longer than ${minutes} minutes`});
		}, minutes * 60_000)};
		try {
			worker ??= start();
			// Kept alive only while it has work, so that an idle one never holds the program open
			worker.ref();
			worker.postMessage({id: count, job});
		} catch (error) {
			settle({error: `the checks could not be started (${error.code ?? error.name})`});
		}
	});

	return {
		run(job) {
			const turn = queue.then(() => one(job)).finally(() => worker?.unref());
			queue = turn.catch(() => {});
			return turn;
		},
		async close() {
			closed = true;
			await discard();
			settle({error: 'closed'});
		},
	};
}
