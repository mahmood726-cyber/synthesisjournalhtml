// Pages only the self-contained server needs: first set-up, signing in, one-time
// links and the account.
import {h, field, day} from './ui.js';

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

/**
 * A page somebody comes in by: the journal's name on one side, what to fill in
 * on the other.
 */
function doorway(name, says, entry, website = null) {
	return [h('div', {class: 'doorway'},
		h('div', {class: 'welcome'}, h('p', {class: 'welcome-name', dir: 'auto'}, name), h('p', {class: 'says'}, says),
			website && h('p', {}, h('a', {href: website}, 'Read the journal'))),
		h('div', {class: 'entry'}, entry))];
}

/** A web address part made from a name, such as "journal-of-x" */
export const shortName = (value) => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-')
	.replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

export function setupPage(attempt, auth, done, needsCode = false) {
	return doorway('Your journal', 'One form, and it is ready: its website, submissions, peer review and publishing.', [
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
	]);
}

export function signInPage(ctx, auth, mail, website) {
	const signIn = form(ctx.attempt, 'Sign in', async (value) => {
		await auth.signIn(value.email, value.password);
		// Somebody sent to sign in on the way to a page goes on to it
		if (!location.hash || location.hash === '#/sign-in') location.hash = '#/todo';
	}, 'Signed in.',
	field('E-mail address', email()),
	field('Password', h('input', {type: 'password', name: 'password', required: true, autocomplete: 'current-password'})));
	return doorway(ctx.journal.name, 'For authors, reviewers and editors.', [
		h('h1', {}, 'Sign in'),
		signIn,
		h('h2', {}, 'New here, or forgot your password?'),
		mail
			? form(ctx.attempt, 'E-mail me a link', (value) => auth.emailLink(value.email),
				'If the address is right, an e-mail is on its way.', field('Your e-mail address', email()))
			: [h('p', {}, 'Ask the journal’s manager for an invitation. For a forgotten password, ask whoever runs the computer the journal is on.'),
				ctx.journal.contact_email && h('p', {}, 'The journal’s address: ', h('a', {href: `mailto:${ctx.journal.contact_email}`}, ctx.journal.contact_email))],
	], website);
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

/** The keys programs use to act as this person */
async function keySection(ctx, auth) {
	const keys = await auth.keys.list();
	// Where a new key is shown. Redrawing the page would lose it, so nothing here redraws.
	const shown = h('div', {id: 'new-key'});
	const rows = h('tbody', {});
	const table = h('table', {}, h('caption', {}, 'Your keys'),
		h('thead', {}, h('tr', {}, ['Name', 'Ends in', 'May', 'Runs out', 'Last used', ''].map((words) =>
			h('th', {scope: 'col'}, words)))), rows);
	const none = h('p', {}, 'You have no keys.');
	const row = (key) => h('tr', {},
		h('th', {scope: 'row', dir: 'auto'}, key.name),
		h('td', {}, h('code', {}, key.hint)),
		h('td', {}, key.read_only ? 'Only read' : 'Do all you can do'),
		h('td', {}, day(key.expires_at)),
		h('td', {}, key.used_at ? day(key.used_at) : 'Never'),
		h('td', {}, h('button', {type: 'button', class: 'quiet', 'aria-label': `Revoke the key ${key.name}`,
			onclick: () => ctx.attempt(async () => {
				await auth.keys.revoke(key.id);
				keys.splice(keys.indexOf(key), 1);
				redraw();
			}, {stay: true, done: `Revoked. The key “${key.name}” no longer works.`})}, 'Revoke')));
	const listed = h('div', {class: 'scroll'}, table);
	const redraw = () => {
		rows.replaceChildren(...keys.map(row));
		listed.hidden = !keys.length;
		none.hidden = Boolean(keys.length);
	};
	redraw();

	const make = h('form', {novalidate: true, onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(async () => {
			need(make);
			const value = Object.fromEntries(new FormData(make));
			shown.replaceChildren();
			const {key, record} = await auth.keys.make(value.password,
				{name: value.name, days: Number(value.days), readOnly: value.may === 'read'});
			keys.push(record);
			redraw();
			make.reset();
			shown.append(field('Your new key', h('input', {type: 'text', readonly: true, value: key,
				autocomplete: 'off', spellcheck: 'false', onfocus: (e) => e.target.select()}),
			'Copy it now: it cannot be shown again. Anyone who has it can act as you.'));
		}, {stay: true, done: 'Key made.'});
	}},
	field('What it is for', h('input', {name: 'name', required: true, maxlength: 100, dir: 'auto'}),
		'For example “nightly backup script”.'),
	field('It may', h('select', {name: 'may'},
		h('option', {value: 'read'}, 'Only read'),
		h('option', {value: 'all'}, 'Do all you can do'))),
	field('It runs out after', h('select', {name: 'days'},
		h('option', {value: 30}, '30 days'),
		h('option', {value: 90, selected: true}, '90 days'),
		h('option', {value: 365}, 'One year'))),
	field('Your password', h('input', {type: 'password', name: 'password', required: true,
		autocomplete: 'current-password'})),
	h('button', {type: 'submit'}, 'Make a key'));

	return [
		h('h2', {}, 'API keys'),
		h('p', {}, 'A key lets a program, or a page you write, work in this journal as you, without your password. '
			+ 'It cannot change your password or make other keys. Changing your password revokes every key.'),
		h('p', {}, h('a', {href: '/app/api.html'}, 'Try a key')),
		none, listed, shown,
		h('h3', {}, 'Make a key'),
		make,
	];
}

export async function accountPage(ctx, auth) {
	return [
		h('h1', {}, 'Your account'),
		h('p', {dir: 'auto'}, ctx.person.email),
		h('h2', {}, 'Change your password'),
		form(ctx.attempt, 'Change password', (value) => auth.changePassword(value.current, value.password),
			'Password changed. Other devices have been signed out.',
			field('Present password', h('input', {type: 'password', name: 'current', required: true, autocomplete: 'current-password'})),
			field('New password', password('password', 'new-password'), 'At least 10 characters.')),
		await keySection(ctx, auth),
	];
}
