// The boxes for a manuscript's section and keywords, shared by authors and editors.
import {h, field} from '../ui.js';

/**
 * @param {object[]} sections  those the person may choose
 * @param {{section_id?: string, keywords?: string[]}} [paper]
 */
export function classFields(sections, paper) {
	const ordered = [...sections].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
	let choice = null;
	let about = null;
	if (ordered.length) {
		about = h('small', {class: 'muted prose', dir: 'auto'});
		const explain = () => (about.textContent = ordered.find((s) => s.id === choice.value)?.policy ?? '');
		choice = h('select', {name: 'section', required: true, onchange: explain},
			h('option', {value: ''}, 'Choose a section'),
			ordered.map((s) => h('option', {value: s.id}, s.name)));
		choice.value = paper?.section_id ?? '';
		explain();
	}
	const words = h('input', {name: 'keywords', maxlength: 900, dir: 'auto', value: paper?.keywords?.join(', ') ?? ''});
	return {
		/** The section box, where there are sections */
		choice,
		view: [choice && field('Section', choice), about,
			field('Keywords (optional)', words, 'Up to ten, separated by commas.')],
		/** What the boxes hold, as the arguments the database takes */
		read: () => ({
			p_section: choice?.value || null,
			p_keywords: words.value.split(/[,;،]/).map((w) => w.trim()).filter(Boolean),
		}),
	};
}
