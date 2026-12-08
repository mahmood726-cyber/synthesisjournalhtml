// The style sheets of the website's looks. Each is added after the standard sheet
// and the journal's colour (site-style.js, site-theme.js), so it only says what
// differs. Colours: --deep, --bright, --mist and --band are the journal's; each
// look sets its own paper, ink and rules, for light screens, dark ones and print.
// White words are placed only on --band or black, which are deep in every colour.
// Nothing is loaded from elsewhere: every face named here is one a computer has.
import {LOOK_COVER_CSS} from './cover-looks.js';
import {MORE_STYLES} from './look-styles-more.js';
import {composeCss} from './look-kit.js';
import {SPECS} from './look-specs.js';

/** The tokens of one look: [paper, ink, soft, rule] for light and for dark screens */
const tokens = ([paper, ink, soft, rule], [darkPaper, darkInk, darkSoft, darkRule], faces) => `
:root{--paper:${paper};--ink:${ink};--soft:${soft};--rule:${rule};${faces}}
@media (prefers-color-scheme:dark){:root{--paper:${darkPaper};--ink:${darkInk};--soft:${darkSoft};--rule:${darkRule}}}
`;

const SHARED = `
@media (forced-colors:active){
  .top nav a[aria-current],.contents a[aria-current],.pager a[aria-current]{text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:.3em;box-shadow:none}
  .abstract,.current,.facts,.notice,.head,.list li.lead{border:1px solid CanvasText}
  .shelf a[aria-current] .cover{outline:3px solid Highlight}
}
/* A journal name of a hundred letters is held to a few lines on a phone */
@media (max-width:40rem){.look :is(.top.front,.top) .name{font-size:clamp(1.15rem,5.2vw,1.7rem)!important;line-height:1.12!important;max-width:none!important;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}}
/* On a phone every look's menu is one row to swipe, so the page starts near the top */
@media (max-width:40rem){.look .top nav{display:flex;flex-direction:row;flex-wrap:nowrap;justify-content:flex-start;align-self:stretch;width:auto;min-width:0;max-width:100%;overflow-x:auto;gap:0 1.1rem;scrollbar-width:thin}.look .top nav::before{content:none}.look .top nav a{flex:none;white-space:nowrap;margin-inline:0}}
/* What every chosen look shares */
.folio{display:flex;flex-wrap:wrap;margin:0}
.folio span{unicode-bidi:isolate}
.more-issues{margin-block-start:3.5rem}
.look .shelf a[aria-current] .cover{outline:4px solid var(--deep);outline-offset:4px}
.look .shelf a[aria-current] strong{color:var(--deep);text-decoration:underline;text-decoration-thickness:2px}
.look .shelf{padding-inline:.5rem;padding-block-start:.75rem}
.look .shelf strong{margin-block-start:.25rem;line-height:1.35}
.all-link{margin-block-start:1.25rem;font:600 .95rem/1.5 var(--sans)}
.digest p{margin:0 0 .2rem}
.at-page{margin:0}
.opener svg{display:block;width:100%;height:auto}
.look :is(.issue-name,.issue-head h1){text-wrap:pretty}
.look .front-grid>div>p{margin-block-start:1.5rem}
.look .article>article>h1:first-child{margin-block-start:2.25rem}
@media (max-width:65.99rem){.look .article>.contents{border-block-end:1px solid var(--rule);padding-block-end:.75rem}}
`;

// Letters that join need room between lines. Each stack above names faces that
// have them after its Latin ones, so Latin words keep the look's own face.
const JOINED = `
:lang(ar):not(:root),:lang(fa):not(:root),:lang(ur):not(:root),:lang(ps):not(:root){--serif:inherit}
:is(h1,h2,h3,.name,.issue-name):is(:lang(ar),:lang(fa),:lang(ur),:lang(ps)){line-height:1.4!important}
`;

const PRINT = `
@media print{
  body.look{background:#fff!important}
  :root{--paper:#fff;--ink:#000;--soft:#333;--rule:#999;--deep:#000;--mist:#fff;--bright:#555}
  .look :is(.band,.current,.issue-head,.head,.news,.list li,.abstract,.facts,.pager a){background:none!important;color:#000!important;box-shadow:none!important;clip-path:none!important}
  .look :is(.band,.current,.issue-head,.head,.news,.list li,.abstract) *{color:#000!important}
  .look .fulltext thead th{background:none!important;color:#000!important;border-block-end:1px solid #000}
  .look .fulltext tbody tr{background:none!important}
  .look .head{padding:0}
  .look .top nav,.look .folio,.look .more-issues,.look .opener,.look .thumb{display:none}
}`;

