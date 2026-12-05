// The parts the later looks are built from. A look made of parts says which palette,
// which type, which arrangement of the menu, which arrangement of the contents and
// which style of article head it uses, and the stylesheet is put together from
// them. Like the first twelve, each only states what differs from the standard sheet
// and the journal's colour; white words stand only on --band or black; and nothing
// is loaded from elsewhere: every face named is one a computer has.

// ---- palettes: [paper, ink, soft, rule] for light and for dark screens, from a hue ----

const hex = (n) => Math.round(n).toString(16).padStart(2, '0');
function hsl(h, s, l) {
	const a = s * Math.min(l, 1 - l);
	const f = (n) => {
		const k = (n + h / 30) % 12;
		return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
	};
	return `#${hex(f(0) * 255)}${hex(f(8) * 255)}${hex(f(4) * 255)}`;
}

/**
 * A tinted paper and its words. Lightness is fixed, so every palette keeps the contrast the
 * tests ask for; only the hue and how strongly it tints change.
 */
export function palette(hue, tint = 0.2) {
	return [[hsl(hue, tint * 2.4, 0.965), hsl(hue, tint * 0.8, 0.1), hsl(hue, tint * 0.4, 0.33), hsl(hue, tint * 1.2, 0.84)],
		[hsl(hue, tint * 0.7, 0.075), hsl(hue, tint * 0.4, 0.92), hsl(hue, tint * 0.25, 0.7), hsl(hue, tint * 0.4, 0.22)]];
}

// ---- type: faces every computer has; the first of each stack is the look's own ----

const AR = '"Noto Naskh Arabic","Geeza Pro","Segoe UI"';
const MONO = `ui-monospace,"Cascadia Mono","Cascadia Code",Consolas,"SF Mono",Menlo,"Liberation Mono",monospace`;
const stack = (...faces) => `${faces.join(',')},${AR}`;

