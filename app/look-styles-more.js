// Eight more looks for the public website, each built on one idea about how a
// journal is read: a ledger of pages, a rail beside the text, a poster, a
// notebook, a stream of dates, a dense digest, a lecture and an atlas. Like the
// first four, each only says what differs from the standard sheet and the
// journal's colour. White words stand only on --band or black.
// Nothing is loaded from elsewhere: every face named is one a computer has.

/** The tokens of one look: [paper, ink, soft, rule] for light and for dark screens */
const tokens = ([paper, ink, soft, rule], [darkPaper, darkInk, darkSoft, darkRule], faces) => `
:root{--paper:${paper};--ink:${ink};--soft:${soft};--rule:${rule};${faces}}
@media (prefers-color-scheme:dark){:root{--paper:${darkPaper};--ink:${darkInk};--soft:${darkSoft};--rule:${darkRule}}}
`;

const ARABIC = '"Noto Naskh Arabic","Geeza Pro","Segoe UI"';
const MONO = `ui-monospace,"Cascadia Mono","Cascadia Code",Consolas,"SF Mono",Menlo,"Liberation Mono",monospace`;

/* Ledger: the contents as a ruled table, pages in their own column */
const LEDGER = tokens(['#f6f8f5', '#18201b', '#4f5d54', '#d3dad4'], ['#0f1411', '#e6ede8', '#a9b6ad', '#2c3630'],
	`--serif:Charter,"Bitstream Charter","Sitka Text",Cambria,Georgia,${ARABIC},serif;
--display:Charter,"Bitstream Charter","Sitka Text",Cambria,Georgia,${ARABIC},serif;
--sans:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,${ARABIC},sans-serif;
--num:${MONO}`) + `
/* Ledger: a double rule under a small nameplate; contents set as rows of a table */
body{font-size:1.05rem;line-height:1.62;font-variant-numeric:tabular-nums}
h1,h2,h3{font-family:var(--display);font-weight:600}
h2{color:var(--ink)}
.band{background:var(--paper);color:var(--ink);border-block-end:4px double var(--ink)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{align-items:baseline;padding-block:1.1rem 0;gap:.1rem 2rem}
.top .name,.top.front .name{max-width:none;padding-block:0 .3rem;font:600 1.6rem/1.2 var(--display);letter-spacing:0}
.top nav{margin-inline-start:auto;gap:0 1.3rem;font-size:.9rem}
.top nav a{padding-block:.5rem .6rem}
.top nav a[aria-current]{font-weight:650;box-shadow:inset 0 -3px var(--deep)}
.folio{order:3;flex-basis:100%;gap:.1rem 1.75rem;padding-block:.3rem .6rem;font:.8rem/1.5 var(--num);color:var(--soft)}
.folio a{color:var(--soft)}
.list li{display:grid;grid-template-columns:6.5rem minmax(0,1fr);column-gap:1.5rem;padding-block:1rem;border-block-end:1px dotted var(--soft)}
.list li>*{grid-column:2}
.list li>.at-page{grid-column:1;grid-row:1/span 5;padding-block-start:.3rem;font:.82rem/1.7 var(--num);color:var(--soft);text-align:end;white-space:nowrap}
.list h3,.list li.lead h3{margin-block-end:.1rem;font:600 1.22rem/1.3 var(--display);letter-spacing:0}
.list .by{font-weight:400;font-size:.9rem;color:var(--soft)}
.list .summary,.list li.lead .summary{margin-block:.25rem;font-size:.92rem;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.list .meta{font:.78rem/1.5 var(--num)}
@media (max-width:40rem){.list li{grid-template-columns:minmax(0,1fr)}.list li>*,.list li>.at-page{grid-column:1}.list li>.at-page{grid-row:auto;text-align:start;padding:0}}
.current{background:none;border:1px solid var(--ink);border-radius:0}
.issue-head h1{font-weight:600;letter-spacing:0}
.kind{font:.82rem/1.5 var(--num);color:var(--soft)}
.article h1{font:600 clamp(1.8rem,3.4vw,2.45rem)/1.18 var(--display);letter-spacing:-.005em}
.abstract{padding-inline:0;background:none;border-block:1px solid var(--ink)}
.abstract p>strong:first-child{font:700 .8em/1 var(--num);color:var(--deep)}
.fulltext thead th{background:none;border-block:1px solid var(--ink)}
.fulltext table{border-block-end:3px double var(--ink)}
.fulltext td:not(:first-child),.fulltext th:not(:first-child){font-family:var(--num);font-size:.9em}
.foot::before{border-block-start:4px double var(--ink)}
`;

