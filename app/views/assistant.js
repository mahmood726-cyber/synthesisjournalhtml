// The automated checks on screen. Everything runs in this browser: the
// manuscript is not sent anywhere. An editor decides what to keep and what, if
// anything, to send; authors can check their own manuscript before sending it,
// and nothing about that is stored.
import {h, field, day} from '../ui.js';
import {save} from './manage.js';
import {readDocx} from '../fulltext/docx.js';
import {RESULTS} from '../screen/common.js';
import {screen, route, counts, authorDraft, packet, GROUPS, RULES_VERSION} from '../screen/report.js';
import {DESIGNS} from '../screen/designs.js';
import {retractionIndex} from '../screen/retraction.js';
import {modelState, secondReading, LANGUAGES, TASK} from '../screen/ai.js';
import {statementsSummary} from '../statements.js';

const NAMES = {en: 'English', es: 'Spanish', ja: 'Japanese', de: 'German', fr: 'French', other: 'Another language'};

// --- The Retraction Watch file, kept on this computer only -------------------

const STORE = 'plainjournal-screening';
let parsed = null;

function kept(mode, work) {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(STORE, 1);
		open.onupgradeneeded = () => open.result.createObjectStore('files');
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const move = db.transaction('files', mode);
			const request = work(move.objectStore('files'));
			move.oncomplete = () => {
				db.close();
				resolve(request.result);
			};
			move.onerror = move.onabort = () => {
				db.close();
				reject(move.error);
			};
		};
	});
}

/** The database as chosen earlier, or null. A browser that keeps nothing is not an error. */
async function retractions() {
	if (parsed) return parsed;
	try {
		const file = await kept('readonly', (files) => files.get('retraction'));
		if (file) parsed = retractionIndex(await file.text());
	} catch {
		return null;
	}
	return parsed;
}

function retractionChooser(ctx, note) {
	const tell = () => {
		note.textContent = parsed ? `Chosen: ${parsed.count} ${parsed.count === 1 ? 'record' : 'records'}, newest dated ${parsed.latest || 'unknown'}.` : 'None chosen yet.';
	};
	const input = h('input', {type: 'file', accept: '.csv', onchange: () => ctx.attempt(async () => {
		const [file] = input.files;
		if (!file) return;
		// Read first: a wrong file must not replace a good one
		parsed = retractionIndex(await file.text());
		await kept('readwrite', (files) => files.put(file, 'retraction')).catch(() => {});
		tell();
	}, {stay: true})});
	retractions().then(tell);
	return field('Retraction Watch file (.csv)', input);
}

// --- Showing a report --------------------------------------------------------

const WEIGHT = {review: 0, insufficient: 1, pass: 2, na: 3};

const checkView = (check) => h('li', {class: `check ${check.result}`},
	h('p', {class: 'check-title'}, h('strong', {}, RESULTS[check.result]), ' ', h('span', {dir: 'auto'}, check.title)),
	h('p', {class: 'muted', dir: 'auto'}, check.detail),
	check.evidence.length > 0 && h('ul', {class: 'evidence'}, check.evidence.map((e) =>
		h('li', {dir: 'auto'}, h('span', {class: 'where'}, `${e.where}: `), h('q', {}, e.quote)))));

export function reportView({checks, summary}) {
	const found = counts(checks);
	const groups = Object.entries(GROUPS).map(([key, name]) => {
		const mine = checks.filter((c) => c.group === key).sort((a, b) => WEIGHT[a.result] - WEIGHT[b.result]);
		if (!mine.length) return null;
		const open = mine.filter((c) => c.result === 'review' || c.result === 'insufficient');
		const quiet = mine.filter((c) => !open.includes(c));
		return h('div', {class: 'check-group'}, h('h4', {}, name),
			open.length > 0 && h('ul', {class: 'checks'}, open.map(checkView)),
			quiet.length > 0 && h('details', {}, h('summary', {}, `${quiet.length} passed or not applicable`),
				h('ul', {class: 'checks'}, quiet.map(checkView))));
	});
	return h('div', {},
		h('div', {class: `suggestion ${summary.route.toLowerCase()}`},
			h('p', {}, 'Suggested: ', h('strong', {}, summary.route.replaceAll('_', ' ')), '. ', summary.meaning),
			summary.reasons.length > 0 && h('ul', {}, summary.reasons.map((r) => h('li', {dir: 'auto'}, r))),
			h('p', {class: 'muted'}, `${found.pass} passed, ${found.review} need review, ${found.insufficient} lack evidence, ${found.na} do not apply. A pass covers only the check named. These checks have not been measured for accuracy and decide nothing.`)),
		groups.filter(Boolean));
}

// --- The panel ---------------------------------------------------------------

