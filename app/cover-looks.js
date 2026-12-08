// The covers that belong to the website's looks, and the pictures the picture
// magazine puts beside its articles. All of it is drawn here from shapes and the
// journal's own records. The same issue always gets the same cover, and the
// pictures decorate and claim nothing about the articles.
import {PALETTES, random} from './cover-art.js';
import {issueDate} from './issues.js';
import {moreCovers, MORE_COVER_CSS} from './cover-looks-more.js';
import {medicalCovers, medicalCoverCss} from './cover-looks-medical.js';
import {SPECS} from './look-specs.js';

const n = (value) => Math.round(value * 10) / 10;

/** Words broken into lines of at most `most` characters, where words allow */
function wrap(text, most) {
	const out = [''];
	for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
		const at = out.length - 1;
		if (!out[at]) out[at] = word;
		else if (out[at].length + word.length < most) out[at] += ` ${word}`;
		else out.push(word);
	}
	return out;
}

/** At most so many lines, with a mark where words were left off */
function clip(text, most, rows) {
	const all = wrap(text, most);
	const kept = all.slice(0, rows).map((line) => (line.length > most ? `${line.slice(0, most - 1)}…` : line));
	if (all.length > rows) kept[rows - 1] = `${kept[rows - 1].slice(0, most - 1).replace(/\s+\S*$/, '')}…`;
	return kept;
}

/**
 * The largest of these sizes at which the words fit; `wide` is the usual width of
 * a letter as a share of the size
 */
function sized(text, width, sizes, wide, rows) {
	for (const size of sizes) {
		const most = Math.floor(width / (size * wide));
		let lines = wrap(text, most);
		if (lines.length > rows || lines.some((line) => line.length > most)) continue;
		// Lines of much the same length, without needing more of them
		for (let narrow = most - 1; narrow > 4; narrow -= 1) {
			const next = wrap(text, narrow);
			if (next.length > lines.length || next.some((line) => line.length > narrow)) break;
			lines = next;
		}
		return {size, lines, wide};
	}
	const size = sizes.at(-1);
	return {size, lines: clip(text, Math.floor(width / (size * wide)), rows), wide};
}

/** The words a cover uses, in the language of the site it belongs to; the digits stay as they are */
const WORDS = {
	en: {vol: 'Vol.', no: 'No.', volume: 'Volume', issue: 'issue', Issue: 'Issue', Number: 'Number', cover: 'Cover', locale: 'en-GB'},
	fr: {vol: 'Vol.', no: 'n°', volume: 'Volume', issue: 'numéro', Issue: 'Numéro', Number: 'Numéro', cover: 'Couverture', locale: 'fr-FR'},
	pt: {vol: 'Vol.', no: 'n.º', volume: 'Volume', issue: 'número', Issue: 'Número', Number: 'Número', cover: 'Capa', locale: 'pt-PT'},
	ar: {vol: 'المجلد', no: 'العدد', volume: 'المجلد', issue: 'العدد', Issue: 'العدد', Number: 'العدد', cover: 'غلاف', locale: 'ar-u-nu-latn'},
};
const wordsOf = (issue) => WORDS[issue.lang] ?? WORDS.en;
const monthOf = (issue) => issueDate(issue)?.toLocaleDateString(wordsOf(issue).locale, {month: 'long', year: 'numeric', timeZone: 'UTC'}) ?? '';
const labelOf = (issue) => [issue.volume && `${wordsOf(issue).volume} ${issue.volume}`, issue.number && `${wordsOf(issue).issue} ${issue.number}`]
	.filter(Boolean).join(', ') || issue.title;
const numbersOf = (issue) => [issue.volume && `${wordsOf(issue).vol} ${issue.volume}`, issue.number && `${wordsOf(issue).no} ${issue.number}`]
	.filter(Boolean).join('  ');
/** Neighbouring issues get different arrangements */
const turnOf = (issue) => (Number.parseInt(issue.volume, 10) || 0) * 12 + (Number.parseInt(issue.number, 10) || 0);
const publisherOf = (journal) => String(journal.about?.publisher ?? '').split('\n')[0].trim();

