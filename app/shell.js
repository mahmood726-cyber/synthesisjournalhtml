// The page around the screens: addresses, messages, confirmations and redrawing.
// The demo (main.js) and the hosted site (hosted.js) both use it.
import {h, friendly, faultyField, keepDraft, savedDraft} from './ui.js';
import {journalHome, aboutPage, articlePage} from './views/public.js';
import {issuesPage, issuePage, announcementsPage, collectionPage} from './views/public-presence.js';
import {announcementsDesk} from './views/announcements.js';
import {preprintsPage, preprintPage} from './views/preprints.js';
import {todoPage} from './views/todo.js';
import {messagesPage, peoplePage, journalPage} from './views/manage.js';
import {authorHome, newPaper, authorPaper} from './views/author.js';
import {reviewHome, reviewOne} from './views/reviewer.js';
import {editorHome, editorPaper} from './views/editor.js';
import {fullTextPage} from './views/fulltext.js';
import {forestPage} from './views/forest.js';
import {proofPage} from './views/proofs.js';
import {importPage} from './views/import.js';
import {contentsPage} from './views/contents.js';
import {reportsPage} from './views/reports.js';
import {wordingPage} from './views/wording.js';
import {policiesPage} from './views/policies.js';
import {readinessPage} from './views/readiness.js';
import {trailPage} from './views/trail.js';
import {statcheckPage} from './views/statcheck.js';
import {indexingPage} from './views/indexing.js';
import {crossrefPage} from './views/crossref.js';
import {automationPage} from './views/automation.js';

const $ = (selector) => document.querySelector(selector);

// Preferences only; the page works if the browser refuses to store them
export const saved = (key, fallback) => {
	try {
		return localStorage.getItem(`pj.${key}`) ?? fallback;
	} catch {
		return fallback;
	}
};
export const keep = (key, value) => {
	try {
		localStorage.setItem(`pj.${key}`, value);
	} catch { /* not essential */ }
};

/** Shows a result where it will be seen and read out */
export function say(message, kind = 'ok', extra) {
	const box = $('#message');
	box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
	box.dataset.kind = kind;
	box.replaceChildren(message, ...(extra ? [' ', extra] : []));
}

/**
 * @param {object} site
 * @param {() => {person: object|null, store: object}} site.viewer  who is looking
 * @param {object} site.journalKey  how to find the journal, such as {slug: 'x'}
 * @param {string} site.name  ends each page title
 * @param {(area: string, ctx: object) => any} [site.page]  this site's own pages
 * @param {(person: object|null) => Array} [site.links]  this site's own menu links
 * @param {() => boolean} [site.halted]  true while nothing should be drawn
 * @param {boolean} [site.mail]  whether this site can send e-mail
 * @param {{invite: (email: string, as?: object) => Promise<object>}} [site.accounts]  on sites
 *   that keep their own accounts
 * @param {() => Promise<object[]>} [site.usage]  readers' figures, where counted
 * @param {boolean} [site.automation]  whether this site runs the automatic checks
 * @param {string|null} [site.website]  where the public website is, if apart from
 *   these screens
 */
