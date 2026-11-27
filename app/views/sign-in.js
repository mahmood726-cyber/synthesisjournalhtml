// Signing in on the hosted site. No passwords: one e-mail holds a link and a code.
import {h, field} from '../ui.js';

export function signInPage(ctx, auth, returnTo) {
	const email = h('input', {type: 'email', name: 'email', required: true, maxlength: 254,
		autocomplete: 'email'});
	const code = h('input', {type: 'text', name: 'code', inputmode: 'numeric', maxlength: 12,
		autocomplete: 'one-time-code'});
	const address = () => {
		const value = email.value.trim().toLowerCase();
		if (!value || !email.checkValidity()) throw new Error('enter your e-mail address');
		return value;
	};
	const send = h('form', {novalidate: true, onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(() => auth.sendLink(address(), returnTo),
			{stay: true, done: 'E-mail sent. Open its link in this browser, or type its code below.'});
	}},
	field('Your e-mail address', email),
	h('button', {type: 'submit'}, 'E-mail me a sign-in link'));
	const typed = h('form', {novalidate: true, onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(async () => {
			const digits = code.value.replace(/\s/g, '');
			if (!digits) throw new Error('enter the code from the e-mail');
			await auth.useCode(address(), digits);
			location.hash = '#/author';
		}, {done: 'Signed in.'});
	}},
	field('Code from the e-mail', code, 'Use this if you read the e-mail on another device.'),
	h('button', {type: 'submit', class: 'quiet'}, 'Sign in with the code'));
	return [
		h('h1', {}, 'Sign in'),
		h('p', {}, 'No password is needed. If you have not used this journal before, this makes your account.'),
		send,
		h('h2', {}, 'Have a code?'),
		typed,
	];
}