/* Rail: the nameplate and menu stand in a column at the side while the text is read */
const RAIL = tokens(['#fbfcfc', '#13222a', '#4f6069', '#d8e1e5'], ['#0d1519', '#e2eaee', '#a6b4bc', '#26343b'],
	`--sans:"Segoe UI Variable Text","Segoe UI","Avenir Next",Seravek,"Gill Sans",system-ui,${ARABIC},sans-serif;
--display:"Segoe UI Variable Display","Segoe UI","Avenir Next",Seravek,system-ui,${ARABIC},sans-serif;
--serif:Charter,"Sitka Text","Iowan Old Style","Bitstream Charter",Georgia,${ARABIC},serif`) + `
/* Rail: a column of deep colour at the side on wide screens, the standard bar on narrow ones */
.folio{gap:.15rem 1.5rem}
body{font-size:1.06rem;line-height:1.66}
h1,h2,h3{font-family:var(--display);font-weight:620}
h2{color:var(--ink)}
.top,.top.front{align-items:flex-start;padding-block:1.1rem 0}
.top .name,.top.front .name{font:650 1.5rem/1.2 var(--display);letter-spacing:-.005em;padding-block:0 .5rem}
.top nav a{padding-block:.5rem .55rem}
@media (min-width:68rem){
  body.look-rail{display:grid;grid-template-columns:17.5rem minmax(0,1fr);grid-template-rows:auto 1fr auto;column-gap:0}
  body.look-rail>.band{grid-column:1;grid-row:1/span 3;position:sticky;inset-block-start:0;block-size:100vh;overflow-y:auto}
  body.look-rail>main,body.look-rail>footer{grid-column:2;max-width:62rem;margin-inline:0}
  .look-rail .top,.look-rail .top.front{flex-direction:column;flex-wrap:nowrap;justify-content:flex-start;max-width:none;padding:2.25rem 1.6rem 2rem;gap:1.25rem}
  .look-rail .top .name,.look-rail .top.front .name{font-size:1.75rem;line-height:1.15;max-width:none;padding:0;text-wrap:balance}
  .look-rail .folio{order:0;flex-direction:column;gap:.15rem;padding:0 0 1rem;border-block-end:1px solid rgb(255 255 255 / .3);font:.88rem/1.5 var(--sans)}
  .look-rail .top nav{flex-direction:column;flex-wrap:nowrap;gap:0;width:100%;font-size:.98rem}
  .look-rail .top nav a{padding:.6rem 0;border-block-end:1px solid rgb(255 255 255 / .18);box-shadow:none}
  .look-rail .top nav a[aria-current]{font-weight:700;text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:.3em}
  .look-rail .front-grid{grid-template-columns:minmax(0,1fr) 15rem}
}
.list li{padding:1.1rem 0 1.1rem 1.4rem;border-block-end:0;border-inline-start:3px solid var(--rule);margin-block-end:.4rem}
.list li:hover,.list li:focus-within{border-inline-start-color:var(--deep)}
.list h3,.list li.lead h3{font:620 1.35rem/1.28 var(--display);letter-spacing:-.005em}
.list .by{font-weight:400;color:var(--soft)}
.digest{margin-block:.5rem;font:.95rem/1.55 var(--sans)}
.article h1{font:640 clamp(1.8rem,3.3vw,2.5rem)/1.15 var(--display);letter-spacing:-.012em}
.abstract{background:var(--mist);border-inline-start:4px solid var(--deep)}
.kind{font-weight:650}
@media print{body.look-rail{display:block}body.look-rail>.band{position:static;block-size:auto}}
`;

