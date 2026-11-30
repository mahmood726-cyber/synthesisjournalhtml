// The "screening" part of settings.json (docs/server-model.md). Anything not
// understood stops the journal from starting, so that a misspelt setting is never
// silently replaced by a looser one.
import {lookup} from 'node:dns';
import {isIP} from 'node:net';
import path from 'node:path';
import {DEFAULT_POLICY} from '../app/screen/decide.js';

export const MODEL_DEFAULTS = Object.freeze({
	// A slow machine is expected: many minutes for one passage is not a failure
	timeoutMinutes: 30,
	attempts: 2,
	giveUpAfterHours: 72,
	passageChars: 6000,
	maxPassages: 60,
	maxAnswerTokens: 1500,
	structuredOutput: true,
	allowOtherMachine: false,
});

const NUMBERS = {timeoutMinutes: [0.001, 1440], attempts: [1, 10], giveUpAfterHours: [0.0001, 2160],
	passageChars: [1000, 20000], maxPassages: [1, 400], maxAnswerTokens: [100, 8000]};

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (given, allowed, where) => {
	const unknown = Object.keys(given).find((key) => !allowed.includes(key));
	if (unknown !== undefined) throw new Error(`settings.json: "${where}" has no setting called "${unknown.slice(0, 40)}"`);
};

/** Whether a host name can only mean this computer */
export function isThisMachine(hostname) {
	const host = String(hostname).replace(/^\[|\]$/g, '').toLowerCase();
	return host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));
}

/** The model part, checked; null where there is none */
export function modelSettings(given) {
	if (given === null || given === undefined) return null;
	if (!object(given)) throw new Error('settings.json: "screening.model" must be an object or null');
	only(given, ['url', 'model', ...Object.keys(MODEL_DEFAULTS)], 'screening.model');
	const settings = {...MODEL_DEFAULTS, ...given};
	let url;
	try {
		url = new URL(settings.url);
	} catch {
		throw new Error('settings.json: "screening.model.url" must be an address such as http://127.0.0.1:8080/v1');
	}
	// The address is not repeated in these messages: it could hold a password
	if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
		throw new Error('settings.json: "screening.model.url" must be a plain http or https address, with no name, password or "?"');
	}
	if (typeof settings.model !== 'string' || !settings.model.trim() || settings.model.length > 200) {
		throw new Error('settings.json: "screening.model.model" must name the model');
	}
	for (const [name, [least, most]] of Object.entries(NUMBERS)) {
		if (typeof settings[name] !== 'number' || !(settings[name] >= least && settings[name] <= most)) {
			throw new Error(`settings.json: "screening.model.${name}" must be a number from ${least} to ${most}`);
		}
	}
	for (const name of ['attempts', 'passageChars', 'maxPassages', 'maxAnswerTokens']) {
		if (!Number.isInteger(settings[name])) throw new Error(`settings.json: "screening.model.${name}" must be a whole number`);
	}
	for (const name of ['structuredOutput', 'allowOtherMachine']) {
		if (typeof settings[name] !== 'boolean') throw new Error(`settings.json: "screening.model.${name}" must be true or false`);
	}
	if (!isThisMachine(url.hostname) && !settings.allowOtherMachine) {
		throw new Error('settings.json: the model must be on this machine (127.0.0.1, ::1 or localhost). '
			+ 'Using another machine sends manuscripts to it; to do that anyway, set "screening.model.allowOtherMachine" to true');
	}
	return {...settings, url: url.href.replace(/\/+$/, '')};
}

/** What the operator must be told when manuscripts would leave the machine; or null */
export function warningFor(model) {
	if (!model || isThisMachine(new URL(model.url).hostname)) return null;
	const {protocol, host} = new URL(model.url);
	return `WARNING: the language model is at ${host}, not on this machine. The text of manuscripts will leave this machine`
		+ `${protocol === 'http:' ? ', unencrypted' : ''}.`;
}

/**
 * @param {object|null|undefined} given  settings.screening
 * @param {string} dataDir  a file named without a full path is looked for here
 */
export function screeningSettings(given, dataDir) {
	if (given === null || given === undefined) return null;
	if (!object(given)) throw new Error('settings.json: "screening" must be an object or null');
	const {model, retractionWatch = null, rulesMinutes = 15, ...policy} = given;
	only(policy, Object.keys(DEFAULT_POLICY), 'screening');
	for (const [name, usual] of Object.entries(DEFAULT_POLICY)) {
		const value = policy[name] ?? usual;
		if (typeof value !== typeof usual || (typeof usual === 'number' && !(Number.isInteger(value) && value >= 0))) {
			throw new Error(`settings.json: "screening.${name}" must be ${typeof usual === 'number' ? 'a whole number' : 'true or false'}`);
		}
	}
	if (retractionWatch !== null && (typeof retractionWatch !== 'string' || !retractionWatch.trim())) {
		throw new Error('settings.json: "screening.retractionWatch" must be the path of the CSV file, or null');
	}
	if (typeof rulesMinutes !== 'number' || !(rulesMinutes > 0 && rulesMinutes <= 240)) {
		throw new Error('settings.json: "screening.rulesMinutes" must be a number from 0 to 240');
	}
	return {model: modelSettings(model), rulesMinutes,
		retractionWatch: retractionWatch === null ? null : path.resolve(dataDir, retractionWatch),
		policy: {...DEFAULT_POLICY, ...policy}};
}

/** "localhost" is answered here, so that no name server or hosts file decides where it leads */
export function thisMachineLookup(hostname, options, done) {
	if (hostname.toLowerCase() !== 'localhost') return lookup(hostname, options, done);
	return options?.all ? done(null, [{address: '127.0.0.1', family: 4}]) : done(null, '127.0.0.1', 4);
}
