// Asks a language model that runs beside the journal, through the chat interface
// that llama.cpp's llama-server and Ollama both offer (/v1/chat/completions).
//
// Manuscripts go only to this machine unless the operator has said otherwise in
// settings.json. No redirect is followed and no proxy is used. A question is
// answered with checked data or with a reason there is none; every reason counts
// as "no answer", never as agreement. Nothing of a question or an answer is
// logged or repeated in an error.
import http from 'node:http';
import https from 'node:https';
import {fits} from '../app/screen/model-common.js';
import {modelSettings, warningFor, thisMachineLookup, isThisMachine} from './screening-settings.mjs';

const LIMITS = {question: 200_000, answer: 1_000_000};

const no = (kind, why, ms = 0) => ({ok: false, kind, why, ms});

/**
 * @param {object} given  as "screening.model" in settings.json
 * @param {{log?: Function, waiting?: number}} [options]  waiting: how many
 *   questions may wait their turn; one is put at a time
 * @returns {{ask: Function, settings: object}}
 */
export function modelClient(given, {log = console.log, waiting = 4} = {}) {
	const settings = modelSettings(given);
	if (!settings) throw new Error('no model is set up');
	const warning = warningFor(settings);
	if (warning) log(warning);
	const address = new URL(`${settings.url}/chat/completions`);
	const secure = address.protocol === 'https:';
	// Our own, so that no proxy named in the environment carries a manuscript away
	const agent = new (secure ? https : http).Agent({keepAlive: false});
	let structured = settings.structuredOutput;

	/** One request. Resolves always */
	function post(body, signal) {
		return new Promise((resolve) => {
			const started = Date.now();
			let finished = false;
			let connected = false;
			let request;
			const end = (result) => {
				if (finished) return;
				finished = true;
				clearTimeout(timer);
				signal?.removeEventListener('abort', stop);
				request?.destroy();
				resolve({...result, ms: Date.now() - started});
			};
			const stop = () => end(no('aborted', 'the question was withdrawn'));
			const timer = setTimeout(() => end(no('timeout', `no answer within ${settings.timeoutMinutes} minutes`)),
				settings.timeoutMinutes * 60_000);
			if (signal?.aborted) return stop();
			signal?.addEventListener('abort', stop, {once: true});
			try {
				request = (secure ? https : http).request(address, {method: 'POST', agent,
					...(isThisMachine(address.hostname) && {lookup: thisMachineLookup}),
					headers: {'content-type': 'application/json', accept: 'application/json',
						'content-length': Buffer.byteLength(body)}});
			} catch {
				return end(no('unavailable', 'the model server could not be reached'));
			}
			request.on('socket', (socket) => socket.once(secure ? 'secureConnect' : 'connect', () => {
				connected = true;
			}));
			request.on('error', () => end(connected
				? no('broken', 'the connection to the model server broke before it answered')
				: no('unavailable', 'the model server could not be reached')));
			request.on('response', (response) => {
				const status = response.statusCode;
				if (status >= 300 && status < 400) {
					return end(no('unavailable', 'the model server answered with a redirect, which is not followed'));
				}
				if (status !== 200) {
					// Not running yet, busy, or set up wrongly: worth asking again later
					const later = [401, 403, 404, 408, 429, 502, 503, 504].includes(status);
					return end({...no(later ? 'unavailable' : 'refused', `the model server answered ${status}`), status});
				}
				const parts = [];
				let size = 0;
				response.on('data', (part) => {
					size += part.length;
					if (size > LIMITS.answer) end(no('too_large', 'the answer was longer than is accepted'));
					else parts.push(part);
				});
				response.on('error', () => end(no('broken', 'the answer broke off')));
				response.on('aborted', () => end(no('broken', 'the answer broke off')));
				response.on('end', () => end({ok: true, text: Buffer.concat(parts).toString('utf8')}));
			});
			request.end(body);
		});
	}

	async function put({system, user, schema, name}, signal) {
		if (system.length + user.length > LIMITS.question) return no('too_large', 'the question is longer than is sent');
		const body = (constrained) => JSON.stringify({model: settings.model, temperature: 0, seed: 1, stream: false,
			max_tokens: settings.maxAnswerTokens,
			messages: [{role: 'system', content: system}, {role: 'user', content: user}],
			...(constrained && {response_format: {type: 'json_schema', json_schema: {name, strict: true, schema}}})});
		let result = await post(body(structured), signal);
		// A server that does not know how to hold an answer to a shape says so with 400
		if (structured && result.status === 400) {
			const plain = await post(body(false), signal);
			if (plain.ok) structured = false;
			result = plain;
		}
		if (!result.ok) {
			const {status, ...told} = result;
			return told;
		}
		const {ms} = result;
		let choice;
		try {
			[choice] = JSON.parse(result.text).choices;
		} catch {
			return no('malformed', 'the model server’s answer was not understood', ms);
		}
		if (choice?.finish_reason === 'length') return no('truncated', 'the model’s answer was cut off at its length limit', ms);
		if (typeof choice?.message?.content !== 'string') return no('malformed', 'the model gave no answer', ms);
		// A model that thinks aloud first, and one that fences its answer
		const said = choice.message.content.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim()
			.replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1');
		let data;
		try {
			data = JSON.parse(said);
		} catch {
			return no('malformed', 'the model’s answer was not JSON', ms);
		}
		if (!fits(data, schema)) return no('malformed', 'the model’s answer was not in the form asked for', ms);
		return {ok: true, data, ms};
	}

	// One question at a time, and only a few waiting
	let busy = false;
	const queue = [];
	const turn = async () => {
		if (busy || !queue.length) return;
		busy = true;
		const {question, signal, resolve} = queue.shift();
		try {
			resolve(await put(question, signal));
		} catch {
			resolve(no('broken', 'the question could not be put'));
		} finally {
			busy = false;
			turn();
		}
	};

	/** Whether anything answers there. No manuscript and no question is sent */
	function reachable({signal} = {}) {
		return new Promise((resolve) => {
			const at = new URL(`${settings.url}/models`);
			let request;
			let finished = false;
			let timer;
			const stop = () => end(false, 'the question was withdrawn');
			const end = (ok, why = null) => {
				if (finished) return;
				finished = true;
				clearTimeout(timer);
				signal?.removeEventListener('abort', stop);
				request?.destroy();
				resolve({reachable: ok, why});
			};
			if (signal?.aborted) return stop();
			signal?.addEventListener('abort', stop, {once: true});
			timer = setTimeout(() => end(false, 'the model server did not answer within 10 seconds'), 10_000);
			try {
				request = (secure ? https : http).request(at, {method: 'GET', agent,
					...(isThisMachine(at.hostname) && {lookup: thisMachineLookup})});
			} catch {
				return end(false, 'the model server could not be reached');
			}
			request.on('error', () => end(false, 'the model server could not be reached'));
			// Any answer but "not ready" shows that a server is there
			request.on('response', (response) => end(![502, 503, 504].includes(response.statusCode),
				[502, 503, 504].includes(response.statusCode) ? `the model server answered ${response.statusCode}` : null));
			request.end();
		});
	}

	return {
		settings,
		reachable,
		/**
		 * @param {{system: string, user: string, schema: object, name: string}} question
		 * @returns {Promise<{ok: true, data: object, ms: number} | {ok: false, kind: string, why: string, ms: number}>}
		 *   kind "unavailable" means: ask again later
		 */
		ask(question, {signal} = {}) {
			if (queue.length >= waiting) return Promise.resolve(no('busy', 'too many questions are already waiting'));
			return new Promise((resolve) => {
				queue.push({question, signal, resolve});
				turn();
			});
		},
	};
}