/* Poster: a nameplate too large to miss, and headlines set to be read from across a room */
const POSTER = tokens(['#ffffff', '#000000', '#3b3b3b', '#b9b9b9'], ['#0a0a0a', '#fafafa', '#bcbcbc', '#3a3a3a'],
	`--display:Bahnschrift,"Avenir Next Condensed","Roboto Condensed","Franklin Gothic Medium","Arial Narrow",${ARABIC},sans-serif;
--sans:"Helvetica Neue","Segoe UI",system-ui,Arial,${ARABIC},sans-serif;
--serif:var(--sans)`) + `
/* Poster: white paper, black ink, one hard stripe of the journal's colour */
body{font-size:1.05rem;line-height:1.55}
h1,h2,h3{font-family:var(--display);font-weight:800;letter-spacing:-.015em}
h2{color:var(--ink);font-size:1.6rem}
.band{background:var(--paper);color:var(--ink);border-block-end:12px solid var(--bright)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:0;padding-block:1.25rem 0}
.top .name,.top.front .name{max-width:14ch;padding-block:.25rem .8rem;font:800 clamp(2.3rem,6vw,4.75rem)/.94 var(--display);letter-spacing:-.035em;text-wrap:balance}
.top:not(.front) .name{max-width:none;font-size:clamp(1.7rem,4.5vw,2.6rem)}
.top nav{gap:.15rem 1.6rem;font:700 1rem/1.3 var(--display);letter-spacing:0}
.top nav a{padding-block:.7rem .6rem}
.top nav a[aria-current]{font-weight:800;box-shadow:inset 0 -6px var(--bright)}
.folio{order:-1;gap:.1rem 1.5rem;padding-block:0 .25rem;font:700 1.1rem/1.4 var(--display)}
.folio a{color:var(--ink)}
.list li{padding-block:1.5rem 1.3rem;border-block-end:0;border-block-start:5px solid var(--ink)}
.list h3,.list li.lead h3{margin-block-end:.5rem;font:800 clamp(1.55rem,3.4vw,2.5rem)/1.02 var(--display);letter-spacing:-.025em}
.list .by{font:600 1rem/1.4 var(--sans)}
.list .summary,.list li.lead .summary{max-width:58ch;font-size:1rem}
.list .meta{font:600 .88rem/1.5 var(--sans)}
.current{background:none;border-block:5px solid var(--ink)}
.issue-head h1{font:800 clamp(2.2rem,6vw,4.5rem)/.98 var(--display);letter-spacing:-.03em}
.kind{font:800 1rem/1.4 var(--display);color:var(--ink)}
.article h1{font:800 clamp(2.2rem,5.6vw,4.4rem)/.98 var(--display);letter-spacing:-.03em}
.abstract{background:none;border-inline-start:12px solid var(--bright);padding-inline:1.5rem;font-size:1.12rem}
.fulltext h2{font-size:1.9rem;border-block-start:5px solid var(--ink);padding-block-start:.5rem}
.fulltext thead th{background:var(--ink);color:var(--paper)}
.foot::before{border-block-start:12px solid var(--bright)}
`;

/* Notebook: squared paper, labels in a typewriter face, every entry marked at its edge */
const NOTEBOOK = tokens(['#f4f6fb', '#1b2230', '#566074', '#c9d2e3'], ['#10141c', '#e4e9f2', '#aab5c8', '#2a3345'],
	`--serif:Rockwell,"Roboto Slab","Sitka Text",Cambria,Georgia,${ARABIC},serif;
--display:Rockwell,"Roboto Slab","Sitka Display",Cambria,Georgia,${ARABIC},serif;
--sans:${MONO},${ARABIC}`) + `
/* Notebook: faint squares behind the text, labels in mono, a thick tab at the edge of each entry */
body{font-size:1.05rem;line-height:1.65;background-image:linear-gradient(color-mix(in srgb,var(--rule) 45%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--rule) 45%,transparent) 1px,transparent 1px);background-size:1.5rem 1.5rem}
h1,h2,h3{font-family:var(--display);font-weight:700}
h2{color:var(--ink)}
.band{border-block-end:6px solid var(--bright)}
.top .name,.top.front .name{font:700 clamp(1.6rem,3.6vw,2.4rem)/1.15 var(--display);letter-spacing:-.01em}
.top nav{font:.85rem/1.4 var(--sans);gap:0 1.3rem}
.top nav a[aria-current]{box-shadow:inset 0 -3px #fff;font-weight:700}
.folio{gap:.1rem 1.5rem;padding-block:0 .6rem;font:.82rem/1.5 var(--sans)}
.list li{margin-block:.9rem;padding:1rem 1.25rem 1.1rem;border:1px solid var(--rule);border-inline-start:8px solid var(--bright);background:var(--paper)}
.list li.lead{border-inline-start-color:var(--deep)}
.list .meta{margin-block-end:.4rem;font:.78rem/1.5 var(--sans);color:var(--soft)}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:700 1.3rem/1.28 var(--display);letter-spacing:0}
.list .by{font:.85rem/1.5 var(--sans);font-weight:400}
.current,.facts{background:var(--paper);border:1px solid var(--rule);border-inline-start:8px solid var(--deep)}
.kind{font:.82rem/1.5 var(--sans)}
.article h1{font:700 clamp(1.75rem,3.2vw,2.4rem)/1.2 var(--display);letter-spacing:-.01em}
.abstract,.fulltext{background:var(--paper)}
.abstract{border:1px solid var(--rule);border-inline-start:8px solid var(--bright)}
.fulltext{padding-inline:1rem}
.fulltext thead th{background:var(--mist);font-family:var(--sans);font-size:.85em}
.contents{font-family:var(--sans);font-size:.82rem}
`;

