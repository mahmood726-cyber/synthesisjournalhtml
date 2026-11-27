// Automatic e-mail: which messages go out and when, checked on the rules, and the
// mail function against stand-in services. Nothing here sends real e-mail.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, submitted, reviewed, decide, versionOf, people, tomorrow, denied, JOURNAL} from './harness.mjs';
import {createMailHandler, SERVICES} from '../supabase/functions/send-mail/handler.js';

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const asService = (site, sql, params = []) => site.db.transaction(async (tx) => {
	await tx.exec('set local role service_role');
	return (await tx.query(sql, params)).rows;
});
const claim = (site, limit = 20) => asService(site, 'select * from public.store_claim_mail($1)', [limit]);
const result = (site, id, outcome, problem = null) =>
	asService(site, 'select public.store_mail_result($1, $2, $3)', [id, outcome, problem]);
const row = async (site, id) =>
	(await site.db.query('select * from public.messages where id = $1', [id])).rows[0];
/** Lets time pass, as far as the messages can tell */
const later = (site, minutes) => site.db.query(
	`update public.messages set tried_at = tried_at - make_interval(mins => $1),
		send_after = send_after - make_interval(mins => $1)`, [minutes]);
const switchOn = (site) => site.call('manager', 'set_automatic_mail', JOURNAL, true);
const invite = async (site, paper, who = 'reviewer1') =>
	site.call('editor', 'invite_reviewer', paper, people[who], tomorrow());

describe('which messages go out', () => {
	test('nothing until a manager switches it on, and nothing prepared before', withSite(async (site) => {
		const paper = await submitted(site);
		await invite(site, paper);
		assert.deepEqual(await claim(site), []);
		for (const who of ['editor', 'author', 'stranger', null]) {
			await denied(site.call(who, 'set_automatic_mail', JOURNAL, true));
		}
		await switchOn(site);
		assert.deepEqual(await claim(site), []);
		await invite(site, paper, 'reviewer2');
		const [m, ...more] = await claim(site);
		assert.equal(m.to_email, site.email('reviewer2'));
		assert.equal(m.journal, 'Pilot Journal');
		assert.deepEqual(more, []);
	}));

	test('switching off stops it; switching on again does not revive old ones', withSite(async (site) => {
		const paper = await submitted(site);
		await switchOn(site);
		await invite(site, paper);
		await site.call('manager', 'set_automatic_mail', JOURNAL, false);
		assert.deepEqual(await claim(site), []);
		await switchOn(site);
		assert.deepEqual(await claim(site), []);
	}));

	test('a claimed message is set aside; a sent one never returns', withSite(async (site) => {
		const paper = await submitted(site);
		await switchOn(site);
		await invite(site, paper);
		const [m] = await claim(site);
		assert.deepEqual(await claim(site), []);
		await result(site, m.id, 'sent');
		assert.ok((await row(site, m.id)).sent_at);
		await later(site, 60);
		assert.deepEqual(await claim(site), []);
		// A late report cannot unsend it
		await result(site, m.id, 'failed', 'x');
		assert.equal((await row(site, m.id)).failed, false);
	}));

	test('tries again eight times, but waiting on the set-up costs nothing', withSite(async (site) => {
		const paper = await submitted(site);
		await switchOn(site);
		await invite(site, paper);
		for (let i = 0; i < 12; i += 1) {
			const [m] = await claim(site);
			await result(site, m.id, 'wait', 'wrong key');
			await later(site, 11);
		}
		let id;
		for (let i = 0; i < 8; i += 1) {
			[{id}] = await claim(site);
			await result(site, id, 'retry', 'busy');
			await later(site, 11);
		}
		const given = await row(site, id);
		assert.deepEqual([given.failed, given.attempts, given.problem], [true, 8, 'busy']);
		assert.deepEqual(await claim(site), []);
		await denied(site.call('author', 'retry_message', id));
		await site.call('editor', 'retry_message', id);
		assert.equal((await claim(site))[0].id, id);
		await assert.rejects(result(site, id, 'lost'), /unknown outcome/);
	}));

	test('only the service takes messages or reports on them', withSite(async (site) => {
		for (const who of ['manager', 'editor', 'author', null]) {
			await denied(site.call(who, 'store_claim_mail', 5));
			await denied(site.call(who, 'store_mail_result', people.author, 'sent', null));
		}
	}));

	test('a decision waits, and taking it back removes it', withSite(async (site) => {
		await switchOn(site);
		const {paper} = await reviewed(site);
		await claim(site, 50);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		assert.deepEqual(await claim(site), []);
		await later(site, 14);
		assert.deepEqual((await claim(site)).filter((m) => /Decision/.test(m.subject)), []);
		await later(site, 2);
		assert.equal((await claim(site)).filter((m) => /Decision/.test(m.subject)).length, 3);

		const second = (await reviewed(site)).paper;
		await decide(site, 'editor', second, 'accept', 'Yes.');
		await site.call('editor', 'reopen_decision', second, await versionOf(site, second));
		await later(site, 20);
		assert.deepEqual((await claim(site, 50)).filter((m) => m.body.includes('Yes.')), []);
	}));
});

