// The demo: the real rules running inside this browser, with invented people.
import {PGlite} from '/vendor/pglite/index.js';
import {openStore} from './store.js';
import {PEOPLE, JOURNAL} from './demo-data.js';
import {h, friendly, clearAllDrafts} from './ui.js';
import {createShell, say, saved, keep} from './shell.js';
import {look} from './look.js';

const DATA = 'plainjournal-demo';
const $ = (selector) => document.querySelector(selector);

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

	const shell = createShell({
		journalKey: {id: JOURNAL},
		name: 'plainjournal demo',
		halted: () => resetting,
		viewer: () => {
			const person = PEOPLE.find((p) => p.id === picker.value) ?? null;
			return {person, store: opened.session(person?.id ?? null)};
		},
	});

	picker.addEventListener('change', () => {
		keep('person', picker.value);
		const home = picker.selectedOptions[0].textContent;
		shell.become(!picker.value ? '#/' : /edits|manages/.test(home) ? '#/editor'
			: /reviews/.test(home) ? '#/reviews' : '#/author');
	});
	await shell.render();
}

start().catch((error) => {
	console.error(error);
	$('#main').replaceChildren(h('h1', {}, 'The demo could not start'),
		h('p', {}, friendly(error)),
		h('p', {}, 'Use a current version of Chrome, Edge or Firefox, then reload.'),
		h('button', {type: 'button', onclick: resetDemo(null)}, 'Reset the demo'));
});
