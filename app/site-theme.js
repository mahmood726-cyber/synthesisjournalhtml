// A journal's own colour, and the cover drawn for each of its issues. Used by the
// public website and by the screen where a manager chooses the colour.

/** Each colour: the band, an accent and a tint; then the same for dark screens */
export const COLOURS = {
	teal: {name: 'Teal', light: ['#0b5963', '#00879e', '#eef5f6'], dark: ['#7cccd4', '#4fc1d3', '#17262c', '#0b454d']},
	indigo: {name: 'Indigo', light: ['#343a8c', '#5b62c4', '#f0f1fa'], dark: ['#aab0f5', '#8b92e8', '#1c1f38', '#272c66']},
	burgundy: {name: 'Burgundy', light: ['#7a2435', '#b0455a', '#f9eff1'], dark: ['#f0a3b0', '#e07f91', '#33191f', '#561a27']},
	green: {name: 'Green', light: ['#1c5e3a', '#2f8a58', '#eef6f1'], dark: ['#8fd6ac', '#62c18b', '#16291f', '#14442a']},
	navy: {name: 'Navy', light: ['#14315c', '#9a7418', '#eef2f8'], dark: ['#a9c4f0', '#e0b84e', '#17202f', '#102544']},
	rust: {name: 'Rust', light: ['#8a3d12', '#b85f2b', '#faf1ea'], dark: ['#f2b08a', '#e08f5f', '#33211a', '#5c2a0e']},
};

export const colourOf = (journal) => (Object.hasOwn(COLOURS, journal.about?.colour ?? '')
	? journal.about.colour : 'teal');

/** The style rules that give the site its journal's colour */
export function colourRules(journal) {
	const {light, dark} = COLOURS[colourOf(journal)];
	return `
:root{--deep:${light[0]};--bright:${light[1]};--mist:${light[2]};--band:${light[0]}}
@media (prefers-color-scheme:dark){:root{--deep:${dark[0]};--bright:${dark[1]};--mist:${dark[2]};--band:${dark[3]}}}
@media print{:root{--deep:#000;--bright:#555;--mist:#fff}}
`;
}

/** Breaks a name into lines short enough for a cover */
function lines(text, width) {
	const out = [''];
	for (const word of String(text).split(/\s+/).filter(Boolean)) {
		const at = out.length - 1;
		if (!out[at]) out[at] = word;
		else if (out[at].length + word.length < width) out[at] += ` ${word}`;
		else out.push(word);
	}
	return out;
}

/**
 * A cover for one issue, drawn from what the journal holds: its name, the numbers,
 * the month, and one square for each article. No picture is invented.
 * @param {(value: string) => string} escape  makes text safe to place in the page
 */
export function cover(journal, issue, escape) {
	const newest = new Date(Math.max(...issue.articles.map((a) => new Date(a.published_at).getTime())));
	const month = newest.toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
	let words = lines(journal.name, 15);
	const size = words.length > 3 || words.some((w) => w.length > 15) ? 24 : 32;
	if (size === 24) words = lines(journal.name, 20).slice(0, 5);
	const numbers = [issue.volume && `Volume ${issue.volume}`, issue.number && `Issue ${issue.number}`]
		.filter(Boolean).join(', ');
	// One square for each article, shaded by its section, so that a cover shows
	// what its own issue holds
	const sections = [...new Set(issue.articles.map((x) => x.section ?? ''))];
	const shown = [...issue.articles].slice(0, 40)
		.sort((x, y) => sections.indexOf(x.section ?? '') - sections.indexOf(y.section ?? ''));
	const rows = Math.ceil(shown.length / 8);
	const squares = shown.map((x, i) => `<rect class="square s${sections.indexOf(x.section ?? '') % 3}" x="${25 + (i % 8) * 32}" y="${296 - rows * 32 + Math.floor(i / 8) * 32}" width="24" height="24"/>`).join('');
	const figure = issue.number || issue.volume;
	return `<svg class="cover" viewBox="0 0 300 400" role="img" aria-label="${escape(`Cover: ${numbers || issue.title}, ${month}`)}">
<rect class="ground" width="300" height="400"/>${figure && figure.length <= 3 ? `<text class="figure" x="290" y="262" text-anchor="end" font-size="${figure.length > 1 ? 170 : 230}">${escape(figure)}</text>` : ''}<rect class="rule" x="24" y="26" width="252" height="4"/>
${words.map((line, i) => `<text class="title" x="24" y="${68 + i * size * 1.15}" font-size="${size}">${escape(line)}</text>`).join('')}
${squares}
<text class="number" x="24" y="350" font-size="21">${escape(numbers || issue.title)}</text>
<text class="month" x="24" y="376" font-size="16">${escape(month)}</text>
</svg>`;
}