export function createShell({viewer, journalKey, name, page = () => null, links: ownLinks = () => [],
	halted = () => false, mail = false, accounts, usage, automation = false, website = null, address = null}) {
	// The link must move to the content, not change the address the pages are read from
	$('.skip').addEventListener('click', (event) => {
		event.preventDefault();
		$('#main').focus();
	});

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
		if (halted()) return;
		const mine = ++turn;
		const {person, store} = viewer();
		try {
			const [journal] = await store.select('journals', journalKey);
			if (!journal) throw new Error('this journal has not been set up yet');
			const roles = person
				? (await store.select('journal_roles', {user_id: person.id, journal_id: journal.id})).map((r) => r.role)
				: [];
			const key = (name) => `${person?.id}.${name}`;
			const ctx = {store, journal, person, roles, confirm, attempt, memory, mail, accounts, usage, automation, address,
				keepDraft: (form, name) => keepDraft(form, key(name)),
				savedDraft: (name) => savedDraft(key(name))};
			const [, area = '', part, extra] = location.hash.split('/');

			const links = [['#/todo', 'To do', person],
				[website ?? '#/', 'Journal', true],
				['#/preprints', 'Preprints', journal.preprints],
				['#/author', 'Your manuscripts', person],
				['#/reviews', 'Your reviews', person],
				['#/forest', 'Forest plot', person],
				['#/editor', 'Editorial desk', roles.length > 0],
				...ownLinks(person)];
			let view = page(area, ctx);
			if (view) {
				// one of this site's own pages
			} else if (area === 'todo' && person) {
				view = todoPage(ctx);
			} else if (area === 'author' && person) {
				view = part === 'new' ? newPaper(ctx) : extra === 'proof' ? proofPage(ctx, part, 'author')
					: part ? authorPaper(ctx, part) : authorHome(ctx);
			} else if (area === 'forest' && person) {
				view = forestPage(ctx);
			} else if (area === 'reviews' && person) {
				view = part ? reviewOne(ctx, part) : reviewHome(ctx);
			} else if (area === 'editor' && roles.length) {
				const pages = {messages: messagesPage, people: peoplePage, journal: journalPage, import: importPage,
					contents: contentsPage, reports: reportsPage, wording: wordingPage, indexing: indexingPage,
					crossref: crossrefPage, announcements: announcementsDesk,
					policies: policiesPage, readiness: readinessPage, trail: trailPage,
					statistics: statcheckPage, automation: automationPage};
				view = part === 'stage' ? editorHome(ctx, extra) : pages[part] ? pages[part](ctx)
					: !part ? editorHome(ctx) : extra === 'fulltext' ? fullTextPage(ctx, part)
						: extra === 'proof' ? proofPage(ctx, part, 'editor') : editorPaper(ctx, part);
			} else if (area === 'article' && part) {
				view = articlePage(ctx, part);
			} else if (area === 'about') {
				view = aboutPage(ctx);
			} else if (area === 'issues') {
				view = issuesPage(ctx);
			} else if (area === 'issue' && part) {
				view = issuePage(ctx, part);
			} else if (area === 'announcements') {
				view = announcementsPage(ctx);
			} else if (area === 'collection' && part) {
				view = collectionPage(ctx, part);
			} else if (area === 'preprints') {
				view = preprintsPage(ctx);
			} else if (area === 'preprint' && part) {
				view = preprintPage(ctx, part, extra);
			} else {
				view = journalHome(ctx);
			}
			const content = await view;
			if (mine !== turn) return; // a newer render replaced this one
			$('#nav').replaceChildren(...links.filter((l) => l[2]).map(([href, label]) =>
				h('a', {href, 'aria-current': (href === '#/' ? ['', 'article', 'about', 'issues', 'issue', 'announcements', 'collection'].includes(area)
					: href === '#/preprints' ? ['preprints', 'preprint'].includes(area)
						: location.hash.startsWith(href)) ? 'page' : null}, label)));
			$('#main').replaceChildren(...content.flat(Infinity).filter(Boolean));
			// Signed-in people get a side menu; readers see a journal
			document.body.dataset.signed = person ? 'yes' : 'no';
			document.title = `${$('#main h1')?.textContent ?? 'Journal'} | ${name}`;
			document.body.dataset.ready = String(mine);
			if (fresh) $('#main').focus();
		} catch (error) {
			console.error(error);
			// The sign-in ran out while the page was being drawn: draw it for a visitor
			if (person && error.status === 401 && !viewer().person) await render();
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

	window.addEventListener('hashchange', () => {
		if (location.hash && !location.hash.startsWith('#/')) return;
		if (ask.open) ask.close();
		if (!busy && location.hash !== keepFor) say('');
		keepFor = null;
		render({fresh: !stayPut});
		stayPut = false;
	});

	// Choosing the page already shown brings it up to date
	$('#nav').addEventListener('click', (event) => {
		const link = event.target.closest('a');
		if (link && link.getAttribute('href') === location.hash && !busy) {
			say('');
			render({fresh: true});
		}
	});

	/** Shows the same site to somebody else, starting at the given address */
	function become(next) {
		document.body.dataset.ready = '';
		memory.desk = '#/editor';
		memory.search = '';
		memory.mine = false;
		memory.invited = null;
		say('');
		// Focus stays where it is, so arrow keys can keep moving through a list
		if (location.hash === next) render();
		else {
			stayPut = true;
			location.hash = next;
		}
	}

	return {render, become, attempt};
}