const WEEKLY = tokens(['#ffffff', '#1c1a18', '#5b544e', '#dbd4cb'], ['#141211', '#ece6df', '#b9b0a7', '#3f3834'],
	`--display:"Sitka Display","Sitka Heading","Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,"Noto Naskh Arabic","Geeza Pro","Segoe UI",serif;
--serif:"Sitka Text",Charter,"Iowan Old Style","Bitstream Charter",Cambria,Georgia,"Noto Naskh Arabic","Geeza Pro","Segoe UI",serif`) + `
/* Serif weekly: white paper, a centred nameplate between rules, close-set contents */
body{font-size:1.0625rem;line-height:1.62}
h1,h2,h3{font-family:var(--display)}
h2{color:var(--ink);font-weight:600}
.band{background:var(--paper);color:var(--ink);border-block-start:7px solid var(--band)}
.band a{color:var(--ink)}.band :focus-visible{outline-color:var(--deep)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:0;text-align:center;padding-block-start:.9rem}
.top .name{font:600 1.75rem/1.2 var(--display);padding-block:0 .75rem}
.top.front{padding-block-start:2rem}
.top.front .name{max-width:none;padding-block:0 .5rem;font-size:clamp(2.2rem,4.5vw,3.4rem);line-height:1.1;letter-spacing:-.012em;text-wrap:balance}
.folio{justify-content:center;row-gap:.25rem;margin-block-end:1.1rem;font:italic .98rem/1.5 var(--serif);color:var(--soft)}
.folio>*{padding-inline:1rem}.folio>*+*{border-inline-start:1px solid var(--rule)}
.band .folio a{color:var(--deep)}
.top nav{align-self:stretch;justify-content:center;gap:0;position:relative;border-block-start:3px solid var(--ink);border-block-end:1px solid var(--rule);padding-block-start:4px;font-size:.9rem}
.top nav::before{content:"";position:absolute;inset-inline:0;inset-block-start:3px;border-block-start:1px solid var(--ink)}
.top nav a{padding:.55rem .9rem .4rem;border-block-end:3px solid transparent}
.top nav a[aria-current]{color:var(--deep);box-shadow:none;border-block-end-color:var(--deep)}
@media (max-width:62rem){.top nav a{padding-inline:.6rem}}
@media (max-width:40rem){.top nav{font-size:.84rem}.top nav a{padding:.35rem .55rem .15rem}.folio{flex-direction:column;align-items:center}.folio>*+*{border:0}}
.news{margin-block-start:1.25rem;border-block-start:0;padding-block:.65rem}

.wk-home{display:grid;grid-template-columns:minmax(0,1fr);gap:0 2.75rem;margin-block-start:2rem}
@media (min-width:70rem){.wk-home{grid-template-columns:minmax(0,1fr) 15.5rem}}
.wk-main{min-width:0}
.current.wk-current{display:grid;grid-template-columns:minmax(0,15.5rem) minmax(0,1fr);gap:2rem 2.5rem;align-items:start;background:none;margin:0;padding:0}
.wk-issue .current-cover{display:block}
.wk-issue .cover-box figcaption{margin-block-start:.6rem}
.wk-issue h2{margin:1.5rem 0 .15rem;font:600 .95rem/1.5 var(--sans);color:var(--deep)}
.wk-issue .issue-name{font:600 1.4rem/1.25 var(--display)}
.wk-issue .in-issue ul{display:block;margin-block-start:.75rem;border-block-start:1px solid var(--rule)}
.wk-issue .in-issue a{display:flex;justify-content:space-between;background:none;border:0;border-block-end:1px solid var(--rule);border-radius:0;padding:.45rem 0}
.wk-issue .in-issue span{background:none}
.wk-issue .actions{flex-direction:column;align-items:flex-start;gap:.55rem;font-size:.93rem}
.wk-contents{min-width:0}
.current .wk-kind{margin:2rem 0 0;padding-block-end:.3rem;border-block-end:2px solid var(--deep);font:italic 700 1.2rem/1.4 var(--display);color:var(--deep)}
.current .wk-kind:first-child{margin-block-start:0}
.wk-main>h2{margin-block-start:3rem;padding-block-end:.4rem;border-block-end:3px solid var(--ink)}
.wk-main>h2:first-child{margin-block-start:0}
.list li{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:1.5rem;align-content:start;padding-block:.85rem .9rem}
.list li>*{grid-column:1}
.list li>.at-page{grid-column:2;grid-row:1;font:italic .88rem/1.7 var(--serif);color:var(--soft);white-space:nowrap}
.list h3,.list li.lead h3{margin:0 0 .15rem;font:600 1.2rem/1.32 var(--display);letter-spacing:0}
.list .by{font:italic 400 .95rem/1.5 var(--serif)}
.list .summary,.list li.lead .summary{margin-block:.3rem .15rem;max-width:72ch;font-size:.9rem;line-height:1.55}
.list .meta{font-size:.8rem}
@media (max-width:52rem){.list li{display:block}.list li>.at-page{margin-block-start:.2rem}}
.facts{margin-block-start:0;background:none;border-inline-start:1px solid var(--rule);padding-block:0;padding-inline:1.5rem 0;font-size:.9rem}
.facts h2{margin-block:1.75rem .3rem;font-size:1.1rem;color:var(--deep)}.facts h2:first-child{margin-block-start:0}
@media (max-width:69.99rem){.facts{margin-block-start:2.5rem;border-inline-start:0;border-block-start:3px solid var(--ink);padding:1.25rem 0 0;columns:2 16rem;column-gap:2.5rem}.facts h2{break-after:avoid;margin-block-start:0}}
@media (max-width:48rem){.current.wk-current{grid-template-columns:minmax(0,1fr)}.wk-issue .current-cover,.wk-issue .cover-box{max-width:16rem;margin-inline:auto}}

.issue-head{padding-block-end:2.25rem;border-block-end:1px solid var(--rule)}
@media (min-width:40.01rem){.issue-head{grid-template-columns:minmax(0,16rem) minmax(0,1fr)}}
.issue-head .in-issue ul{gap:0 1.75rem;border-block:1px solid var(--rule)}
.issue-head .in-issue a{background:none;border:0;border-radius:0;padding:.55rem 0}
.issue-head .in-issue span{background:none}
.issue-head h1{font:600 clamp(2rem,4.4vw,3rem)/1.14 var(--display)}
.issue-body{max-width:60rem}
.issue-body>h2{margin-block-start:2.5rem;padding-block-end:.3rem;border-block-end:2px solid var(--deep);font:italic 700 1.3rem/1.4 var(--display);color:var(--deep)}
.pager a{border-width:1px 0;border-radius:0}

.article .head{padding-block-end:1.1rem;border-block-end:1px solid var(--rule)}
.keywords li{border-radius:0}
.head .where{margin-block-end:0}
.kind{font:italic 700 1.12rem/1.4 var(--display)}
.article h1{margin-block-end:1.25rem;font:600 clamp(2rem,4.3vw,2.9rem)/1.14 var(--display);letter-spacing:-.008em}
.authors{font-family:var(--serif)}
.article .actions{gap:.6rem 1.15rem;margin-block:0;padding-block:.85rem;border-block-end:1px solid var(--rule);font-size:.88rem}
.button{border-radius:0}
.article h2{color:var(--ink)}
.abstract{margin-block-start:2rem;border-block-start:4px solid var(--deep);padding-block-end:.75rem}
.article .abstract h2{margin-block:.75rem;font-size:1.3rem;color:var(--deep)}
.abstract p>strong:first-child{display:block;font:700 .95rem/1.7 var(--sans)}
.abstract p:has(>strong:first-child){white-space:pre-line}
.fulltext h2{margin-block-start:2.75rem;font-size:1.5rem}
.fulltext h3{font-style:italic}
.ft-figure,.ft-tablefig{border-block-start:4px solid var(--deep)}
.ft-tablefig{padding-block-start:0}
.ft-tablefig figcaption{margin:0;padding:.65rem .8rem;background:var(--mist)}
.fulltext table{border-block-end:2px solid var(--deep)}
.fulltext th,.fulltext td{padding-inline:.8rem}
.fulltext tbody tr:nth-child(even){background:var(--mist)}
.ft-notes{padding-inline:.8rem}
.ft-references{font-size:.92rem}
.contents{font-size:.86rem}
@media (min-width:66rem){.contents ol{margin-block-start:2.5rem;padding-block:0;border-block-start:3px solid var(--ink)}.contents li{border-block-end:1px solid var(--rule)}.contents a{padding-block:.55rem}}
.foot::before{border-block-start:3px double var(--rule)}
.look .shelf.all{grid-template-columns:repeat(auto-fill,minmax(min(100%,21rem),1fr));gap:0 2.5rem;padding:0}
.look .shelf.all li{max-width:none;padding-block:1.25rem;border-block-end:1px solid var(--rule)}
.look .shelf.all a{display:grid;grid-template-columns:7.5rem minmax(0,1fr);grid-template-rows:auto auto 1fr;column-gap:1.25rem}
.look .shelf.all .cover{grid-column:1;grid-row:1/span 3;margin:0}
.look .shelf.all strong{font:600 1.1rem/1.35 var(--display);margin:0 0 .3rem}
`;

