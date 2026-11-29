// The boxes for a manuscript's language and for its title, abstract and keywords
// in further languages, shared by authors and editors, and how they are shown.
import {h, field} from '../ui.js';
import {LANGUAGES, MOST_ADDED, languageOf, translationsOf, autonym} from '../languages.js';

const NAMED = [...LANGUAGES.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
const choices = (first) => [h('option', {value: ''}, first), NAMED.map((l) =>
	h('option', {value: l.code}, l.own === l.name ? l.name : `${l.name} (${l.own})`))];
/** Commas and semicolons, as Latin, Arabic and East Asian keyboards write them */
const SEPARATORS = /[,;،؛，、；]/;

/**
 * Folded away, so that the form does not grow for anyone who does not need it.
 * @param {{language?: string, translations?: object[]}} [current]  as saved before
 * @param {object} [more]
 * @param {number} [more.kept]  rows to make for text kept in this browser
 * @param {string} [more.title]  what the fold is called
 * @param {string} [more.note]  a further sentence for whoever fills it in
 * @param {Node} [more.action]  a button that goes inside the fold
 */
export function languageFields(current, {kept = 0, title = 'Language and translations (optional)', note = '', action} = {}) {
	const main = h('select', {name: 'mainLanguage'}, choices('Not stated'));
	main.value = current?.language ?? '';
	const rows = h('div', {class: 'coauthors'});
	const summary = h('summary', {});
	const add = h('button', {type: 'button', class: 'quiet', onclick: () => {
		addRow();
		update();
		rows.lastChild.querySelector('select').focus();
	}}, 'Add a language');
	const boxes = (row) => ['transLanguage', 'transTitle', 'transAbstract', 'transKeywords']
		.map((name) => row.querySelector(`[name="${name}"]`));

	function addRow(saved = {}) {
		const language = h('select', {name: 'transLanguage', required: true}, choices('Choose a language'));
		language.value = saved.language ?? '';
		const row = h('fieldset', {}, h('legend', {}),
			field('Language added', language),
			field('Title in that language (optional)', h('input', {name: 'transTitle', maxlength: 500, value: saved.title ?? ''})),
			field('Abstract in that language (optional)',
				h('textarea', {name: 'transAbstract', rows: 5, maxlength: 10000, value: saved.abstract ?? ''})),
			field('Keywords in that language (optional)',
				h('input', {name: 'transKeywords', maxlength: 900, value: saved.keywords?.join(', ') ?? ''}),
				'Up to ten, separated by commas.'),
			h('button', {type: 'button', class: 'quiet', onclick: () => {
				row.remove();
				update();
				main.dispatchEvent(new Event('change', {bubbles: true}));
				add.focus();
			}}, 'Remove this language'));
		rows.append(row);
	}

	/** Numbers the rows, writes each box in its language's direction and names what is chosen */
	function update() {
		const added = [];
		[...rows.children].forEach((row, i) => {
			const [language, ...words] = boxes(row);
			const known = languageOf(language.value);
			row.querySelector('legend').textContent = `Added language ${i + 1}`;
			for (const box of words) {
				box.setAttribute('dir', known?.dir ?? 'auto');
				if (known) box.setAttribute('lang', known.code);
				else box.removeAttribute('lang');
			}
			if (known) added.push(known.name);
		});
		main.required = rows.children.length > 0;
		add.disabled = rows.children.length >= MOST_ADDED;
		const said = [languageOf(main.value)?.name, added.length && `also ${added.join(', ')}`].filter(Boolean).join('; ');
		summary.textContent = said ? `${title}: ${said}` : title;
	}

	for (const saved of current?.translations ?? []) addRow(saved);
	while (rows.children.length < Math.min(kept, MOST_ADDED)) addRow();
	const view = h('details', {class: 'languages'}, summary,
		h('p', {class: 'muted'}, `The language the paper is written in, and its title, abstract and keywords in further languages. They are published with the article.${note && ` ${note}`}`),
		field('Main language', main, 'Needed if you add another language.'), rows, add, action);
	view.addEventListener('change', update);
	// A box that needs attention cannot be shown while folded away
	view.addEventListener('invalid', () => (view.open = true), true);
	update();

	return {
		view,
		/** Called after text kept in this browser is put back */
		refresh: update,
		/** Whether there is nothing to say */
		empty: () => !main.value && !rows.children.length,
		/** What the boxes hold, as the arguments the database takes; it checks them again */
		read() {
			const added = [...rows.children].map((row) => {
				const [language, name, abstract, keywords] = boxes(row).map((box) => box.value.trim());
				return {language, title: name, abstract,
					keywords: keywords.split(SEPARATORS).map((word) => word.trim()).filter(Boolean)};
			});
			// Refused here before anything else is saved
			if (added.length && !main.value) throw new Error('choose the main language before adding another language');
			if (added.some((t) => t.language === main.value)) {
				throw new Error('an added language is the same as the main language');
			}
			if (new Set(added.map((t) => t.language)).size < added.length) throw new Error('a language is added twice');
			if (added.some((t) => !t.title && !t.abstract && !t.keywords.length)) {
				throw new Error('give a title, an abstract or keywords in each added language, or remove it');
			}
			return {p_language: main.value || null, p_translations: JSON.stringify(added)};
		},
	};
}

/** The saved record for one version of a manuscript, or the newest of them */
export const languagesFor = (rows, round) => rows
	.filter((r) => round === undefined || r.round === round)
	.sort((a, b) => b.round - a.round)[0];

/**
 * What was said in further languages, each in its own direction.
 * @param {{language?: string, translations?: object[]}} [record]
 * @param {boolean} [published]  as readers see it: headed by each language's own name
 * @param {number} [level]  of each language's heading
 */
export function languagesView(record, {published = false, level = 2} = {}) {
	const main = languageOf(record?.language);
	return [
		!published && main && h('p', {class: 'muted'}, `Main language: ${main.name}.`),
		translationsOf(record).map(({language, title, abstract, keywords}) => {
			const its = {lang: language.code, dir: language.dir};
			return h('section', {class: 'translation'},
				published ? h(`h${level}`, its, autonym(language))
					: h(`h${level}`, {}, `Title and abstract in ${language.name}`),
				h('div', its,
					title && h(`h${level + 1}`, {}, title),
					abstract && h('p', {class: 'prose'}, abstract),
					keywords.length > 0 && h('p', {class: 'prose'}, keywords.join(language.dir === 'rtl' ? '، ' : ', '))));
		}),
	];
}