describe('telling the handling editor', () => {
	const notices = async (site, kind) =>
		(await site.db.query('select * from public.messages where kind = $1', [kind])).rows;

	test('of a withdrawal and of a revised version', withSite(async (site) => {
		const {paper} = await reviewed(site);
		await site.call('editor', 'assign_editor', paper, people.editor);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await site.addFile('author', paper, 'manuscript', 'second version');
		await site.addFile('author', paper, 'anonymised_manuscript', 'second, blind');
		await site.call('author', 'submit_revision', paper, 'New title', 'Abstract', 'Done.');
		const [revision, ...extra] = await notices(site, 'revision');
		assert.deepEqual([revision.to_email, extra.length], [site.email('editor'), 0]);
		assert.match(revision.body, /New title/);
		await site.call('author', 'withdraw_submission', paper);
		assert.equal((await notices(site, 'withdrawal')).length, 1);
		assert.equal((await notices(site, 'revision')).length, 1);
	}));

	test('only if there is one, and never once they step back', withSite(async (site) => {
		const unhandled = await submitted(site);
		await site.call('author', 'withdraw_submission', unhandled);
		assert.deepEqual(await notices(site, 'withdrawal'), []);

		await switchOn(site);
		const paper = await submitted(site);
		await site.call('editor', 'assign_editor', paper, people.editor);
		await site.call('author', 'withdraw_submission', paper);
		const [notice] = await notices(site, 'withdrawal');
		await site.call('editor', 'declare_conflict', paper);
		assert.deepEqual((await claim(site, 50)).filter((m) => m.id === notice.id), []);
		assert.equal((await row(site, notice.id)).failed, true);
	}));
});

const SETUP = {url: 'https://x.supabase.co', secretKey: 'secret', service: 'resend', apiKey: 'mail-key',
	from: 'Journal <j@example.org>', siteUrl: 'https://journal.example/', cronSecret: 'c'.repeat(32)};
const message = (n, more = {}) => ({id: `m${n}`, to_email: `p${n}@example.org`, subject: 'Hello\r\nBcc: x',
	body: 'Text', journal: 'Pilot', reply_to: null, ...more});
const json = (body, status = 200) => new Response(JSON.stringify(body), {status});

/** The database hands out these messages; the e-mail service answers in turn */
async function run(messages, answers, {setup = {}, headers = {'x-cron-secret': SETUP.cronSecret},
	method = 'POST', now} = {}) {
	const sent = [];
	const reports = [];
	const logged = [];
	const fetch = async (url, options) => {
		const body = JSON.parse(options.body);
		if (url.endsWith('/rpc/store_claim_mail')) return json(messages);
		if (url.endsWith('/rpc/store_mail_result')) {
			reports.push(body);
			return new Response(null, {status: 204});
		}
		sent.push({url, headers: options.headers, body});
		const next = answers.shift();
		assert.ok(next, `unexpected request: ${url}`);
		return typeof next === 'function' ? next() : next;
	};
	const handle = createMailHandler({...SETUP, ...setup, fetch, now, log: (e) => logged.push(e),
		pause: async () => {}});
	const response = await handle(new Request('https://x.supabase.co/functions/v1/send-mail', {method, headers}));
	return {status: response.status, count: await response.json(), sent, reports, logged,
		outcomes: reports.map((r) => r.p_outcome)};
}

