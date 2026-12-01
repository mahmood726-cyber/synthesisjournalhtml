// What a section may ask of an abstract: set headings and a most number of words.
// The database holds the same sets of headings (app.abstract_headings) and checks
// the same two things when a manuscript is sent. No browser needed.

/** [key, headings]; every heading is one the XML files recognise */
export const ABSTRACT_FORMS = [
	['imrad', ['Background', 'Methods', 'Results', 'Conclusions']],
	['objective', ['Background', 'Objective', 'Methods', 'Results', 'Conclusions']],
	['case', ['Background', 'Case presentation', 'Conclusions']],
];
export const WORDS = Object.freeze({least: 50, most: 1000});

export const headingsOf = (form) => ABSTRACT_FORMS.find(([key]) => key === form)?.[1] ?? [];

const linesOf = (text) => String(text ?? '').split(/\r?\n|\r/).map((line) => line.trim()).filter(Boolean);
const startsWith = (line, heading) => line.toLowerCase().startsWith(`${heading.toLowerCase()}:`);

/**
 * The text under each heading. Words that stand under no heading go to the first,
 * so that an abstract written before is never lost.
 * @returns {string[]} one for each heading
 */
export function splitAbstract(text, headings) {
	const found = headings.map(() => []);
	let at = 0;
	for (const line of linesOf(text)) {
		const named = headings.findIndex((heading) => startsWith(line, heading));
		if (named >= 0) at = named;
		const words = named >= 0 ? line.slice(headings[named].length + 1).trim() : line;
		if (words) found[at]?.push(words);
	}
	return found.map((words) => words.join(' '));
}

/** One line for each heading that has words under it */
export const composeAbstract = (headings, values) => headings.map((heading, i) => {
	const words = String(values[i] ?? '').replace(/\s+/g, ' ').trim();
	return words ? `${heading}: ${words}` : '';
}).filter(Boolean).join('\n');

/** Words, not counting the headings themselves */
export function abstractWords(text, headings = []) {
	return linesOf(text).map((line) => {
		const heading = headings.find((h) => startsWith(line, h));
		return heading ? line.slice(heading.length + 1) : line;
	}).join(' ').split(/\s+/).filter(Boolean).length;
}

/**
 * What stops this abstract being sent to a section, or null.
 * @param {string} text
 * @param {{abstract_form?: string|null, abstract_words?: number|null}|null|undefined} section
 */
export function abstractFault(text, section) {
	const headings = headingsOf(section?.abstract_form);
	if (headings.length) {
		const lines = linesOf(text);
		const whole = lines.length === headings.length
			&& lines.every((line, i) => startsWith(line, headings[i]) && line.slice(headings[i].length + 1).trim());
		if (!whole) return `write something in the abstract under each heading: ${headings.join(', ')}`;
	}
	const most = section?.abstract_words;
	const words = most ? abstractWords(text, headings) : 0;
	return most && words > most ? `the abstract has ${words} words; this section allows ${most}` : null;
}
