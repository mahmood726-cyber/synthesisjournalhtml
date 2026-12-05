// A journal's own colour, and the cover drawn for each of its issues. Used by the
// public website and by the screen where a manager chooses the colour.

/** Each colour: the band, an accent and a tint; then the same for dark screens */
import {PALETTES, STYLES, random} from './cover-art.js';
import {LOOKS, lookOf} from './looks.js';
import {lookCover} from './cover-looks.js';

export const COLOURS = {
	teal: {name: 'Teal', light: ['#0b5963', '#00879e', '#eef5f6'], dark: ['#7cccd4', '#4fc1d3', '#17262c', '#0b454d']},
	indigo: {name: 'Indigo', light: ['#343a8c', '#5b62c4', '#f0f1fa'], dark: ['#aab0f5', '#8b92e8', '#1c1f38', '#272c66']},
	burgundy: {name: 'Burgundy', light: ['#7a2435', '#b0455a', '#f9eff1'], dark: ['#f0a3b0', '#e07f91', '#33191f', '#561a27']},
	green: {name: 'Green', light: ['#1c5e3a', '#2f8a58', '#eef6f1'], dark: ['#8fd6ac', '#62c18b', '#16291f', '#14442a']},
	navy: {name: 'Navy', light: ['#14315c', '#9a7418', '#eef2f8'], dark: ['#a9c4f0', '#e0b84e', '#17202f', '#102544']},
	rust: {name: 'Rust', light: ['#8a3d12', '#b85f2b', '#faf1ea'], dark: ['#f2b08a', '#e08f5f', '#33211a', '#5c2a0e']},
	crimson: {name: 'Crimson', light: ['#97102a', '#c4223d', '#f8f1ec'], dark: ['#ff9dab', '#ef6479', '#2b1c1d', '#6a0f21']},
	plum: {name: 'Plum', light: ['#4d1f6b', '#8b47ad', '#f5f1f8'], dark: ['#d3aeea', '#b384d4', '#241c2c', '#38174f']},
	blue: {name: 'Blue', light: ['#0a548a', '#1478b8', '#eef5fa'], dark: ['#8fc8f0', '#58a8e2', '#16222c', '#093a5e']},
	olive: {name: 'Olive', light: ['#4a5512', '#7a8a1f', '#f4f6ea'], dark: ['#c9d97a', '#a9bf3f', '#222812', '#3a4510']},
	slate: {name: 'Slate', light: ['#34475a', '#5f7a93', '#eff2f5'], dark: ['#b4c6d8', '#8fa9c2', '#1b2229', '#2a3a4a']},
	ochre: {name: 'Ochre', light: ['#7a4f00', '#b57a0c', '#faf4e8'], dark: ['#f0c778', '#dba33a', '#2a2113', '#583a00']},
};

export const colourOf = (journal) => (Object.hasOwn(COLOURS, journal.about?.colour ?? '')
	? journal.about.colour : LOOKS[lookOf(journal)]?.colour ?? 'teal');

/** The style rules that give the site its journal's colour */
export function colourRules(journal) {
	const {light, dark} = COLOURS[colourOf(journal)];
	return `
:root{--deep:${light[0]};--bright:${light[1]};--mist:${light[2]};--band:${light[0]}}
@media (prefers-color-scheme:dark){:root{--deep:${dark[0]};--bright:${dark[1]};--mist:${dark[2]};--band:${dark[3]}}}
@media print{:root{--deep:#000;--bright:#555;--mist:#fff}}
`;
}

/** How a drawn cover looks, on the public website and in the app */
export const COVER_CSS = `.cover{display:block;width:100%;height:auto;border-radius:1px 2px 2px 1px;font-family:"Adobe Garamond Pro",Garamond,"EB Garamond","Baskerville Old Face",Baskerville,"Libre Baskerville","Palatino Linotype","Book Antiqua",Georgia,serif;
  box-shadow:1px 0 0 #e6dcc4,2px 1px 0 #cdc1a4,3px 1px 0 #ece3cd,4px 2px 0 #b9ac8e,0 22px 34px -18px rgb(25 15 5 / .6),0 4px 10px -4px rgb(25 15 5 / .35)}
.cover.art{box-shadow:0 22px 34px -18px rgb(10 10 20 / .55),0 3px 10px -3px rgb(10 10 20 / .3),0 0 0 1px rgb(0 0 0 / .07)}
.cover.art .masthead{font-weight:700;letter-spacing:-.02em}.cover.art .coverline{font-weight:700}.cover.art .dateline{font-family:var(--sans);font-weight:600}
.cover:not(.art) .paper{fill:#f2e9d3}.cover .frame{fill:none;stroke:var(--band)}.cover .rule,.cover .hair,.cover .strip{fill:var(--band)}
.cover:not(.art) text{fill:#241d14}.cover:not(.art) .name{fill:var(--band);font-weight:700;letter-spacing:.04em}.cover:not(.art) .onstrip{fill:#f7f0dd;font-weight:600}
.cover:not(.art) .head{fill:var(--band);font-weight:700;letter-spacing:.28em}.cover:not(.art) .person{font-style:italic;fill:#5b4e3c}.cover:not(.art) .small{letter-spacing:.12em;fill:#4a3f30}
.cover .age{fill:#8a5a1c;stroke:#8a5a1c;opacity:.09}.cover .age circle{stroke:none}
.cover .spine{fill:#3b2a12;opacity:.16}.cover .gleam{fill:#fff;opacity:.35}
`;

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

