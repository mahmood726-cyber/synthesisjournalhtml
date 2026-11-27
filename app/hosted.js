// The hosted site: the same screens as the demo, talking to the real service.
// config.js is written by scripts/build-site.mjs; it holds only public values.
import config from './config.js';
import {createAuth} from './hosted-auth.js';
import {createStore} from './hosted-store.js';
import {createShell, say, saved} from './shell.js';
import {signInPage} from './views/sign-in.js';
import {h, friendly, clearAllDrafts} from './ui.js';

const $ = (selector) => document.querySelector(selector);
const PRIVATE = ['todo', 'author', 'reviews', 'editor'];

async function start() {
	document.documentElement.dataset.theme = saved('theme', config.theme);
	const auth = createAuth(config);
	const store = createStore({...config, auth});
	const returnTo = `${location.origin}${location.pathname}`;

	// Arriving from the e-mailed link: finish, then clear the code from the address
	let arrived = false;
	let problem;
	try {
		arrived = await auth.finishLink(location.href);
	} catch (error) {
		problem = error;
	}
	if (arrived || problem) {
		history.replaceState(null, '', `${location.pathname}${auth.user() ? '#/todo' : '#/sign-in'}`);
	}

	let shell;
	const signOut = async () => {
		await auth.signOut();
		// Unsent text must not wait for the next person at this computer
		clearAllDrafts();
		shell.become('#/');
	};
	const account = (user) => $('#account').replaceChildren(...user
		? [h('span', {dir: 'auto'}, user.email),
			h('button', {type: 'button', class: 'quiet', onclick: signOut}, 'Sign out')]
		: []);

	shell = createShell({
		journalKey: {slug: config.journal},
		name: config.name,
		viewer: () => {
			const user = auth.user();
			account(user);
			// The screens ask for a name only to pre-fill a box the author can change
			return {person: user && {id: user.id, email: user.email.toLowerCase(), name: ''}, store};
		},
		page: (area, ctx) => (!ctx.person && (area === 'sign-in' || PRIVATE.includes(area))
			? signInPage(ctx, auth, returnTo) : null),
		links: (person) => [['#/sign-in', 'Sign in', !person]],
		mail: true,
	});

	// Signing in or out in another tab changes who this one is showing
	let shown = auth.user()?.id;
	window.addEventListener('storage', () => {
		if (auth.user()?.id !== shown) location.reload();
	});
	window.addEventListener('hashchange', () => (shown = auth.user()?.id));

	await shell.render();
	shown = auth.user()?.id;
	if (arrived) say('Signed in.');
	if (problem) say(friendly(problem), 'error');
}

start().catch((error) => {
	console.error(error);
	$('#main').replaceChildren(h('h1', {}, 'The journal could not be shown'),
		h('p', {}, friendly(error)),
		h('button', {type: 'button', onclick: () => location.reload()}, 'Try again'));
});
