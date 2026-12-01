// The boxes for an abstract: one where the section asks nothing, or one for each
// heading it asks for, with a count of words where it sets a most.
import {h, field} from '../ui.js';
import {headingsOf, splitAbstract, composeAbstract, abstractWords, abstractFault} from '../abstract.js';

/**
 * @param {object[]} sections  those the person may choose
 * @param {HTMLSelectElement|null} choice  the section box, followed as it changes
 * @param {string} [value]  the abstract as it stands
 * @param {{needed?: boolean}} [options]  whether the single box must be filled
 * @returns {{view: Node, refresh: () => void, check: () => void, value: () => string}}
 *   "refresh" is called once any kept text has been put back
 */
export function abstractBoxes(sections, choice, value = '', {needed = true} = {}) {
	// Holds the whole abstract whichever boxes are shown, so that it is sent and
	// kept in one place
	const whole = h('textarea', {name: 'abstract', rows: 6, maxlength: 10000, dir: 'auto', value});
	const plain = field('Abstract', whole);
	const parts = h('div', {class: 'stack'});
	const count = h('p', {class: 'muted', 'aria-live': 'polite'});
	const chosen = () => sections.find((s) => s.id === choice?.value);
	const counted = () => {
		const section = chosen();
		const most = section?.abstract_words;
		count.hidden = !most;
		if (most) count.textContent = `${abstractWords(whole.value, headingsOf(section.abstract_form))} of ${most} words in the abstract.`;
	};
	const refresh = () => {
		const headings = headingsOf(chosen()?.abstract_form);
		plain.hidden = headings.length > 0;
		// A hidden box cannot be pointed at, so only a box that shows is required
		whole.required = needed && !headings.length;
		const found = splitAbstract(whole.value, headings);
		const boxes = headings.map((heading, i) => h('textarea', {rows: 3, required: true, maxlength: 4000, dir: 'auto',
			value: found[i]}));
		for (const box of boxes) {
			box.addEventListener('input', () => {
				whole.value = composeAbstract(headings, boxes.map((b) => b.value));
				counted();
			});
		}
		parts.replaceChildren(...boxes.map((box, i) => field(`Abstract: ${headings[i]}`, box)));
		// Text written before under no heading is shown, and kept, under the first
		if (headings.length && whole.value.trim()) whole.value = composeAbstract(headings, found);
		counted();
	};
	whole.addEventListener('input', counted);
	choice?.addEventListener('change', refresh);
	return {
		view: h('div', {class: 'stack'}, plain, parts, count),
		refresh,
		value: () => whole.value,
		/** Throws what the database would refuse, before anything is saved */
		check: () => {
			const fault = abstractFault(whole.value, chosen());
			if (fault) throw new Error(fault);
		},
	};
}