describe('the mail function', () => {
	test('answers only the holder of the secret', async () => {
		for (const headers of [{}, {'x-cron-secret': 'c'.repeat(31)}, {Authorization: 'Bearer secret'}]) {
			const refused = await run([], [], {headers});
			assert.equal(refused.status, 401);
		}
		assert.equal((await run([], [], {method: 'GET'})).status, 405);
	});

	test('will not start half set up', () => {
		for (const [key, value] of [['service', 'other'], ['apiKey', ''], ['from', undefined],
			['siteUrl', 'journal.example'], ['cronSecret', 'short'], ['cronSecret', undefined],
			['apiUrl', 'http://evil.example']]) {
			assert.throws(() => createMailHandler({...SETUP, [key]: value}), Error, `${key}=${value}`);
		}
		createMailHandler({...SETUP, apiUrl: 'http://host.docker.internal:8101'});
	});

	test('sends through Resend with the site’s address and a one-time key', async () => {
		const done = await run([message(1, {reply_to: 'desk@example.org'})], [json({id: 'x'})]);
		const [{url, headers, body}] = done.sent;
		assert.equal(url, 'https://api.resend.com/emails');
		assert.equal(headers.Authorization, 'Bearer mail-key');
		assert.equal(headers['Idempotency-Key'], 'plainjournal-m1');
		assert.deepEqual(body, {from: SETUP.from, to: ['p1@example.org'], subject: 'Hello Bcc: x',
			text: 'Text\n\nPilot\nhttps://journal.example/\n', reply_to: 'desk@example.org'});
		assert.deepEqual(done.reports, [{p_message: 'm1', p_outcome: 'sent', p_problem: null}]);
		assert.deepEqual(done.count, {sent: 1, retry: 0, failed: 0, wait: 0});
	});

	test('sends through Postmark', async () => {
		const done = await run([message(1)], [json({ErrorCode: 0, Message: 'OK'})], {setup: {service: 'postmark'}});
		const [{url, headers, body}] = done.sent;
		assert.equal(url, 'https://api.postmarkapp.com/email');
		assert.equal(headers['X-Postmark-Server-Token'], 'mail-key');
		assert.deepEqual([body.To, body.MessageStream, 'ReplyTo' in body], ['p1@example.org', 'outbound', false]);
		assert.deepEqual(done.outcomes, ['sent']);
	});

	test('one bad address or fault does not stop the others', async () => {
		const done = await run([message(1), message(2), message(3)], [
			json({message: 'Invalid `to` field.'}, 422), () => {
				throw new TypeError('fetch failed');
			}, json({id: 'x'})]);
		assert.deepEqual(done.outcomes, ['failed', 'retry', 'sent']);
		assert.match(done.reports[0].p_problem, /answered 422: Invalid/);
	});

	test('a fault in the set-up leaves every message waiting', async () => {
		const done = await run([message(1), message(2)], [json({message: 'API key is invalid'}, 401)]);
		assert.deepEqual(done.outcomes, ['wait', 'wait']);
		assert.equal(done.sent.length, 1);
		assert.equal(done.logged.length, 1);
	});

	test('stops before the service’s time limit', async () => {
		let clock = 0;
		const done = await run([message(1), message(2)], [json({id: 'x'})],
			{now: () => {
				const at = clock;
				clock += 40_000;
				return at;
			}});
		assert.deepEqual(done.outcomes, ['sent', 'wait']);
	});

	test('reads each service’s refusals', () => {
		const {resend, postmark} = SERVICES;
		for (const [status, body, outcome] of [[429, {}, 'wait'], [403, {}, 'wait'], [500, {}, 'retry'],
			[409, {name: 'concurrent_idempotent_requests'}, 'retry'], [409, {name: 'invalid_idempotent_request'}, 'failed'],
			[422, {message: 'Invalid `from` field'}, 'wait'], [422, {message: 'Invalid `to` field'}, 'failed']]) {
			assert.equal(resend.judge(status, body), outcome, `resend ${status} ${JSON.stringify(body)}`);
		}
		for (const [status, code, outcome] of [[422, 406, 'failed'], [422, 300, 'failed'], [422, 412, 'wait'],
			[401, 10, 'wait'], [429, undefined, 'wait'], [500, 101, 'retry'], [503, 100, 'retry'], [200, undefined, 'retry']]) {
			assert.equal(postmark.judge(status, {ErrorCode: code}), outcome, `postmark ${status} ${code}`);
		}
	});
});
