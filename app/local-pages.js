// Pages only the self-contained server needs: first set-up, signing in, one-time
// links and the account.
import {h, field} from './ui.js';

const password = (name, autocomplete) => h('input',
	{type: 'password', name, required: true, minlength: 10, maxlength: 200, autocomplete});
const email = () => h('input', {type: 'email', name: 'email', required: true, maxlength: 254, autocomplete: 'email'});

function need(form) {
	const wrong = [...form.elements].find((c) => c.willValidate && !c.checkValidity());
	if (!wrong) return;
	const label = form.querySelector(`label[for="${wrong.id}"]`)?.textContent ?? 'a box';
	wrong.focus();
	throw new Error(wrong.type === 'password' && wrong.value
		? 'use a password of at least 10 characters' : `check “${label}”`);
}

/** A form that checks itself, then does one thing */
function form(attempt, button, action, done, ...fields) {
	const node = h('form', {novalidate: true, onsubmit: (event) => {
		event.preventDefault();
		attempt(async () => {
			need(node);
			await action(Object.fromEntries(new FormData(node)));
		}, {done});
	}}, fields, h('button', {type: 'submit'}, button));
	return node;
}

/** A web address part made from a name, such as "journal-of-x" */
export const shortName = (value) => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-')
	.replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

export function setupPage(attempt, auth, done, needsCode = false) {
	return [
		h('h1', {}, 'Set up your journal'),
		h('p', {}, 'This is done once. You can change the journal’s details later.'),
		form(attempt, 'Create the journal', async (value) => {
			const name = value.journal.trim();
			await auth.setup({...value, journal: name,
				// Names in other alphabets still need an address part
				slug: shortName(name).length > 1 ? shortName(name) : 'journal'});
			done();
		}, 'Your journal is ready.',
		needsCode && field('Set-up code', h('input', {name: 'code', required: true, maxlength: 40, autocomplete: 'off'}),
			'Shown at the end of the installation. On the server, “sudo plainjournal setup-code” shows it again.'),
		field('Name of the journal', h('input', {name: 'journal', required: true, maxlength: 200, dir: 'auto'})),
		field('How reviewing works', h('select', {name: 'review_model'},
			h('option', {value: 'double_anonymous'}, 'Authors and reviewers do not see each other’s names'),
			h('option', {value: 'single_anonymous'}, 'Reviewers see authors; authors do not see reviewers'),
			h('option', {value: 'open'}, 'Names are open'))),
		field('Your e-mail address', email()),
		field('Choose a password', password('password', 'new-password'), 'At least 10 characters.')),
	];
}

export function signInPage(ctx, auth, mail) {
	const signIn = form(ctx.attempt, 'Sign in', async (value) => {
		await auth.signIn(value.email, value.password);
		location.hash = '#/todo';
	}, 'Signed in.',
	field('E-mail address', email()),
	field('Password', h('input', {type: 'password', name: 'password', required: true, autocomplete: 'current-password'})));
	return [
		h('h1', {}, 'Sign in'),
		signIn,
		h('h2', {}, 'New here, or forgot your password?'),
		mail
			? form(ctx.attempt, 'E-mail me a link', (value) => auth.emailLink(value.email),
				'If the address is right, an e-mail is on its way.', field('Your e-mail address', email()))
			: h('p', {}, 'Ask the journal’s manager for an invitation. For a forgotten password, ask whoever runs the computer the journal is on.'),
	];
}

export async function linkPage(ctx, auth, token) {
	let found;
	try {
		found = await auth.look(token);
	} catch (error) {
		return [h('h1', {}, 'This link cannot be used'), h('p', {}, error.message),
			h('a', {href: '#/sign-in'}, 'Go to sign in')];
	}
	const joining = found.purpose === 'join';
	return [
		h('h1', {}, joining ? 'Make your account' : 'Choose a new password'),
		h('p', {dir: 'auto'}, `For ${found.email}`),
		form(ctx.attempt, joining ? 'Make my account' : 'Save the new password', async (value) => {
			if (value.password !== value.again) throw new Error('the two passwords are different');
			await auth.accept(token, value.password);
			location.hash = '#/todo';
		}, joining ? 'Your account is ready.' : 'Password changed.',
		field('Password', password('password', 'new-password'), 'At least 10 characters.'),
		field('The same password again', password('again', 'new-password'))),
	];
}

export function accountPage(ctx, auth) {
	return [
		h('h1', {}, 'Your account'),
		h('p', {dir: 'auto'}, ctx.person.email),
		h('h2', {}, 'Change your password'),
		form(ctx.attempt, 'Change password', (value) => auth.changePassword(value.current, value.password),
			'Password changed. Other devices have been signed out.',
			field('Present password', h('input', {type: 'password', name: 'current', required: true, autocomplete: 'current-password'})),
			field('New password', password('password', 'new-password'), 'At least 10 characters.')),
	];
}
