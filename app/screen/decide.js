// What follows from the findings (docs/automation.md): pass, return to the
// authors, hold for an editor, or not enough information. Pure: the same findings
// give the same answer. Nothing is ever rejected.
//
// Two reports come out. The authors' report is made only from a list of what may
// be shown to them, so a check added later is not shown until it is added there.
// The editors' report holds everything and must be given to editors only.
import {KINDS} from './ai.js';
import {ROUTES} from './report.js';
import {RESULTS} from './common.js';

export const OUTCOMES = Object.freeze({
	PASS: ROUTES.PASS,
	RETURN: ROUTES.RETURN,
	HOLD: ROUTES.HOLD,
	NOT_ENOUGH_INFO: 'Not everything that has to be checked could be checked. An editor should look.',
	STILL_READING: 'The manuscript is still being read. Nothing is decided, and this is not a pass.',
});

export const DEFAULT_POLICY = Object.freeze({
	// Whether a model's points may send a manuscript back by themselves
	modelMayReturn: false,
	// Whether they are advice for editors only: they change no outcome, and authors
	// are not asked to answer them. One meant for editors alone still holds. Where
	// this is off, and they may not return, any point holds a manuscript
	modelAdvice: true,
	// Whether a manuscript may pass where no model is set up at all
	passWithoutModel: false,
	// Whether a manuscript may pass where no Retraction Watch file is named
	passWithoutRetractionFile: false,
	// Fewer words than this are too little to have checked a manuscript
	minimumWords: 200,
});

/**
 * The usual policy with the given choices over it. Letting points return
 * manuscripts ends their being advice, unless that is asked for as well.
 */
export function policyWith(given = {}) {
	return {...DEFAULT_POLICY, ...(given.modelMayReturn === true ? {modelAdvice: false} : {}), ...given};
}

/** A short, stable name for a point, so that an author can say which one is disputed */
function key(name, passages) {
	let hash = 0x811c9dc5;
	for (const character of passages.map((p) => `${p.where}\n${p.quote}`).join('\n')) {
		hash = Math.imul(hash ^ character.codePointAt(0), 0x01000193) >>> 0;
	}
	return `${name}:${hash.toString(16).padStart(8, '0')}`;
}

const own = (check) => check.evidence.map(({where, quote}) => ({where, quote}));
const asDetailed = (ask) => (check) => ({ask: `${ask} ${check.detail}`, passages: own(check)});

/** The only findings authors are shown, and in what words */
const FOR_AUTHORS = [
	[/^sections$/, asDetailed('Add the missing headings, or say why this article does not need them.')],
	[/^statement\.(?:ethics|data|funding|interests)$/, asDetailed('Add this statement.')],
	[/^orcid$/, asDetailed('Correct the ORCID identifier.')],
	[/^numbers\.(?:arithmetic|abstract)$/, asDetailed('Check these figures against your data, and correct them or explain.')],
	[/^refs(?:\.(?:twice|cited))?$/, asDetailed('Correct the reference list or the citations.')],
	[/^retraction\.cited$/, (check, references) => ({
		ask: 'These references are listed in the Retraction Watch database as retracted or of concern. Replace each one, or explain why you cite it.',
		passages: check.evidence.map((e) => ({where: e.where,
			quote: `${references.find((r) => r.n === e.reference)?.text.slice(0, 400) ?? ''} [Listed: ${e.nature}${
				e.notice ? `; notice ${e.notice}` : ''}]`.trim()}))})],
	[/^writing\.leftovers$/, (check) => ({
		ask: 'This wording looks left over from a chatbot. Remove or rewrite it, or explain it. Using AI tools is allowed when you declare it.',
		passages: own(check)})],
	[/^writing\.unfinished$/, (check) => ({ask: 'These look like places still to be filled in. Complete or remove them.',
		passages: own(check)})],
	// Published work only. Anything unpublished is never named, quoted or hinted at
	[/^similarity\./, (check) => (check.matched?.kind === 'published' ? {
		ask: 'These passages of yours share long runs of words with the published article named. Rewrite them, mark them as quotations with the source, or explain.',
		passages: own(check)} : null)],
];

function authorItems(checks, references) {
	return checks.filter((check) => check.action === 'return').flatMap((check) => {
		const shown = FOR_AUTHORS.find(([pattern]) => pattern.test(check.id))?.[1](check, references);
		return shown ? [{key: key(check.id, shown.passages), source: 'rules', title: check.title, ...shown}] : [];
	});
}

const modelItems = (points) => points.filter((p) => !p.editorOnly).map((p) => {
	const passages = [{where: p.where, quote: p.quote}];
	return {key: key('model', [...passages, {where: p.kind, quote: ''}]), source: 'model',
		title: KINDS[p.kind] ?? 'A point to look at', ask: p.concern, passages};
});

