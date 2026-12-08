// Choosing the look of the public website, with a preview built from the
// journal's own records before anything is saved. The preview is the real pages,
// shown in a frame that runs no scripts; their style sheet is handed to the frame
// without a style element, so the app's content rules stay as they are.
import {h, field} from '../ui.js';
import {buildSite} from '../site.js';
import {readPresence} from '../presence.js';
import {LOOKS, lookOf} from '../looks.js';
import {COLOURS, COVERS, colourOf, coverOf} from '../site-theme.js';
import {issuesOf, issueSlug} from '../issues.js';
import {COVER_TYPES} from '../cover-image.js';
import {face} from './public-presence.js';
import {numbered} from '../appendices.js';

// An address that leads nowhere: the preview fetches nothing from it
const BASE = 'https://preview.invalid/';
const WIDTHS = [['wide', 'Wide screen', 1280], ['phone', 'Phone', 390]];
const PAGES = [['home', 'Front page'], ['issue', 'Current issue'], ['article', 'An article']];

/** Stand-in words for a journal that has published nothing */
function samples() {
	const published_at = new Date();
	return ['Sample article, shown in the preview only', 'A second sample article, with a longer title to show how titles break']
		.map((title, i) => ({submission_id: `00000000-0000-4000-8000-00000000000${i + 1}`, title,
			abstract: 'Objective: To show where a summary goes.\n\nResults: This text is a sample and reports nothing.\n\nConclusions: It disappears once you publish.',
			authors: ['Sample Author'], author_details: [{name: 'Sample Author', affiliation: 'Sample place'}],
			section: i ? 'Review' : 'Original research', keywords: [], volume: '1', issue: '1', first_page: String(1 + i * 6),
			last_page: String(6 + i * 6), licence: 'CC BY 4.0', file_extension: null, figure_places: {}, published_at}));
}

/** Everything the website is built from, read once; files are left where they are */
async function records(ctx) {
	const {store, journal} = ctx;
	const sections = await store.select('sections', {journal_id: journal.id});
	const [articles, notices, issues, own, preprints, preprintVersions] = await Promise.all([
		store.select('articles', {journal_id: journal.id}), store.select('article_notices'),
		store.select('issues', {journal_id: journal.id}), readPresence(store.select, journal.id),
		store.select('preprints', {journal_id: journal.id}), store.select('preprint_versions')]);
	const none = new Uint8Array(0);
	return {
		sample: articles.length === 0,
		data: {articles: articles.length ? articles : samples(), notices, issues, sections, ...own, preprints,
			preprintVersions,
			files: new Map(articles.filter((a) => a.file_path).map((a) => [a.submission_id, none])),
			figures: new Map(articles.map((a) => [a.submission_id,
				new Map(Object.entries(a.figure_places ?? {}).map(([name, place]) => [name, {place}]))])),
			appendixFiles: new Map(articles.map((a) => [a.submission_id,
				new Map(numbered(a.appendices).map((x) => [x.file, none]))])),
			coverFiles: new Map(own.covers.map((c) => [c.storage_path, {place: c.storage_path}])),
			preprintFiles: new Map(preprintVersions.filter((v) => v.file_path).map((v) => [v.id, none]))},
	};
}

const addresses = new Map();
/** A stored picture as an address the app's rules allow */
async function pictureAddress(store, name, content) {
	const key = content.place ?? content;
	if (!addresses.has(key)) {
		const bytes = content.place ? await store.download(content.place) : content;
		const extension = name.slice(name.lastIndexOf('.') + 1);
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		addresses.set(key, `data:${COVER_TYPES[extension] ?? 'image/png'};base64,${btoa(binary)}`);
	}
	return addresses.get(key);
}

