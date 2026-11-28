// An accepted paper's full text: read from the author's Word file, checked and
// saved by its editor, then laid out so that the browser can save it as the PDF.
import {h, field, day, statusMark} from '../ui.js';
import {desk} from './editor.js';
import {readDocx} from '../fulltext/docx.js';
import {validateFullText, blocksOf} from '../fulltext/model.js';
import {articleBody, ARTICLE_CSS, wordCount} from '../fulltext/html.js';
import {printParts, printPage, dataAddress} from '../fulltext/print.js';

const MOST_WORD_BYTES = 30 * 1024 * 1024;

let styled = false;
/** The article's own style rules, added without a style element, which the page forbids */
function style() {
	if (styled) return;
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(ARTICLE_CSS);
	document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
	styled = true;
}

/** The full text as readers will see it, in a box of its own */
function preview(fullText, files) {
	style();
	const box = h('div', {class: 'fulltext-preview', tabindex: 0, role: 'region', 'aria-label': 'Preview of the full text'});
	// Safe to place as it is: articleBody escapes every word and makes only known links
	box.innerHTML = articleBody(fullText, {fileAddress: (name) => dataAddress(name, files.get(name))});
	box.addEventListener('click', (event) => {
		const link = event.target.closest('a');
		if (!link) return;
		// The address bar chooses the screen, so links must not change it
		event.preventDefault();
		const to = link.getAttribute('href');
		if (to.startsWith('#')) box.querySelector(`[id="${CSS.escape(to.slice(1))}"]`)?.scrollIntoView({block: 'nearest'});
		else window.open(to, '_blank', 'noopener,noreferrer');
	});
	return box;
}

function counted(fullText) {
	const blocks = blocksOf(fullText);
	const many = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
	return [many(fullText.sections.length, 'section'), many(blocks.filter((b) => b.type === 'table').length, 'table'),
		many(blocks.filter((b) => b.type === 'figure').length, 'figure'), many(fullText.references.length, 'reference'),
		`about ${many(wordCount(fullText), 'word')}`].join(', ');
}

/** Opens the print layout in a new window, ready for the print dialog */
function openPrintView(parts) {
	const view = window.open('', '_blank');
	if (!view) throw new Error('the browser did not open a new window; allow pop-ups here, or download the print view instead');
	const page = view.document;
	page.open();
	page.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title></title></head><body></body></html>');
	page.close();
	page.title = parts.title;
	// The window keeps this site's rule against style elements; a style sheet made in code is allowed
	const sheet = new view.CSSStyleSheet();
	sheet.replaceSync(parts.css);
	page.adoptedStyleSheets = [sheet];
	page.body.innerHTML = parts.body;
	const button = page.createElement('button');
	button.type = 'button';
	button.textContent = 'Print or save as PDF';
	button.addEventListener('click', () => view.print());
	page.querySelector('.pj-screen')?.append(button);
	// A site reached by a link in the article must not be able to steer the editor's screen
	view.opener = null;
}

/** Saves the text, then sends each picture to the place the journal gave it */
async function save(ctx, paper, {fullText, files}) {
	const places = await ctx.store.rpc('save_full_text', {p_submission: paper.id,
		p_expected_version: paper.version, p_full_text: JSON.stringify(fullText)});
	try {
		for (const [name, place] of Object.entries(places ?? {})) {
			if (!files.has(name)) throw new Error(`the picture ${name} is missing`);
			await ctx.store.upload(place, files.get(name));
		}
	} catch (error) {
		error.lead = 'The text was saved, but not every picture arrived. Choose “Show the latest”, then save again.';
		throw error;
	}
}