/** What an author is told about parts that could not be read */
const TOLD = {
	pdf: 'Your file is a PDF. These checks do not read PDF text.',
	format: 'Your file is of a kind these checks do not read. They read Word (.docx) and plain text.',
	damaged: 'Your file could not be read.',
	truncated: 'Your manuscript is longer than these checks read.',
	partial: 'Part of your file could not be read.',
	anonymised: 'One of your files could not be read by these checks. They read Word (.docx) and plain text.',
	short: 'Very little text was found in your file.',
	text: 'No manuscript text could be read.',
	language: 'These checks judge English only.',
};

function gapsFound({checks, report, gaps, policy}) {
	const found = [...gaps];
	const has = (id) => found.some((g) => g.id === id);
	if (!report.text_read && !['pdf', 'format', 'damaged'].some(has)) {
		found.push({id: 'text', why: 'The manuscript’s text could not be read.'});
	} else if (report.text_read && report.words_read < policy.minimumWords) {
		found.push({id: 'short', why: `Only ${report.words_read} words of text were read.`});
	}
	if (report.language !== 'en') {
		found.push({id: 'language', why: 'The manuscript is not in English, so checks that read words did not judge it.'});
	}
	if (!policy.passWithoutRetractionFile && checks.some((c) => c.id === 'retraction') && !has('retraction')) {
		found.push({id: 'retraction', why: 'Retraction Watch was not checked: no readable copy of the database was given.'});
	}
	return found;
}

const indent = (item, n) => [`${n}. ${item.title}`, `   ${item.ask}`,
	...item.passages.map((p) => `   ${p.where}: ${p.quote}`)];

const MESSAGES = {
	PASS: 'The automated checks found nothing that must be put right before your manuscript goes further. This is not a judgement of your work.',
	RETURN: 'Automated checks have found points to put right. They can be wrong. Correct each point below, or say why it does not apply: a point you dispute goes to an editor. Nothing has been rejected, and a new version is checked again.',
	WITH_EDITOR: 'An editor will look at your manuscript before it goes further. Nothing has been rejected, and no judgement of your work has been made.',
	BEING_READ: 'Your manuscript is still being read. Nothing has been decided yet.',
};

function forAuthors(title, outcome, items, gaps) {
	const status = {PASS: 'PASS', RETURN: 'RETURN', STILL_READING: 'BEING_READ'}[outcome] ?? 'WITH_EDITOR';
	const shown = status === 'RETURN' ? items : [];
	// Nothing here depends on why an editor was asked: a hold reads like any other
	const notes = status === 'PASS' || status === 'BEING_READ' ? []
		: [...new Set(gaps.map((g) => (Object.hasOwn(TOLD, g.id) ? TOLD[g.id] : null)).filter(Boolean))];
	const report = {status, message: MESSAGES[status], notes, items: shown};
	report.text = [`Manuscript: ${title}`, '', report.message, ...(notes.length ? ['', ...notes] : []),
		...shown.flatMap((item, i) => ['', ...indent(item, i + 1),
			...(item.source === 'model' ? ['   Suggested by a language model, which can be wrong.'] : [])])].join('\n');
	return report;
}

function editorText(title, report) {
	const raised = report.checks.filter((c) => c.result === 'review');
	const unjudged = report.checks.filter((c) => c.result === 'insufficient');
	const model = report.model;
	return [`Manuscript: ${title}`, `Outcome: ${report.outcome}. ${report.meaning}`,
		report.rulesAlone && report.outcome === 'STILL_READING' ? `From the rules alone so far: ${report.rulesAlone}.` : '',
		'For editors only: this report can name unpublished manuscripts and people.', '',
		...(report.reasons.length ? ['Why:', ...report.reasons.map((r) => `- ${r}`), ''] : []),
		...(report.notes.length ? ['Note:', ...report.notes.map((n) => `- ${n}`), ''] : []),
		`Findings that need review (${raised.length}):`,
		...raised.flatMap((c) => [`- [${c.action ?? 'for information'}] ${c.title}. ${c.detail}`,
			...c.evidence.map((e) => `    ${e.where}: ${e.quote}`)]),
		'', `Not judged (${unjudged.length}):`, ...unjudged.map((c) => `- ${c.title}. ${c.detail}`),
		'', `${report.checks.filter((c) => c.result === 'pass').length} checks: ${RESULTS.pass}. A pass covers only the check named.`,
		'', model ? `Language model: ${model.state}, ${model.read} of ${model.of} passages read.` : 'Language model: no reading.',
		...(model?.why ?? []).map((w) => `- ${w}`),
		...[...new Set((model?.notRead ?? []).map((n) => n.why))].map((w) => `  A passage was not read because: ${w}.`),
		...(model?.points ?? []).flatMap((p) => [`- ${KINDS[p.kind] ?? p.kind}: ${p.concern}${p.editorOnly ? ' [not shown to authors]' : ''}`,
			`    ${p.where}: ${p.quote}`]),
		'', 'Nothing is rejected automatically. No accuracy has been measured for these checks or for any model.',
	].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}