const BLOCKS = tokens(['#ffffff', '#0f1725', '#4a5466', '#d6dbe4'], ['#0b0f16', '#e9edf3', '#aeb8c7', '#2b3445'],
	`--display:Bahnschrift,"Avenir Next Condensed","Roboto Condensed","Franklin Gothic Medium","Arial Narrow","Segoe UI","Noto Sans Arabic","Geeza Pro",system-ui,sans-serif;
--serif:Charter,"Bitstream Charter",Cambria,"Sitka Text",Georgia,"Noto Naskh Arabic","Geeza Pro","Segoe UI",serif`) + `
/* Colour blocks: a very large nameplate, deep colour, panels and marked sizes */
h1,h2,h3,.name,.issue-name{font-family:var(--display);font-weight:700;font-stretch:semi-condensed}
h2{font-size:1.75rem;line-height:1.1}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:0;padding-block-start:1.1rem}
.top .name{padding-block-end:.85rem;font:700 clamp(1.8rem,3.4vw,2.4rem)/1.05 var(--display)}
.top.front{padding-block-start:2.5rem}
.top.front .name{max-width:15ch;padding-block-end:.4rem;font-size:clamp(3rem,9vw,6.75rem);line-height:.95;letter-spacing:-.018em;text-wrap:balance}
.folio{gap:.25rem 1.5rem;margin-block:.35rem 1.4rem;font:600 1.05rem/1.4 var(--display)}
.top nav{align-self:stretch;gap:0;border-block-start:1px solid rgb(255 255 255 / .45);font:600 1.02rem/1.4 var(--display);font-stretch:semi-condensed}
.top nav a{padding:.7rem .85rem}
.top nav a:first-child{margin-inline-start:-.85rem}
.top nav a[aria-current]{background:#fff;color:var(--band);box-shadow:none}
@media (max-width:62rem){.top nav a{padding-inline:.65rem}.top nav a:first-child{margin-inline-start:-.65rem}}
@media (max-width:40rem){.top nav a:first-child{margin-inline-start:0}.top nav{margin-inline:-.65rem;align-self:auto}}

.news{margin-block-start:0;padding:.9rem 0;background:var(--band);color:#fff;border:0;border-block-start:1px solid rgb(255 255 255 / .45);box-shadow:0 0 0 100vmax var(--band);clip-path:inset(0 -100vmax)}
.news h2{font:700 1.15rem/1.4 var(--display);color:#fff}.news h2::before{content:none}
.news a{color:#fff}.news .meta,.news .news-kind{color:#fff}.news :focus-visible{outline-color:#fff}
.current{grid-template-columns:minmax(0,21rem) minmax(0,1fr);gap:2rem 3.5rem;align-items:center;margin:-1px 0 0;padding-block:1.75rem 3.25rem;background:var(--band);color:#fff;box-shadow:0 0 0 100vmax var(--band);clip-path:inset(0 -100vmax)}
.current h2{font:600 1.1rem/1.4 var(--display);color:#fff}.current h2::before{content:none}
.current a{color:#fff}.current :focus-visible{outline-color:#fff}
.current .issue-name{margin-block:.25rem .6rem;font:700 clamp(2.2rem,4.3vw,3.4rem)/1.02 var(--display);font-stretch:semi-condensed}
.current :is(.meta,figcaption){color:#fff}
.current .in-issue ul{gap:.6rem}
.current .in-issue a{background:none;border:2px solid rgb(255 255 255 / .6);border-radius:0;color:#fff}
.current .in-issue a:hover{background:#fff;color:var(--band)}
.current .in-issue span{background:#fff;color:var(--band);border-radius:0}
.current .actions{font-size:1.05rem}
.current .button{background:#fff;color:var(--band);border-radius:0}

main>h2::before,.front-grid>div>h2::before,.issue-body>h2::before,.more-issues>h2::before,.article>article>h2::before,.fulltext>h2::before,.fulltext>div>h2::before{content:"";display:block;width:3.5rem;height:.5rem;margin-block-end:.55rem;background:var(--bright)}
.front-grid h2{font-size:2.1rem;color:var(--deep)}
.front .list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.25rem}
.front .list li{padding:1.1rem 1.25rem 1.25rem;background:var(--mist);border:0;border-block-start:6px solid var(--deep)}
.front .list li.lead{grid-column:1/-1;padding:1.1rem 0 .75rem;background:none;border-block-start:12px solid var(--band)}
.front .list li:nth-child(2){background:var(--band);color:#fff;border-block-start-color:var(--bright)}
.front .list li:nth-child(2) :is(a,.meta,.summary){color:#fff}
.front .list li:nth-child(2) :focus-visible{outline-color:#fff}
.front .list li:last-child:nth-child(even){grid-column:1/-1}
@media (max-width:48rem){.front .list{grid-template-columns:minmax(0,1fr)}}
.list h3{margin-block-end:.5rem;font-size:1.5rem;line-height:1.12}
.list li.lead h3{font-size:clamp(2.1rem,4.2vw,3.15rem);line-height:1.02;letter-spacing:-.012em}
.list h3 a:hover{color:var(--deep)}
.list .summary{margin-block:0 .6rem;color:var(--ink);font-size:1rem}
.list li.lead .summary{font-size:1.2rem;line-height:1.5}
.list .by{font-size:.9rem}
.list li{border-block-end:0;border-inline-start:6px solid var(--deep);margin-block:1.5rem;padding-block:.2rem;padding-inline-start:1.2rem}
.front .list li{margin:0}.front .list li.lead,.front .list li:not(.lead){border-inline-start:0}
.facts{background:var(--mist);border-block-start:12px solid var(--bright);font-family:var(--serif);font-size:.98rem}
.facts h2{font:700 1.35rem/1.2 var(--display);color:var(--deep)}
.look .shelf{grid-auto-columns:minmax(12.5rem,15rem)}

.issue-head{margin-block-start:1.25rem;padding-block:2.25rem 2.75rem;grid-template-columns:minmax(0,21rem) minmax(0,1fr);background:var(--band);color:#fff;box-shadow:0 0 0 100vmax var(--band);clip-path:inset(0 -100vmax)}
.issue-head a{color:#fff}.issue-head :focus-visible{outline-color:#fff}
.issue-head h1{font-size:clamp(2.2rem,4.6vw,3.6rem);line-height:1.02}
.issue-head :is(h2,figcaption,.meta){color:#fff}
.issue-head .in-issue a{background:none;border:2px solid rgb(255 255 255 / .6);border-radius:0;color:#fff}
.issue-head .in-issue a:hover{background:#fff;color:var(--band)}
.issue-head .in-issue span{background:#fff;color:var(--band);border-radius:0}
.issue-body{max-width:56rem}
.issue-body>h2{border:0;padding:0;font-size:2.1rem}

.article .head{margin-block-start:1.75rem;padding:clamp(1.25rem,3.4vw,2.25rem);background:var(--band);color:#fff}
.head :is(a,.kind,.meta,.affiliations){color:#fff}.head :focus-visible{outline-color:#fff}
.article .head .trail{margin-block:0 1.25rem}.head .trail span{color:#fff}
.article .head .kind{margin-block:0 .6rem;font:600 1.1rem/1.4 var(--display)}
.article h1{font:700 clamp(2.1rem,4.4vw,3.25rem)/1.04 var(--display);font-stretch:semi-condensed;letter-spacing:-.012em}
.head .notice{background:var(--paper);color:var(--ink);border-inline-start-color:var(--bright)}
.head .notice a,.head .notice .meta{color:var(--deep)}.head .notice :focus-visible{outline-color:var(--deep)}
.head .retracted{background:var(--warn-mist);border-color:var(--warn)}.head .retracted h2{color:var(--warn)}
.head .retracted a,.head .retracted .meta{color:var(--warn)}
.head .actions{margin-block:1.25rem 0}
.head .button{background:#fff;color:var(--band);border-radius:0}
.preprint .kind{font:600 1.1rem/1.4 var(--display)}
.button{border-radius:0}
.abstract{margin-block-start:1.5rem;padding-block:.25rem 1rem;border-block-start:12px solid var(--bright);font-size:1.12rem}
.article .abstract h2{margin-block:1rem .5rem;font-size:2rem}
.abstract p>strong:first-child{display:block;font:700 1.2rem/1.4 var(--display);color:var(--deep)}
.abstract p:has(>strong:first-child){white-space:pre-line}
.fulltext h2{margin-block-start:3rem;font-size:2rem}
.fulltext h3{font-size:1.4rem}
.contents{font:600 1rem/1.3 var(--display)}
.contents a{padding-block:.45rem}
@media (min-width:66rem){.contents ol{margin-block-start:1.75rem;padding-block:0}.contents a{padding-inline:.8rem;border-inline-start:6px solid var(--rule)}.contents a:hover{border-inline-start-color:var(--deep);background:var(--mist)}}
.ft-tablefig{border-block-start:0;padding-block-start:0}
.fulltext thead th{padding-block:.6rem;background:var(--band);color:#fff;border:0}
.fulltext thead th a{color:#fff}
.fulltext th,.fulltext td{padding-inline:.7rem}
.fulltext tbody tr:nth-child(even){background:var(--mist)}
.fulltext table{border-block-end:6px solid var(--band)}
.ft-figure{border-block-start:12px solid var(--band)}
.pager a{background:var(--mist);border:0;border-radius:0;font-size:1rem}
.pager a:hover{background:var(--band);color:#fff}.pager a:hover span{color:#fff}
.notice{border-inline-start-width:8px}
.foot::before{border-block-start:12px solid var(--band)}
.look .shelf.all li{max-width:17rem;padding:1.1rem;background:var(--mist);border-block-start:8px solid var(--band)}
.look .shelf.all strong{font:700 1.15rem/1.2 var(--display)}
@media (max-width:40rem){.current,.issue-head{grid-template-columns:minmax(0,1fr)}}
`;

