// Files for indexes: the article XML and package that PubMed Central asks for,
// and the PubMed file, each with what is missing from it. Nothing is sent.
import {h, field, empty, day} from '../ui.js';
import {tabs, save} from './manage.js';
import {issuesOf, issueName, issueSlug} from '../issues.js';
import {jatsArticle, jatsNotice, figuresOf} from '../xml/jats.js';
import {pubmedSet} from '../xml/pubmed.js';
import {pmcCheck, pmcPackage, packageName} from '../xml/check.js';

const AT_ONCE = 25;
const IMAGE = /^(.*)\.(tif|tiff|eps)$/i;
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const KIND = {correction: 'Correction', retraction: 'Retraction'};

/**
 * Who holds copyright in a correction or retraction. An article carries its own
 * record of this; a notice has none, so the journal's one setting speaks for it,
 * with "{authors}" standing for those who sign the notice.
 */
export function noticeHolder(journal, notice) {
	const setting = String(journal.about?.copyright_holder ?? '').trim();
	if (!setting.includes('{authors}')) return setting;
	const signers = (notice.author_details ?? []).map((a) => String(a?.name ?? '').trim()).filter(Boolean);
	return signers.length ? setting.replaceAll('{authors}', signers.join(', ')) : '';
}

/** What is missing, most serious first; `notes` are remarks made while writing the file */
function report(problems, notes = []) {
	const of = (level) => problems.filter((p) => p.level === level).map((p) => p.message);
	const required = of('must');
	const advised = of('should');
	const seen = new Set(problems.map((p) => p.message));
	const also = notes.filter((n) => !seen.has(n));
	const list = (title, items) => items.length > 0
		&& [h('p', {}, title), h('ul', {}, items.map((item) => h('li', {dir: 'auto'}, item)))];
	return [
		h('p', {class: required.length ? 'late' : 'muted'}, required.length
			? `Not ready for PubMed Central: ${plural(required.length, 'required item')} missing or wrong.`
			: 'These checks find nothing required missing.'),
		required.length + advised.length + also.length > 0 && h('details', {},
			h('summary', {}, `What is missing (${required.length} required, ${advised.length} advised${
				also.length ? `, ${plural(also.length, 'note')}` : ''})`),
			list('Required:', required), list('Advised:', advised), list('Also noted:', also)),
	];
}