export async function fullTextPage(ctx, id) {
	const paper = (await desk(ctx)).find((p) => p.id === id);
	if (!paper) {
		return [h('h1', {}, 'Manuscript not available'),
			h('p', {}, 'It may not exist, or a conflict of interest hides it from you.'),
			h('a', {href: ctx.memory.desk}, 'Back to the editorial desk')];
	}
	const where = {submission_id: id};
	const [[saved], figures, authors, [statement], sections, decisions, [published], notices] = await Promise.all([
		ctx.store.select('full_texts', where), ctx.store.select('full_text_figures', where),
		ctx.store.select('submission_authors', where), ctx.store.select('statements', where),
		ctx.store.select('sections', {journal_id: ctx.journal.id}), ctx.store.select('decisions', where),
		ctx.store.select('articles', where), ctx.store.select('article_notices', where)]);

	const open = paper.shown === 'accepted';
	const key = `${ctx.person.id}.${id}`;
	const pending = open && ctx.memory.fulltext?.key === key ? ctx.memory.fulltext : null;
	// After publication the public record is what counts
	const stale = !published && saved && saved.round !== paper.round;
	const stored = published ? published.full_text : saved?.body;
	const places = published ? Object.entries(published.figure_places ?? {})
		: figures.filter((f) => f.stored).map((f) => [f.name, f.storage_path]);
	const missing = published ? 0 : figures.filter((f) => !f.stored).length;
	const files = new Map(await Promise.all(places.map(async ([name, place]) => [name, await ctx.store.download(place)])));

	const view = [
		h('p', {}, h('a', {href: `#/editor/${id}`}, 'Back to the manuscript')),
		h('h1', {}, 'Full text'),
		h('p', {class: 'title', dir: 'auto'}, paper.title, ' ', statusMark(paper.shown)),
	];
	if (!open && !published) {
		view.push(h('p', {class: 'empty'}, 'Full text is added once a paper is accepted, and until it is published.'));
		return view;
	}

	if (open) {
		const input = h('input', {type: 'file', accept: '.docx', onchange: () => ctx.attempt(async () => {
			const file = input.files[0];
			// So that choosing the same file again reads it again
			input.value = '';
			if (!file) return;
			if (!/\.docx$/i.test(file.name)) throw new Error('choose a Word file ending .docx');
			if (file.size > MOST_WORD_BYTES) throw new Error('the Word file is larger than 30 MB; make its pictures smaller');
			const made = await readDocx(new Uint8Array(await file.arrayBuffer()));
			ctx.memory.fulltext = {key, name: file.name, ...made};
		}, {done: 'Word file read. Check it below; nothing is saved yet.'})});
		view.push(h('section', {}, h('h2', {}, '1. Choose the author’s Word file'),
			field('Word file (.docx)', input,
				'It is read on this computer. Use Word’s heading, caption and list styles for the best result.')));
	}

	if (pending) {
		const wrong = validateFullText(pending.fullText);
		view.push(h('section', {}, h('h2', {}, '2. Check what was read'),
			h('p', {dir: 'auto'}, `From ${pending.name}: ${wrong.length ? 'see below' : counted(pending.fullText)}. Nothing is saved yet.`),
			wrong.length > 0 && h('div', {class: 'alert', id: 'unsound'}, h('p', {}, 'This cannot be saved yet. Change the Word file and choose it again.'),
				h('ul', {}, wrong.map((w) => h('li', {dir: 'auto'}, w)))),
			h('h3', {}, pending.problems.length ? `To check against the Word file: ${pending.problems.length}`
				: 'Nothing was reported'),
			pending.problems.length > 0
				? h('ul', {class: 'problems', id: 'problems'}, pending.problems.map((p) => h('li', {dir: 'auto'}, p)))
				: h('p', {}, 'Still compare the preview with the Word file before saving.'),
			h('p', {class: 'actions'},
				h('button', {type: 'button', disabled: wrong.length > 0, onclick: () => ctx.attempt(async () => {
					await save(ctx, paper, pending);
					ctx.memory.fulltext = null;
				}, {done: 'Full text saved.'})}, 'Save this full text'),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
					ctx.memory.fulltext = null;
				}, {done: 'Discarded. Nothing was changed.'})}, 'Discard')),
			wrong.length === 0 && preview(pending.fullText, pending.files)));
	} else if (stored) {
		view.push(h('section', {}, h('h2', {}, published ? 'The published full text' : '2. The saved full text'),
			h('p', {}, `${published ? `Published ${day(published.published_at)}` : `Saved ${day(saved.saved_at)}`}: ${counted(stored)}.`),
			stale && h('p', {class: 'alert'},
				'This was made for an earlier version of the manuscript and will not be published. Choose the Word file of the accepted version.'),
			missing > 0 && !stale && h('p', {class: 'alert'},
				`${missing} ${missing === 1 ? 'picture has' : 'pictures have'} not arrived, so the paper cannot be published. Choose the Word file again and save it, or remove the full text.`),
			open && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
				`Remove the saved full text of “${paper.title}”? Publishing will then give readers the file only.`,
				'Remove full text', () => ctx.attempt(() => ctx.store.rpc('save_full_text',
					{p_submission: id, p_expected_version: paper.version, p_full_text: null}), {done: 'Full text removed.'}))},
			'Remove the full text')),
			preview(stored, files)));
	} else if (published) {
		view.push(h('p', {class: 'empty'}, 'This article was published without full text.'));
	}

	if (!stored || stale || missing) return view;

	// What the PDF says that is only settled at publication; shared with the publishing form
	const details = h('form', {onsubmit: (event) => event.preventDefault()},
		h('div', {class: 'pair'},
			field('Volume (optional)', h('input', {name: 'volume', maxlength: 20})),
			field('Issue (optional)', h('input', {name: 'issue', maxlength: 20})),
			field('First page (optional)', h('input', {name: 'first_page', maxlength: 20})),
			field('Last page (optional)', h('input', {name: 'last_page', maxlength: 20}))),
		field('DOI (optional)', h('input', {name: 'doi', placeholder: '10.1234/abcd'})),
		field('Licence', h('input', {name: 'licence', value: 'CC BY 4.0', maxlength: 60})),
		field('Publication date to print (optional)', h('input', {type: 'date', name: 'published_on'}),
			'Left out of the PDF if empty.'));
	if (open) ctx.keepDraft(details, `publish.${id}`);

	const options = () => {
		if (published) return {journal: ctx.journal, article: published, fullText: stored, files, notices};
		const typed = Object.fromEntries([...new FormData(details)].map(([name, value]) => [name, value.trim()]));
		if (typed.doi && !/^10\.\d{4,9}\/\S+$/.test(typed.doi)) throw new Error('a DOI starts with 10. and has no spaces');
		const people = [...authors].sort((a, b) => a.position - b.position);
		const accepted = decisions.filter((d) => d.decision === 'accept' && !d.withdrawn_at)
			.sort((a, b) => b.decided_at - a.decided_at)[0];
		return {journal: ctx.journal, fullText: stored, files, article: {
			...typed, published_at: typed.published_on || null,
			title: paper.title, abstract: paper.abstract, keywords: paper.keywords,
			section: sections.find((s) => s.id === paper.section_id)?.name,
			authors: people.map((a) => a.full_name),
			author_details: people.map((a) => ({name: a.full_name, affiliation: a.affiliation, orcid: a.orcid})),
			received_on: paper.submitted_at, accepted_on: accepted?.decided_at,
			competing_interests: statement?.competing_interests, funding: statement?.funding}};
	};
	const download = () => {
		const url = URL.createObjectURL(new Blob([printPage(options())], {type: 'text/html'}));
		const link = h('a', {href: url, download: 'article-print-view.html'});
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	};

	view.push(h('section', {id: 'pdf'}, h('h2', {}, published ? 'Print layout' : '3. Make the PDF'),
		open && h('p', {}, 'Check these details: they are printed in the PDF, and fill the same boxes on the publishing form.'),
		open && details,
		h('p', {class: 'actions'},
			h('button', {type: 'button', onclick: () => ctx.attempt(async () => openPrintView(printParts(options())),
				{stay: true, done: 'Print view opened in a new window.'})}, 'Open the print view'),
			h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => download(),
				{stay: true, done: 'Print view downloaded. Open it in Chrome or Edge to print it.'})}, 'Download the print view')),
		open && h('ol', {},
			h('li', {}, 'In the print view, press Ctrl+P (Command+P on a Mac) in Chrome or Edge.'),
			h('li', {}, 'Choose “Save as PDF”, A4 paper and default margins, and turn off “Headers and footers”.'),
			h('li', {}, 'Read through every page of the PDF.'),
			h('li', {}, h('a', {href: `#/editor/${id}`}, 'On the manuscript page'),
				', under “Publish”, upload the PDF with “Upload published file”.'))));
	return view;
}