const SUMMARY = tokens(['#ffffff', '#1d2128', '#555e6b', '#dfe3e9'], ['#101216', '#e6e9ee', '#a9b1bd', '#2c323c'],
	`--sans:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,"Noto Sans Arabic","Geeza Pro",Arial,sans-serif;
--display:"Segoe UI Variable Display","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,"Noto Sans Arabic","Geeza Pro",Arial,sans-serif;
--serif:var(--sans)`) + `
/* Summary list: a solid bar, plain headlines, results under each title */
body{font-size:1.03rem;line-height:1.65}
h1,h2,h3{font-family:var(--display);font-weight:650}
h2{font-size:1.3rem;color:var(--ink)}
.band{border-block-end:5px solid var(--bright)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:0;padding-block:0}
.top .name,.top.front .name{max-width:44ch;padding-block:1rem .2rem;font:650 1.5rem/1.3 var(--display);letter-spacing:-.005em}
.top nav{gap:0 1.5rem;font-size:.92rem}
.top nav a{padding-block:.6rem .75rem}
.top nav a[aria-current]{box-shadow:inset 0 -4px #fff}
.folio{order:3;align-self:stretch;gap:.25rem 1.75rem;padding-block:.6rem;border-block-start:1px solid rgb(255 255 255 / .3);font:.9rem/1.5 var(--sans)}
@media (max-width:40rem){.top nav{gap:0 1.1rem;font-size:.86rem}.top nav a{padding-block:.35rem .5rem}}

.sm-home{display:grid;grid-template-columns:minmax(0,1fr);gap:0 3.5rem;align-items:start}
.sm-home>*{min-width:0}
@media (min-width:62rem){.sm-home{grid-template-columns:minmax(0,1fr) 20rem;grid-template-rows:auto 1fr}.sm-home>.sm-main{grid-column:1;grid-row:1/span 2}.sm-home>.current{grid-column:2;grid-row:1}.sm-home>.facts{grid-column:2;grid-row:2}}
.sm-main>h2{margin-block:2.25rem 0;padding-block-end:.6rem;border-block-end:2px solid var(--ink)}
.sm-home>.current{display:block;margin-block-start:2.25rem;padding:1.5rem;border-radius:.6rem}
.sm-home .current-cover{display:block;max-width:13rem}
.sm-home .current h2{margin:1.5rem 0 .15rem;font:650 .95rem/1.5 var(--sans);color:var(--deep)}
.sm-home .issue-name{font:650 1.25rem/1.32 var(--display)}
.sm-home .in-issue ul{gap:.4rem}.sm-home .in-issue a{border-radius:.35rem}
.sm-home .current .actions{gap:.65rem 1.25rem;font-size:.93rem;margin-block-end:0}
.sm-home>.facts{margin-block-start:1.5rem;padding:0;background:none}
.sm-home>.facts h2{font:650 1rem/1.5 var(--sans);margin-block:1.5rem .25rem;padding-block-start:1rem;border-block-start:1px solid var(--rule)}
@media (max-width:61.99rem){.sm-home>.current{display:grid;grid-template-columns:minmax(0,13rem) minmax(0,1fr);gap:1rem 1.5rem;align-items:start}.sm-home .current h2{margin-block-start:0}.sm-home>.facts{margin-block-start:2.5rem}}
@media (max-width:40rem){.sm-home>.current{grid-template-columns:minmax(0,1fr)}}
.list li{padding-block:1.5rem}
.list h3,.list li.lead h3{margin-block-end:.3rem;font:650 1.28rem/1.32 var(--display);letter-spacing:-.008em}
.list .by{font-weight:400;font-size:.92rem;color:var(--soft)}
.list .summary,.list li.lead .summary{font-size:.96rem}
.digest{margin-block:.75rem .6rem;padding-inline-start:1rem;border-inline-start:3px solid var(--bright);font-size:.95rem;line-height:1.55}
.digest b{font-weight:700;color:var(--deep)}
.list .meta{font-size:.84rem}

.issue-head h1{font-size:clamp(1.7rem,3.4vw,2.35rem);line-height:1.22;letter-spacing:-.01em}
.issue-body>h2{margin-block-start:2.75rem;border-block-end:2px solid var(--ink);color:var(--ink)}
.pager a{border-radius:.5rem}

@media (min-width:66rem){.article{grid-template-columns:minmax(0,46rem) minmax(0,15rem);justify-content:space-between}.article>.contents{grid-column:2;grid-row:1}.article>article{grid-column:1;grid-row:1}
.contents ol{inset-block-start:1.5rem;margin-block-start:2.5rem;padding-block:0;padding-inline-start:1.1rem;border-inline-start:2px solid var(--rule)}}
.contents a{color:var(--soft)}
.kind{font-weight:650}
.article h1{font:650 clamp(1.75rem,3.2vw,2.35rem)/1.22 var(--display);letter-spacing:-.012em}
.article h2{color:var(--ink)}
.article .actions{gap:.6rem;font-size:.9rem}
.article .actions a:not(.button){padding:.55rem .85rem;border:1px solid var(--rule);border-radius:.4rem;text-decoration:none}
.article .actions a:not(.button):hover{border-color:var(--deep);background:var(--mist)}
.abstract{margin-block-start:1.75rem;padding:0;background:none;border-block:1px solid var(--rule)}
.abstract.translated{padding-block-end:.5rem}
.article .abstract h2{margin-block:1.25rem .75rem}
.abstract p>strong:first-child{color:var(--deep)}
@media (min-width:40rem){.abstract p:has(>strong:first-child){display:grid;grid-template-columns:8.5rem minmax(0,1fr);column-gap:1.25rem;white-space:pre-line}}
.fulltext h2{margin-block-start:2.5rem;font-size:1.35rem}
.ft-figure,.ft-tablefig{padding:0;border:1px solid var(--rule);border-radius:.6rem;overflow:hidden}
.ft-figure img{padding:.75rem}
.fulltext figcaption{margin:0;padding:.75rem 1rem}
.ft-figure figcaption{border-block-start:1px solid var(--rule)}
.fulltext thead th{background:var(--mist);border-block-end:2px solid var(--deep)}
.fulltext thead tr:first-child th{border-block-start:0}
.fulltext table{border-block-end:0;border-block-start:1px solid var(--rule)}
.fulltext th,.fulltext td{padding-inline:.75rem}
.ft-notes{margin:0;padding:.65rem .75rem}
.ft-references{font-size:.93rem}
.keywords li{border-radius:.35rem}
.look .shelf.all{gap:1.25rem}
.look .shelf.all li{padding:1rem;border:1px solid var(--rule);border-radius:.6rem}
.look .shelf.all .cover{box-shadow:none;outline:1px solid var(--rule)}
.look .shelf.all a[aria-current] .cover{outline:4px solid var(--deep)}
`;

