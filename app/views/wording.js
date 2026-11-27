// How reviewing and the journal's e-mails are worded: the manager's settings.
import {h, field, empty} from '../ui.js';
import {tabs} from './manage.js';

const KINDS = {
	invitation: 'Invitation to review', reminder: 'Reminder to a reviewer', decision: 'Decision to authors',
	revision: 'Revised version received (to the editor)', withdrawal: 'Manuscript withdrawn (to the editor)',
	discussion: 'New message on a manuscript',
};
const QUESTION_KINDS = {text: 'Written answer', yesno: 'Yes or no', scale: 'Score from 1 to 5'};

function questionForm(ctx, question, count) {
	const named = question ? `question ${question.position}` : 'new question';
	const box = (name, checked) => {
		const input = h('input', {type: 'checkbox', name});
		input.checked = checked;
		return input;
	};
	const required = box('required', question?.required ?? true);
	const active = box('active', question?.active ?? true);
	const kind = h('select', {name: 'kind'},
		Object.entries(QUESTION_KINDS).map(([value, label]) => h('option', {value}, label)));
	kind.value = question?.kind ?? 'text';
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(() => ctx.store.rpc('save_question', {p_journal: ctx.journal.id, p_question: question?.id ?? null,
			p_prompt: data.get('prompt'), p_kind: kind.value, p_position: Number(data.get('position')) || 0,
			p_required: required.checked, p_active: active.checked}), {done: 'Question saved.'});
	}},
	field(`Wording of ${named}`, h('input', {name: 'prompt', required: true, maxlength: 500, dir: 'auto',
		value: question?.prompt ?? ''})),
	h('div', {class: 'pair'}, field(`Kind of answer (${named})`, kind),
		field(`Place in the form (${named})`, h('input', {name: 'position', type: 'number', min: 0, max: 999,
			value: question?.position ?? count + 1}))),
	h('label', {class: 'check'}, required, 'Must be answered'),
	question && h('label', {class: 'check'}, active, 'On the form'),
	h('button', {type: 'submit', class: question ? 'quiet' : null}, question ? `Save ${named}` : 'Add question'));
	return form;
}

function templateForm(ctx, kind, label, saved) {
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(() => ctx.store.rpc('save_template', {p_journal: ctx.journal.id, p_kind: kind,
			p_subject: data.get('subject'), p_body: data.get('body')}), {done: 'Wording saved.'});
	}},
	field(`Subject: ${label}`, h('input', {name: 'subject', maxlength: 200, dir: 'auto', value: saved?.subject ?? ''})),
	field(`Text: ${label}`, h('textarea', {name: 'body', rows: 6, maxlength: 5000, dir: 'auto', value: saved?.body ?? ''})),
	h('button', {type: 'submit', class: 'quiet'}, `Save wording: ${label}`));
	return h('details', {}, h('summary', {}, saved ? `${label} (your wording)` : label), form);
}

export async function wordingPage(ctx) {
	const top = [h('h1', {}, 'Review form and e-mails'), tabs('#/editor/wording')];
	if (!ctx.roles.includes('manager')) return [...top, empty('Only a manager can change these.')];
	const [questions, templates] = await Promise.all([
		ctx.store.select('review_questions', {journal_id: ctx.journal.id}),
		ctx.store.select('message_templates', {journal_id: ctx.journal.id}),
	]);
	questions.sort((a, b) => a.position - b.position);
	return [
		...top,
		h('h2', {}, 'Questions for reviewers'),
		h('p', {class: 'muted'}, 'Every review already asks for comments to the authors, a private note and a recommendation. Add your own questions here. Their answers go to the editors only.'),
		questions.map((q) => questionForm(ctx, q, questions.length)),
		questionForm(ctx, null, questions.length),
		h('h2', {}, 'Wording of e-mails'),
		h('p', {class: 'muted'}, 'Leave both boxes empty for the standard wording. Write {journal} or {title} for the journal’s name or the manuscript’s title, and {message} where the standard text belongs, with its dates or decision letter. If you leave {message} out it is added at the end.'),
		Object.entries(KINDS).map(([kind, label]) => templateForm(ctx, kind, label,
			templates.find((t) => t.kind === kind))),
	];
}
