// Sends the messages the database has due. A scheduled job calls it with a shared
// secret; nobody else can. Plain JavaScript so the tests can run it.

const BATCH = 20;
// Stop well inside the time the service allows a function
const BUDGET_MS = 60_000;

const answer = (status, body) => new Response(JSON.stringify(body),
	{status, headers: {'Content-Type': 'application/json'}});

/** Compares without revealing, by how long it takes, how much matched */
async function same(given, wanted) {
	const [a, b] = await Promise.all([given, wanted].map(async (value) =>
		new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))));
	return a.reduce((differences, byte, i) => differences | (byte ^ b[i]), 0) === 0;
}

// Subjects are one line
const line = (value) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

// How each e-mail service is spoken to, and what its answers mean:
// sent, retry (later), failed (this message never will) or wait (setup or limits)
export const SERVICES = {
	resend: {
		address: 'https://api.resend.com',
		request: (key, m) => ['/emails',
			// The same key within a day makes the service send once only
			{Authorization: `Bearer ${key}`, 'Idempotency-Key': `plainjournal-${m.id}`},
			{from: m.from, to: [m.to], subject: m.subject, text: m.text,
				...(m.replyTo ? {reply_to: m.replyTo} : {})}],
		judge(status, body) {
			if (status >= 200 && status < 300) return 'sent';
			if ([401, 403, 429].includes(status)) return 'wait';
			if (status >= 500) return 'retry';
			if (status === 409) return /concurrent/.test(JSON.stringify(body)) ? 'retry' : 'failed';
			return /\bfrom\b|domain|api.?key/i.test(JSON.stringify(body)) ? 'wait' : 'failed';
		},
	},
	postmark: {
		address: 'https://api.postmarkapp.com',
		request: (key, m) => ['/email',
			{'X-Postmark-Server-Token': key, Accept: 'application/json'},
			{From: m.from, To: m.to, Subject: m.subject, TextBody: m.text, MessageStream: 'outbound',
				...(m.replyTo ? {ReplyTo: m.replyTo} : {})}],
		judge(status, body) {
			if (status === 200 && body.ErrorCode === 0) return 'sent';
			// Codes for a wrong token, an unapproved account or a wrong sender
			if ([401, 429].includes(status)
				|| [10, 403, 412, 413, 422, 1235, 1236, 1480].includes(body.ErrorCode)) return 'wait';
			if (status >= 500 || status === 200) return 'retry';
			return 'failed';
		},
	},
};

function checkSetup({service, apiKey, from, siteUrl, cronSecret, apiUrl}) {
	if (!Object.hasOwn(SERVICES, service ?? '')) {
		throw new Error(`MAIL_SERVICE must be one of ${Object.keys(SERVICES).join(', ')}`);
	}
	if (!apiKey || !from) throw new Error('MAIL_API_KEY and MAIL_FROM are needed');
	if (!/^https?:\/\//.test(siteUrl ?? '')) throw new Error('MAIL_SITE_URL must be the journal’s web address');
	if ((cronSecret ?? '').length < 32) throw new Error('MAIL_CRON_SECRET must be at least 32 characters');
	if (apiUrl) {
		const {protocol, hostname} = new URL(apiUrl);
		const local = ['127.0.0.1', 'localhost', 'host.docker.internal'].includes(hostname);
		if (protocol !== 'https:' && !local) throw new Error('MAIL_API_URL must start https://');
	}
}

/**
 * Takes the messages that are due, sends each and reports what happened. Used by
 * this function and by the self-contained server.
 */
export async function deliver({claim, report, send, now = Date.now, log = console.error,
	pause = () => new Promise((resolve) => setTimeout(resolve, 150))}) {
	const started = now();
	const messages = await claim(BATCH);
	const count = {sent: 0, retry: 0, failed: 0, wait: 0};
	let halt;
	for (const [i, message] of messages.entries()) {
		if (!halt && now() - started > BUDGET_MS) halt = 'not tried yet: the run took too long';
		if (i && !halt) await pause();
		const result = halt ? {outcome: 'wait', problem: halt} : await send(message);
		// A fault in the setup would meet every other message too
		if (result.outcome === 'wait') halt ??= result.problem;
		count[result.outcome] += 1;
		await report(message.id, result.outcome, result.problem ?? null);
		if (result.problem && !halt) log(result.problem);
	}
	if (halt) log(halt);
	return count;
}

export function createMailHandler(setup) {
	checkSetup(setup);
	const {url, secretKey, service, apiKey, from, siteUrl, cronSecret, apiUrl,
		fetch = globalThis.fetch, log = console.error, now, pause} = setup;
	const provider = SERVICES[service];

	async function rpc(fn, args) {
		const response = await fetch(`${url}/rest/v1/rpc/${fn}`, {method: 'POST',
			headers: {apikey: secretKey, Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json'},
			body: JSON.stringify(args)});
		if (!response.ok) throw new Error(`${fn}: ${response.status} ${await response.text()}`);
		const text = await response.text();
		return text ? JSON.parse(text) : null;
	}

	async function send(message) {
		const [path, headers, body] = provider.request(apiKey, {id: message.id, from, to: message.to_email,
			subject: line(message.subject), replyTo: message.reply_to,
			text: `${message.body}\n\n${message.journal}\n${siteUrl}\n`});
		try {
			const response = await fetch(`${apiUrl || provider.address}${path}`, {method: 'POST',
				headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(body),
				signal: AbortSignal.timeout(15_000)});
			const answered = await response.json().catch(() => ({}));
			const outcome = provider.judge(response.status, answered);
			if (outcome === 'sent') return {outcome};
			const said = answered.message ?? answered.Message ?? 'no reason given';
			return {outcome, problem: `the e-mail service answered ${response.status}: ${said}`};
		} catch (error) {
			// It may or may not have left; trying again is the lesser risk
			return {outcome: 'retry', problem: `the e-mail service could not be reached: ${error.message}`};
		}
	}

	return async (request) => {
		if (request.method !== 'POST') return answer(405, {message: 'POST only'});
		if (!await same(request.headers.get('x-cron-secret') ?? '', cronSecret)) {
			return answer(401, {message: 'not allowed'});
		}
		try {
			return answer(200, await deliver({send, log, now, pause,
				claim: (limit) => rpc('store_claim_mail', {p_limit: limit}),
				report: (id, outcome, problem) => rpc('store_mail_result',
					{p_message: id, p_outcome: outcome, p_problem: problem})}));
		} catch (error) {
			log(error);
			return answer(502, {message: 'the messages could not be handled'});
		}
	};
}