/* Stream: articles laid down a line of dates, newest first, each beside its day */
const STREAM = tokens(['#ffffff', '#1f2022', '#5b5e63', '#e0e2e5'], ['#121315', '#e9eaec', '#b2b5ba', '#303236'],
	`--sans:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,${ARABIC},sans-serif;
--display:"Segoe UI Variable Display","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,${ARABIC},sans-serif;
--serif:var(--sans)`) + `
/* Stream: a quiet centred nameplate, a menu of pills, and a timeline down the page */
body{font-size:1.04rem;line-height:1.66}
h1,h2,h3{font-family:var(--display);font-weight:500}
h2{color:var(--ink)}
.band{background:var(--paper);color:var(--ink);border-block-end:1px solid var(--rule)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:0;padding-block:1.5rem .75rem;text-align:center}
.top .name,.top.front .name{max-width:30ch;padding-block:0 .6rem;font:400 clamp(1.5rem,3.4vw,2.2rem)/1.2 var(--display);letter-spacing:.01em}
.top nav{justify-content:center;gap:.3rem .4rem;font-size:.9rem}
.top nav a{padding:.35rem .95rem;border-radius:2rem}
.top nav a:hover{background:var(--mist);text-decoration:none}
.top nav a[aria-current]{background:var(--band);color:#fff;box-shadow:none;font-weight:600}
.folio{order:3;justify-content:center;gap:.1rem 1.5rem;padding-block:.7rem 0;font:.85rem/1.5 var(--sans);color:var(--soft)}
.folio a{color:var(--soft)}
.list{position:relative}
.list li{position:relative;display:grid;grid-template-columns:9rem minmax(0,1fr);column-gap:3rem;padding-block:1.25rem 1.5rem;border-block-end:0}
.list li>*{grid-column:2}
.list li>.meta{grid-column:1;grid-row:1/span 4;margin:.35rem 0 0;font-size:.84rem;line-height:1.55;text-align:end}
.list li>.meta a{display:block;margin:0}
.list li::before{content:"";position:absolute;inset-block:0;inset-inline-start:calc(9rem + 1.5rem - 1px);border-inline-start:2px solid var(--rule)}
.list li::after{content:"";position:absolute;inset-block-start:1.75rem;inset-inline-start:calc(9rem + 1.5rem - .45rem);inline-size:.9rem;block-size:.9rem;border-radius:50%;background:var(--bright);border:3px solid var(--paper)}
.list li.lead::after{background:var(--deep);inline-size:1.1rem;block-size:1.1rem;inset-inline-start:calc(9rem + 1.5rem - .55rem);border-width:3px}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:500 1.32rem/1.3 var(--display);letter-spacing:-.005em}
.list li.lead h3{font-size:clamp(1.55rem,3vw,1.95rem)}
.list .by{font-weight:400;font-size:.92rem;color:var(--soft)}
@media (max-width:40rem){.list li{grid-template-columns:minmax(0,1fr);padding-inline-start:1.5rem}.list li>*,.list li>.meta{grid-column:1;grid-row:auto;text-align:start}.list li::before{inset-inline-start:.4rem}.list li::after{inset-inline-start:-.05rem}}
.current{background:none;border:1px solid var(--rule);border-radius:1rem}
.article h1{font:500 clamp(1.8rem,3.3vw,2.5rem)/1.18 var(--display);letter-spacing:-.012em}
.abstract{background:none;padding-inline:0;border-block:1px solid var(--rule)}
.kind{font-weight:500;color:var(--deep)}
.fulltext thead th{background:none;border-block-end:2px solid var(--ink)}
`;

