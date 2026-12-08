// Appendices on screen: the boxes an author fills when starting a submission, the
// list where files are added and removed, and the downloads for those who only
// read them.
import {h, field, fold} from '../ui.js';
import {APPENDIX_TYPES, looksLike} from '../filetype.js';
import {CHECKLISTS, checklistOf, numbered, appendixName, sizeOf, MOST_APPENDICES, MOST_APPENDIX_BYTES}
	from '../appendices.js';

const ACCEPT = Object.keys(APPENDIX_TYPES).map((e) => `.${e}`).join(',');
const KINDS = 'PDF, Word (.docx), Excel (.xlsx), CSV, text, PNG or JPEG, up to 5 MB.';
const SEEN = 'Published with the article, so leave out anything that must stay private.';
const NAMES = ' Reviewers see a file only after an editor has looked at it for names.';

/** Said to authors; `ctx` tells whether review is double anonymous */
const hint = (ctx) => `${KINDS} ${SEEN}${ctx.journal.review_model === 'double_anonymous' ? NAMES : ''}`;

/** Refuses a file before anything is saved */
export async function readAppendix(file) {
	if (!file?.name) throw new Error('choose a file for each appendix');
	const extension = file.name.split('.').pop().toLowerCase().replace(/^jpeg$/, 'jpg');
	if (!Object.hasOwn(APPENDIX_TYPES, extension)) {
		throw new Error(`an appendix is a PDF, Word, Excel, CSV, text, PNG or JPEG file; “${file.name}” is not`);
	}
	const bytes = new Uint8Array(await file.arrayBuffer());
	if (!bytes.length) throw new Error(`${file.name} is empty`);
	if (bytes.length > MOST_APPENDIX_BYTES) throw new Error(`${file.name} is larger than 5 MB`);
	if (!looksLike(bytes, extension)) {
		throw new Error(`${file.name} does not look like a real ${extension.toUpperCase()} file`);
	}
	return {bytes, extension};
}

/** Registers one appendix with the journal, then stores its contents */
export async function addAppendix(store, submission, {title, checklist = null, bytes, extension}) {
	const place = await store.rpc('add_appendix', {p_submission: submission, p_title: title,
		p_extension: extension, p_checklist: checklist});
	await store.upload(place, bytes);
}

/** The title a completed checklist is given, unless the author writes another */
const checklistTitle = (key) => `Completed ${checklistOf(key)[1]} checklist`;

/** What a section asks for, with the way to the guideline's own file */
function asked(key) {
	const [, name, what, address] = checklistOf(key);
	return [`This section asks for the completed ${name} checklist (${what}). `,
		h('a', {href: address, target: '_blank', rel: 'noopener noreferrer'}, `Get the checklist from ${name}`),
		', fill it in, and attach it here.'];
}

/**
 * The boxes on the page that starts a submission: the checklist the chosen
 * section asks for, and any further appendices.
 * @param {object} ctx
 * @param {object[]} sections
 * @param {HTMLSelectElement|null} choice  the section box
 * @returns {{view: Node, refresh: () => void, add: () => void,
 *   read: () => Promise<object[]>}}  "read" refuses what the database would
 */