const MAGAZINE = tokens(['#ffffff', '#111111', '#555555', '#d9d9d9'], ['#0e0e0e', '#ededed', '#adadad', '#363636'],
	`--display:"Sitka Banner","Sitka Display","Big Caslon","Iowan Old Style","Hoefler Text","Palatino Linotype",Georgia,"Noto Naskh Arabic","Geeza Pro","Segoe UI",serif;
--serif:Charter,"Iowan Old Style","Sitka Text",Cambria,Georgia,"Noto Naskh Arabic","Geeza Pro","Segoe UI",serif`) + `
/* Picture magazine: a black and white masthead, large covers, pictures in a grid */
h1,h2,h3,.name,.issue-name{font-family:var(--display);font-weight:700}
h2{font-size:1.75rem;color:var(--ink)}
.band{background:#000;border-block-end:1px solid var(--rule)}
.top,.top.front{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:0;text-align:center;padding-block-start:1.1rem}
.top .name{padding-block-end:.7rem;font:700 clamp(2rem,4vw,2.9rem)/1.08 var(--display)}
.top.front{padding-block-start:2rem}
.top.front .name{max-width:17ch;padding-block-end:.4rem;font-size:clamp(2.9rem,8.4vw,6.5rem);line-height:.98;letter-spacing:-.016em;text-wrap:balance}
.folio{justify-content:center;gap:.25rem 1.75rem;margin-block-end:1.1rem;font:.9rem/1.5 var(--sans)}
.top nav{align-self:stretch;justify-content:center;border-block-start:1px solid #5c5c5c;font:600 .9rem/1.5 var(--sans)}
.top nav a[aria-current]{box-shadow:inset 0 -4px #fff}
@media (max-width:40rem){.top nav{gap:0 1.1rem;font-size:.84rem}.top nav a{padding-block:.4rem .55rem}.folio{margin-block-end:.7rem}}

.current{grid-template-columns:minmax(0,27rem) minmax(0,1fr);gap:2rem 3.5rem;align-items:end;margin-block-start:2.5rem;padding:0 0 2.5rem;background:none;border-block-end:3px solid var(--ink)}
.current h2{margin-block-end:.5rem;font:700 1rem/1.5 var(--sans);color:var(--deep)}
.current .issue-name{margin-block-end:.75rem;font-size:clamp(2.3rem,5.2vw,4.25rem);line-height:1.02;letter-spacing:-.015em}
.current .text{max-width:36rem;font-size:1.25rem;line-height:1.55}
.in-issue a{background:none;border-color:var(--ink);border-radius:0}
.button{background:var(--ink);color:var(--paper);border-radius:0}
.front-grid{display:block}
.front-grid h2{margin-block:2.75rem 1.25rem}
.list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,16.5rem),1fr));gap:2.5rem 1.75rem}
.list li{display:flex;flex-direction:column;align-items:flex-start;padding:.8rem 0 0;border:0;border-block-start:1px solid var(--ink)}
.thumb{display:block;align-self:stretch;aspect-ratio:3/2;margin-block-end:.9rem;overflow:hidden}
.thumb :is(svg,img){display:block;width:100%;height:100%}
.thumb img{object-fit:contain;background:#fff}
.thumb.figure{border:1px solid var(--rule)}
.list h3,.list li.lead h3{margin-block-end:.45rem;font-size:1.4rem;line-height:1.18;letter-spacing:-.005em}
.list .by{font:600 .86rem/1.5 var(--sans)}
.list .summary,.list li.lead .summary{margin-block:.45rem;font-size:.96rem}
.list .meta{margin-block-start:auto;padding-block-start:.35rem;font-size:.8rem}
.front .list li.lead .meta{margin-block-start:.5rem}
@media (min-width:46rem){.front .list li.lead{grid-column:span 2;grid-row:span 2}
.front .list li.lead h3{font-size:clamp(2rem,3.6vw,2.85rem);line-height:1.08}
.front .list li.lead .summary{font-size:1.2rem}}
.narrow .list{display:block}
.narrow .list li{display:grid;grid-template-columns:minmax(0,10rem) minmax(0,1fr);column-gap:1.25rem;padding-block:1.25rem}
.narrow .list li>:not(.thumb){grid-column:2}.narrow .list .thumb{grid-column:1;grid-row:1/span 5;align-self:start}
@media (max-width:40rem){.narrow .list li{display:flex}}
.facts{margin-block-start:3.5rem;padding:1.5rem 0 0;background:none;border-block-start:3px solid var(--ink);columns:3 15rem;column-gap:2.5rem}
.facts h2{break-after:avoid;margin-block:0 .35rem;font-size:1.25rem}
.facts p{margin-block-end:1.25rem}
.look .shelf{grid-auto-columns:minmax(13rem,15.5rem)}
.look .shelf.all{grid-template-columns:repeat(auto-fill,minmax(min(100%,clamp(9rem,24vw,15rem)),1fr))}
.shelf.all li{max-width:17rem}

.issue-head{grid-template-columns:minmax(0,27rem) minmax(0,1fr);gap:2rem 3.5rem;align-items:end;padding-block-end:2.5rem;border-block-end:3px solid var(--ink)}
.issue-head h1{font-size:clamp(2.3rem,5vw,4rem);line-height:1.02;letter-spacing:-.015em}
.issue-body{max-width:62rem}
.issue-body>h2{margin-block:3rem 1rem;padding:0;border:0;font-size:1.9rem}
.issue-body .list{display:block}
.issue-body .list li{display:grid;grid-template-columns:minmax(0,19rem) minmax(0,1fr);grid-template-rows:auto auto auto 1fr;column-gap:2rem;padding-block:1.25rem 1.5rem}
.issue-body .list li>:not(.thumb){grid-column:2}.issue-body .list .thumb{grid-column:1;grid-row:1/span 5;align-self:start;margin:0}
.issue-body .list h3{font-size:1.65rem}
.issue-body .list .meta{margin-block-start:0}
@media (max-width:44rem){.issue-body .list li{display:flex}.issue-body .list .thumb{align-self:stretch;margin-block-end:.9rem}}
.pager a{border-width:1px 0 0;border-color:var(--ink);border-radius:0;padding-inline:0}

@media (min-width:66rem){.article{grid-template-columns:12rem minmax(0,46rem)}.contents ol{margin-block-start:1.75rem;padding-block:.5rem 0;border-block-start:3px solid var(--ink)}}
.contents{font-size:.87rem}
.article .head .trail{margin-block:1.75rem 1.5rem}
.kind{font-weight:700}
.article h1{margin-block-end:1.25rem;font-size:clamp(2.3rem,5.2vw,3.75rem);line-height:1.05;letter-spacing:-.015em}
.opener{margin-block-start:1.5rem}
.article .actions{margin-block:0;padding-block:.8rem;border-block-end:1px solid var(--ink);font-size:.9rem}
.article h2{margin-block-start:3rem;padding-block-start:.6rem;border-block-start:1px solid var(--ink);color:var(--ink)}
.abstract{margin-block-start:2rem;padding:0;background:none;font-family:var(--display);font-size:1.32rem;line-height:1.55}
.article .abstract h2{margin-block:0 .75rem;padding:0;border:0;font:700 1rem/1.5 var(--sans);color:var(--deep)}
.abstract p>strong:first-child{font:700 .78em/1 var(--sans)}
.article .notice h2,.article .preprint-warning h2{margin-block:.5rem;padding:0;border:0}
.fulltext h2{font-size:1.9rem}
.ft-figure,.ft-tablefig{border-block-start:3px solid var(--ink)}
@media (min-width:80rem){.ft-figure{margin-inline-end:-8rem}}
.fulltext thead th{border-block-end:2px solid var(--ink)}
.foot::before{border-block-start:3px solid var(--ink)}
@media (max-width:40rem){.current,.issue-head{grid-template-columns:minmax(0,1fr)}}
`;

const STYLES = {weekly: WEEKLY, blocks: BLOCKS, summary: SUMMARY, magazine: MAGAZINE, ...MORE_STYLES, ...Object.fromEntries(SPECS.map((spec) => [spec.id, composeCss(spec)]))};

// On a narrow screen the covers of the front and issue pages stand in the middle
const NARROW = `
@media (max-width:40rem){.look :is(.current,.issue-head)>:is(.current-cover,.cover,.cover-box){max-width:17rem;width:100%;margin-inline:auto}}
`;

/** What is added to the site's style sheet for a chosen look */
export const lookCss = (id) => `${SHARED}${LOOK_COVER_CSS}${STYLES[id]}${NARROW}${JOINED}${PRINT}\n`;
