import {PGlite} from '/vendor/pglite/index.js';
import {openStore} from './store.js';
import {PEOPLE, JOURNAL} from './demo-data.js';
import {h, friendly} from './ui.js';
import {journalHome} from './views/public.js';
import {authorHome, newPaper, authorPaper} from './views/author.js';
import {reviewHome, reviewOne} from './views/reviewer.js';
import {editorHome, editorPaper} from './views/editor.js';

const DATA = 'plainjournal-demo';
const $ = (selector) => document.querySelector(selector);

// Preferences only; the page works if the browser refuses to store them
const saved = (key, fallback) => {
	try {
		return localStorage.getItem(`pj.${key}`) ?? fallback;
	} catch {
		return fallback;
	}
};
const keep = (key, value) => {
	try {
		localStorage.setItem(`pj.${key}`, value);
	} catch { /* not essential */ }
};

function look() {
	const theme = $('#theme');
	const direction = $('#direction');
	theme.value = saved('theme', 'harbour');
	direction.checked = saved('direction', 'ltr') === 'rtl';
	const apply = () => {
		document.documentElement.dataset.theme = theme.value;
		document.documentElement.dir = direction.checked ? 'rtl' : 'ltr';
		keep('theme', theme.value);
		keep('direction', document.documentElement.dir);
	};
	theme.addEventListener('change', apply);
	direction.addEventListener('change', apply);
	apply();
}

function say(message, kind = 'ok') {
	const box = $('#message');
	box.textContent = message;
	box.dataset.kind = kind;
}

let resetting = false;

function resetDemo(store) {
	return async () => {
		resetting = true;
		say('Resetting the demo…');
		await store?.close();
		await new Promise((resolve, reject) => {
			const request = indexedDB.deleteDatabase(`/pglite/${DATA}`);
			request.onsuccess = resolve;
			request.onerror = () => reject(request.error);
			request.onblocked = () => reject(new Error('close other tabs showing the demo, then try again'));
		}).catch((error) => say(friendly(error), 'error'));
		// Loading the bare address starts afresh without redrawing this page first
		location.replace(location.pathname);
		if (!location.hash) location.reload();
	};
}

async function start() {
	look();
	const loadText = async (path) => {
		const response = await fetch(`/${path}`);
		if (!response.ok) throw new Error(`could not load ${path}`);
		return response.text();
	};
	const opened = await openStore({PGlite, loadText, dataDir: `idb://${DATA}`});
	if (opened.stale) {
		await resetDemo(opened)();
		return;
	}
	$('#reset').addEventListener('click', resetDemo(opened));

	const picker = $('#person');
	picker.append(h('option', {value: ''}, 'A visitor (not signed in)'),
		...PEOPLE.map((p) => h('option', {value: p.id}, `${p.name}, ${p.hint}`)));
	picker.value = saved('person', PEOPLE[0].id);
	picker.addEventListener('change', () => {
		keep('person', picker.value);
		const home = picker.selectedOptions[0].textContent;
		const next = !picker.value ? '#/' : /edits|manages/.test(home) ? '#/editor'
			: /reviews/.test(home) ? '#/reviews' : '#/author';
		document.body.dataset.ready = '';
		// A new address redraws by itself
		if (location.hash === next) render({fresh: true});
		else location.hash = next;
	});

	const ask = $('#confirm');
	const confirm = (question, action) => {
		ask.querySelector('p').textContent = question;
		ask.onclose = () => ask.returnValue === 'yes' && action();
		ask.returnValue = '';
		ask.showModal();
	};

	let turn = 0;
	let busy = false;
	let keepFor = null;
	async function render({fresh = false} = {}) {
		if (resetting) return;
		const mine = ++turn;
		const person = PEOPLE.find((p) => p.id === picker.value) ?? null;
		const store = opened.session(person?.id ?? null);
		try {
			const [journal] = await store.select('journals', {id: JOURNAL});
			const roles = person
				? (await store.select('journal_roles', {user_id: person.id, journal_id: JOURNAL})).map((r) => r.role)
				: [];
			const ctx = {store, journal, person, roles, confirm, attempt};
			const [, area = '', part, extra] = location.hash.split('/');

			const links = [['#/', 'Journal', true],
				['#/author', 'Your manuscripts', person],
				['#/reviews', 'Your reviews', person],
				['#/editor', 'Editorial desk', roles.length > 0]];
			let view;
			if (area === 'author' && person) {
				view = part === 'new' ? newPaper(ctx) : part ? authorPaper(ctx, part) : authorHome(ctx);
			} else if (area === 'reviews' && person) {
				view = part ? reviewOne(ctx, part) : reviewHome(ctx);
			} else if (area === 'editor' && roles.length) {
				view = part === 'stage' ? editorHome(ctx, extra) : part ? editorPaper(ctx, part) : editorHome(ctx);
			} else {
				view = journalHome(ctx);
			}
			const content = await view;
			if (mine !== turn) return; // a newer render replaced this one
			$('#nav').replaceChildren(...links.filter((l) => l[2]).map(([href, label]) =>
				h('a', {href, 'aria-current': (href === '#/' ? !area : location.hash.startsWith(href)) ? 'page' : null}, label)));
			$('#main').replaceChildren(...content.flat(Infinity).filter(Boolean));
			document.body.dataset.ready = String(mine);
			if (fresh) $('#main').focus();
		} catch (error) {
			console.error(error);
			say(friendly(error), 'error');
		}
	}

	/** Does one change, reports it, and shows the latest state either way */
	async function attempt(action, {done = '', stay = false} = {}) {
		if (busy) return;
		busy = true;
		$('#main').setAttribute('aria-busy', 'true');
		say('');
		let outcome = [done];
		try {
			await action();
		} catch (error) {
			outcome = [friendly(error), 'error'];
		} finally {
			// If the action moved to another page, keep its message there
			keepFor = location.hash;
			busy = false;
			$('#main').removeAttribute('aria-busy');
		}
		// Redraw first, so the message is never ahead of what the page shows
		if (!stay) await render();
		say(...outcome);
	}

	window.addEventListener('hashchange', () => {
		if (!busy && location.hash !== keepFor) say('');
		keepFor = null;
		render({fresh: true});
	});
	await render();
}

start().catch((error) => {
	console.error(error);
	$('#main').replaceChildren(h('h1', {}, 'The demo could not start'),
		h('p', {}, friendly(error)),
		h('p', {}, 'Use a current version of Chrome, Edge or Firefox, then reload.'),
		h('button', {type: 'button', onclick: resetDemo(null)}, 'Reset the demo'));
});