export const FACES = {
	charter: {serif: stack('Charter', '"Bitstream Charter"', '"Sitka Text"', 'Cambria', 'Georgia', 'serif'),
		sans: stack('"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '-apple-system', '"Helvetica Neue"', 'Roboto', 'sans-serif')},
	palatino: {serif: stack('"Palatino Linotype"', 'Palatino', '"Book Antiqua"', '"URW Palladio L"', 'Georgia', 'serif'),
		sans: stack('"Gill Sans"', '"Gill Sans MT"', '"Segoe UI"', 'system-ui', 'sans-serif')},
	segoe: {serif: stack('"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '-apple-system', '"Helvetica Neue"', 'Roboto', 'sans-serif'),
		sans: stack('"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '-apple-system', '"Helvetica Neue"', 'Roboto', 'sans-serif')},
	garamond: {serif: stack('"Iowan Old Style"', 'Baskerville', '"Hoefler Text"', 'Garamond', '"EB Garamond"', 'Georgia', 'serif'),
		sans: stack('"Avenir Next"', 'Avenir', '"Segoe UI"', 'system-ui', 'sans-serif')},
	cambria: {serif: stack('Cambria', 'Constantia', '"Sitka Text"', 'Georgia', 'serif'),
		sans: stack('Calibri', 'Candara', '"Segoe UI"', 'system-ui', 'sans-serif')},
	trebuchet: {serif: stack('"Trebuchet MS"', '"Gill Sans"', 'Candara', '"Segoe UI"', 'system-ui', 'sans-serif'),
		sans: stack('"Trebuchet MS"', '"Gill Sans"', 'Candara', '"Segoe UI"', 'system-ui', 'sans-serif')},
	candara: {serif: stack('Candara', 'Corbel', '"Gill Sans"', '"Segoe UI"', 'system-ui', 'sans-serif'),
		sans: stack('Candara', 'Corbel', '"Gill Sans"', '"Segoe UI"', 'system-ui', 'sans-serif')},
	slab: {serif: stack('Rockwell', '"Roboto Slab"', '"Sitka Text"', 'Cambria', 'Georgia', 'serif'),
		sans: stack('"Segoe UI"', 'system-ui', 'sans-serif')},
	condensed: {serif: stack('"Segoe UI"', 'system-ui', 'Roboto', 'sans-serif'),
		sans: stack('Bahnschrift', '"Avenir Next Condensed"', '"Roboto Condensed"', '"Franklin Gothic Medium"', '"Arial Narrow"', 'sans-serif'),
		display: stack('Bahnschrift', '"Avenir Next Condensed"', '"Roboto Condensed"', '"Franklin Gothic Medium"', '"Arial Narrow"', 'sans-serif')},
	typewriter: {serif: stack('"Sitka Text"', 'Charter', 'Cambria', 'Georgia', 'serif'), sans: stack(MONO)},
	verdana: {serif: stack('Georgia', '"Sitka Text"', 'Cambria', 'serif'), sans: stack('Verdana', '"DejaVu Sans"', '"Segoe UI"', 'sans-serif')},
	avenir: {serif: stack('"Avenir Next"', 'Avenir', '"Century Gothic"', '"Segoe UI"', 'system-ui', 'sans-serif'),
		sans: stack('"Avenir Next"', 'Avenir', '"Century Gothic"', '"Segoe UI"', 'system-ui', 'sans-serif')},
};

/** How heavy the headlines are and how the face is spaced, by type */
const HEADLINE = {charter: [600, '-.005em'], palatino: [600, '0'], segoe: [600, '-.01em'], garamond: [600, '0'], cambria: [700, '0'],
	trebuchet: [700, '0'], candara: [700, '-.005em'], slab: [700, '-.005em'], condensed: [800, '-.015em'], typewriter: [700, '0'],
	verdana: [700, '-.01em'], avenir: [600, '-.01em']};

// ---- rules: the line the look draws between things ----

const RULES = {thin: ['1px', 'solid'], double: ['4px', 'double'], thick: ['3px', 'solid'], dotted: ['2px', 'dotted'], hair: ['1px', 'dotted']};

const tokens = ([[paper, ink, soft, rule], [darkPaper, darkInk, darkSoft, darkRule]], faces, ruleKey, radius) => {
	const f = FACES[faces];
	const [rw, rs] = RULES[ruleKey];
	const display = f.display ?? f.serif;
	return `
:root{--paper:${paper};--ink:${ink};--soft:${soft};--rule:${rule};--serif:${f.serif};--sans:${f.sans};--display:${display};--rw:${rw};--rs:${rs};--rad:${radius}}
@media (prefers-color-scheme:dark){:root{--paper:${darkPaper};--ink:${darkInk};--soft:${darkSoft};--rule:${darkRule}}}
`;
};

// ---- the menu and nameplate: how the top of every page is arranged ----

const BAND_PAPER = `.band{background:var(--paper);color:var(--ink);border-block-end:var(--rw) var(--rs) var(--ink)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.folio a{color:var(--soft)}.folio{color:var(--soft)}
.top nav a[aria-current]{box-shadow:inset 0 -3px var(--deep);font-weight:650}`;

export const MASTS = {
	// A small nameplate on the left, the menu to its right
	bar: () => `${BAND_PAPER}
.top,.top.front{align-items:baseline;padding-block:1rem 0;gap:.1rem 2rem}
.top .name,.top.front .name{max-width:none;padding-block:0 .3rem;font:600 1.5rem/1.2 var(--display);letter-spacing:0}
.top nav{margin-inline-start:auto;gap:0 1.3rem;font-size:.9rem}
.top nav a{padding-block:.5rem .6rem}
.folio{order:3;flex-basis:100%;gap:.1rem 1.75rem;padding-block:.3rem .6rem;font:.82rem/1.5 var(--sans)}`,
	// A large nameplate, a rule, then the menu
	stack: () => `.band{background:var(--paper);color:var(--ink);border-block-start:8px solid var(--band)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:0;padding-block:1.4rem 0}
.top .name,.top.front .name{max-width:20ch;padding-block:0 .7rem;font:600 clamp(1.9rem,4vw,2.9rem)/1.1 var(--display);letter-spacing:-.01em;text-wrap:balance}
.top nav{align-self:stretch;gap:0 1.4rem;font-size:.92rem;border-block:1px solid var(--rule)}
.top nav a{padding-block:.65rem}
.top nav a[aria-current]{box-shadow:inset 0 -3px var(--deep);font-weight:650}
.folio{order:3;gap:.1rem 1.5rem;padding-block:.55rem .6rem;font:.84rem/1.5 var(--sans);color:var(--soft)}.folio a{color:var(--soft)}`,
	// Everything centred, as on a title page
	centred: () => `.band{background:var(--paper);color:var(--ink);border-block-start:6px solid var(--band);border-block-end:1px solid var(--rule)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:0;padding-block:1.7rem .4rem;text-align:center}
.top .name,.top.front .name{max-width:26ch;padding-block:0 .5rem;font:italic 600 clamp(1.7rem,4vw,2.6rem)/1.15 var(--display);letter-spacing:0}
.top nav{justify-content:center;gap:0 1.5rem;font:.92rem/1.5 var(--sans)}
.top nav a[aria-current]{box-shadow:inset 0 -3px var(--deep);font-weight:650}
.folio{order:3;justify-content:center;gap:.1rem 1.5rem;padding-block:.5rem .1rem;font:.88rem/1.5 var(--sans);color:var(--soft)}.folio a{color:var(--soft)}`,
	// The standard coloured band, with the menu under a fine line
	banner: () => `.band{border-block-end:4px solid var(--bright)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:0;padding-block:1.4rem 0}
.top .name,.top.front .name{max-width:none;padding-block:0 .7rem;font:700 clamp(1.7rem,3.6vw,2.5rem)/1.12 var(--display);letter-spacing:-.01em}
.top nav{align-self:stretch;gap:0 1.5rem;font-size:.92rem;border-block-start:1px solid rgb(255 255 255 / .3)}
.top nav a{padding-block:.65rem .7rem}
.folio{order:-1;gap:.1rem 1.5rem;padding-block:0 .2rem;font:.84rem/1.5 var(--sans)}`,
	// A name too large to miss, flush left
	poster: () => `.band{background:var(--paper);color:var(--ink);border-block-end:10px solid var(--bright)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:0;padding-block:1.2rem 0}
.top .name,.top.front .name{max-width:14ch;padding-block:.2rem .7rem;font:800 clamp(2.1rem,5.4vw,4.2rem)/.96 var(--display);letter-spacing:-.03em;text-wrap:balance}
.top:not(.front) .name{max-width:none;font-size:clamp(1.6rem,4vw,2.3rem)}
.top nav{gap:.15rem 1.5rem;font:700 .98rem/1.3 var(--display)}
.top nav a{padding-block:.6rem}
.top nav a[aria-current]{box-shadow:inset 0 -5px var(--bright);font-weight:800}
.folio{order:-1;gap:.1rem 1.5rem;font:700 1rem/1.4 var(--display)}.folio a{color:var(--ink)}`,
	// The name on one side, the issue and the menu on the other
	split: () => `${BAND_PAPER}
.top,.top.front{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);align-items:end;gap:0 3rem;padding-block:1.4rem 0}
.top .name,.top.front .name{grid-row:1/span 2;max-width:18ch;padding-block:0 .8rem;font:600 clamp(1.7rem,3.8vw,2.6rem)/1.1 var(--display);letter-spacing:-.01em;text-wrap:balance}
.folio{order:0;grid-column:2;grid-row:1;justify-content:flex-end;gap:.1rem 1.25rem;padding-block:0 .5rem;font:.84rem/1.5 var(--sans)}
.top nav{grid-column:2;grid-row:2;justify-content:flex-end;gap:0 1.2rem;font-size:.9rem}
.top nav a{padding-block:.5rem .7rem}
@media (max-width:48rem){.top,.top.front{display:flex;flex-direction:column;align-items:flex-start}.folio,.top nav{justify-content:flex-start}}`,
	// The menu as folder tabs hanging from the nameplate
	tabs: () => `.band{background:var(--mist);color:var(--ink);border-block-end:var(--rw) var(--rs) var(--deep)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{align-items:flex-end;padding-block:1.1rem 0;gap:0 2rem}
.top .name,.top.front .name{max-width:none;padding-block:0 .6rem;font:600 1.5rem/1.2 var(--display);letter-spacing:0}
.top nav{flex-basis:100%;gap:.2rem;font-size:.9rem;margin-block-start:.2rem}
.top nav a{padding:.55rem 1rem .5rem;border:1px solid var(--rule);border-block-end:0;border-radius:var(--rad) var(--rad) 0 0;background:var(--paper);color:var(--soft)}
.top nav a:hover{text-decoration:none;color:var(--ink)}
.top nav a[aria-current]{background:var(--paper);color:var(--ink);box-shadow:inset 0 3px var(--deep);font-weight:650}
.folio{order:3;flex-basis:100%;gap:.1rem 1.5rem;padding:.5rem 0 .6rem;font:.8rem/1.5 var(--sans);color:var(--soft)}.folio a{color:var(--soft)}`,
	// A slim bar of colour, a single line
	ticker: () => `.band{border-block-end:3px solid var(--bright)}
.top,.top.front{flex-wrap:wrap;align-items:center;gap:0 1.75rem;padding-block:.3rem 0}
.top .name,.top.front .name{max-width:none;padding-block:.3rem;font:700 1.1rem/1.25 var(--display);letter-spacing:0}
.top nav{margin-inline-start:auto;gap:0 1.1rem;font-size:.85rem}
.top nav a{padding-block:.5rem}
.top nav a[aria-current]{box-shadow:inset 0 -3px #fff}
.folio{order:3;flex-basis:100%;gap:.05rem 1.25rem;padding-block:.1rem .45rem;font:.76rem/1.4 var(--sans)}`,
	// A tall slab of the journal's colour: a large name and, beside it, the issue and the menu in two columns
	slab: () => `.band{border-block-end:0}
.top,.top.front{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);align-items:end;gap:0 3rem;padding-block:2.2rem 1.4rem}
.top .name,.top.front .name{grid-row:1/span 2;max-width:15ch;padding:0;font:800 clamp(2rem,4.6vw,3.4rem)/1.02 var(--display);letter-spacing:-.02em;text-wrap:balance}
.top:not(.front) .name{font-size:clamp(1.6rem,3.4vw,2.4rem)}
.folio{order:0;grid-column:2;grid-row:1;gap:.1rem 1.25rem;padding-block:0 .6rem;font:.84rem/1.5 var(--sans)}
.top nav{grid-column:2;grid-row:2;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 1.5rem;padding-block-start:.5rem;border-block-start:1px solid rgb(255 255 255 / .35);font-size:.92rem}
.top nav a{padding-block:.4rem}
.top nav a[aria-current]{box-shadow:inset 0 -3px #fff;font-weight:700}
@media (max-width:48rem){.top,.top.front{display:flex;flex-direction:column;align-items:flex-start;gap:.5rem}.top nav{display:flex;flex-wrap:wrap}}`,
	// The menu as a board of squares under a small name
	board: () => `.band{background:var(--paper);color:var(--ink)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{align-items:flex-start;padding-block:1.3rem 0;gap:.4rem 2rem}
.top .name,.top.front .name{max-width:none;padding-block:0;font:700 clamp(1.4rem,3vw,2rem)/1.15 var(--display);letter-spacing:-.01em}
.top nav{flex-basis:100%;display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:0;margin-block:.6rem 0;border-block-start:3px solid var(--ink);font:600 .92rem/1.3 var(--sans)}
.top nav a{padding:.8rem .95rem;border-inline-end:1px solid var(--rule);border-block-end:1px solid var(--rule)}
.top nav a:first-child{border-inline-start:1px solid var(--rule)}
.top nav a:hover{background:var(--mist);text-decoration:none}
.top nav a[aria-current]{background:var(--band);color:#fff;box-shadow:none}
.folio{order:2;gap:.1rem 1.5rem;padding-block:.2rem 0;font:.86rem/1.5 var(--sans);color:var(--soft)}.folio a{color:var(--soft)}`,
	// A quiet centred name over a row of pills
	pills: () => `.band{background:var(--paper);color:var(--ink);border-block-end:1px solid var(--rule)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:0;padding-block:1.4rem .7rem;text-align:center}
.top .name,.top.front .name{max-width:30ch;padding-block:0 .6rem;font:400 clamp(1.4rem,3.2vw,2.1rem)/1.2 var(--display);letter-spacing:.01em}
.top nav{justify-content:center;gap:.3rem .4rem;font-size:.9rem}
.top nav a{padding:.35rem .95rem;border-radius:2rem}
.top nav a:hover{background:var(--mist);text-decoration:none}
.top nav a[aria-current]{background:var(--band);color:#fff;box-shadow:none;font-weight:600}
.folio{order:3;justify-content:center;gap:.1rem 1.5rem;padding-block:.65rem 0;font:.84rem/1.5 var(--sans);color:var(--soft)}.folio a{color:var(--soft)}`,
	// The nameplate and menu in a column at the side
	rail: (id) => RAIL(id, false),
	'rail-end': (id) => RAIL(id, true),
};

function RAIL(id, end) {
	return `.folio{gap:.15rem 1.5rem}
.top,.top.front{align-items:flex-start;padding-block:1.1rem 0}
.top .name,.top.front .name{font:650 1.5rem/1.2 var(--display);padding-block:0 .5rem}
@media (min-width:68rem){
  body.look-${id}{display:grid;grid-template-columns:${end ? 'minmax(0,1fr) 17rem' : '17rem minmax(0,1fr)'};grid-template-rows:auto 1fr auto}
  body.look-${id}>.band{grid-column:${end ? 2 : 1};grid-row:1/span 3;position:sticky;inset-block-start:0;block-size:100vh;overflow-y:auto}
  body.look-${id}>main,body.look-${id}>footer{grid-column:${end ? 1 : 2};max-width:62rem;margin-inline:${end ? 'auto 0' : '0 auto'}}
  .look-${id} .top,.look-${id} .top.front{flex-direction:column;flex-wrap:nowrap;justify-content:flex-start;max-width:none;padding:2.2rem 1.5rem 2rem;gap:1.2rem}
  .look-${id} .top .name,.look-${id} .top.front .name{font-size:1.7rem;line-height:1.15;max-width:none;padding:0;text-wrap:balance}
  .look-${id} .folio{order:0;flex-direction:column;gap:.15rem;padding:0 0 1rem;border-block-end:1px solid rgb(255 255 255 / .3);font:.86rem/1.5 var(--sans)}
  .look-${id} .top nav{flex-direction:column;flex-wrap:nowrap;gap:0;width:100%;font-size:.96rem}
  .look-${id} .top nav a{padding:.6rem 0;border-block-end:1px solid rgb(255 255 255 / .18);box-shadow:none}
  .look-${id} .top nav a[aria-current]{font-weight:700;text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:.3em}
  .look-${id} .front-grid{grid-template-columns:minmax(0,1fr) 15rem}
}
@media print{body.look-${id}{display:block}body.look-${id}>.band{position:static;block-size:auto}}`;
}

// ---- the contents: the order of an entry's pieces, and how they are set ----

/** The pieces of an entry, in the order each arrangement reads them */
export const ORDERS = {
	rows: ['title', 'by', 'summary', 'meta'], table: ['pages', 'title', 'by', 'summary', 'meta'], timeline: ['meta', 'title', 'by', 'summary'],
	authors: ['by', 'title', 'summary', 'meta'], essay: ['title', 'summary', 'by', 'meta'], columns: ['title', 'by', 'summary', 'meta'],
	tabs: ['meta', 'title', 'by', 'summary'], thumbs: ['thumb', 'title', 'by', 'summary', 'meta'], index: ['title', 'by', 'meta', 'summary'],
	grid: ['title', 'by', 'summary', 'meta'],
};

const CLAMP = (n) => `display:-webkit-box;-webkit-line-clamp:${n};-webkit-box-orient:vertical;overflow:hidden`;

export const LISTS = {
	rows: () => `.list li{padding-block:1.3rem;border-block-end:var(--rw) var(--rs) var(--rule)}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:var(--hw) 1.35rem/1.28 var(--display);letter-spacing:var(--hs)}
.list li.lead h3{font-size:clamp(1.6rem,3.2vw,2.1rem)}
.list .by{font-weight:400;font-size:.92rem;color:var(--soft)}`,
	table: () => `.list li{display:grid;grid-template-columns:6.5rem minmax(0,1fr);column-gap:1.5rem;padding-block:.95rem;border-block-end:var(--rw) var(--rs) var(--rule)}
.list li>*{grid-column:2}
.list li>.at-page{grid-column:1;grid-row:1/span 5;padding-block-start:.3rem;font:.8rem/1.7 var(--sans);color:var(--soft);text-align:end;white-space:nowrap}
.list h3,.list li.lead h3{margin-block-end:.1rem;font:var(--hw) 1.2rem/1.3 var(--display);letter-spacing:var(--hs)}
.list .by{font-weight:400;font-size:.9rem;color:var(--soft)}
.list .summary,.list li.lead .summary{margin-block:.25rem;font-size:.92rem;${CLAMP(2)}}
@media (max-width:40rem){.list li{grid-template-columns:minmax(0,1fr)}.list li>*,.list li>.at-page{grid-column:1}.list li>.at-page{grid-row:auto;text-align:start;padding:0}}`,
	timeline: () => `.list li{position:relative;display:grid;grid-template-columns:8.5rem minmax(0,1fr);column-gap:2.8rem;padding-block:1.15rem 1.4rem;border-block-end:0}
.list li>*{grid-column:2}
.list li>.meta{grid-column:1;grid-row:1/span 4;margin:.35rem 0 0;font-size:.82rem;line-height:1.55;text-align:end}
.list li>.meta a{display:block;margin:0}
.list li::before{content:"";position:absolute;inset-block:0;inset-inline-start:calc(8.5rem + 1.4rem - 1px);border-inline-start:2px solid var(--rule)}
.list li::after{content:"";position:absolute;inset-block-start:1.65rem;inset-inline-start:calc(8.5rem + 1.4rem - .45rem);inline-size:.9rem;block-size:.9rem;border-radius:50%;background:var(--bright);border:3px solid var(--paper)}
.list li.lead::after{background:var(--deep)}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:var(--hw) 1.3rem/1.3 var(--display);letter-spacing:var(--hs)}
.list .by{font-size:.92rem;color:var(--soft)}
@media (max-width:40rem){.list li{grid-template-columns:minmax(0,1fr);padding-inline-start:1.5rem}.list li>*,.list li>.meta{grid-column:1;grid-row:auto;text-align:start}.list li::before{inset-inline-start:.4rem}.list li::after{inset-inline-start:-.05rem}}`,
	authors: () => `.list li{display:grid;grid-template-columns:minmax(0,12rem) minmax(0,1fr);column-gap:2.5rem;padding-block:1.1rem 1.3rem;border-block-start:var(--rw) var(--rs) var(--ink)}
.list li>*{grid-column:2}
.list li>.by{grid-column:1;grid-row:1/span 4;margin:.35rem 0 0;font:700 .93rem/1.4 var(--sans)}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:var(--hw) 1.28rem/1.28 var(--display);letter-spacing:var(--hs)}
@media (max-width:44rem){.list li{grid-template-columns:minmax(0,1fr)}.list li>*,.list li>.by{grid-column:1;grid-row:auto}}`,
	essay: () => `.list li{padding-block:1.8rem 1.4rem;border-block-end:0}
.list li+li::before{content:"";display:block;inline-size:3rem;margin:0 auto 1.8rem;border-block-start:var(--rw) var(--rs) var(--deep)}
.list h3,.list li.lead h3{margin-block-end:.4rem;font:var(--hw) clamp(1.4rem,3vw,1.75rem)/1.25 var(--display);letter-spacing:var(--hs)}
.list .summary,.list li.lead .summary{margin-block:.2rem .6rem;font-style:italic;font-size:1.05rem;color:var(--soft)}
.list .by{font:600 .9rem/1.5 var(--sans)}`,
	columns: () => `.list{display:grid;grid-template-columns:minmax(0,1fr);gap:0 2.5rem}
@media (min-width:48rem){.list{grid-template-columns:repeat(2,minmax(0,1fr))}.list li.lead{grid-column:1/-1}}
.list li{padding-block:.85rem .9rem;border-block-end:var(--rw) var(--rs) var(--rule)}
.list h3,.list li.lead h3{margin-block-end:.15rem;font:var(--hw) 1.05rem/1.32 var(--display);letter-spacing:var(--hs)}
.list li.lead h3{font-size:1.45rem}
.list .by{font-size:.85rem;color:var(--soft)}
.list .summary,.list li.lead .summary{margin-block:.2rem;font-size:.88rem;${CLAMP(3)}}
.list .meta{font-size:.76rem}`,
	tabs: () => `.list li{margin-block:.8rem;padding:1rem 1.25rem 1.1rem;border:1px solid var(--rule);border-inline-start:8px solid var(--bright);border-radius:var(--rad);background:var(--paper)}
.list li.lead{border-inline-start-color:var(--deep)}
.list .meta{margin-block-end:.4rem;font-size:.78rem;color:var(--soft)}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:var(--hw) 1.28rem/1.28 var(--display);letter-spacing:var(--hs)}
.list .by{font-size:.88rem;font-weight:400}`,
	thumbs: () => `.list li{display:grid;grid-template-columns:9.5rem minmax(0,1fr);column-gap:1.6rem;padding-block:1.2rem;border-block-end:var(--rw) var(--rs) var(--rule)}
.list li>*{grid-column:2}
.list li>.thumb{grid-column:1;grid-row:1/span 5;align-self:start;display:block;overflow:hidden;border-radius:var(--rad);aspect-ratio:3/2}
.list li>.thumb :is(svg,img){display:block;inline-size:100%;block-size:100%;object-fit:cover}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:var(--hw) 1.25rem/1.28 var(--display);letter-spacing:var(--hs)}
.list .by{font-size:.9rem;font-weight:400;color:var(--soft)}
@media (max-width:40rem){.list li{grid-template-columns:minmax(0,1fr)}.list li>*,.list li>.thumb{grid-column:1;grid-row:auto}.list li>.thumb{max-inline-size:14rem}}`,
	index: () => `.list li{padding-block:.55rem;border-block-end:var(--rw) var(--rs) var(--rule)}
.list h3,.list li.lead h3{display:inline;margin:0;font:var(--hw) 1.05rem/1.4 var(--display);letter-spacing:var(--hs)}
.list .by{display:inline;margin-inline-start:.6rem;font-size:.88rem;font-weight:400;color:var(--soft)}
.list .meta{margin-block:.1rem 0;font-size:.76rem}
.list .summary,.list li.lead .summary{margin-block:.15rem;font-size:.86rem;color:var(--soft);${CLAMP(1)}}`,
	grid: () => `.list{display:grid;grid-template-columns:repeat(auto-fill,minmax(15rem,1fr));gap:1.2rem 1.6rem}
.list li.lead{grid-column:1/-1}
.list li{padding:1rem 0 .4rem;border-block-start:var(--rw) var(--rs) var(--ink);border-block-end:0}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:var(--hw) 1.12rem/1.3 var(--display);letter-spacing:var(--hs)}
.list li.lead h3{font-size:clamp(1.6rem,3.2vw,2.15rem)}
.list .by{font-size:.86rem;font-weight:400;color:var(--soft)}
.list .summary,.list li.lead .summary{font-size:.9rem;${CLAMP(4)}}`,
};

// ---- the head of an article: its title, its abstract and its label ----

export const HEADS = {
	plain: () => `.abstract{background:none;padding-inline:0;border-block:1px solid var(--rule)}`,
	bar: () => `.abstract{background:var(--mist);border-inline-start:5px solid var(--deep);padding-inline:clamp(1.1rem,3vw,1.75rem)}`,
	ruled: () => `.abstract{background:none;padding-inline:0;border-block:var(--rw) var(--rs) var(--ink)}
.fulltext thead th{background:none;border-block:1px solid var(--ink)}`,
	boxed: () => `.abstract{background:var(--paper);border:1px solid var(--ink);border-radius:var(--rad)}
.kind{display:inline-block;padding:.1rem .6rem;border:1px solid var(--ink);border-radius:var(--rad);font-size:.82rem}`,
	tinted: () => `.abstract{background:var(--mist);border-radius:var(--rad);padding-inline:clamp(1.1rem,3vw,1.75rem)}
.fulltext thead th{background:var(--mist)}`,
	large: () => `.abstract{background:none;padding-inline:0;border-block-start:6px solid var(--ink);font-size:1.15rem}
.article h1{font-size:clamp(2rem,4.6vw,3.2rem);line-height:1.08}`,
};

/**
 * The stylesheet of a look made of parts.
 * @param {{id: string, hue: number, tint: number, faces: string, mast: string, list: string, head: string, rule: string, radius: string}} spec
 */
export function composeCss(spec) {
	const [weight, spacing] = HEADLINE[spec.faces] ?? [600, '0'];
	return `${tokens(palette(spec.hue, spec.tint), spec.faces, spec.rule, spec.radius)}
:root{--hw:${weight};--hs:${spacing}}
/* ${spec.id}: ${spec.mast} menu, ${spec.list} contents, ${spec.head} article head, ${spec.rule} rules */
body{font-size:1.06rem;line-height:1.64}
h1,h2,h3{font-family:var(--display);font-weight:var(--hw)}
h2{color:var(--ink)}
${MASTS[spec.mast](spec.id)}
${LISTS[spec.list]()}
.current,.facts{border-radius:var(--rad)}
.article h1{font:var(--hw) clamp(1.8rem,3.4vw,2.5rem)/1.16 var(--display);letter-spacing:var(--hs)}
${HEADS[spec.head]()}
.foot::before{border-block-start:var(--rw) var(--rs) var(--ink)}
`;
}
