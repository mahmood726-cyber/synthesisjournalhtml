// What authors tell the editor alone: the boxes, and how editors read it.
import {h, field} from '../ui.js';

const LIMIT = 10;

/** Rows of people: a name, an address and a reason */
function people(prefix, kind, needsEmail, current = [], kept = 0) {
	const rows = h('div', {class: 'coauthors'});
	const renumber = () => rows.querySelectorAll('legend')
		.forEach((legend, i) => { legend.textContent = `${kind} reviewer ${i + 1}`; });
	const addRow = (person = {}) => {
		const name = h('input', {name: `${prefix}Name`, maxlength: 200, dir: 'auto', value: person.name ?? ''});
		const email = h('input', {name: `${prefix}Email`, type: 'email', maxlength: 254, value: person.email ?? ''});
		const reason = h('input', {name: `${prefix}Reason`, maxlength: 1000, dir: 'auto', value: person.reason ?? ''});
		const row = h('fieldset', {class: 'pair'}, h('legend', {}),
			field(`${kind} reviewer’s name`, name),
			field(`${kind} reviewer’s e-mail${needsEmail ? '' : ' (if known)'}`, email),
			field(`${kind} reviewer: reason (optional)`, reason),
			h('button', {type: 'button', class: 'quiet', onclick: () => {
				row.remove();
				renumber();
				rows.dispatchEvent(new Event('change', {bubbles: true}));
				add.disabled = false;
			}}, `Remove ${kind.toLowerCase()} reviewer`));
		rows.append(row);
		renumber();
		add.disabled = rows.children.length >= LIMIT;
		return name;
	};
	const add = h('button', {type: 'button', class: 'quiet', onclick: () => addRow().focus()},
		`Add ${needsEmail ? 'a suggested' : 'an opposed'} reviewer`);
	for (const person of current) addRow(person);
	while (rows.children.length < Math.min(kept, LIMIT)) addRow();
	const read = () => [...rows.children].map((row) => {
		const get = (end) => row.querySelector(`input[name$="${end}"]`).value.trim();
		return {name: get('Name'), email: get('Email'), reason: get('Reason')};
	}).filter((p) => p.name || p.email || p.reason);
	return {view: h('div', {class: 'funders'}, rows, add), read, count: () => rows.children.length};
}

/**
 * @param {object} [lists]  who was suggested and opposed before
 * @param {string} [letter]  a cover letter already saved for this version
 * @param {object} [draft]  text kept in this browser, to make rows for
 */
export function noteFields(lists, letter = '', draft = {}) {
	const cover = h('textarea', {name: 'coverLetter', rows: 6, maxlength: 20000, dir: 'auto', value: letter});
	const suggested = people('suggested', 'Suggested', true, lists?.suggested, draft.suggestedName?.length);
	const opposed = people('opposed', 'Opposed', false, lists?.opposed, draft.opposedName?.length);
	const filled = Boolean(letter || draft.coverLetter?.[0]) || suggested.count() + opposed.count() > 0;
	const view = h('details', {class: 'for-editor', open: filled},
		h('summary', {}, 'Cover letter, and reviewers to suggest or oppose'),
		h('p', {class: 'muted'}, 'Only the editors read these. Reviewers never see them, and they are not published.'),
		field('Cover letter to the editor (optional)', cover),
		h('p', {}, 'Suggest people able to judge the work who have no close tie to you.'),
		suggested.view,
		h('p', {}, 'Name anyone who should not review it, and say why. The editor decides.'),
		opposed.view);
	// A box at fault inside a closed part could not be pointed at, so it opens
	view.addEventListener('invalid', () => { view.open = true; }, true);
	return {
		view,
		/** As the arguments the database takes */
		read: () => ({p_cover_letter: cover.value.trim(), p_suggested: JSON.stringify(suggested.read()),
			p_opposed: JSON.stringify(opposed.read())}),
		empty: () => !cover.value.trim() && !suggested.read().length && !opposed.read().length,
	};
}

/** The newest saved set, which holds who is suggested and opposed now */
export const latestNotes = (rows) => [...rows].sort((a, b) => b.round - a.round)[0];

const listed = (title, entries) => entries?.length > 0 && [h('h3', {}, title),
	h('ul', {class: 'people-named'}, entries.map((p) => h('li', {dir: 'auto'},
		[p.name, p.email && ` (${p.email})`, p.reason && `: ${p.reason}`].filter(Boolean).join(''))))];

/** Cover letters and the lists, for editors and for the authors who wrote them */
export function notesView(rows) {
	const newest = latestNotes(rows);
	const letters = [...rows].filter((r) => r.cover_letter).sort((a, b) => b.round - a.round);
	if (!newest || (!letters.length && !newest.suggested.length && !newest.opposed.length)) return null;
	return [
		letters.map((r) => [h('h3', {}, r.round > 1 ? `Cover letter with version ${r.round}` : 'Cover letter'),
			h('p', {class: 'prose', dir: 'auto'}, r.cover_letter)]),
		listed('Suggested by the authors', newest.suggested),
		listed('The authors ask that these do not review', newest.opposed),
	];
}