/** The preview itself: which page, how wide, and the frame it is drawn in */
function preview(ctx, journalAsTyped) {
	const frame = h('iframe', {title: 'Preview of the public website', sandbox: 'allow-same-origin'});
	const screen = h('div', {class: 'preview-screen', dir: 'ltr'}, frame);
	const note = h('p', {class: 'muted', role: 'status'});
	let read = null;
	let site = null;
	let showing = 'index.html';
	let width = WIDTHS[0][2];
	let turn = 0;
	let ready = null;

	const fit = () => {
		const room = screen.clientWidth;
		if (!room) return;
		const scale = Math.min(1, room / width);
		frame.style.width = `${width}px`;
		frame.style.height = `${Math.round(screen.clientHeight / scale)}px`;
		frame.style.transform = `scale(${scale})`;
		frame.style.marginLeft = `${Math.max(0, (room - width * scale) / 2)}px`;
	};
	new ResizeObserver(fit).observe(screen);

	/** The frame's own empty document, made once */
	const blank = () => (ready ??= new Promise((resolve) => {
		frame.addEventListener('load', resolve, {once: true});
		frame.srcdoc = '<!doctype html><title>Preview</title>';
	}));

	const target = () => {
		const {issues} = site;
		if (showing === 'issue') return issues[0] ? `issues/${issueSlug(issues[0])}.html` : null;
		if (showing === 'article') {
			const chosen = issues[0]?.articles ?? site.articles;
			const article = chosen.find((a) => a.full_text) ?? chosen[0] ?? site.articles[0];
			return article ? `articles/${article.submission_id}/index.html` : null;
		}
		return showing === 'home' ? 'index.html' : showing;
	};

	async function draw(anchor) {
		const mine = ++turn;
		await blank();
		const address = target();
		const name = address ?? 'index.html';
		const page = new DOMParser().parseFromString(site.pages.get(name), 'text/html');
		// Nothing in the preview is fetched: the style sheet and pictures are handed over
		page.querySelectorAll('link, script, meta[http-equiv], base').forEach((node) => node.remove());
		for (const image of page.querySelectorAll('img[src]')) {
			const path = decodeURIComponent(new URL(image.getAttribute('src'), BASE + name).pathname.slice(1));
			const content = site.pages.get(path);
			image.removeAttribute('loading');
			try {
				if (!content) throw new Error('no such picture');
				image.setAttribute('src', await pictureAddress(ctx.store, path, content));
			} catch (error) {
				console.info(`picture not shown in the preview: ${error.message}`);
				image.removeAttribute('src');
			}
		}
		if (mine !== turn) return;
		const shown = frame.contentDocument;
		shown.replaceChild(shown.importNode(page.documentElement, true), shown.documentElement);
		const sheet = new frame.contentWindow.CSSStyleSheet();
		// The preview frame has no folder of its own: the fonts are named by their place in the app
		sheet.replaceSync(site.pages.get('style.css').replaceAll('url(fonts/', `url(${new URL('../fonts/', import.meta.url).href}`));
		shown.adoptedStyleSheets = [sheet];
		fit();
		const part = anchor && shown.getElementById(anchor);
		if (part) part.scrollIntoView();
		else frame.contentWindow.scrollTo(0, 0);
		note.textContent = address === null ? 'There is no issue yet, so the front page is shown. An issue appears once an article with a volume or issue number is published.'
			: site.sample ? 'Nothing is published yet, so sample articles stand in. They are not saved and no reader sees them.'
				: 'This is how the pages would look with the choices above. Nothing is saved until you save the look.';
		frame.dataset.page = name;
		frame.dataset.look = lookOf(site.journal) || 'standard';
		frame.dataset.drawn = String(mine);

		// Links lead from one previewed page to another
		shown.addEventListener('click', follow);
	}
	function follow(event) {
		const link = event.target.closest?.('a[href]');
		if (!link) return;
		event.preventDefault();
		const to = new URL(link.getAttribute('href'), BASE + frame.dataset.page);
		const path = decodeURIComponent(to.pathname.slice(1)) || 'index.html';
		const anchor = to.hash.slice(1);
		if (to.origin !== new URL(BASE).origin || !path.endsWith('.html') || !site.pages.has(path)) {
			note.textContent = 'That link works on the published website only.';
		} else if (path === frame.dataset.page && anchor) {
			frame.contentDocument.getElementById(anchor)?.scrollIntoView();
		} else {
			showing = path;
			press(pageButtons, null);
			draw(anchor);
		}
	}

	async function refresh() {
		note.textContent = 'Building the preview…';
		try {
			read ??= records(ctx);
			const {sample, data} = await read;
			const journal = journalAsTyped();
			const pages = buildSite({journal, ...data}, BASE);
			const ordered = [...data.articles].sort((a, b) => b.published_at - a.published_at);
			site = {journal, pages, sample, articles: ordered, issues: issuesOf(ordered, data.issues)};
			if (!['home', 'issue', 'article'].includes(showing) && showing !== 'index.html' && !pages.has(showing)) showing = 'home';
			await draw();
		} catch (error) {
			read = null;
			console.error(error);
			note.textContent = `The preview could not be built: ${error.message}.`;
		}
	}

	const press = (buttons, chosen) => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === chosen)));
	const choice = (label, pressed, act) => h('button', {type: 'button', class: 'quiet', 'aria-pressed': String(pressed),
		onclick: (event) => act(event.currentTarget)}, label);
	const pageButtons = PAGES.map(([key, label], i) => choice(label, i === 0, (button) => {
		showing = key;
		press(pageButtons, button);
		if (site) draw();
	}));
	const widthButtons = WIDTHS.map(([, label, size], i) => choice(label, i === 0, (button) => {
		width = size;
		press(widthButtons, button);
		fit();
	}));
	const box = h('div', {class: 'preview', hidden: true},
		h('div', {class: 'preview-controls'},
			h('div', {role: 'group', 'aria-label': 'Page to preview'}, pageButtons),
			h('div', {role: 'group', 'aria-label': 'Width of the preview'}, widthButtons)),
		note, screen);
	return {box, open: () => box.hidden === false, show() {
		box.hidden = false;
		return refresh();
	}, refresh};
}

