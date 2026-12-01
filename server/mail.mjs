// Sending e-mail from the server itself, through any ordinary mail account
// (SMTP). Without one, links and messages are passed on by hand.
import nodemailer from 'nodemailer';
import {deliver} from '../supabase/functions/send-mail/handler.js';
import {brief} from './database.mjs';

const EVERY_MS = 60_000;

/** Checks the "mail" part of settings.json; null means e-mail is off */
export function mailSettings(mail) {
	if (!mail) return null;
	const {host, port = 465, user, password, from} = mail;
	if (!host || !from) throw new Error('settings.json: "mail" needs "host" and "from"');
	if (!Number.isInteger(port)) throw new Error('settings.json: "mail.port" must be a number');
	if (Boolean(user) !== Boolean(password)) {
		throw new Error('settings.json: give both "mail.user" and "mail.password", or neither');
	}
	return {host, port, user, password, from};
}

// What a failure means: this message (failed), later (retry) or the set-up (wait)
export function judge(error) {
	if (['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ETLS'].includes(error.code)) return 'wait';
	if (error.command === 'MAIL FROM') return 'wait';
	if (error.responseCode >= 500) return /RCPT|DATA/.test(error.command ?? '') ? 'failed' : 'wait';
	return 'retry';
}

export function mailer(settings, {log = console.error, transport} = {}) {
	const local = ['127.0.0.1', 'localhost'].includes(settings.host);
	const post = transport ?? nodemailer.createTransport({
		host: settings.host,
		port: settings.port,
		secure: settings.port === 465,
		// Never send a password or a letter in clear text across a network
		requireTLS: settings.port !== 465 && !local,
		auth: settings.user ? {user: settings.user, pass: settings.password} : undefined,
		connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
	});
	const send = ({to, subject, text, replyTo}) => post.sendMail({from: settings.from,
		// Given as one object so that nothing in an address is read as a second one
		to: {name: '', address: to}, subject, text, replyTo: replyTo || undefined});

	let running = null;
	let timer;
	/** Sends whatever the database has due */
	function run({own, address}) {
		running ??= deliver({
			claim: (limit) => own('select * from public.store_claim_mail($1)', [limit]),
			report: (id, outcome, problem) =>
				own('select public.store_mail_result($1, $2, $3)', [id, outcome, problem]),
			send: async (message) => {
				try {
					await send({to: message.to_email, subject: message.subject.replace(/[\r\n]+/g, ' '),
						replyTo: message.reply_to,
						// The plain address shows visitors the website: this one asks to sign in
						text: `${message.body}\n\n${message.journal}\n${address.replace(/\/?$/, '/')}#/todo\n`});
					return {outcome: 'sent'};
				} catch (error) {
					return {outcome: judge(error), problem: `the mail server said: ${error.message}`};
				}
			},
			log,
		}).finally(() => (running = null));
		return running;
	}

	return {
		send,
		run,
		start(context) {
			const turn = () => run(context).catch((error) => log(brief(error)));
			timer = setInterval(turn, EVERY_MS);
			timer.unref();
			turn();
		},
		async stop() {
			clearInterval(timer);
			await running?.catch(() => {});
			post.close?.();
		},
	};
}
