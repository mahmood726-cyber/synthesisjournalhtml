// Files for indexes: the article XML and package that PubMed Central asks for,
// and the PubMed file, each with what is missing from it. Nothing is sent.
import {h, field, empty, day} from '../ui.js';
import {tabs, save} from './manage.js';
import {issuesOf, issueName, issueSlug} from '../issues.js';
import {jatsArticle, jatsNotice, figuresOf, supplementsOf} from '../xml/jats.js';
import {pubmedSet} from '../xml/pubmed.js';
import {pmcCheck, pmcPackage, packageName} from '../xml/check.js';
import {toTiff, typeOf} from '../xml/raster.js';
import {noticeHolder} from '../xml/common.js';
import {zip} from '../site.js';
import {pdfText} from '../pdf-text.js';
import {delivery, deliveryText, toDeliver, overdueText} from '../xml/delivery.js';

export {noticeHolder};

const AT_ONCE = 25;
const IMAGE = /^(.*)\.(tif|tiff|eps)$/i;
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const KIND = {correction: 'Correction', retraction: 'Retraction', expression_of_concern: 'Expression of concern'};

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

	// PDF/A: PubMed Central prefers it. Offered only on the server edition, which has the converters.
	const converter = ctx.accounts?.pdfa;
	const asPdfA = h('input', {type: 'checkbox', id: 'pdfa-copy', checked: Boolean(converter)});
	/**
	 * The PDF for a package: a PDF/A copy when asked for and possible, otherwise the PDF as it is. A copy
	 * that fails is never half used; the original goes in and the person is told why.
	 */
	async function pdfFor(place) {
		if (!place) return {bytes: null, notes: []};
		const original = await ctx.store.download(place);
		if (!converter || !asPdfA.checked) return {bytes: original, notes: []};
		const made = await converter.convert(place).catch((error) => ({ok: false, message: error.message}));
		if (made.ok) {
			return {bytes: made.bytes, notes: [made.validated ? 'The PDF was made into PDF/A-2b and passed the veraPDF check.'
				: 'The PDF was made into PDF/A-2b. The full validator is not installed, so it was not fully checked.']};
		}
		return {bytes: original, notes: [`The PDF could not be made into PDF/A, so the original is in the package: ${made.message}`]};
	}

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

	/**
	 * The TIFF files the program makes from the pictures stored with an article, for
	 * the figures that have no file picked. They hold the detail those pictures have.
	 */
	async function converted(article) {
		const out = new Map();
		const notes = [];
		for (const figure of figuresOf(article.full_text)) {
			const place = figure.file && article.figure_places?.[figure.file];
			if (!place || picked(article).has(figure.id) || !typeOf(figure.file)) continue;
			const made = await toTiff(await ctx.store.download(place), figure.file);
			out.set(figure.id, {extension: 'tif', bytes: made.tiff});
			notes.push(`${figure.label || figure.id} was made into a TIFF from a ${made.width} by ${made.height} pixel picture, which states ${made.dpi} dots per inch at 6.5 inches wide.`);
		}
		return {images: out, notes};
	}

	function articleFiles(article, more = new Map()) {
		const images = new Map([...more, ...picked(article)]);
		// A figure with a picture stored is named as the TIFF the package will hold
		const graphics = new Map([...figuresOf(article.full_text).filter((f) => f.file && article.figure_places?.[f.file] && typeOf(f.file))
			.map((f) => [f.id, 'tif']), ...[...images].map(([id, image]) => [id, image.extension])]);
		const made = jatsArticle({journal: described(), article, notices, graphics});
		const base = packageName(journal, article);
		const figures = new Map([...images]
			.map(([id, image]) => [`${base}-${id}.${image.extension}`, image.bytes]));
		return {...made, base, figures};
	}

	const noticeFiles = (article, notice) => ({
		...jatsNotice({journal: {...described(), copyright_holder: noticeHolder(journal, notice)}, article, notice,
			licence: noticeLicence.box.value.trim() || null}),
		base: packageName(journal, article, notice), figures: new Map()});

	/** The two downloads for one file, with what is missing shown above them */
	function offer(name, make, facts, pdfOf, notice, article, convert) {
		const result = h('div', {});
		const first = make();
		// Appendices are fetched only when the package is made, so are taken as present
		const attached = notice ? [] : supplementsOf(journal, article);
		const supplements = new Map(attached.map((a) => [a.name, new Uint8Array(1)]));
		result.replaceChildren(...report(pmcCheck(first.xml, {...facts, figures: first.figures, supplements}),
			first.problems).filter(Boolean));
		const xml = () => ctx.attempt(async () => {
			const made = make();
			save(made.xml, 'application/xml', `${made.base}.xml`);
		}, {stay: true, done: 'File created. Nothing has been sent.'});
		const pack = () => ctx.attempt(async () => {
			const extra = convert ? await convert() : {images: new Map(), notes: []};
			const made = make(extra.images);
			const {bytes: pdf, notes: pdfNotes} = await pdfFor(pdfOf);
			extra.notes.push(...pdfNotes);
			const fetched = new Map(await Promise.all(attached.map(async (a) =>
				[a.name, await ctx.store.download(a.place)])));
			const done = pmcPackage({journal, article, notice, xml: made.xml, pdf, figures: made.figures,
				supplements: fetched});
			save(done.bytes, 'application/zip', done.name);
			result.replaceChildren(h('p', {}, `In the package: ${done.files.join(', ')}.`),
				...extra.notes.map((say) => h('p', {class: 'muted'}, say)),
				...report(done.problems, made.problems).filter(Boolean));
		}, {stay: true, done: 'Package created. Nothing has been sent.'});
		return [result, h('div', {class: 'actions'},
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Download XML: ${name}`, onclick: xml},
				'Download XML (JATS)'),
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Download package: ${name}`, onclick: pack},
				'Download PubMed Central package (.zip)'))];
	}

	/** Every article chosen above and every notice on one, each as its own package, in one zip for a person to upload one by one */
	function bulk() {
		const result = h('div', {});
		const run = () => ctx.attempt(async () => {
			const all = chosen();
			const files = new Map();
			const unready = [];
			const failedPdfa = [];
			const noText = [];
			let n = 0;
			let noticed = 0;
			const items = toDeliver(all, notices);
			for (const {article, notice} of items) {
				result.replaceChildren(h('p', {role: 'status'}, `Making package ${++n} of ${items.length}…`));
				if (notice) {
					// A notice has no PDF, figures or appendices of its own
					const made = noticeFiles(article, notice);
					const done = pmcPackage({journal, article, notice, xml: made.xml, pdf: null});
					files.set(done.name, done.bytes);
					noticed += 1;
					const must = [...done.problems, ...made.problems].filter((p) => p.level === 'must');
					if (must.length) unready.push({title: `${KIND[notice.kind]}: ${article.title}`, count: must.length});
					continue;
				}
				const extra = await converted(article);
				const made = articleFiles(article, extra.images);
				const {bytes: pdf, notes: pdfNotes} = await pdfFor(article.file_extension === 'pdf' ? article.file_path : null);
				failedPdfa.push(...pdfNotes.filter((say) => /could not be made/.test(say)).map((say) => `${article.title}: ${say}`));
				// PubMed Central does not state it, but a PDF of pictures of pages cannot be searched or read aloud
				if (pdf && (await pdfText(pdf)).searchable === false) noText.push(article.title);
				const attached = supplementsOf(journal, article);
				const fetched = new Map(await Promise.all(attached.map(async (a) => [a.name, await ctx.store.download(a.place)])));
				const done = pmcPackage({journal, article, xml: made.xml, pdf, figures: made.figures, supplements: fetched});
				files.set(done.name, done.bytes);
				const must = [...done.problems, ...made.problems].filter((p) => p.level === 'must');
				if (must.length) unready.push({title: article.title, count: must.length});
			}
			if (!files.size) throw new Error('there is no article to make a package of');
			files.set('README.txt', new TextEncoder().encode(`One package for each article, and one for each correction, retraction and expression of concern on them, named as PubMed Central asks. Unzip this file and upload the packages one at a time; each is a zip of its own. ${unready.length ? `${unready.length} of them lack something PubMed Central requires, listed in the program.` : 'None lacks anything required that the checks can find.'}
`));
			save(zip(files), 'application/zip', `${String(journal.slug || "journal").replace(/[^a-z0-9-]/gi, "")}-packages.zip`);
			result.replaceChildren(h('p', {}, `${plural(files.size - 1, 'package')} in the download${
				noticed ? `, ${noticed} of them for corrections, retractions or expressions of concern` : ''}.`),
				failedPdfa.length > 0 && [h('p', {class: 'late'}, `${plural(failedPdfa.length, 'PDF')} could not be made into PDF/A; the original is in its package:`),
					h('ul', {class: 'indexing'}, failedPdfa.map((say) => h('li', {dir: 'auto'}, say)))],
				noText.length > 0 && [h('p', {class: 'late'}, `${plural(noText.length, 'PDF')} hold${noText.length === 1 ? 's' : ''} only pictures of pages, which cannot be searched or read by a screen reader. PubMed Central does not require text, but readers and Google Scholar do:`),
					h('ul', {class: 'indexing'}, noText.map((title) => h('li', {dir: 'auto'}, title)))],
				unready.length > 0 && [h('p', {class: 'late'}, `${plural(unready.length, 'package')} lack${unready.length === 1 ? 's' : ''} something required:`),
					h('ul', {class: 'indexing'}, unready.map((u) => h('li', {dir: 'auto'}, `${u.title}: ${plural(u.count, 'required item')}`)))]);
		}, {stay: true, done: 'Packages created. Nothing has been sent.'});
		return [h('h3', {}, 'All packages at once'),
			h('p', {class: 'muted'}, 'One download holding a package for each article chosen above, such as the 25 an application needs, and for each correction, retraction or expression of concern on them. Each package inside is the same as the one made one by one below.'),
			h('p', {}, h('button', {type: 'button', onclick: run}, 'Download all packages (.zip)')), result];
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

	/** A technical correction of the details of a published article, by an editor, with its reason */
	function correctForm(article) {
		const box = (name, value) => h('input', {name, value: value ?? '', maxlength: 20});
		const reason = h('input', {name: 'reason', required: true, maxlength: 1000, dir: 'auto'});
		const form = h('form', {onsubmit: (event) => {
			event.preventDefault();
			const typed = Object.fromEntries([...new FormData(form)].filter(([name]) => name !== 'reason').map(([name, value]) => [name, value.trim()]));
			const changes = Object.fromEntries(Object.entries(typed).filter(([name, value]) => value !== String(article[name] ?? '')));
			if (!Object.keys(changes).length) return ctx.attempt(async () => { throw new Error('nothing differs from the published article'); });
			ctx.confirm(`Correct “${article.title}”? Readers see the new details, its files change, and the old ones are kept in a log.`,
				'Correct details', () => ctx.attempt(() => ctx.store.rpc('correct_published',
					{p_submission: article.submission_id, p_reason: reason.value, p_changes: JSON.stringify(changes)}), {done: 'Corrected.'}));
		}},
			h('details', {}, h('summary', {}, `Correct the details of ${article.title}`),
				h('div', {class: 'pair'}, field('Volume', box('volume', article.volume)), field('Issue', box('issue', article.issue)),
					field('First page', box('first_page', article.first_page)), field('Last page', box('last_page', article.last_page)),
					field('Article number', box('elocation_id', article.elocation_id))),
				field('Licence', h('input', {name: 'licence', value: article.licence ?? '', maxlength: 200})),
				field('Why is it being corrected?', reason, 'Required. Kept with the old values; a change to the title, authors or abstract is a correction notice.'),
				h('button', {type: 'submit', class: 'quiet'}, 'Correct details')));
		return form;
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

	// When each article's or notice's files went to PubMed Central. The journal's records do not hold it,
	// so it is remembered in this browser only; the deadline itself comes from the publication date.
	const sentOn = (item) => kept(`sent.${item.key}`);
	function deliveryRow(item, name) {
		const text = h('span', {role: 'status'});
		const box = h('input', {type: 'date', value: sentOn(item), 'aria-label': `Day the files of ${name} were delivered`,
			onchange: () => {
				try {
					localStorage.setItem(key(`sent.${item.key}`), box.value);
				} catch { /* the page works without it */ }
				show();
				summary();
			}});
		const show = () => {
			const result = delivery(item.published_at, box.value);
			text.textContent = deliveryText(result);
			text.className = result?.state === 'overdue' || result?.state === 'sent-late' ? 'late' : 'muted';
		};
		show();
		return h('p', {}, h('label', {}, 'Files delivered on ', box), ' ', text);
	}
	const behind = h('p', {role: 'status'});
	function summary() {
		const found = overdueText(toDeliver(articles, notices), sentOn);
		behind.className = found.late ? 'late' : 'muted';
		behind.textContent = found.text;
	}

	function row(article) {
		const own = notices.filter((n) => n.submission_id === article.submission_id);
		const figures = figuresOf(article.full_text);
		const where = [article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`]
			.filter(Boolean).join(', ');
		return h('li', {},
			h('h3', {class: 'title', dir: 'auto'}, article.title),
			h('p', {class: 'muted'}, `${where ? `${where}. ` : ''}Published ${day(article.published_at)}.`),
			deliveryRow(toDeliver([article])[0], article.title),
			!article.copyright_holder && ctx.roles.includes('manager') && holderForm(article),
			figures.length > 0 && figureBox(article, figures),
			offer(article.title, (more) => articleFiles(article, more),
				{pdf: article.file_extension === 'pdf' ? true : null},
				article.file_extension === 'pdf' ? article.file_path : null, undefined, article, () => converted(article)),
			own.map((notice) => {
				const name = `${KIND[notice.kind]} of ${day(notice.published_at)}`;
				return h('div', {class: 'note'}, h('p', {}, `${name}: a file of its own.`),
					deliveryRow(toDeliver([article], [notice])[1], `${name}, ${article.title}`),
					offer(`${name}, ${article.title}`, () => noticeFiles(article, notice), {}, null, notice, article));
			}),
			ctx.roles.some((role) => role === 'editor' || role === 'manager') && correctForm(article));
	}

	const apart = h('div', {id: 'pubmed-apart'});
	/** The PubMed file holds articles only: the notices on those chosen, to be told to PubMed another way */
	function showApart() {
		const listed = toDeliver(chosen(), notices).filter((item) => item.notice);
		apart.replaceChildren(...listed.length ? [h('p', {class: 'late'},
			`${plural(listed.length, 'notice')} ${listed.length === 1 ? 'is' : 'are'} not in the PubMed file and ${
				listed.length === 1 ? 'needs' : 'need'} to be reported to PubMed separately:`),
		h('ul', {class: 'indexing'}, listed.map(({article, notice}) => h('li', {dir: 'auto'},
			`${KIND[notice.kind]} of ${day(notice.published_at)}: ${article.title}${article.doi ? ` (article DOI ${article.doi})` : ''}${
				notice.doi ? `, notice DOI ${notice.doi}` : ''}`)))] : []);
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
		showApart();
	}

	const pubmed = () => ctx.attempt(async () => {
		const made = pubmedSet({journal: described(), articles: chosen(), notices});
		if (made.xml) save(made.xml, 'application/xml', 'pubmed.xml');
		left.replaceChildren(h('p', {}, made.xml ? `${plural(made.count, 'article')} in the PubMed file.`
			: 'No file was made: no article can be sent.'),
		...made.left.length ? [h('p', {}, 'Left out:'), h('ul', {class: 'indexing'},
			made.left.map((l) => h('li', {dir: 'auto'}, `${l.title}: ${l.reason}.`)))] : []);
	}, {stay: true, done: 'PubMed file checked. Nothing has been sent.'});

	/** Every published article against NLM's own checks, where the server can run them */
	function checkAll() {
		const tools = ctx.accounts?.pmc;
		const head = h('h3', {}, 'Check every article before applying');
		if (!tools) {
			return [head, h('p', {class: 'muted'},
				'Only the self-contained server edition runs PubMed Central’s Style Checker over every article.')];
		}
		const result = h('div', {id: 'pmc-result'});
		const run = () => ctx.attempt(async () => {
			result.replaceChildren(h('p', {role: 'status'}, 'Checking every article…'));
			try {
				result.replaceChildren(...checked(await tools.check({language: language.box.value.trim().toLowerCase(),
					noticeLicence: noticeLicence.box.value.trim()})));
			} catch (error) {
				result.replaceChildren();
				throw error;
			}
		}, {stay: true, done: 'Check finished. Nothing has been sent.'});
		return [head,
			h('p', {class: 'muted'}, 'Runs the NLM Style Checker and the JATS 1.3 definition over the XML of every published article, correction and retraction, on this server.'),
			h('p', {}, h('button', {type: 'button', onclick: run}, 'Check all published articles')),
			result];
	}

	const lines = (title, items, total = items.length) => items.length > 0 && [h('p', {}, title),
		h('ul', {}, items.map((item) => h('li', {dir: 'auto'}, item)),
			total > items.length && h('li', {}, `and ${total - items.length} more`))];

	function checked(found) {
		if (!found.ready) return found.why.map((why) => h('p', {class: 'alert'}, why));
		const failing = found.files.filter((f) => !f.clean);
		const warned = found.files.filter((f) => f.clean && f.warningCount);
		const one = (f) => h('li', {},
			h('details', {},
				h('summary', {dir: 'auto'}, `${f.notice ? `${KIND[f.notice]}: ` : ''}${f.title} (${
					f.failed ? 'not checked' : [f.errorCount && plural(f.errorCount, 'Style Checker error'),
						!f.valid && 'not valid JATS', f.missing.length && `${f.missing.length} required missing`,
						f.warningCount && plural(f.warningCount, 'warning')].filter(Boolean).join(', ')})`),
				h('p', {class: 'muted'}, f.name),
				f.failed && h('p', {class: 'alert'}, f.failed),
				lines('Style Checker errors:', f.errors, f.errorCount),
				lines('Against the JATS 1.3 definition:', f.invalid),
				lines('Required by PubMed Central:', f.missing),
				lines('Style Checker warnings:', f.warnings, f.warningCount)));
		return [
			h('p', {class: failing.length ? 'late' : 'note'}, found.files.length
				? `${found.clean} of ${plural(found.files.length, 'file')} passed. Style Checker ${found.version}.`
				: 'Nothing is published yet, so nothing was checked.'),
			found.files.some((f) => f.figures) && h('p', {class: 'muted'}, `${plural(found.files.filter((f) => f.figures).length, 'article')} ${found.files.filter((f) => f.figures).length === 1 ? 'has' : 'have'} figures. The TIFF or EPS files are not looked at here: check them in the package, or in the Article Previewer.`),
			h('p', {}, `${plural(found.research, 'research article')} published. PubMed Central asks for at least 25 peer-reviewed research articles before a journal applies.`),
			failing.length > 0 && [h('h4', {}, 'To put right'), h('ul', {class: 'indexing'}, failing.map(one))],
			warned.length > 0 && [h('h4', {}, 'Passed, with warnings'), h('ul', {class: 'indexing'}, warned.map(one))],
			h('p', {class: 'muted'}, 'A pass covers these checks only. Figures, PDFs and the packages are not looked at here, and PubMed Central also runs its Article Previewer and judges the science: try a sample of packages in the Previewer before applying.'),
		].flat().filter(Boolean);
	}

	const unrecorded = articles.filter((a) => !a.copyright_holder).length;
	const top = [h('h1', {}, 'Indexing files'), tabs('#/editor/indexing')];
	if (!articles.length) return [...top, empty('Files for indexes appear here once an article is published.')];
	draw();
	return [
		...top,
		h('p', {}, 'Download the files that PubMed Central and PubMed take, and see what each still lacks. Nothing is sent from here.'),
		h('p', {class: 'muted'}, 'These checks cover what PubMed Central states it needs. They are not a validation against the official formats, and an index decides for itself what it accepts. What is not recorded is left out of the files.'),
		h('div', {class: 'group'}, h('h2', {}, 'Facts to add to the files'),
			noticeLicence.view, language.view,
			converter && h('div', {class: 'check'}, asPdfA, ' ', h('label', {for: 'pdfa-copy'},
				'Make a PDF/A copy of each PDF for the package (PubMed Central prefers PDF/A). If a PDF cannot be converted, the original goes in and the page says so.'))),
		h('p', {class: 'muted'}, 'Copyright holder: each article’s file uses what its record holds, copied at publication from ',
			h('a', {href: '#/editor/journal'}, 'the journal’s setting'),
			'. A notice uses that setting. ',
			unrecorded > 0 && `${plural(unrecorded, 'published article')} ${unrecorded === 1 ? 'records' : 'record'} no holder; a manager can record one below, article by article.`),
		h('div', {class: 'controls'}, field('Articles to show', which)),
		h('h2', {}, 'PubMed'),
		h('p', {class: 'muted'}, 'One file for the articles chosen above. Only journals the US National Library of Medicine has accepted may send it.'),
		h('p', {}, h('button', {type: 'button', onclick: pubmed}, 'Download PubMed file')),
		left,
		apart,
		h('h2', {}, 'PubMed Central'),
		h('p', {class: 'muted'}, 'PubMed Central asks for each article’s files within four weeks of its publication. Record the day you delivered an article’s files beside it; the day is kept in this browser only.'),
		(summary(), behind),
		checkAll(),
		...bulk(),
		count,
		list,
		h('p', {}, more),
	];
}