/** Words for the covers shown beside each choice; no record is read for them */
const SPECIMEN = {volume: '1', number: '1', title: '', articles: ['The title of the first article in the issue',
	'A second article, in a few more words', 'A third article'].map((title, i) => ({title, authors: ['Author name'],
	section: i < 2 ? 'Original research' : 'Review', first_page: String(1 + i * 7), published_at: new Date()}))};

/**
 * The settings of the website's appearance, a form of their own: the
 * look, its colour and covers, and the preview.
 * @param {() => HTMLFormElement} form  the form they are part of
 * @param {() => HTMLFormElement} details  the form with the journal's name, which the preview shows as typed
 */
export function lookFields(ctx, form, details) {
	const {journal} = ctx;
	const saved = {look: lookOf(journal), colour: colourOf(journal), cover: coverOf(journal)};
	const colour = h('select', {name: 'colour'},
		Object.entries(COLOURS).map(([value, c]) => h('option', {value, selected: value === saved.colour}, c.name)));
	const covers = h('select', {name: 'cover'},
		Object.entries(COVERS).map(([value, label]) => h('option',
			{value, selected: value === saved.cover, disabled: value === 'look' && !saved.look}, label)));
	// A choice the manager has made by hand is left alone when another look is tried
	const touched = new Set();
	for (const control of [colour, covers]) control.addEventListener('change', () => touched.add(control));

	const drawings = [['', 'Standard', 'The website without a chosen look: the journal’s colour as a banner, and a book face.'],
		...Object.entries(LOOKS).map(([id, look]) => [id, look.name, look.words])];
	const choices = drawings.map(([id, name, words]) => {
		const radio = h('input', {type: 'radio', name: 'look', value: id, checked: id === saved.look,
			'aria-label': name, 'aria-describedby': `look-${id || 'standard'}`});
		const picture = h('span', {class: 'look-cover', 'aria-hidden': 'true'});
		face({...ctx, journal: {...journal, about: {...journal.about, look: id, colour: LOOKS[id]?.colour ?? saved.colour,
			cover: id ? 'look' : journal.about?.cover}}}, SPECIMEN, []).then((drawn) => picture.append(drawn));
		return h('label', {class: 'look-choice'}, radio, picture,
			h('span', {}, h('strong', {}, name), h('small', {id: `look-${id || 'standard'}`},
				LOOKS[id] ? `${words} Suggested colour: ${COLOURS[LOOKS[id].colour].name}.` : words)));
	});

	/** The journal as it would be if the form were saved now */
	const asTyped = () => {
		const data = new FormData(form());
		const identity = new FormData(details());
		const typed = Object.fromEntries([...data].map(([key, value]) => [key, String(value).trim()]));
		return {...journal, name: String(identity.get('name')).trim() || journal.name,
			issn: String(identity.get('issn')).trim() || null, contact_email: String(identity.get('contact')).trim() || null,
			about: Object.fromEntries(Object.entries({...journal.about, ...typed}).filter(([, value]) => value))};
	};
	const shown = preview(ctx, asTyped);

	const chosen = (event) => {
		if (event.target.name !== 'look' || !event.target.checked) return;
		const look = event.target.value;
		const back = look === saved.look;
		if (!touched.has(colour)) colour.value = back ? saved.colour : LOOKS[look]?.colour ?? 'teal';
		covers.querySelector('option[value="look"]').disabled = !look;
		if (!touched.has(covers)) covers.value = back ? saved.cover : look ? 'look' : 'art';
		else if (!look && covers.value === 'look') covers.value = 'art';
	};
	const group = h('fieldset', {class: 'looks', onchange: chosen}, h('legend', {}, 'Look of the public website'),
		choices);
	// Once the form is whole, and any unsaved choices are back in it
	queueMicrotask(() => {
		const look = form().elements.look.value;
		covers.querySelector('option[value="look"]').disabled = !look;
		if (!look && covers.value === 'look') covers.value = 'art';
		// Any change to the form shows in an open preview
		for (const one of [form(), details()]) one.addEventListener('change', () => shown.open() && shown.refresh());
	});

	return [group,
		field('Colour of the public website', colour,
			'Used for the banner and headings, and for the covers drawn for a look or printed in the classic way. Choosing a look picks the colour it suggests; you can change it here.'),
		field('Issue covers', covers,
			'Drawn automatically for each issue, unless you give an issue a picture of its own under “Sections and issues”.'),
		h('div', {class: 'preview-open'},
			h('button', {type: 'button', class: 'quiet', onclick: () => shown.show()}, 'Preview the website'),
			shown.box)];
}
