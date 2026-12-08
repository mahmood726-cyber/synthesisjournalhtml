// The covers of eight more looks. Each is drawn from shapes and from the journal's
// own records: its name, the issue's volume, number and month, and how many
// articles it holds. The same issue always gets the same cover. Bars and blocks
// stand for text and claim nothing about any article.
import {random} from './cover-art.js';

const n = (value) => Math.round(value * 10) / 10;

/**
 * @param {object} kit  the helpers of cover-looks.js: pen, sized, frame, monthOf, numbersOf, turnOf, inkOn
 * @returns {Record<string, (journal: object, issue: object, escape: Function, colours: string[]) => string>}
 */
export function moreCovers({pen, sized, frame, monthOf, numbersOf, turnOf, inkOn, wordsOf}) {
	const seed = (journal, issue, kind) => random(`${journal.name} ${numbersOf(issue)} ${kind}`);
	const heading = (text, journal, x, y, width, sizes, wide, rows, fill, {anchor = 'start', kind = 'c-name', gap = 1.05} = {}) => {
		const name = sized(journal.name, width, sizes, wide, rows);
		const out = [];
		let at = y;
		for (const line of name.lines) {
			at += name.size * gap;
			out.push(text(kind, x, at, name.size, fill, line, {anchor, width, wide: name.wide}));
		}
		return {out, end: at};
	};

	/** A ruled table: the contents as a ledger, page numbers and bars for titles */
	function ledger(journal, issue, escape, [deep]) {
		const {text, box} = pen(escape);
		const ink = '#18201b';
		const next = seed(journal, issue, 'ledger');
		const parts = [box(0, 0, 300, 400, '#f6f8f5'), box(0, 0, 300, 10, deep)];
		const {out, end} = heading(text, journal, 24, 24, 252, [31, 28, 25, 22, 19], 0.58, 3, ink);
		parts.push(...out);
		let y = end + 10;
		parts.push(box(24, y, 252, 2.6, ink), box(24, y + 5, 252, 0.8, ink));
		y += 22;
		parts.push(text('c-folio', 24, y, 9.6, ink, numbersOf(issue)), text('c-folio', 276, y, 9.6, ink, monthOf(issue), {anchor: 'end'}));
		y += 12;
		const rows = Math.min(issue.articles.length, Math.floor((366 - y) / 21), 12);
		for (let i = 0; i < rows; i += 1) {
			const a = issue.articles[i];
			y += 21;
			if (a.first_page) parts.push(text('c-page', 52, y, 9.4, ink, a.first_page, {anchor: 'end'}));
			parts.push(box(62, y - 7.5, 70 + next() * 120, 6.2, ink, ' opacity=".72"'), box(62, y + 2, 40 + next() * 80, 3.4, ink, ' opacity=".28"'),
				`<line x1="24" y1="${n(y + 8)}" x2="276" y2="${n(y + 8)}" stroke="${ink}" stroke-width=".7" stroke-dasharray="1 3" opacity=".6"/>`);
		}
		parts.push(box(0, 392, 300, 8, deep));
		return frame('ledger', issue, escape, parts);
	}

	/** A coloured spine with the name running up it, and the issue's number set large beside it */
	function rail(journal, issue, escape, [deep]) {
		const {text, box} = pen(escape);
		const ink = '#13222a';
		const parts = [box(0, 0, 300, 400, '#fbfcfc'), box(0, 0, 84, 400, deep)];
		const name = sized(journal.name, 340, [27, 24, 21, 18, 15], 0.58, 1);
		// Turned to run up the spine; a name of wide letters is narrowed to the height there is
		parts.push(`<g transform="rotate(-90 52 372)">${text('c-name', 52, 372, name.size, '#ffffff', name.lines[0] ?? '', {width: 340, wide: 0.58})}</g>`);
		const number = String(issue.number || issue.volume || '').slice(0, 3);
		if (number) parts.push(text('c-num', 104, 190, number.length > 1 ? 120 : 160, deep, number, {width: 176, wide: 0.6}));
		parts.push(box(104, 214, 172, 3, ink));
		if (issue.volume) parts.push(text('c-meta', 104, 242, 15, ink, `${wordsOf(issue).volume} ${issue.volume}`));
		if (issue.number) parts.push(text('c-meta', 104, 264, 15, ink, `${wordsOf(issue).Issue} ${issue.number}`));
		parts.push(text('c-meta', 104, 372, 13, ink, monthOf(issue), {width: 176}));
		return frame('rail', issue, escape, parts);
	}

	/** Letters too large for the page, in black, over one hard stripe */
	function poster(journal, issue, escape, [, bright]) {
		const {text, box} = pen(escape);
		const parts = [box(0, 0, 300, 400, '#ffffff'), box(0, 0, 300, 12, '#000000')];
		const {out} = heading(text, journal, 18, 20, 266, [72, 62, 53, 46, 40, 34, 29], 0.46, 4, '#000000', {gap: 0.94});
		parts.push(...out);
		parts.push(box(0, 318, 300, 82, bright));
		const on = inkOn(bright);
		parts.push(text('c-meta', 18, 352, 24, on, numbersOf(issue) || monthOf(issue), {width: 264, wide: 0.55}),
			text('c-meta', 18, 382, 15, on, monthOf(issue), {width: 264}));
		return frame('poster', issue, escape, parts);
	}

	/** A notebook's cover: squared paper under a label, an elastic band at the edge */
	function notebook(journal, issue, escape, [deep, bright]) {
		const {text, box} = pen(escape);
		const ink = '#1b2230';
		const parts = [box(0, 0, 300, 400, deep)];
		for (let x = 20; x < 300; x += 20) parts.push(box(x, 0, 0.8, 400, '#ffffff', ' opacity=".1"'));
		for (let y = 20; y < 400; y += 20) parts.push(box(0, y, 300, 0.8, '#ffffff', ' opacity=".1"'));
		parts.push(box(236, 0, 14, 400, '#000000', ' opacity=".4"'), box(40, 96, 190, 206, '#f4f6fb'), box(40, 96, 190, 8, bright));
		const {out, end} = heading(text, journal, 56, 108, 158, [24, 21, 19, 17, 15], 0.58, 4, ink);
		parts.push(...out);
		let y = end + 14;
		for (let i = 0; i < 3 && y < 280; i += 1, y += 17) parts.push(box(56, y, 158, 0.8, ink, ' opacity=".35"'));
		parts.push(text('c-meta', 56, 284, 11, ink, numbersOf(issue), {width: 158}));
		parts.push(`<polygon points="26,86 62,86 44,108" fill="#ffffff" opacity=".55"/>`);
		parts.push(text('c-meta', 40, 340, 12, '#ffffff', monthOf(issue), {width: 190}));
		return frame('notebook', issue, escape, parts);
	}

	/** Dots down a line, one for each article, each with its day's bars beside it */
	function stream(journal, issue, escape, [deep, bright]) {
		const {text, box, disc} = pen(escape);
		const ink = '#1f2022';
		const next = seed(journal, issue, 'stream');
		const parts = [box(0, 0, 300, 400, '#ffffff')];
		const {out, end} = heading(text, journal, 24, 22, 252, [28, 25, 22, 19, 17], 0.58, 3, ink, {kind: 'c-name'});
		parts.push(...out);
		const top = end + 22;
		const dots = Math.min(Math.max(issue.articles.length, 1), 7);
		const step = (350 - top) / dots;
		parts.push(box(59, top - 8, 2, 350 - top + 8, '#cdd1d6'));
		for (let i = 0; i < dots; i += 1) {
			const y = top + step * i + 10;
			parts.push(box(24, y - 3, 22, 5.5, ink, ' opacity=".28"'), disc(60, y, 7.5, i === 0 ? deep : bright, ' stroke="#ffffff" stroke-width="3"'),
				box(86, y - 7, 70 + next() * 130, 7, ink, ' opacity=".7"'), box(86, y + 4, 40 + next() * 90, 4, ink, ' opacity=".25"'));
		}
		parts.push(text('c-meta', 24, 384, 11.5, ink, `${numbersOf(issue)}   ${monthOf(issue)}`.trim(), {width: 252}));
		return frame('stream', issue, escape, parts);
	}

	/** Two close columns of short entries under a slim head */
	function digest(journal, issue, escape, [deep, bright]) {
		const {text, box} = pen(escape);
		const ink = '#1a1d1f';
		const next = seed(journal, issue, 'digest');
		const parts = [box(0, 0, 300, 400, '#fafafa'), box(0, 0, 300, 74, deep)];
		const name = sized(journal.name, 264, [22, 20, 18, 16, 14], 0.58, 2);
		let y = 12;
		for (const line of name.lines) {
			y += name.size * 1.1;
			parts.push(text('c-name', 18, y, name.size, '#ffffff', line, {width: 264, wide: name.wide}));
		}
		for (let column = 0; column < 2; column += 1) {
			let at = 96;
			const x = 18 + column * 140;
			while (at < 352) {
				parts.push(box(x, at, 100 + next() * 20, 6.4, ink, ' opacity=".78"'), box(x, at + 10, 124, 3, ink, ' opacity=".26"'),
					box(x, at + 17, 70 + next() * 44, 3, ink, ' opacity=".26"'), box(x, at + 24, 90 + next() * 30, 3, bright));
				at += 40;
			}
		}
		parts.push(text('c-meta', 18, 384, 11, ink, `${numbersOf(issue)}   ${monthOf(issue)}`.trim(), {width: 264}));
		return frame('digest', issue, escape, parts);
	}

	/** A title page: a double frame, a centred italic name and a small ornament */
	function lecture(journal, issue, escape, [deep]) {
		const {text, box} = pen(escape);
		const ink = '#262021';
		const parts = [box(0, 0, 300, 400, '#fcfbfa'),
			`<rect x="18" y="18" width="264" height="364" fill="none" stroke="${ink}" stroke-width="1.4"/>`,
			`<rect x="24" y="24" width="252" height="352" fill="none" stroke="${ink}" stroke-width=".6"/>`];
		const {out, end} = heading(text, journal, 150, 66, 212, [31, 28, 25, 22, 19], 0.58, 4, ink, {anchor: 'middle'});
		parts.push(...out);
		const y = Math.max(end + 24, 190);
		parts.push(box(120, y, 60, 1, ink), `<polygon points="150,${n(y - 7)} 157,${n(y + 0.5)} 150,${n(y + 8)} 143,${n(y + 0.5)}" fill="${deep}"/>`);
		if (issue.volume) parts.push(text('c-folio', 150, y + 36, 14, ink, `${wordsOf(issue).volume} ${issue.volume}`, {anchor: 'middle'}));
		if (issue.number) parts.push(text('c-folio', 150, y + 56, 14, ink, `${wordsOf(issue).Number} ${issue.number}`, {anchor: 'middle'}));
		parts.push(text('c-folio', 150, 350, 13, ink, monthOf(issue), {anchor: 'middle', width: 220}));
		return frame('lecture', issue, escape, parts);
	}

	/** A board of squares, like the index of a map; one holds the issue's number */
	function atlas(journal, issue, escape, [deep, bright, mist]) {
		const {text, box} = pen(escape);
		const ink = '#14202b';
		const turn = turnOf(issue);
		const parts = [box(0, 0, 300, 400, '#ffffff'), box(0, 0, 300, 5, ink)];
		const {out, end} = heading(text, journal, 24, 20, 252, [28, 25, 22, 19, 17], 0.58, 3, ink);
		parts.push(...out);
		const top = end + 20;
		const rows = 4;
		const high = Math.floor((372 - top) / rows) - 6;
		const fills = [deep, mist, bright, '#d6dee6'];
		const marked = turn % 12;
		for (let i = 0; i < 12; i += 1) {
			const x = 24 + (i % 3) * 86;
			const y = top + Math.floor(i / 3) * (high + 6);
			const fill = i === marked ? deep : fills[(i * 5 + turn) % 4 === 0 ? 1 : (i * 7 + turn) % 4];
			parts.push(box(x, y, 80, high, fill));
			if (i === marked) parts.push(text('c-meta', x + 8, y + high - 10, 12, '#ffffff', numbersOf(issue) || monthOf(issue), {width: 66}));
		}
		parts.push(text('c-meta', 24, 390, 10.5, ink, monthOf(issue), {width: 252}));
		return frame('atlas', issue, escape, parts);
	}

	return {ledger, rail, poster, notebook, stream, digest, lecture, atlas};
}

