// Puts the checks together, suggests where the manuscript should go next, drafts
// what could be sent back, and writes the record in Synthesis's packet form.
// The suggestion is only that: a person decides and a person sends.
import {RESULTS} from './common.js';
import {manuscript} from './text.js';
import {detectDesign, designNamed, reportingChecks} from './designs.js';
import {technicalChecks} from './checks.js';
import {writingChecks} from './writing.js';
import {similarityChecks} from './overlap.js';
import {retractionChecks} from './retraction.js';

export const RULES_VERSION = '3';

export const ROUTES = {
	PASS: 'These checks found nothing that must be put right first.',
	RETURN: 'Something is missing or does not agree, and the authors can put it right.',
	HOLD: 'An editor should look closely before anything else happens.',
	NOT_ENOUGH_INFO: 'Too little could be read to say.',
};

export const GROUPS = {integrity: 'Ethics and integrity', technical: 'Completeness', numbers: 'Numbers',
	references: 'References', reporting: 'Reporting', ai: 'Second reading in the browser'};

/** These compare identifiers or exact wording, so the manuscript's language does not matter */
const ANY_LANGUAGE = /^(?:orcid$|refs\.(?:twice|doi)$|retraction|similarity)/;

/**
 * Everything else reads English words, or numbers written the English way. For a
 * manuscript in another language nothing is judged, so that nobody is sent back
 * for not writing in English. What the authors answered in the form still counts.
 */
function inEnglishOnly(check) {
	if (ANY_LANGUAGE.test(check.id) || check.evidence.some((e) => e.where === 'Submission form')) return check;
	// Words actually found are there whatever the language around them; finding none says nothing
	if (check.id.startsWith('writing.') && check.result === 'review') return check;
	return {...check, result: 'insufficient', action: null, evidence: [],
		detail: 'Not judged: this check reads English only, and the manuscript is in another language.'};
}

/** The browser model's points never move a manuscript: they carry no action */
export function route(checks, read) {
	const holding = checks.filter((c) => c.action === 'hold');
	const returning = checks.filter((c) => c.action === 'return');
	const name = holding.length ? 'HOLD' : returning.length ? 'RETURN' : read ? 'PASS' : 'NOT_ENOUGH_INFO';
	const reasons = (name === 'HOLD' ? holding : name === 'RETURN' ? returning : []).map((c) => c.title);
	return {route: name, meaning: ROUTES[name], reasons};
}

/**
 * Everything that needs no model.
 * @param {object} input  title, abstract, keywords, fullText or pasted (see text.js); and
 *   design ('' to detect), authors, statements, others, retractions (an index or null),
 *   language (two letters; English when not given), unshown (from read.js)
 */
export function screen(input, now = new Date()) {
	const doc = manuscript(input);
	const detected = detectDesign(doc);
	const design = designNamed(input.design) ? input.design : detected?.key ?? null;
	const declared = input.statements?.find((s) => /AI/.test(s.title) && s.text !== 'Not stated')?.text ?? '';
	const english = !input.language || input.language === 'en';
	const judged = [
		...technicalChecks(doc, {design, authors: input.authors ?? [], stated: input.statements ?? null}),
		...writingChecks(doc, {declared, unshown: input.unshown ?? null}),
		...similarityChecks(doc, input.others ?? []),
		...retractionChecks(doc, input.retractions ?? null, input.authors ?? []),
		...reportingChecks(doc, design),
	];
	const checks = english ? judged : judged.map(inEnglishOnly);
	return {doc, checks, report: {rules: RULES_VERSION, ran_at: now.toISOString(), design,
		design_chosen: Boolean(designNamed(input.design)), design_evidence: detected?.evidence ?? null,
		text_read: doc.read, words_read: doc.words, language: input.language || 'en', ...route(checks, doc.read && english)}};
}

export function counts(checks) {
	const found = Object.fromEntries(Object.keys(RESULTS).map((key) => [key, 0]));
	for (const check of checks) found[check.result] += 1;
	return found;
}

/**
 * A draft for the editor to read, change and send. Only what goes back to authors
 * (docs/automation.md): nothing that is held for an editor, such as unpublished
 * work, authors' names in Retraction Watch or instructions to a machine reader,
 * and none of the model's suggestions.
 */
export function authorDraft(title, checks) {
	const items = checks.filter((c) => c.action === 'return' && c.group !== 'ai');
	if (!items.length) return '';
	return [`Before your manuscript “${title}” can be considered further, please look at the following.`,
		'These come from automated checks, which can be wrong. If a point does not apply, say why.', '',
		...items.flatMap((c, i) => [`${i + 1}. ${c.title}. ${c.detail}`,
			...c.evidence.slice(0, 4).map((e) => `   ${e.where}: ${e.quote}`), '']),
		'No scientific judgement of your work has been made.'].join('\n');
}

const PROBLEM = {numbers: 'numerical', references: 'citation', reporting: 'reporting', technical: 'reporting',
	integrity: 'integrity', ai: 'methodological_discussion'};

/**
 * The checks as a Synthesis preflight packet (schema 1.1), so that
 * scripts/synthesis_preflight.py can be run on it. Nothing here has been checked
 * against a source by a person, so every claim is held, never flagged.
 */
export function packet({identifier, version, report, checks, promptSha256, model = null}) {
	const claims = [];
	for (const check of checks) {
		check.evidence.forEach((e, i) => claims.push({
			id: `${check.id}.${i + 1}`.replace(/\s+/g, '-'), text: e.quote, locator: e.where, source_ids: ['MS'],
			source_support: 'NOT_ENOUGH_INFO', evidence_maturity: 'SCREENED', priority: check.action === 'hold' ? 'P2' : 'P3',
			problem_type: PROBLEM[check.group], impact: 'undetermined', proposed_disposition: 'HOLD',
			check: check.title, automated_result: RESULTS[check.result],
			checking_steps: [`Automated check ${check.id}, rules ${report.rules}`],
			stopped_at_step: 'automated screening', stalled_reason: 'No person has compared this with its source.',
		}));
	}
	return {
		schema_version: '1.1',
		run: {run_id: `plainjournal-${identifier}-${report.ran_at}`, model_id: model ? 'browser-built-in' : 'none',
			model_provider: model ? 'web browser' : 'none', tool_versions: {'plainjournal-screening': report.rules,
				...(model ? {browser: model.browser} : {})}, prompt_sha256: promptSha256},
		document: {identifier, version},
		sources: [{id: 'MS', access: report.text_read ? 'ACCESSIBLE' : 'UNKNOWN', full_text_checked: report.text_read,
			version, retrieval_path: 'the journal’s own manuscript record', retrieved_at: report.ran_at.slice(0, 10),
			locator: 'the manuscript'}],
		claims,
		deterministic_checks: [],
	};
}