/* Digest: close-set columns of short entries, for a journal with a great many articles */
const DIGEST = tokens(['#fafafa', '#1a1d1f', '#545a5e', '#dcdfe1'], ['#121415', '#e8ebec', '#aeb4b8', '#2c3033'],
	`--sans:"Trebuchet MS","Gill Sans","Gill Sans MT",Candara,"Segoe UI",system-ui,${ARABIC},sans-serif;
--display:"Trebuchet MS","Gill Sans","Gill Sans MT",Candara,"Segoe UI",system-ui,${ARABIC},sans-serif;
--serif:var(--sans)`) + `
/* Digest: a slim bar, small type, two columns of entries that read at a glance */
body{font-size:1rem;line-height:1.55}
h1,h2,h3{font-family:var(--display);font-weight:700}
h2{color:var(--ink);font-size:1.25rem}
.top,.top.front{flex-wrap:wrap;align-items:center;gap:0 1.75rem;padding-block:.35rem 0}
.top .name,.top.front .name{max-width:none;padding-block:.3rem;font:700 1.15rem/1.25 var(--display);letter-spacing:0}
.top nav{margin-inline-start:auto;gap:0 1.1rem;font-size:.86rem}
.top nav a{padding-block:.5rem}
.top nav a[aria-current]{box-shadow:inset 0 -3px #fff}
.folio{order:3;flex-basis:100%;gap:.05rem 1.25rem;padding-block:.15rem .5rem;font:.78rem/1.4 var(--sans);opacity:.95}
.list{display:grid;grid-template-columns:minmax(0,1fr);gap:0 2.75rem}
@media (min-width:48rem){.list{grid-template-columns:repeat(2,minmax(0,1fr))}.list li.lead{grid-column:1/-1}}
.list li{padding-block:.85rem .9rem;border-block-end:1px solid var(--rule)}
.list h3,.list li.lead h3{margin-block-end:.15rem;font:700 1.04rem/1.32 var(--display);letter-spacing:0}
.list li.lead h3{font-size:1.45rem}
.list .by{font-size:.84rem;font-weight:400;color:var(--soft)}
.list .summary,.list li.lead .summary{margin-block:.2rem;font-size:.88rem;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.list li.lead .summary{-webkit-line-clamp:4;font-size:.98rem}
.list .meta{font-size:.76rem}
.current{padding:1rem 1.25rem;gap:1rem 1.75rem}
.issue-head h1{font:700 clamp(1.6rem,3vw,2.1rem)/1.2 var(--display)}
.article h1{font:700 clamp(1.7rem,3.1vw,2.3rem)/1.2 var(--display);letter-spacing:-.01em}
.abstract{padding-block:.1rem .3rem}
`;

/* Lecture: one column the width of a spoken sentence, set large, in a serif that was meant for reading aloud */
const LECTURE = tokens(['#fcfbfa', '#262021', '#5f5557', '#e5dfe0'], ['#171314', '#eee7e8', '#b9aeb0', '#382f31'],
	`--serif:"Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L","Iowan Old Style",Georgia,${ARABIC},serif;
--display:"Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L","Iowan Old Style",Georgia,${ARABIC},serif;
--sans:"Gill Sans","Gill Sans MT","Segoe UI",system-ui,${ARABIC},sans-serif`) + `
/* Lecture: a centred title-page head, then a single column of generous type */
body{font-size:1.2rem;line-height:1.72}
h1,h2,h3{font-family:var(--display);font-weight:600}
h2{color:var(--ink)}
.band{background:var(--paper);color:var(--ink);border-block-start:5px solid var(--band)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:0;padding-block:2rem .5rem;text-align:center}
.top .name,.top.front .name{max-width:26ch;padding-block:0 .5rem;font:italic 600 clamp(1.8rem,4.2vw,2.8rem)/1.15 var(--display);letter-spacing:0}
.top nav{justify-content:center;gap:0 1.6rem;font:.92rem/1.5 var(--sans);letter-spacing:.02em}
.top nav a[aria-current]{box-shadow:inset 0 -3px var(--deep);font-weight:600}
.folio{order:3;justify-content:center;gap:.1rem 1.5rem;padding-block:.6rem .1rem;font:italic .98rem/1.5 var(--serif);color:var(--soft)}
.folio a{color:var(--soft)}
main{max-width:46rem}
.list li{padding-block:2rem 1.6rem;border-block-end:0}
.list li+li::before{content:"";display:block;inline-size:3rem;margin:0 auto 2rem;border-block-start:2px solid var(--deep)}
.list h3,.list li.lead h3{margin-block-end:.4rem;font:600 clamp(1.45rem,3vw,1.85rem)/1.25 var(--display);letter-spacing:0}
.list .summary,.list li.lead .summary{margin-block:.2rem .6rem;font:italic 1.08rem/1.65 var(--serif);color:var(--soft)}
.list .by{font:600 .9rem/1.5 var(--sans);letter-spacing:.02em}
.list .meta{font-size:.84rem}
.front-grid,.current{display:block}
.current{background:none;padding:1.5rem 0}
.current .current-cover{display:block;max-width:15rem;margin-inline:auto}
.issue-head{display:block;text-align:center}
.issue-head .cover,.issue-head .cover-box{display:block;max-width:15rem;margin-inline:auto}
.issue-head h1{font:italic 600 clamp(1.9rem,4.2vw,2.7rem)/1.18 var(--display)}
.article{grid-template-columns:minmax(0,40rem)!important;justify-content:center}
.article>.contents{grid-column:1!important;grid-row:auto!important}
.article h1{font:600 clamp(1.9rem,4.2vw,2.7rem)/1.18 var(--display);letter-spacing:-.005em}
.kind{font:600 .88rem/1.5 var(--sans);letter-spacing:.03em;color:var(--deep)}
.abstract{background:none;padding-inline:0;border-block:1px solid var(--rule);font-style:italic}
.abstract p>strong:first-child{font-style:normal}
.fulltext p{hyphens:auto}
.fulltext thead th{background:none;border-block-end:2px solid var(--ink)}
`;