/**
 * What is said where there are no findings to decide from: they are not made yet,
 * or could not be made. Never a pass.
 * @param {'STILL_READING'|'NOT_ENOUGH_INFO'} outcome
 */
export function undecided(outcome, {title = '', why}) {
	if (!['STILL_READING', 'NOT_ENOUGH_INFO'].includes(outcome)) throw new Error('nothing else can be said without findings');
	const editor = {outcome, meaning: OUTCOMES[outcome], rulesAlone: null, reasons: [why], notes: [], gaps: [],
		checks: [], model: null, reading: null};
	editor.text = [`Manuscript: ${title}`, `Outcome: ${outcome}. ${OUTCOMES[outcome]}`, why].join('\n');
	return {outcome, passed: false, rulesAlone: null, author: forAuthors(title, outcome, [], []), editor};
}

/**
 * @param {object} input
 * @param {object[]} input.checks, input.report  from screen()
 * @param {{n: number, text: string}[]} [input.references]  the manuscript's own
 * @param {{id: string, why: string}[]} [input.gaps]  what could not be looked at
 * @param {string[]} [input.notes]  limits an editor should know that stop nothing
 * @param {object|null} [input.model]  the result of submissionTask; null where no model is set up
 * @param {{done: number, of: number, waiting?: string}|null} [input.reading]
 *   given while the model is still reading
 * @param {string[]} [input.disputed]  points the author says do not apply
 * @param {string} [input.title]
 */
export function decide({checks, report, references = [], gaps = [], notes = [], model = null, reading = null,
	disputed = [], title = '', policy: given = {}}) {
	const policy = policyWith(given);
	const holds = checks.filter((c) => c.action === 'hold');
	const returns = checks.filter((c) => c.action === 'return');
	const missing = gapsFound({checks, report, gaps, policy});
	const points = model?.points ?? [];
	const unfinished = model ? model.state !== 'complete' : !policy.passWithoutModel;
	const rulesAlone = holds.length ? 'HOLD' : returns.length ? 'RETURN' : missing.length ? 'NOT_ENOUGH_INFO' : 'PASS';
	const weighed = policy.modelAdvice ? points.filter((p) => p.editorOnly) : points;
	const items = [...authorItems(checks, references), ...modelItems(weighed)];

	// The model can only add caution: nothing it says turns any other outcome into
	// a pass, and a pass needs the rules to find nothing and everything to be read
	let outcome;
	if (reading) outcome = 'STILL_READING';
	else if (holds.length || disputed.length) outcome = 'HOLD';
	else if (returns.length) outcome = 'RETURN';
	else if (weighed.length) outcome = policy.modelMayReturn && modelItems(weighed).length ? 'RETURN' : 'HOLD';
	else if (missing.length || unfinished) outcome = 'NOT_ENOUGH_INFO';
	else outcome = 'PASS';
	// A return that shows the author nothing is no use to anyone: an editor looks
	if (outcome === 'RETURN' && !items.length) outcome = 'HOLD';

	const reasons = [
		...holds.map((c) => `Held for an editor: ${c.title}`),
		...(disputed.length ? [`The author disputes ${disputed.length} point(s): ${disputed.join(', ')}`] : []),
		...returns.map((c) => `Goes back to the authors: ${c.title}`),
		...(weighed.length && !holds.length && !returns.length
			? [policy.modelMayReturn ? 'The model raised points, and the journal lets them return a manuscript.'
				: 'The model raised points. They do not return a manuscript by themselves.'] : []),
		...missing.map((g) => g.why),
		...(model === null && !policy.passWithoutModel && !reading ? ['No language model is set up, so nothing passes.'] : []),
		...(model && model.state !== 'complete' && !reading ? ['The language model did not finish a sure reading.'] : []),
	];
	const editor = {outcome, meaning: OUTCOMES[outcome], rulesAlone, reasons,
		notes: [...notes, ...(outcome === 'PASS' && !model ? ['No language model read this manuscript.'] : []),
			...(points.length > weighed.length
				? [`The language model’s ${points.length - weighed.length} point(s) are advice: they changed nothing, and the authors were not asked about them.`]
				: [])],
		gaps: missing, checks, model, reading};
	editor.text = editorText(title, editor);
	return {outcome, passed: outcome === 'PASS', rulesAlone, author: forAuthors(title, outcome, items, missing), editor};
}