export function newAppendices(ctx, sections, choice) {
	const chosen = () => sections.find((s) => s.id === choice?.value)?.checklist ?? null;
	const about = h('p', {});
	const file = h('input', {type: 'file', accept: ACCEPT});
	const needed = h('div', {class: 'stack'}, about, field('Completed reporting checklist', file, hint(ctx)));
	const rows = h('div', {class: 'stack'});
	let count = 0;
	const add = ({focus = false} = {}) => {
		count += 1;
		const title = h('input', {name: 'appendixTitle', maxlength: 300, required: true, dir: 'auto'});
		const own = h('input', {type: 'file', accept: ACCEPT, required: true});
		const row = h('fieldset', {class: 'pair appendix'}, h('legend', {}, 'An appendix'),
			field(`Title of appendix ${count}`, title), field(`File of appendix ${count}`, own),
			h('button', {type: 'button', class: 'quiet', onclick: () => {
				row.remove();
				more.focus();
			}}, `Remove appendix ${count}`));
		row.read = async () => ({title: title.value.trim(), ...await readAppendix(own.files[0])});
		rows.append(row);
		extra.open = true;
		if (focus) title.focus();
	};
	const more = h('button', {type: 'button', class: 'quiet', onclick: () => add({focus: true})}, 'Add an appendix');
	const extra = fold('Appendices (optional)', {}, h('p', {class: 'muted'}, hint(ctx)), rows, more);
	const refresh = () => {
		const key = chosen();
		needed.hidden = !key;
		file.required = Boolean(key);
		about.replaceChildren(...(key ? asked(key) : []));
	};
	choice?.addEventListener('change', refresh);
	return {
		// A reporting checklist the section asks for stays in sight
		view: h('div', {class: 'stack'}, needed, extra),
		refresh,
		add,
		read: async () => {
			const key = chosen();
			const found = [];
			if (key) {
				if (!file.files[0]) throw new Error(`attach the completed ${checklistOf(key)[1]} reporting checklist`);
				found.push({title: checklistTitle(key), checklist: key, ...await readAppendix(file.files[0])});
			}
			for (const row of rows.children) found.push(await row.read());
			if (found.length > MOST_APPENDICES) throw new Error(`a version may have at most ${MOST_APPENDICES} appendices`);
			return found;
		},
	};
}

function downloadButton(ctx, item) {
	return h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
		const bytes = await ctx.store.download(item.storage_path);
		const url = URL.createObjectURL(new Blob([bytes], {type: APPENDIX_TYPES[item.extension]}));
		// A neutral name: the person's own file name could identify them
		const link = h('a', {href: url, download: item.file});
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}, {stay: true})}, `Download ${appendixName(item).toLowerCase()}`);
}

/** The appendices of one version, in order, numbered as they would be published */
export const ofVersion = (records, round) => numbered(records.filter((a) => a.round === round)
	.sort((a, b) => a.added_at - b.added_at || a.id.localeCompare(b.id)));

const described = (item) => [h('span', {class: 'title', dir: 'auto'}, `${appendixName(item)}: ${item.title}`),
	` (${[item.extension.toUpperCase(), sizeOf(item.bytes)].filter(Boolean).join(', ')}) `,
	item.checklist && h('span', {class: 'muted'}, `${checklistOf(item.checklist)?.[1]} reporting checklist. `),
	!item.stored && h('strong', {class: 'late'}, 'The file has not arrived: remove it and add it again. ')];

/**
 * The downloads of every version the person may see.
 * @param {object[]} records  from the "appendices" table
 * @param {(item: object) => *} [more]  what else is offered beside one
 */
export function appendixList(ctx, records, more = () => null) {
	if (!records.length) return null;
	const rounds = [...new Set(records.map((a) => a.round))].sort((a, b) => b - a);
	return rounds.map((round) => [
		rounds.length > 1 && h('h3', {}, `Appendices of version ${round}`),
		h('ul', {class: 'rows'}, ofVersion(records, round).map((item) => h('li', {}, described(item),
			item.stored && downloadButton(ctx, item), more(item))))]);
}

/** What a proof says will be published beside the article */
export function appendixNames(article) {
	const list = numbered(article.appendices);
	return list.length > 0 && [h('h2', {}, 'Appendices published with the article'),
		h('ul', {class: 'rows'}, list.map((item) => h('li', {}, h('span', {dir: 'auto'}, `${appendixName(item)}: ${item.title}`),
			` (${[item.extension.toUpperCase(), sizeOf(item.bytes)].filter(Boolean).join(', ')})`)))];
}

/** The downloads of a published article's appendices */
export function publishedAppendices(ctx, article) {
	const list = numbered(article.appendices).map((a) => ({...a, storage_path: a.place, stored: true}));
	return list.length > 0 && [h('h2', {}, 'Appendices'),
		h('ul', {class: 'rows'}, list.map((item) => h('li', {}, described(item), downloadButton(ctx, item))))];
}

/**
 * What an editor sees: every version's files, with the say over whether
 * reviewers see them, and, once the paper is accepted, the files to be published.
 */
