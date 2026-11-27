import {PGlite} from '/vendor/pglite/index.js';
import {openStore} from './store.js';
import {PEOPLE, JOURNAL} from './demo-data.js';
import {h, friendly, faultyField, keepDraft, savedDraft, clearAllDrafts} from './ui.js';
import {journalHome, aboutPage, articlePage} from './views/public.js';
import {messagesPage, peoplePage, journalPage} from './views/manage.js';
import {authorHome, newPaper, authorPaper} from './views/author.js';
import {reviewHome, reviewOne} from './views/reviewer.js';
import {editorHome, editorPaper} from './views/editor.js';
import {importPage} from './views/import.js';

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

// The link must move to the content, not change the address the pages are read from
$('.skip').addEventListener('click', (event) => {
	event.preventDefault();
	$('#main').focus();
});

/** Shows a result where it will be seen and read out */
function say(message, kind = 'ok', extra) {
	const box = $('#message');
	box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
	box.dataset.kind = kind;
	box.replaceChildren(message, ...(extra ? [' ', extra] : []));
}

let resetting = false;

function resetDemo(store) {
	return async () => {
		resetting = true;
		say('Resetting the demo…');
		await store?.close();
		clearAllDrafts();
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

	const ask = $('#confirm');
	/** Asks before a step that is hard to take back */
	const confirm = (question, yes, action) => {
		$('#question').textContent = question;
		$('#yes').textContent = yes;
		ask.onclose = () => ask.returnValue === 'yes' && action();
		ask.returnValue = '';
		ask.showModal();
	};

	let turn = 0;
	let busy = false;
	let keepFor = null;
	let stayPut = false;
	const memory = {desk: '#/editor'};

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
			const key = (name) => `${person?.id}.${name}`;
			const ctx = {store, journal, person, roles, confirm, attempt, memory,
				keepDraft: (form, name) => keepDraft(form, key(name)),
				savedDraft: (name) => savedDraft(key(name))};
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
				const pages = {messages: messagesPage, people: peoplePage, journal: journalPage, import: importPage};
				view = part === 'stage' ? editorHome(ctx, extra) : pages[part] ? pages[part](ctx)
					: part ? editorPaper(ctx, part) : editorHome(ctx);
			} else if (area === 'article' && part) {
				view = articlePage(ctx, part);
			} else if (area === 'about') {
				view = aboutPage(ctx);
			} else {
				view = journalHome(ctx);
			}
			const content = await view;
			if (mine !== turn) return; // a newer render replaced this one
			$('#nav').replaceChildren(...links.filter((l) => l[2]).map(([href, label]) =>
				h('a', {href, 'aria-current': (href === '#/' ? ['', 'article', 'about'].includes(area)
					: location.hash.startsWith(href)) ? 'page' : null}, label)));
			$('#main').replaceChildren(...content.flat(Infinity).filter(Boolean));
			document.title = `${$('#main h1')?.textContent ?? 'Journal'} | plainjournal demo`;
			document.body.dataset.ready = String(mine);
			if (fresh) $('#main').focus();
		} catch (error) {
			console.error(error);
			say(friendly(error), 'error');
		}
	}

	/**
	 * Does one change and reports it. After success the page is redrawn. After a
	 * failure it is left alone, so nothing the person typed is lost.
	 */
	async function attempt(action, {done = '', stay = false, draft} = {}) {
		const origin = document.activeElement?.closest('form');
		if (busy) return;
		busy = true;
		$('#main').setAttribute('aria-busy', 'true');
		say('Working…');
		let failure;
		try {
			await action();
			draft?.clear();
		} catch (error) {
			failure = error;
		} finally {
			// If the action moved to another page, keep its message there
			keepFor = location.hash;
			busy = false;
			$('#main').removeAttribute('aria-busy');
		}
		if (failure) {
			const reload = h('button', {type: 'button', class: 'quiet', onclick: () => {
				say('');
				render({fresh: true});
			}}, 'Show the latest');
			say(friendly(failure), 'error', reload);
			// Point at the box that needs attention where the message names one
			const box = faultyField(origin, failure);
			if (box) {
				box.setAttribute('aria-invalid', 'true');
				box.setAttribute('aria-errormessage', 'message');
				box.addEventListener('input', () => box.removeAttribute('aria-invalid'), {once: true});
				box.focus();
			} else {
				$('#message').focus();
			}
			return;
		}
		// Redraw first, so the message is never ahead of what the page shows
		if (!stay) await render();
		say(done);
		if (done) $('#message').focus();
	}

	picker.addEventListener('change', () => {
		keep('person', picker.value);
		const home = picker.selectedOptions[0].textContent;
		const next = !picker.value ? '#/' : /edits|manages/.test(home) ? '#/editor'
			: /reviews/.test(home) ? '#/reviews' : '#/author';
		document.body.dataset.ready = '';
		memory.desk = '#/editor';
		memory.search = '';
		memory.mine = false;
		say('');
		// Focus stays on the list, so arrow keys can keep moving through it
		if (location.hash === next) render();
		else {
			stayPut = true;
			location.hash = next;
		}
	});

	window.addEventListener('hashchange', () => {
		if (location.hash && !location.hash.startsWith('#/')) return;
		if (ask.open) ask.close();
		if (!busy && location.hash !== keepFor) say('');
		keepFor = null;
		render({fresh: !stayPut});
		stayPut = false;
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