/** The newest Word or plain-text manuscript of this version, read; or why there is none */
async function fileText(ctx, paper, files) {
	const file = files.filter((f) => f.round === paper.round && f.kind === 'manuscript'
		&& ['docx', 'txt'].includes(f.extension)).at(-1);
	if (!file) return {fullText: null, pasted: '', note: 'This version has no Word or text file to read.'};
	try {
		const bytes = await ctx.store.download(file.storage_path);
		return file.extension === 'txt'
			? {fullText: null, pasted: new TextDecoder().decode(bytes), note: 'Read from the text file.'}
			: {fullText: (await readDocx(bytes)).fullText, pasted: '', note: 'Read from the Word file.'};
	} catch (error) {
		return {fullText: null, pasted: '', note: `The file could not be read: ${error.message}`};
	}
}

/** What this journal already holds, to compare wording with */
async function corpus(ctx, paper) {
	const [papers, texts, articles] = await Promise.all([
		ctx.store.select('submissions', {journal_id: ctx.journal.id}),
		ctx.store.select('full_texts'),
		ctx.store.select('articles', {journal_id: ctx.journal.id}),
	]);
	const {plainText} = await import('../fulltext/model.js');
	const body = (fullText) => (fullText ? plainText(fullText) : '');
	const published = new Map(articles.map((a) => [a.submission_id, a]));
	const others = papers.filter((p) => p.id !== paper.id && p.status !== 'draft' && !published.has(p.id)).map((p) => ({
		id: p.id, kind: 'unpublished', label: `Manuscript “${p.title}”`, title: p.title,
		text: `${p.title}\n${p.abstract}\n${body(texts.find((t) => t.submission_id === p.id)?.body)}`}));
	return [...others, ...articles.filter((a) => a.submission_id !== paper.id).map((a) => ({
		id: a.submission_id, kind: 'published', label: `Published “${a.title}”`, title: a.title,
		text: `${a.title}\n${a.abstract}\n${body(a.full_text)}`}))];
}

/**
 * @param {object} options
 * @param {object} options.paper    the submission
 * @param {object[]} options.authors, options.files
 * @param {object|null} options.stated  this version's declarations
 * @param {object[]} [options.reports]  reports kept earlier; its presence means an editor
 */