/** How light a colour looks, from 0 to 1, to choose black or white words on it */
function light(colour) {
	const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16) / 255)
		.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const inkOn = (colour) => (1.05 / (light(colour) + 0.05) >= (light(colour) + 0.05) / 0.06 ? '#ffffff' : '#111418');

/**
 * How wide a line is likely to be, in letters of ordinary width: capitals and a
 * few letters take more room, others less
 */
const letters = (words) => [...String(words)].reduce((sum, c) => sum + (/[MW@]/.test(c) ? 1.8
	: /[mw]/.test(c) ? 1.5 : /\p{Lu}/u.test(c) ? 1.3 : /[ ijlI.,:;'’!|]/.test(c) ? 0.55 : /[frt()]/.test(c) ? 0.75 : 1), 0);

/** The tools each cover draws with */
function pen(escape) {
	const text = (kind, x, y, size, fill, words, {anchor = 'start', width = 0, wide = 0.55} = {}) =>
		`<text class="${kind}" x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}"${
			anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${
			// A line that may not fit its place is narrowed to it
			width && letters(words) * size * wide > width ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : ''
		}>${escape(words)}</text>`;
	const box = (x, y, w, h, fill, extra = '') => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"${extra}/>`;
	const disc = (x, y, r, fill, extra = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"${extra}/>`;
	return {text, box, disc};
}

const frame = (kind, issue, escape, parts) => `<svg class="cover art lc-${kind}" viewBox="0 0 300 400" role="img" aria-label="${
	escape(`${wordsOf(issue).cover}: ${[labelOf(issue), monthOf(issue)].filter(Boolean).join(', ')}`)}">
${parts.filter(Boolean).join('\n')}
<rect width="4" height="400" fill="#000" opacity=".1"/>
</svg>`;

/** The weekly: a white front that carries the issue's own contents by kind */
function weekly(journal, issue, escape, [deep]) {
	const {text, box} = pen(escape);
	const ink = '#1b1a19';
	const parts = [box(0, 0, 300, 400, '#fffefb'), box(0, 0, 300, 9, deep)];
	const name = sized(journal.name, 258, [33, 29, 26, 23, 20, 18], 0.5, 3);
	let y = 18;
	for (const line of name.lines) {
		y += name.size * 1.04;
		parts.push(text('c-name', 150, y, name.size, ink, line, {anchor: 'middle', width: 262, wide: name.wide}));
	}
	y += 11;
	parts.push(box(20, y, 260, 2.4, ink), box(20, y + 4.6, 260, 0.7, ink));
	y += 18;
	if (issue.volume) parts.push(text('c-folio', 20, y, 10.4, ink, `${wordsOf(issue).vol} ${issue.volume}`));
	parts.push(text('c-folio', 150, y, 10.4, ink, monthOf(issue), {anchor: 'middle'}));
	if (issue.number) parts.push(text('c-folio', 280, y, 10.4, ink, `${wordsOf(issue).no} ${issue.number}`, {anchor: 'end'}));
	y += 7;
	parts.push(box(20, y, 260, 0.7, ink));
	y += 5;
	// Contents by kind of article, in page order, as far as there is room
	const kinds = new Map();
	for (const a of issue.articles) {
		const kind = a.section || 'Articles';
		if (!kinds.has(kind)) kinds.set(kind, []);
		kinds.get(kind).push(a);
	}
	// The largest type at which everything fits; spare room is shared between entries
	const floor = 346;
	const heightAt = (size) => [...kinds.values()].reduce((sum, chosen) => sum + 22
		+ chosen.reduce((all, a) => all + clip(a.title, Math.floor(232 / (size * 0.47)), 2).length * size * 1.15 + 13, 0), 0);
	const size = [14.5, 13.4, 12.4, 11.5].find((s) => y + heightAt(s) <= floor) ?? 10.8;
	const spare = Math.max(0, floor - y - heightAt(size));
	const air = Math.min(14, spare / (issue.articles.length + kinds.size));
	const most = Math.floor(232 / (size * 0.47));
	const step = size * 1.15;
	let listed = 0;
	for (const [kind, chosen] of kinds) {
		if (y + 22 + clip(chosen[0].title, most, 2).length * step + 13 > floor + 2) break;
		y += 17 + air;
		parts.push(text('c-kind', 20, y, 11.6, deep, clip(kind, 40, 1)[0] ?? '', {width: 260, wide: 0.56}),
			box(20, y + 4, 260, 0.5, deep));
		y += 5;
		for (const a of chosen) {
			const lines = clip(a.title, most, 2);
			if (y + lines.length * step + 13 > floor + 3) break;
			if (a.first_page) parts.push(text('c-page', 280, y + step + 0.4, 11, deep, a.first_page, {anchor: 'end'}));
			for (const line of lines) {
				y += step;
				parts.push(text('c-entry', 20, y + 0.6, size, ink, line, {width: 236, wide: 0.5}));
			}
			y += 10.4;
			const who = `${a.authors[0] ?? ''}${a.authors.length > 1 ? ' and others' : ''}`;
			parts.push(text('c-who', 20, y + 0.8, 8.8, '#5d554f', clip(who, 52, 1)[0] ?? ''));
			y += 2.6 + air;
			listed += 1;
		}
	}
	const left = issue.articles.length - listed;
	if (left > 0) {
		parts.push(text('c-who', 150, 359, 8.8, '#5d554f',
			listed ? `and ${left} further ${left === 1 ? 'article' : 'articles'}` : `${left} ${left === 1 ? 'article' : 'articles'}`, {anchor: 'middle'}));
	}
	const publisher = publisherOf(journal);
	// A deep foot for the publisher and ISSN; only a rule where the journal has neither
	parts.push(publisher || journal.issn ? box(0, 366, 300, 34, deep) : box(0, 391, 300, 9, deep));
	if (publisher) parts.push(text('c-foot', 150, journal.issn ? 381 : 387, 9, '#fff', clip(publisher, 52, 1)[0], {anchor: 'middle', width: 262, wide: 0.52}));
	if (journal.issn) parts.push(text('c-foot', 150, publisher ? 393 : 387, 8, '#fff', `ISSN ${journal.issn}`, {anchor: 'middle'}));
	return frame('weekly', issue, escape, parts);
}

/** Colour blocks: a heavy nameplate, an arrangement of shapes and one large line */
function blocks(journal, issue, escape, [deep, bright, mist]) {
	const {text, box, disc} = pen(escape);
	const turn = turnOf(issue);
	const next = random(`${journal.name} ${labelOf(issue)} blocks`);
	const parts = [box(0, 0, 300, 400, deep)];
	const name = sized(journal.name, 270, [62, 54, 47, 40, 34, 29, 25], 0.47, 3);
	let y = 8;
	for (const line of name.lines) {
		y += name.size * 0.98;
		parts.push(text('c-name', 15, y, name.size, '#fff', line, {width: 270, wide: name.wide}));
	}
	y += 12;
	parts.push(box(15, y, 270, 1.2, '#fff'));
	parts.push(text('c-meta', 15, y + 14, 10, '#fff', monthOf(issue)), text('c-meta', 285, y + 14, 10, '#fff', numbersOf(issue), {anchor: 'end'}));
	const top = y + 24;
	// The picture: large flat shapes, arranged differently from issue to issue
	const base = 318;
	const tall = base - top;
	const shift = next() * 30;
	const art = [
		() => [box(0, top, 188, tall, bright), disc(188, top + tall * 0.42, 62 + shift / 3, mist),
			box(222, top + tall * 0.55, 78, tall * 0.45, '#fff', ' opacity=".16"')],
		() => [box(112, top, 188, tall, mist), `<path d="M112 ${base}V${n(top + shift)}A${n(tall - shift)} ${n(tall - shift)} 0 0 1 ${n(112 + tall - shift)} ${base}Z" fill="${bright}"/>`,
			box(0, top + tall * 0.2, 80, tall * 0.8, '#fff', ' opacity=".12"')],
		() => [0, 1, 2, 3, 4].map((i) => box(i * 60, top + (((i * 37 + shift * 3) % 90)), 54,
			tall - (((i * 37 + shift * 3) % 90)), [bright, mist, '#fff', bright, mist][i], i === 2 ? ' opacity=".2"' : '')),
		() => [disc(214, top + tall / 2, tall * 0.62, bright), disc(214, top + tall / 2, tall * 0.4, mist),
			disc(214, top + tall / 2, tall * 0.19, deep), box(0, base - 38 - shift, 96, 38 + shift, '#fff', ' opacity=".14"')],
	][turn % 4];
	parts.push(`<svg x="0" y="${n(top)}" width="300" height="${n(tall)}" viewBox="0 ${n(top)} 300 ${n(tall)}">${art().join('')}</svg>`);
	// The cover line, on a white block that overlaps the picture
	const about = sized(issue.title || issue.articles[0]?.title || '', 196, [27, 23, 20, 17], 0.48, 4);
	const high = about.lines.length * about.size * 1.03 + 20;
	parts.push(box(0, base - high, 224, high, '#fff'), box(0, base - high, 6, high, bright));
	about.lines.forEach((line, i) => parts.push(text('c-line', 17, base - high + 6 + (i + 1) * about.size * 1.02, about.size, deep, line, {width: 196, wide: about.wide})));
	parts.push(box(0, base, 300, 82, '#000', ' opacity=".22"'));
	let at = base + 4;
	for (const a of issue.articles.slice(issue.title ? 0 : 1)) {
		const room = Math.floor((386 - at) / 12.6);
		if (room < 1) break;
		const lines = clip(a.title, 52, Math.min(2, room));
		parts.push(box(15, at + 8.5, 7, 7, bright), box(15, at + 8.5, 7, 7, '#fff', ' opacity=".35"'));
		for (const line of lines) {
			at += 12.6;
			parts.push(text('c-also', 29, at + 3.4, 11.2, '#fff', line, {width: 256, wide: 0.47}));
		}
		at += 7;
	}
	if (journal.issn) parts.push(text('c-meta', 285, 391, 7.6, '#fff', `ISSN ${journal.issn}`, {anchor: 'end'}));
	return frame('blocks', issue, escape, parts);
}

/** Summary list: a solid head, a field of dots and the cover story in plain type */
function summary(journal, issue, escape, [deep, bright, mist]) {
	const {text, box, disc} = pen(escape);
	const next = random(`${journal.name} ${labelOf(issue)} dots`);
	const parts = [box(0, 0, 300, 400, '#fff')];
	const name = sized(journal.name, 264, [32, 28, 24, 21, 18], 0.55, 3);
	const head = Math.max(104, 50 + name.lines.length * name.size * 1.12);
	parts.push(box(0, 0, 300, head, deep), box(0, head, 300, 5, bright));
	let y = 13;
	for (const line of name.lines) {
		y += name.size * 1.1;
		parts.push(text('c-name', 18, y, name.size, '#fff', line, {width: 264, wide: name.wide}));
	}
	parts.push(text('c-meta', 18, head - 14, 10, '#fff', `${numbersOf(issue)}${numbersOf(issue) ? '   ' : ''}${monthOf(issue)}`));
	// Dots whose size rises and falls round a few invented centres
	const top = head + 24;
	const bottom = 296;
	const centres = Array.from({length: 3}, (_, i) => [40 + i * 90 + next() * 40, top + 12 + next() * (bottom - top - 24), 26 + next() * 34]);
	const rows = Math.floor((bottom - top) / 19) + 1;
	for (let r = 0; r < rows; r += 1) {
		for (let c = 0; c < 14; c += 1) {
			const x = 22 + c * 19.7;
			const at = top + r * 19;
			const weight = Math.min(1, centres.reduce((sum, [cx, cy, reach]) =>
				sum + Math.exp(-((x - cx) ** 2 + (at - cy) ** 2) / reach ** 2), 0));
			parts.push(disc(x, at, 1.4 + weight * 7.3, weight > 0.68 ? deep : weight > 0.3 ? bright : '#c3c8d1'));
		}
	}
	const featured = issue.articles[0];
	const about = sized(issue.title || featured?.title || '', 264, [22, 19, 17, 15], 0.52, 3);
	let at = 308;
	parts.push(box(18, at, 40, 4, deep));
	at += 6;
	for (const line of about.lines) {
		at += about.size * 1.14;
		parts.push(text('c-line', 18, at, about.size, '#17191d', line, {width: 264, wide: about.wide}));
	}
	if (featured) {
		const under = issue.title ? featured.title : featured.authors.join(', ');
		const room = 392 - at;
		clip(under, 56, room > 30 ? 2 : 1).forEach((line, i) => {
			if (at + 17 + i * 12 <= 394) parts.push(text('c-also', 18, at + 17 + i * 12, 9.8, '#4b525c', line, {width: 264, wide: 0.5}));
		});
	}
	parts.push(`<rect x=".5" y=".5" width="299" height="399" fill="none" stroke="${mist}"/>`);
	return frame('summary', issue, escape, parts);
}

// Pictures for the magazine: [ground, ink, three accents] as in cover-art.js

/** Rings of uneven ground, like the lines of a map or the layers of a cell */
function contours(next, [, ink, a, b, c], w, h) {
	const out = [];
	for (const [i, [cx, cy, reach]] of [[w * (0.6 + next() * 0.25), h * (0.38 + next() * 0.2), Math.max(w, h) * 0.62],
		[w * (0.1 + next() * 0.2), h * (0.72 + next() * 0.2), Math.max(w, h) * 0.34]].entries()) {
		const waves = [[2 + Math.floor(next() * 2), next() * 7], [5, next() * 7], [3, next() * 7]];
		for (let ring = 14; ring > 0; ring -= 1) {
			const r = (reach * ring) / 14;
			const points = Array.from({length: 48}, (_, k) => {
				const angle = (k / 48) * Math.PI * 2;
				const bend = waves.reduce((sum, [count, phase], j) => sum + Math.sin(angle * count + phase + ring * 0.21) * (0.09 / (j + 1)), 1);
				return `${n(cx + Math.cos(angle) * r * bend)} ${n(cy + Math.sin(angle) * r * bend)}`;
			});
			const colour = [a, b, c][(ring + i) % 3];
			out.push(`<path d="M${points.join('L')}Z" fill="${colour}" fill-opacity="${ring % 2 ? 0.18 : 0.05}" stroke="${ring % 4 ? colour : ink}" stroke-width="${ring % 4 ? 1.3 : 0.5}"/>`);
		}
	}
	return out.join('');
}

/** Paths of small bodies round a bright centre */
function orbits(next, [, ink, a, b, c], w, h) {
	const x = w * (0.42 + next() * 0.3);
	const y = h * (0.44 + next() * 0.18);
	const lean = -38 + next() * 76;
	const size = Math.max(w, h);
	const out = [`<circle cx="${n(x)}" cy="${n(y)}" r="${n(size * 0.1)}" fill="${c}"/>`,
		`<circle cx="${n(x)}" cy="${n(y)}" r="${n(size * 0.15)}" fill="${c}" opacity=".24"/>`];
	for (let i = 1; i <= 8; i += 1) {
		const rx = size * (0.12 + i * 0.07);
		const ry = rx * (0.3 + i * 0.02);
		const turn = lean + i * (next() * 9 - 4);
		out.push(`<g transform="rotate(${n(turn)} ${n(x)} ${n(y)})"><ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="none" stroke="${i % 3 ? ink : a}" stroke-width="${i % 3 ? 0.6 : 1.8}" opacity="${n(0.75 - i * 0.045)}"/>`);
		for (let k = 0; k < 1 + (i % 3); k += 1) {
			const angle = next() * Math.PI * 2;
			out.push(`<circle cx="${n(x + Math.cos(angle) * rx)}" cy="${n(y + Math.sin(angle) * ry)}" r="${n(2 + next() * size * 0.022)}" fill="${[a, b, c, ink][(i + k) % 4]}"/>`);
		}
		out.push('</g>');
	}
	return out.join('');
}

/** A honeycomb that brightens toward one place, like tissue under a lens */
function comb(next, [, ink, a, b, c], w, h) {
	const cx = w * (0.3 + next() * 0.5);
	const cy = h * (0.35 + next() * 0.35);
	const r = Math.max(w, h) / 22;
	const out = [];
	for (let row = -1; row * r * 1.5 < h + r; row += 1) {
		for (let col = -1; col * r * 1.732 < w + r; col += 1) {
			const x = col * r * 1.732 + (row % 2 ? r * 0.866 : 0);
			const y = row * r * 1.5;
			const near = Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (Math.max(w, h) * 0.3) ** 2);
			const grow = 0.42 + near * 0.55 + next() * 0.08;
			const points = Array.from({length: 6}, (_, k) => {
				const angle = (k / 6) * Math.PI * 2 + Math.PI / 6;
				return `${n(x + Math.cos(angle) * r * grow)},${n(y + Math.sin(angle) * r * grow)}`;
			}).join(' ');
			const colour = near > 0.7 ? c : near > 0.42 ? b : next() > 0.88 ? ink : a;
			out.push(`<polygon points="${points}" fill="${colour}" opacity="${n(0.28 + near * 0.72)}"/>`);
		}
	}
	return out.join('');
}

/** Broad ribbons that cross and fold */
function ribbons(next, [, ink, a, b, c], w, h) {
	const out = [];
	for (let i = 0; i < 9; i += 1) {
		const from = h * (0.08 + i * 0.11 + next() * 0.08);
		const to = h * (1 - i * 0.1 - next() * 0.12);
		const thick = h * (0.02 + next() * 0.07);
		const one = [w * (0.2 + next() * 0.3), h * next()];
		const two = [w * (0.55 + next() * 0.3), h * next()];
		const colour = [a, b, c, ink][i % 4];
		out.push(`<path d="M-10 ${n(from)}C${n(one[0])} ${n(one[1])} ${n(two[0])} ${n(two[1])} ${n(w + 10)} ${n(to)}v${n(thick)}C${n(two[0])} ${n(two[1] + thick * 2.4)} ${n(one[0])} ${n(one[1] - thick)} -10 ${n(from + thick)}Z" fill="${colour}" opacity="${i % 4 === 3 ? 0.3 : 0.78}"/>`);
	}
	return out.join('');
}

const PICTURES = [orbits, contours, comb, ribbons];

/** The magazine: a picture to the edges, a black head and a large line over it */
function magazine(journal, issue, escape) {
	const {text, box} = pen(escape);
	const turn = turnOf(issue);
	const next = random(`${journal.name} ${labelOf(issue)} magazine`);
	// Deep grounds only, so that white words stay clear on them
	const palette = PALETTES[[1, 2, 3, 4][turn % 4]];
	const name = sized(journal.name, 272, [56, 49, 43, 37, 32, 27, 23], 0.47, 3);
	const head = Math.round(16 + name.lines.length * name.size * 0.98 + 8);
	const parts = [box(0, 0, 300, 400, palette[0]),
		`<svg x="0" y="${head}" width="300" height="${400 - head}" viewBox="0 0 300 ${400 - head}">${PICTURES[turn % PICTURES.length](next, palette, 300, 400 - head)}</svg>`,
		box(0, 0, 300, head, '#000')];
	let y = 8;
	for (const line of name.lines) {
		y += name.size * 0.98;
		parts.push(text('c-name', 150, y, name.size, '#fff', line, {anchor: 'middle', width: 276, wide: name.wide}));
	}
	parts.push(box(0, head, 300, 19, '#fff'),
		text('c-meta', 12, head + 13, 9.4, '#000', monthOf(issue)), text('c-meta', 288, head + 13, 9.4, '#000', numbersOf(issue), {anchor: 'end'}));
	const story = issue.articles[0];
	const about = sized(issue.title || story?.title || '', 272, [34, 29, 25, 21, 18], 0.46, 3);
	const second = issue.title ? story : issue.articles[1];
	const extra = second ? clip(second.title, 52, 2) : [];
	const high = 22 + about.lines.length * about.size * 1.02 + (extra.length ? extra.length * 13 + 10 : 0);
	parts.push(box(0, 400 - high, 300, high, '#000', ' opacity=".8"'));
	let at = 400 - high + 8;
	for (const line of about.lines) {
		at += about.size * 1.02;
		parts.push(text('c-line', 13, at, about.size, '#fff', line, {width: 272, wide: about.wide}));
	}
	if (extra.length) {
		at += 9;
		parts.push(box(13, at - 1, 30, 2.5, palette[4]));
		for (const line of extra) {
			at += 13;
			parts.push(text('c-also', 13, at, 10.6, '#fff', line, {width: 272, wide: 0.5}));
		}
	}
	return frame('magazine', issue, escape, parts);
}

const COVERS = {weekly, blocks, summary, magazine, ...moreCovers({pen, sized, frame, monthOf, numbersOf, turnOf, inkOn, wordsOf}),
	...medicalCovers({pen, sized, frame, monthOf, numbersOf}, SPECS)};

/**
 * One issue's cover in a look's own manner
 * @param {string[]} colours  the journal's colour: deep, bright and tint
 * @param {(value: string) => string} escape  makes text safe to place in the page
 */
export const lookCover = (look, journal, issue, escape, colours) => COVERS[look](journal,
	{...issue, lang: journal.about?.site_language ?? 'en'}, escape, colours);

/**
 * A picture to stand beside one article, drawn from shapes
 * @param {string} words  the same words always give the same picture
 * @param {number} turn  neighbours get different kinds
 */
export function picture(words, turn, {wide = 300, high = 200} = {}) {
	const palette = PALETTES[[1, 3, 0, 2, 5, 4][turn % 6]];
	return `<svg class="drawn" viewBox="0 0 ${wide} ${high}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><rect width="${wide}" height="${high}" fill="${palette[0]}"/>${
		PICTURES[(turn + 1) % PICTURES.length](random(words), palette, wide, high)}</svg>`;
}

const SERIF = '"Sitka Display","Sitka Text","Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif';
const DISPLAY = '"Sitka Banner","Sitka Display","Big Caslon","Iowan Old Style","Palatino Linotype",Georgia,serif';
const HEAVY = 'Bahnschrift,"Avenir Next Condensed","Roboto Condensed","Franklin Gothic Medium","Arial Narrow",sans-serif';
const PLAIN = '"Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,Arial,sans-serif';

/** How the looks' covers are lettered, on the website and in the app */
export const LOOK_COVER_CSS = `${MORE_COVER_CSS}${medicalCoverCss(SPECS)}.cover:is(.lc-weekly,.lc-blocks,.lc-summary,.lc-magazine){border-radius:1px}
.lc-weekly{font-family:${SERIF}}.lc-weekly .c-name{font-weight:600}.lc-weekly .c-folio,.lc-weekly .c-who{font-style:italic}
.lc-weekly .c-kind{font-weight:700;font-style:italic}.lc-weekly .c-page{font-weight:700}
.lc-blocks{font-family:${HEAVY}}.lc-blocks :is(.c-name,.c-line){font-weight:700;font-stretch:semi-condensed}.lc-blocks :is(.c-meta,.c-also){font-weight:600;font-stretch:semi-condensed}
.lc-summary{font-family:${PLAIN}}.lc-summary :is(.c-name,.c-line){font-weight:600}.lc-summary .c-meta{font-weight:600}
.lc-magazine{font-family:${DISPLAY}}.lc-magazine :is(.c-name,.c-line){font-weight:700}.lc-magazine :is(.c-meta,.c-also){font-family:${PLAIN};font-weight:600}
`;
