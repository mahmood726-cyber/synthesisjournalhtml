// The self-contained journal: the same screens, talking to the server beside it.
import {createServerSite} from './server-store.js';
import {createShell, say, saved} from './shell.js';
import {setupPage, signInPage, linkPage, accountPage} from './local-pages.js';
import {h, friendly, clearAllDrafts, field} from './ui.js';

const $ = (selector) => document.querySelector(selector);
const PRIVATE = ['todo', 'author', 'reviews', 'editor', 'account'];

/** Runs one step on the set-up page, which has no journal to draw yet */
async function once(action) {
	say('Working…');
	try {
		await action();
	} catch (error) {
		say(friendly(error), 'error');
	}
}

async function start() {
	document.documentElement.dataset.theme = saved('theme', 'harbour');
	const {auth, store, site} = createServerSite();
	const about = await site();

	if (about.setup) {
		$('#main').replaceChildren(...setupPage(once, auth, () => {
			location.hash = '#/todo';
			location.reload();
		}, about.code).flat(Infinity).filter(Boolean));
		return;
	}
	// Somebody who arrives at the plain address and is not signed in gets the
	// journal's public website; every address with "#" opens these screens
	if (!location.hash && !auth.user() && about.public) {
		location.replace(about.public);
		return;
	}
	$('#brand').textContent = about.journal.name;

	let shell;
	const signOut = async () => {
		await auth.signOut();
		// Unsent text must not wait for the next person at this computer
		clearAllDrafts();
		// Back to what readers see, where that is a website of its own
		if (about.public) location.assign(about.public);
		else shell.become('#/');
	};
	const account = (user) => $('#account').replaceChildren(...user
		? [h('a', {href: '#/account', dir: 'auto'}, user.email),
			h('button', {type: 'button', class: 'quiet', onclick: signOut}, 'Sign out')]
		: []);

	shell = createShell({
		journalKey: {slug: about.journal.slug},
		name: about.journal.name,
		mail: about.mail,
		// The address people use, where the server was told one
		address: about.address,
		// This edition runs the checks that the automatic steps need
		automation: true,
		accounts: auth,
		usage: () => (auth.user() ? auth.usage() : []),
		viewer: () => {
			const user = auth.user();
			account(user);
			return {person: user && {id: user.id, email: user.email.toLowerCase(), name: ''}, store};
		},
		page: (area, ctx) => {
			if (area === 'link') return linkPage(ctx, auth, location.hash.split('/')[2] ?? '');
			if (!ctx.person && (area === 'sign-in' || PRIVATE.includes(area))) return signInPage(ctx, auth, about.mail, about.public);
			if (area === 'account') return accountPage(ctx, auth);
			return null;
		},
		// "Journal" leads to the public website readers see
		website: about.public,
		links: (person) => [['#/sign-in', 'Sign in', !person]],
	});

	// Signing in or out in another tab changes who this one is showing
	let shown = auth.user()?.id;
	window.addEventListener('storage', () => {
		if (auth.user()?.id !== shown) location.reload();
	});
	window.addEventListener('hashchange', () => (shown = auth.user()?.id));
	await shell.render();
	shown = auth.user()?.id;
}

start().catch((error) => {
	console.error(error);
	$('#main').replaceChildren(h('h1', {}, 'The journal could not be shown'),
		h('p', {}, friendly(error)),
		h('p', {}, 'Check that the journal program is running, then try again.'),
		h('button', {type: 'button', onclick: () => location.reload()}, 'Try again'));
});
