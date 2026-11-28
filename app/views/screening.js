// The editor's check before review: four questions, what the authors stated
// beside them, and a note. It goes into the decision record.
import {h, field, day} from '../ui.js';
import {statementsSummary} from '../statements.js';

const ANSWERS = {yes: 'Yes', no: 'No', not_applicable: 'Not applicable'};

const QUESTIONS = [
	['scope', 'p_scope', 'Is it within the journal’s scope?', ['yes', 'no']],
	['ethics', 'p_ethics', 'Is a fitting ethics statement present?', ['yes', 'no', 'not_applicable']],
	['anonymised', 'p_anonymised', 'Is the copy for reviewers free of names?', ['yes', 'no', 'not_applicable']],
	['registration', 'p_registration', 'If it is a trial, is it registered?', ['yes', 'no', 'not_applicable']],
];
const SHORT = {scope: 'In scope', ethics: 'Ethics statement', anonymised: 'Copy free of names',
	registration: 'Trial registered'};

/** The newest check of one version, or nothing */
export const screeningFor = (rows, round) => rows.filter((r) => r.round === round)
	.sort((a, b) => b.recorded_at - a.recorded_at)[0];

const record = (row) => h('dl', {class: 'answers'}, QUESTIONS.map(([key]) => [
	h('dt', {}, SHORT[key]), h('dd', {}, ANSWERS[row[key]])]),
row.note && [h('dt', {}, 'Note'), h('dd', {class: 'prose', dir: 'auto'}, row.note)]);

export function screeningSection(ctx, paper, authors, statements, rows) {
	const done = screeningFor(rows, paper.round);
	const live = ['submitted', 'under_review'].includes(paper.status);
	if (!live && !rows.length) return null;
	const stated = Object.fromEntries(statementsSummary(statements, authors).map((s) => [s.title, s.text]));
	// What the authors said, beside the question it answers
	const beside = {ethics: stated['Ethics approval and consent'], registration: stated['Trial registration']};
	const hidden = ctx.journal.review_model === 'double_anonymous';
	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(() => ctx.store.rpc('record_screening', {p_submission: paper.id,
			...Object.fromEntries(QUESTIONS.map(([key, argument]) => [argument, data.get(`screen-${key}`)])),
			p_note: data.get('screen-note')}), {done: 'Desk check recorded.', draft});
	}},
		QUESTIONS.map(([key, , question, answers]) => {
			const select = h('select', {name: `screen-${key}`, required: true},
				h('option', {value: ''}, 'Choose one'),
				answers.filter((a) => !(key === 'anonymised' && hidden && a === 'not_applicable'))
					.map((a) => h('option', {value: a}, ANSWERS[a])));
			select.value = done?.[key] ?? '';
			return field(question, select, beside[key] && `The authors state: ${beside[key]}`);
		}),
		field('Note on the desk check (optional)', h('textarea', {name: 'screen-note', rows: 2, maxlength: 5000,
			dir: 'auto', value: done?.note ?? ''})),
		h('button', {type: 'submit', class: 'quiet'}, done ? 'Record the check again' : 'Record desk check'));
	if (live) draft = ctx.keepDraft(form, `screening.${paper.id}.${paper.round}`);
	return h('section', {id: 'screen'},
		h('details', {open: live && !done && !paper.reviews.some((a) => a.round === paper.round)},
			h('summary', {}, done ? `Desk check, recorded ${day(done.recorded_at)}` : 'Desk check before review'),
			done && record(done),
			live && [h('p', {class: 'muted'}, 'Kept with the decision record. Authors and reviewers do not see it.'), form],
			!live && rows.filter((r) => r !== done).length > 0
				&& rows.filter((r) => r !== done).map((r) => [h('h3', {}, `Version ${r.round}, ${day(r.recorded_at)}`), record(r)])));
}