/** Volume numbers as older journals printed them; anything else is left as it is */
function roman(value) {
	let n = Number(value);
	if (!Number.isInteger(n) || n < 1 || n > 3999) return value;
	return [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'],
		[40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].reduce((out, [size, mark]) => {
		const times = Math.floor(n / size);
		n -= times * size;
		return out + mark.repeat(times);
	}, '');
}

/** At most so many lines, with a mark where words were left off */
function fit(text, width, most) {
	const all = lines(text, width);
	const kept = all.slice(0, most).map((line) => (line.length > width ? `${line.slice(0, width - 1)}…` : line));
	if (all.length > most) kept[most - 1] = `${kept[most - 1].slice(0, width - 1).replace(/\s+\S*$/, '')}…`;
	return kept;
}

/** The kinds of cover a journal can choose between; "look" only with a look */
export const COVERS = {look: 'Made for the look', art: 'Illustrated', classic: 'Classic printed'};
export const coverOf = (journal) => {
	const chosen = journal.about?.cover;
	if (lookOf(journal) && chosen !== 'art' && chosen !== 'classic') return 'look';
	return chosen === 'classic' ? 'classic' : 'art';
};
/**
 * A cover for one issue, from the journal's records.
 * @param {(value: string) => string} escape  makes text safe to place in the page
 */
export function cover(journal, issue, escape) {
	const kind = coverOf(journal);
	if (kind === 'look') return lookCover(lookOf(journal), journal, issue, escape, COLOURS[colourOf(journal)].light);
	return (kind === 'classic' ? classic : illustrated)(journal, issue, escape);
}

const monthOf = (issue) => new Date(Math.max(...issue.articles.map((a) => new Date(a.published_at).getTime())))
	.toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const labelOf = (issue) => [issue.volume && `Volume ${issue.volume}`, issue.number && `issue ${issue.number}`]
	.filter(Boolean).join(', ') || issue.title;

/** A modern cover: the name, the date line, a picture and one cover line */
function illustrated(journal, issue, escape) {
	const label = labelOf(issue);
	const month = monthOf(issue);
	// Neighbouring issues get different pictures and colours
	const turn = (Number.parseInt(issue.volume, 10) || 0) * 12 + (Number.parseInt(issue.number, 10) || 0);
	const next = random(`${journal.name} ${label}`);
	const palette = PALETTES[turn % PALETTES.length];
	const [ground, ink] = palette;
	const art = STYLES[turn % STYLES.length](next, palette);
	const text = (kind, x, y, size, words, anchor = 'start') =>
		`<text class="${kind}" x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="${ink}">${escape(words)}</text>`;
	let size = 38;
	let title = lines(journal.name, 14);
	if (title.length > 2 || title.some((line) => line.length > 14)) {
		size = 28;
		title = fit(journal.name, 20, 3);
	}
	const numbers = [issue.volume && `Vol. ${issue.volume}`, issue.number && `No. ${issue.number}`]
		.filter(Boolean).join('  ');
	// The issue's own title where it has one, otherwise its first article
	const about = fit(issue.title || issue.articles[0]?.title || '', 36, 2);
	const rule = (y) => `<rect x="16" y="${y}" width="268" height=".8" fill="${ink}" opacity=".7"/>`;
	return `<svg class="cover art" viewBox="0 0 300 400" role="img" aria-label="${escape(`Cover: ${label}, ${month}`)}">
<rect width="300" height="400" fill="${ground}"/>
<svg x="0" y="0" width="300" height="400" viewBox="0 0 300 400">${art}</svg>
<rect width="300" height="${40 + title.length * size * 1.02}" fill="${ground}" opacity=".9"/>
<rect y="${about.length > 1 ? 336 : 352}" width="300" height="${about.length > 1 ? 64 : 48}" fill="${ground}" opacity=".94"/>
${text('dateline', 16, 17, 9, month)}${text('dateline', 284, 17, 9, numbers, 'end')}${rule(23)}
${title.map((line, i) => text('masthead', 15, 26 + (i + 1) * size * 0.98, size, line)).join('')}
${rule(about.length > 1 ? 346 : 362)}
${about.map((line, i) => text('coverline', 16, (about.length > 1 ? 367 : 383) + i * 17, 15, line)).join('')}
<rect width="5" height="400" fill="#000" opacity=".12"/>
</svg>`;
}

/**
 * A cover for one issue in the manner of an old printed journal, with that
 * issue's own contents on the front. Everything on it comes from the journal's
 * records; no picture is invented.
 * @param {(value: string) => string} escape  makes text safe to place in the page
 */
function classic(journal, issue, escape) {
	const newest = new Date(Math.max(...issue.articles.map((a) => new Date(a.published_at).getTime())));
	const month = newest.toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'});
	const label = [issue.volume && `Volume ${issue.volume}`, issue.number && `issue ${issue.number}`]
		.filter(Boolean).join(', ') || issue.title;
	const text = (kind, x, y, size, words, anchor = 'middle') =>
		`<text class="${kind}" x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}">${escape(words)}</text>`;
	const rule = (y, kind = 'rule') => `<rect class="${kind}" x="26" y="${y}" width="248" height="${kind === 'rule' ? 2 : 0.7}"/>`;
	const flourish = (y) => `<path class="rule" d="M88 ${y}h50v.8h-50zM162 ${y}h50v.8h-50zM150 ${y - 4}l5 4.4-5 4.4-5-4.4z"/>`;

	const parts = [];
	// The name, as large as its length allows
	let name = String(journal.name).toUpperCase();
	let y = 36;
	if (name.startsWith('THE ')) {
		parts.push(text('small', 150, y, 10, 'THE'));
		name = name.slice(4);
		y += 6;
	}
	let size = 24;
	let title = lines(name, 16);
	if (title.length > 3 || title.some((line) => line.length > 16)) {
		size = 18;
		title = fit(name, 22, 4);
	}
	for (const line of title) {
		y += size * 1.08;
		parts.push(text('name', 150, y, size, line));
	}
	y += 14;
	parts.push(flourish(y));
	// Volume, month and number between two rules
	y += 12;
	parts.push(rule(y), `<rect class="strip" x="26" y="${y + 4}" width="248" height="19"/>`);
	if (issue.volume) parts.push(text('onstrip', 34, y + 17, 10, `Vol. ${roman(issue.volume)}`, 'start'));
	parts.push(text('onstrip', 150, y + 17, 10, month));
	if (issue.number) parts.push(text('onstrip', 266, y + 17, 10, `No. ${issue.number}`, 'end'));
	parts.push(rule(y + 25));
	y += 44;
	parts.push(text('head', 150, y, 11, 'CONTENTS'));
	y += 8;
	// As many articles as there is room for, in page order
	let listed = 0;
	for (const article of issue.articles) {
		const words = fit(article.title, 41, 2);
		const height = words.length * 11.5 + 17;
		const more = listed < issue.articles.length - 1;
		if (y + height > (more ? 338 : 351)) break;
		for (const line of words) {
			y += 11.5;
			parts.push(text('entry', 30, y, 9.8, line, 'start'));
		}
		y += 10.5;
		const people = `${article.authors[0] ?? ''}${article.authors.length > 1 ? ' and others' : ''}`;
		parts.push(text('person', 30, y, 8.4, fit(people, 40, 1)[0] ?? '', 'start'));
		if (article.first_page) parts.push(text('entry', 270, y, 9, article.first_page, 'end'));
		y += 6.5;
		listed += 1;
	}
	const left = issue.articles.length - listed;
	if (left > 0) {
		parts.push(text('person', 150, y + 11, 8.8,
			listed ? `and ${left} further ${left === 1 ? 'article' : 'articles'}` : `${left} ${left === 1 ? 'article' : 'articles'}`));
	}
	const publisher = String(journal.about?.publisher ?? '').split('\n')[0].trim();
	parts.push(rule(355, 'hair'));
	if (publisher) parts.push(text('small', 150, 367, 7.8, fit(publisher.toUpperCase(), 44, 1)[0]));
	if (journal.issn) parts.push(text('small', 150, publisher ? 377 : 371, 7.2, `ISSN ${journal.issn}`));

	// The freckles and worn edges of old paper, placed differently on each issue
	let seed = [...label].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 233280, 7);
	const next = (limit) => {
		seed = (seed * 9301 + 49297) % 233280;
		return Math.round((seed / 233280) * limit * 10) / 10;
	};
	const freckles = Array.from({length: 26}, () =>
		`<circle cx="${next(300)}" cy="${next(400)}" r="${0.3 + next(1.1)}"/>`).join('');

	return `<svg class="cover" viewBox="0 0 300 400" role="img" aria-label="${escape(`Cover: ${label}, ${month}`)}">
<rect class="paper" width="300" height="400"/>
<g class="age">${freckles}<rect width="300" height="400" fill="none" stroke-width="22"/><rect width="300" height="400" fill="none" stroke-width="9"/></g>
<rect class="frame" x="14" y="12" width="274" height="376" stroke-width="1.8"/><rect class="frame" x="18.5" y="16.5" width="265" height="367" stroke-width=".6"/>
${parts.join('\n')}
<rect class="spine" width="7" height="400"/><rect class="gleam" x="7" width="2.5" height="400"/>
</svg>`;
}