export function assistantSection(ctx, {paper, authors, files, stated, fullText = null, reports = null}) {
	const editor = reports !== null;
	const result = h('div', {'aria-live': 'polite'});
	const design = h('select', {}, h('option', {value: ''}, 'Work it out from the title and abstract'),
		DESIGNS.map((d) => h('option', {value: d.key}, d.name)));
	const language = h('select', {}, [...LANGUAGES, 'other'].map((code) => h('option', {value: code}, NAMES[code])));
	const pasted = h('textarea', {rows: 5, dir: 'auto'});
	const chosen = h('p', {class: 'muted'});
	let latest = null;
	// What the authors stated about the language, unless someone changes it here
	ctx.store.select('manuscript_languages', {submission_id: paper.id}).then((rows) => {
		const main = rows.find((row) => row.round === paper.round)?.language;
		if (main) language.value = LANGUAGES.includes(main) ? main : 'other';
	}).catch(() => {});

	async function run() {
		const word = pasted.value.trim() ? {fullText: null, pasted: pasted.value, note: 'Read from the pasted text.'}
			: await fileText(ctx, paper, files);
		if (!word.fullText && !word.pasted && fullText?.round === paper.round) {
			word.fullText = fullText.body;
			word.note = 'Read from the saved full text.';
		}
		const summary = stated ? statementsSummary(stated, authors) : null;
		const made = screen({title: paper.title, abstract: paper.abstract, keywords: paper.keywords ?? [],
			fullText: word.fullText, pasted: word.pasted, design: design.value, authors, statements: summary, language: language.value,
			others: editor ? await corpus(ctx, paper) : [], retractions: await retractions()});
		// Authors are told what they can put right; comparisons are the editor's matter
		const checks = editor ? made.checks : made.checks.filter((c) => !c.id.startsWith('similarity')
			&& c.id !== 'retraction.authors' && !(c.id === 'retraction' && !parsed));
		latest = {...made, checks, round: paper.round, note: word.note, model: null};
		show();
	}

	function show() {
		const summary = route(latest.checks, latest.report.text_read && latest.report.language === 'en');
		const draft = editor ? authorDraft(paper.title, latest.checks) : '';
		const letter = draft && h('textarea', {rows: 10, dir: 'auto', value: draft});
		result.replaceChildren(...[
			h('p', {class: 'muted'}, `${latest.note} ${latest.report.words_read} words read.`),
			reportView({checks: latest.checks, summary}),
			second(),
			draft && h('details', {}, h('summary', {}, 'Draft of what the authors could put right'),
				field('Read it, change it, then copy it into your decision or a message', letter),
				h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
					() => navigator.clipboard.writeText(letter.value), {stay: true, done: 'Draft copied. Nothing has been sent.'})}, 'Copy the draft'))),
			editor && h('p', {class: 'actions'},
				h('button', {type: 'button', onclick: () => keep(summary)}, 'Keep this report'),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(download, {stay: true})},
					'Download as a Synthesis packet')),
		].filter(Boolean));
	}

	const keep = (summary) => ctx.attempt(() => ctx.store.rpc('record_checks', {p_submission: paper.id,
		p_round: latest.round, p_route: summary.route,
		p_report: JSON.stringify({rules: RULES_VERSION, design: latest.report.design, read: latest.note,
			words: latest.report.words_read, checks: latest.checks, model: latest.model})}),
	{stay: true, done: 'Report kept with the decision record.'});

	async function download() {
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TASK));
		const sha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
		save(JSON.stringify(packet({identifier: paper.manuscript_number ?? paper.id, version: `v${latest.round}`,
			report: latest.report, checks: latest.checks, promptSha256: sha, model: latest.model}), null, 2),
		'application/json', 'synthesis-packet.json');
		save(TASK, 'text/plain', 'synthesis-prompt.txt');
	}

	function second() {
		const status = h('p', {class: 'muted', role: 'status'}, 'Looking for a model in this browser…');
		const button = h('button', {type: 'button', class: 'quiet', disabled: true}, 'Read with the browser’s model');
		const stop = new AbortController();
		const halt = h('button', {type: 'button', class: 'quiet', hidden: true, onclick: () => stop.abort()}, 'Stop');
		modelState(language.value).then((state) => {
			// After a reading, say how much of the manuscript it covered
			status.textContent = latest.model?.coverage ?? {
				none: 'This browser has no model of its own, so there is no second reading. The checks above do not need one.',
				unavailable: 'This computer, browser or language cannot use the browser’s model.',
				downloadable: 'The browser can fetch its own model first. That is a large download, and the browser asks for about 22 GB of free disk space. The manuscript stays on this computer.',
				downloading: 'The browser is fetching its model.',
				available: 'Ready. The manuscript stays on this computer. A small model is often wrong, and without a suitable graphics card it can take most of a minute for each part.',
			}[state] ?? state;
			button.disabled = ['none', 'unavailable'].includes(state);
		});
		button.onclick = async () => {
			button.disabled = true;
			halt.hidden = false;
			try {
				const reading = await secondReading(latest.doc, {language: language.value, signal: stop.signal,
					onDownload: (share) => {
						status.textContent = `Fetching the model: ${Math.round(share * 100)}%`;
					},
					onStep: (done, of, title) => {
						status.textContent = `Reading ${done + 1} of ${of}: ${title}`;
					}});
				latest.checks = [...latest.checks.filter((c) => c.group !== 'ai'), ...reading.checks];
				latest.model = reading.record;
				show();
			} catch (error) {
				status.textContent = `The model could not be used: ${error.message}`;
				button.disabled = false;
				halt.hidden = true;
			}
		};
		return h('div', {class: 'second'}, h('h4', {}, 'Second reading in the browser'), status, h('p', {}, button, ' ', halt));
	}

	const newest = editor ? [...reports].sort((a, b) => b.recorded_at - a.recorded_at) : [];
	return h('section', {id: 'checks', class: 'assistant'},
		h('details', {},
			h('summary', {}, editor ? `Automated checks${newest.length ? `, last kept ${day(newest[0].recorded_at)}: ${newest[0].route.replaceAll('_', ' ')}` : ''}`
				: 'Check this manuscript before you send it'),
			h('p', {class: 'muted'}, editor
				? 'Rules run here in your browser. They suggest where to look; you decide, and nothing is sent to the authors by this program.'
				: 'Rules run here in your browser, only for you. Nothing is stored or sent, and the editors do not see the result.'),
			h('div', {class: 'controls'}, field('Kind of study', design), field('Language of the manuscript', language)),
			h('details', {}, h('summary', {}, 'Paste the text instead (for a PDF)'),
				field('The manuscript’s text, headings on their own lines', pasted)),
			editor && retractionChooser(ctx, chosen),
			editor && chosen,
			h('p', {}, h('button', {type: 'button', onclick: () => ctx.attempt(run, {stay: true})}, 'Run the checks')),
			result,
			newest.length > 0 && h('details', {}, h('summary', {}, `Reports kept (${newest.length})`),
				newest.map((row) => h('details', {}, h('summary', {}, `Version ${row.round}, ${day(row.recorded_at)}: ${row.route.replaceAll('_', ' ')}`),
					reportView({checks: row.report.checks, summary: {route: row.route, meaning: '', reasons: []}}))))));
}