/* Atlas: the menu laid out as a board of squares, and entries that put the authors first */
const ATLAS = tokens(['#ffffff', '#14202b', '#4d5c6a', '#d6dee6'], ['#0c131a', '#e4ebf1', '#a8b7c5', '#26323d'],
	`--sans:Candara,Corbel,"Gill Sans","Gill Sans MT","Segoe UI Variable Text","Segoe UI",system-ui,${ARABIC},sans-serif;
--display:Candara,Corbel,"Gill Sans","Gill Sans MT","Segoe UI Variable Display","Segoe UI",system-ui,${ARABIC},sans-serif;
--serif:var(--sans)`) + `
/* Atlas: white paper, a directory board for a menu, ink-ruled entries with the people on the left */
body{font-size:1.07rem;line-height:1.62}
h1,h2,h3{font-family:var(--display);font-weight:700}
h2{color:var(--ink)}
.band{background:var(--paper);color:var(--ink)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{align-items:flex-start;padding-block:1.4rem 0;gap:.5rem 2rem}
.top .name,.top.front .name{max-width:none;padding-block:0;font:700 clamp(1.5rem,3.2vw,2.2rem)/1.15 var(--display);letter-spacing:-.01em}
.top nav{flex-basis:100%;display:grid;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));gap:0;margin-block:.6rem 0;border-block-start:3px solid var(--ink);font:600 .95rem/1.3 var(--sans)}
.top nav a{padding:.85rem 1rem;color:var(--ink);border-inline-end:1px solid var(--rule);border-block-end:1px solid var(--rule)}
.top nav a:first-child{border-inline-start:1px solid var(--rule)}
.top nav a:hover{background:var(--mist);text-decoration:none}
.top nav a[aria-current]{background:var(--band);color:#fff;box-shadow:none}
.folio{order:2;gap:.1rem 1.5rem;padding-block:.2rem 0;font:.88rem/1.5 var(--sans);color:var(--soft)}
.folio a{color:var(--soft)}
.list li{display:grid;grid-template-columns:minmax(0,13rem) minmax(0,1fr);column-gap:2.5rem;padding-block:1.1rem 1.4rem;border-block-end:0;border-block-start:3px solid var(--ink)}
.list li>*{grid-column:2}
.list li>.by{grid-column:1;grid-row:1/span 4;margin:.35rem 0 0;font:700 .95rem/1.4 var(--sans)}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:700 1.3rem/1.28 var(--display);letter-spacing:-.005em}
.list li.lead h3{font-size:clamp(1.6rem,3.2vw,2.1rem)}
.list .meta{font-size:.84rem}
@media (max-width:44rem){.list li{grid-template-columns:minmax(0,1fr)}.list li>*,.list li>.by{grid-column:1;grid-row:auto}}
.current{background:var(--mist);border-block-start:3px solid var(--ink)}
.kind{font-weight:700;color:var(--ink)}
.article h1{font:700 clamp(1.8rem,3.3vw,2.45rem)/1.15 var(--display);letter-spacing:-.012em}
.abstract{background:var(--mist);border-block-start:3px solid var(--ink)}
.fulltext thead th{background:var(--mist);border-block-end:2px solid var(--ink)}
`;

export const MORE_STYLES = {ledger: LEDGER, rail: RAIL, poster: POSTER, notebook: NOTEBOOK, stream: STREAM, digest: DIGEST, lecture: LECTURE, atlas: ATLAS};