export async function indexingPage(ctx) {
	const {journal} = ctx;
	const [articles, notices, notes] = await Promise.all([
		ctx.store.select('articles', {journal_id: journal.id}), ctx.store.select('article_notices'),
		ctx.store.select('issues', {journal_id: journal.id})]);
	articles.sort((a, b) => b.published_at - a.published_at);
	notices.sort((a, b) => a.published_at - b.published_at);

	// Facts the journal's records do not hold; remembered in this browser only
	const key = (name) => `pj.indexing.${journal.id}.${name}`;
	const kept = (name) => {
		try {
			return localStorage.getItem(key(name)) ?? '';
		} catch {
			return '';
		}
	};
	const option = (name, label, hint, more = {}) => {
		const box = h('input', {name, maxlength: 200, dir: 'auto', value: kept(name), ...more,
			onchange: () => {
				try {
					localStorage.setItem(key(name), box.value.trim());
				} catch { /* the page works without it */ }
				draw();
			}});
		return {box, view: field(label, box, hint)};
	};
	const noticeLicence = option('noticeLicence', 'Licence of corrections and retractions (optional)',
		'For notices that record no licence of their own: the one the journal publishes them under, for example CC BY 4.0.');
	const language = option('language', 'Language of the articles (optional)',
		'Two small letters, such as en, for articles that record no language of their own. Left empty, such a file is read as English.', {maxlength: 3});
	const described = () => ({...journal, language: language.box.value.trim().toLowerCase()});

	const issues = issuesOf(articles, notes);
	const loose = articles.filter((a) => !a.volume && !a.issue);
	const which = h('select', {onchange: () => {
		limit = AT_ONCE;
		draw();
	}},
		h('option', {value: ''}, 'All published articles'),
		issues.map((issue) => h('option', {value: issueSlug(issue)}, issueName(issue))),
		issues.length > 0 && loose.length > 0 && h('option', {value: '-'}, 'Articles in no issue'));
	const chosen = () => {
		if (!which.value) return articles;
		if (which.value === '-') return loose;
		return issues.find((issue) => issueSlug(issue) === which.value)?.articles ?? [];
	};

	// Image files picked for an article, by figure; kept while the person stays here
	ctx.memory.figures ??= new Map();
	const picked = (article) => ctx.memory.figures.get(article.submission_id) ?? new Map();

	function articleFiles(article) {
		const graphics = new Map([...picked(article)].map(([id, image]) => [id, image.extension]));
		const made = jatsArticle({journal: described(), article, notices, graphics});
		const base = packageName(journal, article);
		const figures = new Map([...picked(article)]
			.map(([id, image]) => [`${base}-${id}.${image.extension}`, image.bytes]));
		return {...made, base, figures};
	}

	const noticeFiles = (article, notice) => ({
		...jatsNotice({journal: {...described(), copyright_holder: noticeHolder(journal, notice)}, article, notice,
			licence: noticeLicence.box.value.trim() || null}),
		base: packageName(journal, article, notice), figures: new Map()});

	/** The two downloads for one file, with what is missing shown above them */
	function offer(name, make, facts, pdfOf, notice, article) {
		const result = h('div', {});
		const first = make();
		result.replaceChildren(...report(pmcCheck(first.xml, {...facts, figures: first.figures}), first.problems)
			.filter(Boolean));
		const xml = () => ctx.attempt(async () => {
			const made = make();
			save(made.xml, 'application/xml', `${made.base}.xml`);
		}, {stay: true, done: 'File created. Nothing has been sent.'});
		const pack = () => ctx.attempt(async () => {
			const made = make();
			const pdf = pdfOf ? await ctx.store.download(pdfOf) : null;
			const done = pmcPackage({journal, article, notice, xml: made.xml, pdf, figures: made.figures});
			save(done.bytes, 'application/zip', done.name);
			result.replaceChildren(h('p', {}, `In the package: ${done.files.join(', ')}.`),
				...report(done.problems, made.problems).filter(Boolean));
		}, {stay: true, done: 'Package created. Nothing has been sent.'});
		return [result, h('div', {class: 'actions'},
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Download XML: ${name}`, onclick: xml},
				'Download XML (JATS)'),
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Download package: ${name}`, onclick: pack},
				'Download PubMed Central package (.zip)'))];
	}

	function figureBox(article, figures) {
		const input = h('input', {type: 'file', multiple: true, accept: '.tif,.tiff,.eps', onchange: () => ctx.attempt(async () => {
			const images = new Map(picked(article));
			for (const file of input.files) {
				const [, stem, extension] = IMAGE.exec(file.name) ?? [];
				const figure = figures.find((f) => f.id === stem?.toLowerCase());
				if (!figure) {
					throw new Error(`name each image after its figure, such as ${figures[0].id}.tif; “${file.name}” matches none`);
				}
				if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name} is larger than 50 MB`);
				images.set(figure.id, {extension: extension.toLowerCase(),
					bytes: new Uint8Array(await file.arrayBuffer())});
			}
			ctx.memory.figures.set(article.submission_id, images);
			draw();
		}, {stay: true, done: 'Images added to this article’s files.'})});
		return [field(`Figure images for ${article.title} (TIFF or EPS)`, input,
			`They stay on this computer and go into the package. Name them ${
				figures.map((f) => `${f.id}.tif (${f.label || 'figure'})`).join(', ')}.`),
		picked(article).size > 0 && h('p', {class: 'muted'},
			`Added: ${[...picked(article)].map(([id, image]) => `${id}.${image.extension}`).join(', ')}.`)];
	}

	/** For an article that records no holder: its own, once */
	function holderForm(article) {
		const box = h('input', {name: 'holder', required: true, maxlength: 300, dir: 'auto'});
		return h('form', {onsubmit: (event) => {
			event.preventDefault();
			const holder = box.value.trim();
			ctx.confirm(`Record “${holder}” as the copyright holder of “${article.title}”? It is shown on the article and in its files, and cannot be changed afterwards.`,
				'Record holder', () => ctx.attempt(() => ctx.store.rpc('record_copyright',
					{p_submission: article.submission_id, p_holder: holder}), {done: 'Copyright holder recorded.'}));
		}},
			field(`Copyright holder of ${article.title}`, box,
				'This article records none. Give only what is true of it; “{authors}” names its authors.'),
			h('button', {type: 'submit', class: 'quiet'}, 'Record holder'));
	}

	function row(article) {
		const own = notices.filter((n) => n.submission_id === article.submission_id);
		const figures = figuresOf(article.full_text);
		const where = [article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`]
			.filter(Boolean).join(', ');
		return h('li', {},
			h('h3', {class: 'title', dir: 'auto'}, article.title),
			h('p', {class: 'muted'}, `${where ? `${where}. ` : ''}Published ${day(article.published_at)}.`),
			!article.copyright_holder && ctx.roles.includes('manager') && holderForm(article),
			figures.length > 0 && figureBox(article, figures),
			offer(article.title, () => articleFiles(article),
				{pdf: article.file_extension === 'pdf' ? true : null},
				article.file_extension === 'pdf' ? article.file_path : null, undefined, article),
			own.map((notice) => {
				const name = `${KIND[notice.kind]} of ${day(notice.published_at)}`;
				return h('div', {class: 'note'}, h('p', {}, `${name}: a file of its own.`),
					offer(`${name}, ${article.title}`, () => noticeFiles(article, notice), {}, null, notice, article));
			}));
	}

	let limit = AT_ONCE;
	const list = h('ul', {class: 'rows indexing'});
	const more = h('button', {type: 'button', class: 'quiet', onclick: () => {
		limit += AT_ONCE;
		draw();
	}}, 'Show more articles');
	const count = h('p', {role: 'status'});
	const left = h('div', {});
	function draw() {
		const all = chosen();
		list.replaceChildren(...all.slice(0, limit).map(row));
		count.textContent = `${plural(all.length, 'article')}${all.length > limit ? `, ${limit} shown` : ''}.`;
		more.hidden = all.length <= limit;
		// An earlier PubMed result may no longer be true
		left.replaceChildren();
	}

	const pubmed = () => ctx.attempt(async () => {
		const made = pubmedSet({journal: described(), articles: chosen(), notices});
		if (made.xml) save(made.xml, 'application/xml', 'pubmed.xml');
		left.replaceChildren(h('p', {}, made.xml ? `${plural(made.count, 'article')} in the PubMed file.`
			: 'No file was made: no article can be sent.'),
		...made.left.length ? [h('p', {}, 'Left out:'), h('ul', {class: 'indexing'},
			made.left.map((l) => h('li', {dir: 'auto'}, `${l.title}: ${l.reason}.`)))] : []);
	}, {stay: true, done: 'PubMed file checked. Nothing has been sent.'});

	const unrecorded = articles.filter((a) => !a.copyright_holder).length;
	const top = [h('h1', {}, 'Indexing files'), tabs('#/editor/indexing')];
	if (!articles.length) return [...top, empty('Files for indexes appear here once an article is published.')];
	draw();
	return [
		...top,
		h('p', {}, 'Download the files that PubMed Central and PubMed take, and see what each still lacks. Nothing is sent from here.'),
		h('p', {class: 'muted'}, 'These checks cover what PubMed Central states it needs. They are not a validation against the official formats, and an index decides for itself what it accepts. What is not recorded is left out of the files.'),
		h('div', {class: 'group'}, h('h2', {}, 'Facts to add to the files'),
			noticeLicence.view, language.view),
		h('p', {class: 'muted'}, 'Copyright holder: each article’s file uses what its record holds, copied at publication from ',
			h('a', {href: '#/editor/journal'}, 'the journal’s setting'),
			'. A notice uses that setting. ',
			unrecorded > 0 && `${plural(unrecorded, 'published article')} ${unrecorded === 1 ? 'records' : 'record'} no holder; a manager can record one below, article by article.`),
		h('div', {class: 'controls'}, field('Articles to show', which)),
		h('h2', {}, 'PubMed'),
		h('p', {class: 'muted'}, 'One file for the articles chosen above. Only journals the US National Library of Medicine has accepted may send it.'),
		h('p', {}, h('button', {type: 'button', onclick: pubmed}, 'Download PubMed file')),
		left,
		h('h2', {}, 'PubMed Central'),
		count,
		list,
		h('p', {}, more),
	];
}