export function editorAppendices(ctx, paper, records) {
	const hidden = ctx.journal.review_model === 'double_anonymous';
	const open = ['submitted', 'under_review'].includes(paper.status);
	// Hiding is offered wherever reviewers can still open a file; showing only while
	// the version is with them
	const release = (item) => hidden && item.stored && (item.released || (open && item.round === paper.round)) && [
		h('p', {class: 'muted'}, item.released ? 'Reviewers can open it.' : 'Reviewers cannot see it.'),
		h('button', {type: 'button', class: 'quiet',
			'aria-label': `${item.released ? 'Hide from' : 'Show to'} reviewers: ${item.title}`,
			onclick: () => (item.released ? ctx.attempt(() => ctx.store.rpc('release_appendix',
				{p_appendix: item.id, p_released: false}), {done: 'Hidden from reviewers.'})
				: ctx.confirm(`Let reviewers open “${item.title}”? Look through it first: nobody has checked it for the authors’ names, in its text or its properties.`,
					'Show to reviewers', () => ctx.attempt(() => ctx.store.rpc('release_appendix',
						{p_appendix: item.id, p_released: true}), {done: 'Reviewers can now open it.'})))},
		item.released ? 'Hide from reviewers' : 'Show to reviewers')];
	if (paper.shown === 'accepted') {
		return [appendixList(ctx, records.filter((a) => a.round < paper.round), release),
			appendixPanel(ctx, paper, paper.round, records, null, release)];
	}
	return records.length > 0 && [h('h3', {}, 'Appendices'), appendixList(ctx, records, release)];
}

/**
 * Where the files of the version in hand are added and removed. Each is saved at
 * once, apart from the form it stands beside.
 * @param {object} paper  the submission
 * @param {number} round  the version being prepared
 * @param {object[]} records  from the "appendices" table
 * @param {string|null} required  the checklist the paper's section asks for
 * @param {(item: object) => *} [more]  what else is offered beside one
 */
export function appendixPanel(ctx, paper, round, records, required, more = () => null) {
	const mine = ofVersion(records, round);
	const title = h('input', {maxlength: 300, dir: 'auto'});
	const kind = h('select', {onchange: () => {
		// Filled in only where nothing of the author's own would be lost
		if (kind.value && !title.value.trim()) title.value = checklistTitle(kind.value);
	}}, h('option', {value: ''}, 'An appendix'),
		CHECKLISTS.map(([key, name]) => h('option', {value: key}, `The completed ${name} checklist`)));
	const file = h('input', {type: 'file', accept: ACCEPT, 'data-unsaved': 'Add this file'});
	const lacking = required && !mine.some((a) => a.checklist === required && a.stored);
	if (lacking) {
		kind.value = required;
		title.value = checklistTitle(required);
	}
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(async () => {
			if (!title.value.trim()) throw new Error('give the appendix a title');
			await addAppendix(ctx.store, paper.id, {title: title.value.trim(), checklist: kind.value || null,
				...await readAppendix(file.files[0])});
		}, {done: 'File added.'});
	}},
		field('What the file is', kind), field('Title of the file', title), field('File to attach', file, hint(ctx)),
		h('button', {type: 'submit', class: 'quiet'}, 'Add this file'));
	return [
		h('h2', {}, 'Appendices (optional)'),
		lacking && h('p', {}, asked(required)),
		round > 1 && h('p', {class: 'muted'}, 'Files of earlier versions are not carried over: add again those this version needs.'),
		mine.length > 0 && h('ul', {class: 'rows'}, mine.map((item) => h('li', {}, described(item),
			item.stored && downloadButton(ctx, item),
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Remove ${appendixName(item)}: ${item.title}`,
				onclick: () => ctx.confirm(`Remove “${item.title}”?`, 'Remove file', () => ctx.attempt(
					() => ctx.store.rpc('remove_appendix', {p_appendix: item.id}), {done: 'File removed.'}))}, 'Remove'),
			more(item)))),
		mine.length < MOST_APPENDICES && form,
	];
}