const MONO = 'ui-monospace,"Cascadia Mono",Consolas,Menlo,monospace';
const SLAB = 'Rockwell,"Roboto Slab","Sitka Text",Cambria,Georgia,serif';
const PALATINO = '"Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L","Iowan Old Style",Georgia,serif';
const CHARTER = 'Charter,"Bitstream Charter","Sitka Text",Cambria,Georgia,serif';
const HUMANIST = 'Candara,Corbel,"Gill Sans","Gill Sans MT","Segoe UI",system-ui,sans-serif';
const TREBUCHET = '"Trebuchet MS","Gill Sans","Gill Sans MT",Candara,"Segoe UI",system-ui,sans-serif';
const SEGOE = '"Segoe UI Variable Display","Segoe UI","Avenir Next",Seravek,system-ui,sans-serif';
const HEAVY = 'Bahnschrift,"Avenir Next Condensed","Roboto Condensed","Franklin Gothic Medium","Arial Narrow",sans-serif';

/** How the covers of the eight looks are lettered */
export const MORE_COVER_CSS = `.cover:is(.lc-ledger,.lc-rail,.lc-poster,.lc-notebook,.lc-stream,.lc-digest,.lc-lecture,.lc-atlas){border-radius:1px}
.lc-ledger{font-family:${CHARTER}}.lc-ledger .c-name{font-weight:600}.lc-ledger :is(.c-folio,.c-page){font-family:${MONO}}
.lc-rail{font-family:${SEGOE}}.lc-rail .c-name{font-weight:650}.lc-rail .c-num{font-weight:300}.lc-rail .c-meta{font-weight:600}
.lc-poster{font-family:${HEAVY}}.lc-poster .c-name{font-weight:800;letter-spacing:-.02em}.lc-poster .c-meta{font-weight:800}
.lc-notebook{font-family:${SLAB}}.lc-notebook .c-name{font-weight:700}.lc-notebook .c-meta{font-family:${MONO}}
.lc-stream{font-family:${SEGOE}}.lc-stream .c-name{font-weight:400}.lc-stream .c-meta{font-weight:500}
.lc-digest{font-family:${TREBUCHET}}.lc-digest .c-name{font-weight:700}.lc-digest .c-meta{font-weight:600}
.lc-lecture{font-family:${PALATINO}}.lc-lecture .c-name{font-weight:600;font-style:italic}.lc-lecture .c-folio{font-style:italic}
.lc-atlas{font-family:${HUMANIST}}.lc-atlas .c-name{font-weight:700}.lc-atlas .c-meta{font-weight:700}
`;
