// The journal's own review questions: asked on the review form, shown with the
// review.
import {h, field} from '../ui.js';

const YESNO = {yes: 'Yes', no: 'No'};

/** The boxes for a review, and a way to read what was answered */
export function questionFields(questions) {
	const ordered = questions.filter((q) => q.active)
		.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
	const view = ordered.map((q) => {
		const name = `q-${q.id}`;
		const optional = q.required ? '' : ' (optional)';
		let control;
		if (q.kind === 'text') {
			control = h('textarea', {name, rows: 3, maxlength: 5000, required: q.required, dir: 'auto'});
		} else {
			const choices = q.kind === 'yesno' ? Object.entries(YESNO)
				: [['1', '1, poor'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5, excellent']];
			control = h('select', {name, required: q.required}, h('option', {value: ''}, 'Choose one'),
				choices.map(([value, label]) => h('option', {value}, label)));
		}
		return field(`${q.prompt}${optional}`, control);
	});
	return {
		view,
		read: (data) => JSON.stringify(Object.fromEntries(ordered
			.map((q) => [q.id, String(data.get(`q-${q.id}`) ?? '')]).filter(([, value]) => value.trim()))),
	};
}

export const answerList = (answers) => (answers?.length ? h('dl', {class: 'answers'}, answers.map((a) => [
	h('dt', {dir: 'auto'}, a.prompt),
	h('dd', {class: 'prose', dir: 'auto'},
		a.kind === 'yesno' ? YESNO[a.answer] : a.kind === 'scale' ? `${a.answer} of 5` : a.answer),
])) : null);
