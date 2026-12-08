// The look of the public journal. One file, nothing loaded from elsewhere, and no
// scripts. Reading text is in a book serif; everything you operate is in the
// system's sans.
import {COVER_CSS} from './site-theme.js';

export const STYLE = `@font-face{font-family:"Source Serif 4";src:url(fonts/SourceSerif4-Roman.woff) format("woff");font-weight:400 700;font-style:normal;font-display:swap}
@font-face{font-family:"Source Serif 4";src:url(fonts/SourceSerif4-Italic.woff) format("woff");font-weight:400 700;font-style:italic;font-display:swap}
@font-face{font-family:"Inter";src:url(fonts/Inter.woff) format("woff");font-weight:400 700;font-style:normal;font-display:swap}
@font-face{font-family:"Noto Naskh Arabic";src:url(fonts/NotoNaskhArabic.woff2) format("woff2");font-weight:400 700;font-style:normal;font-display:swap;unicode-range:U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF,U+200C-200F}
:root{
  --paper:#fff;--ink:#17262e;--soft:#4e636d;--deep:#0b5963;--on-deep:#fff;--bright:#00879e;
  --mist:#eef5f6;--band:#0b5963;--rule:#cbdcdf;--warn:#a8322d;--warn-mist:#fbeceb;
  --serif:"Source Serif 4",Constantia,Charter,"Bitstream Charter","Source Serif Pro",Cambria,Georgia,serif;
  --sans:Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Roboto,sans-serif;
  color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{
  --paper:#0f181c;--ink:#e4edef;--soft:#9fb4bb;--deep:#7cccd4;--on-deep:#06282d;--bright:#4fc1d3;
  --mist:#17262c;--rule:#2d434b;--warn:#ffa49d;--warn-mist:#3a1c1b}}
*{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--paper);color:var(--ink);font:1.125rem/1.65 var(--serif);font-variant-numeric:lining-nums}
a{color:var(--deep);text-underline-offset:.18em;text-decoration-thickness:1px;overflow-wrap:anywhere}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--bright);outline-offset:3px}
h1,h2,h3{line-height:1.22;text-wrap:balance;overflow-wrap:anywhere}
.skip{position:absolute;inset-inline-start:0;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.skip:focus{inline-size:auto;block-size:auto;clip-path:none;inset-inline-start:.75rem;inset-block-start:.75rem;background:var(--paper);padding:.5rem .9rem;z-index:2}

.top,.foot,main{width:100%;max-width:74rem;margin-inline:auto;padding-inline:clamp(1.1rem,4vw,2.5rem)}
.band{background:var(--band);color:#fff}
.top{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:.5rem 2rem;padding-block-start:1.25rem}
.band a{color:#fff}.band :focus-visible{outline-color:#fff}
.name{font:700 1.75rem/1.15 var(--serif);margin:0;text-decoration:none;padding-block-end:.6rem}
.top.front{padding-block-start:3.5rem}
.top.front .name{font-size:clamp(2.2rem,4.8vw,3.4rem);letter-spacing:-.015em;max-width:24ch;text-wrap:pretty;padding-block-end:.9rem}
.top nav{display:flex;flex-wrap:wrap;gap:0 1.6rem;font:.95rem/1.5 var(--sans)}
.top nav a{text-decoration:none;padding-block:.6rem .75rem}
.top nav a:hover{text-decoration:underline}
.top nav a[aria-current]{font-weight:650;box-shadow:inset 0 -4px #fff}

main{padding-block:0 4rem;min-height:55vh}
.narrow{max-width:44rem}
.narrow h1{font-size:clamp(1.8rem,4vw,2.4rem);margin-block:2.25rem 1rem}
h2{font-size:1.45rem;color:var(--deep);margin-block:2.75rem .75rem;scroll-margin-top:1rem}
p{margin-block:0 1rem;overflow-wrap:anywhere}
.text{white-space:pre-wrap;overflow-wrap:anywhere}
.meta{font:.9rem/1.6 var(--sans);color:var(--soft)}

/* Front page and issue pages */
.front-grid{display:grid;gap:0 4rem;grid-template-columns:minmax(0,1fr)}
@media (min-width:62rem){.front-grid{grid-template-columns:minmax(0,44rem) minmax(0,1fr)}}
.list{list-style:none;margin:0;padding:0}
.list li{padding-block:1.6rem;border-block-end:1px solid var(--rule)}
.list h3{margin:0 0 .4rem;font-size:1.4rem;text-wrap:pretty}
.list h3 a{color:var(--ink);text-decoration:none}
.list h3 a:hover{color:var(--deep);text-decoration:underline}
.list p{margin:0}
.list .by{font:.95rem/1.5 var(--sans);font-weight:600}
.list .summary{margin-block:.5rem;color:var(--soft);font-size:1rem;line-height:1.55}
.list .meta a{margin-inline-start:1rem;font-weight:600}
.list li:first-child.lead{padding-block-start:.25rem}
.list li.lead h3{font-size:clamp(1.7rem,3.5vw,2.25rem);letter-spacing:-.01em}
.list li.lead .summary{font-size:1.15rem}
.facts{align-self:start;margin-block-start:2.75rem;background:var(--mist);padding:.25rem 1.5rem 1.25rem;font:.93rem/1.6 var(--sans)}
.facts h2{font-size:1.15rem;margin-block:1.25rem .25rem;font-family:var(--serif)}
.facts p{margin-block-end:.5rem}
.issues li{padding-block:1.1rem}
.issues .meta{display:block}

/* The current issue, covers and moving between issues */
${COVER_CSS}@media (prefers-color-scheme:dark){.cover{filter:brightness(.9)}}
.current{display:grid;grid-template-columns:minmax(0,19rem) minmax(0,1fr);gap:1.5rem 3rem;align-items:center;background:var(--mist);margin-block-start:2.5rem;padding:clamp(1.25rem,3.5vw,2.5rem)}
.current h2{margin:0 0 .25rem;font:600 1rem/1.5 var(--sans)}
.issue-name{font:700 clamp(1.6rem,3.5vw,2.4rem)/1.2 var(--serif);margin:0 0 .25rem;text-wrap:balance}
.in-issue ul{list-style:none;display:flex;flex-wrap:wrap;gap:.5rem;margin:1rem 0 0;padding:0;font:.92rem/1.4 var(--sans)}
.in-issue a{display:inline-flex;gap:.55rem;align-items:center;background:var(--paper);border:1px solid var(--rule);border-radius:2rem;padding-block:.4rem;padding-inline:1rem .5rem;text-decoration:none;color:var(--ink)}
.in-issue a:hover{border-color:var(--deep);color:var(--deep)}
.in-issue span{min-width:1.6rem;text-align:center;background:var(--mist);color:var(--deep);font-weight:700;border-radius:1rem;padding-inline:.35rem}
.shelf{list-style:none;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(11rem,13rem);justify-content:start;gap:1.75rem;overflow-x:auto;scroll-snap-type:x proximity;margin:0;padding:.5rem .25rem 1.75rem}
.shelf li{scroll-snap-align:start}
.shelf a{display:block;text-decoration:none;color:var(--ink);font:.9rem/1.45 var(--sans)}
.shelf .cover{margin-block-end:.8rem;transition:transform .18s}
.shelf a:hover .cover{transform:translateY(-.4rem)}
.shelf a:hover strong{text-decoration:underline}
.shelf strong,.shelf span{display:block}.shelf span{color:var(--soft)}
.issue-head{display:grid;grid-template-columns:minmax(0,19rem) minmax(0,1fr);gap:1.5rem 3rem;align-items:start;margin-block-start:1.75rem}
.issue-head h1{margin:0 0 .5rem;font-size:clamp(1.9rem,4vw,2.7rem)}
.issue-head h2{font:600 1rem/1.5 var(--sans);margin-block:1.5rem 0}
.issue-body{max-width:48rem}
.issue-body>h2{margin-block-start:3.25rem;padding-block-end:.5rem;border-block-end:3px solid var(--deep)}
.trail{font:.9rem/1.5 var(--sans);margin-block:1.75rem 0}
.trail span{color:var(--soft);margin-inline:.35rem}
.pager{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1rem;margin-block:1.5rem;font:.9rem/1.4 var(--sans)}
.pager a{display:block;border:1px solid var(--rule);border-radius:.4rem;padding:.75rem 1rem;text-decoration:none;color:var(--ink)}
.pager a:hover{border-color:var(--deep);background:var(--mist)}
.pager span{display:block;color:var(--deep);font-weight:650}
.pager strong{display:block;font-weight:400}
.pager .next{text-align:end}
.pager .prev span::before{content:"\\2190  "}.pager .next span::after{content:"  \\2192"}
[dir=rtl] .pager .prev span::before{content:"\\2192  "}[dir=rtl] .pager .next span::after{content:"  \\2190"}
@media (prefers-reduced-motion:reduce){.shelf .cover{transition:none}}
@media (max-width:40rem){.current,.issue-head{grid-template-columns:minmax(0,1fr)}.current-cover,.issue-head>.cover{max-width:18rem}.pager{grid-template-columns:minmax(0,1fr)}.pager>span{display:none}}

.every{list-style:none;margin:0;padding:0}
.every li{padding-block:.7rem;border-block-end:1px solid var(--rule)}
.every span{display:block;font:.9rem/1.5 var(--sans);color:var(--soft)}
/* A page of titles is not a page of underlines: they show when pointed at */
.every li>a{color:var(--ink);text-decoration:none}
.every li>a:hover{color:var(--deep);text-decoration:underline}
.every .file{margin-inline-start:.5rem;font-weight:600}
/* Policies and the editorial board */
.policy h3{margin-block:1.75rem .5rem;font-size:1.15rem}
.policy{scroll-margin-top:1rem}
.board{list-style:none;margin:0;padding:0}
.board li{padding-block:1.1rem;border-block-end:1px solid var(--rule)}
.board li>*{display:block}
.board .role{font:600 .92rem/1.5 var(--sans);color:var(--deep)}
.board li>span,.board a{font:.95rem/1.55 var(--sans)}

/* An article */
.article{display:grid;grid-template-columns:minmax(0,44rem);justify-content:center;gap:0 4rem}
@media (min-width:66rem){.article{grid-template-columns:13rem minmax(0,44rem);justify-content:start}}
.contents{font:.9rem/1.45 var(--sans)}
.contents ol{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;padding-block:1rem 0}
.contents a{display:block;padding-block:.3rem;color:var(--ink);text-decoration:none}
.contents a:hover{color:var(--deep);text-decoration:underline}
@media (min-width:66rem){.contents ol{position:sticky;inset-block-start:0;display:block;padding-block:3rem 1rem}}
.kind{margin-block:2.5rem .5rem;font:600 .95rem/1.5 var(--sans);color:var(--deep)}
.article .trail{margin-block:2.25rem 0}.article .trail+.kind{margin-block-start:1rem}
.article h1{text-wrap:pretty;margin:0 0 1.1rem;font-size:clamp(1.75rem,3.3vw,2.5rem);font-weight:600;line-height:1.15;letter-spacing:-.015em}
.authors,.affiliations{list-style:none;margin:0;padding:0;font-family:var(--sans)}
/* The names run on, separated by commas */
.authors{font-size:1.02rem;font-weight:600;line-height:1.6}
.authors li{display:inline}
.authors>li:not(:last-child)::after,.authors .more li:not(:last-child)::after{content:", "}
[dir=rtl] .authors li:not(:last-child)::after{content:"\\060c  "}
.authors>li:has(+.more.phone)::after{content:none}
.authors .phone,.actions.take-more{display:none}
.authors a{font-weight:400;font-size:.85rem;margin-inline-start:.45rem}
.authors sup{font-weight:400;margin-inline-start:.1rem;line-height:0}
.affiliations{margin-block-start:.4rem;font-size:.9rem;color:var(--soft);counter-reset:place}
.affiliations li{counter-increment:place}
.affiliations li::before{content:counter(place);vertical-align:super;font-size:.7em;margin-inline-end:.25rem}
.affiliations.one li::before{content:none}
.where{margin-block:.9rem 0}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem 1.5rem;margin-block:1.5rem;font:600 .98rem/1.4 var(--sans)}
.button{display:inline-block;background:var(--deep);color:var(--on-deep);padding:.7rem 1.4rem;border-radius:.4rem;text-decoration:none}
.button:hover{filter:brightness(1.12);text-decoration:underline}
/* The article's route, from arrival to publication */
.route{list-style:none;display:flex;margin:0;padding:1.25rem 0;border-block:1px solid var(--rule);font:.85rem/1.4 var(--sans);color:var(--soft)}
.route li{position:relative;flex:1;padding-block-start:1.35rem;padding-inline-end:.75rem}
.route li:last-child{flex:0 1 auto;padding-inline-end:0}
.route li::before{content:"";position:absolute;inset-block-start:.36rem;inset-inline:0;height:2px;background:var(--bright)}
.route li:last-child::before{display:none}
.route li::after{content:"";position:absolute;inset-block-start:0;inset-inline-start:0;width:.9rem;height:.9rem;border-radius:50%;background:var(--paper);border:3px solid var(--bright)}
.route li:last-child::after{background:var(--bright)}
.route strong{display:block;color:var(--ink);font-weight:650}
.route span{display:block}
.notice{margin-block:1.5rem;padding:.5rem 1.25rem;background:var(--mist);border-inline-start:4px solid var(--deep)}
.notice h2{margin-block:.5rem;font-size:1.2rem}
.retracted{background:var(--warn-mist);border:3px solid var(--warn)}
.retracted h2{color:var(--warn)}
.abstract{background:var(--mist);padding:.25rem clamp(1.1rem,3vw,1.75rem) .6rem;margin-block-start:2rem}
.abstract h2{margin-block:1.1rem .6rem}
.abstract p{white-space:pre-wrap;overflow-wrap:anywhere}
/* Paragraphs of an article are set a line and a third apart, as in the best-read journals */
.fulltext p,.abstract p{margin-block:0 1.3em}
.keywords{list-style:none;display:flex;flex-wrap:wrap;gap:.5rem;margin:0;padding:0;font:.9rem/1.4 var(--sans)}
.keywords li{border:1px solid var(--rule);border-radius:2rem;padding:.3rem .85rem}
.declarations dt{font-weight:700}
.declarations dd{margin:0 0 1rem;white-space:pre-wrap;overflow-wrap:anywhere}
.cite{user-select:all;border-inline-start:4px solid var(--rule);padding-inline-start:1rem;font-size:1.02rem;overflow-wrap:anywhere}

.foot{padding-block:0 2.5rem;font:.88rem/1.7 var(--sans);color:var(--soft);display:flex;flex-wrap:wrap;justify-content:space-between;gap:.5rem 2rem}
.foot::before{content:"";flex-basis:100%;border-block-start:1px solid var(--rule);margin-block:0 .75rem}
.foot p{margin:0}

@media (max-width:40rem){body{font-size:1.06rem}.route{flex-direction:column;gap:.9rem}.route li{padding-block:0;padding-inline:1.6rem 0}.route li::before{inset-block:.9rem -1.1rem;inset-inline:.4rem auto;width:2px;height:auto}.route li::after{inset-block-start:.15rem}}

/* The terms line under an article's authors, and a long list of authors folded */
.strip{margin:.9rem 0 0;font:.88rem/1.5 var(--sans);color:inherit;display:flex;flex-wrap:wrap}
.strip span+span::before{content:"\\00b7";margin-inline:.6rem}
.strip a{color:inherit}
.authors .more::after{content:none}
.authors details{display:inline}
.authors .more summary{display:inline-block;list-style-position:inside}
.authors .more summary{cursor:pointer;font-weight:400;font-size:.9rem;color:inherit;text-decoration:underline;padding-block:.1rem;min-height:24px}
.authors .more ul{list-style:none;margin:.3rem 0 0;padding:0;font-weight:600}

/* A phone: three names, and above the abstract only the file itself */
@media (max-width:40rem){
  .authors>.wide,.authors summary .wide{display:none}
  .authors .phone,.authors li.phone{display:inline}
  .authors>li:has(+.more.phone)::after{content:", "}
  .take a:not(.button){display:none}
  .take:not(:has(.button)){display:none}
  .actions.take-more{display:flex;margin-block:1rem 0;font-weight:400;font-size:.95rem}
}
/* At a glance: sentences of the aim, the results and the conclusions, set apart from the abstract */
.glance{margin-block:1.75rem 0;padding-inline-start:1.1rem;border-inline-start:3px solid var(--deep)}
.article .glance h2{font:600 .85rem/1.3 var(--sans);letter-spacing:.02em;color:var(--deep);margin:0 0 .6rem;padding:0;border:0}
.glance dl{margin:0}.glance dl>div{margin-block:0 .65rem}
.glance dt{font:650 .8rem/1.4 var(--sans);color:var(--soft)}
.glance dd{margin:0;font-size:1.05rem;line-height:1.55}
.glance ul{margin:0;padding-inline-start:1.1rem}.glance li{margin-block:0 .5rem;font-size:1.05rem;line-height:1.55}
/* Plain-language summary: the authors' own summary for a reader outside the field, ruled like the abstract */
section.summary{margin-block-start:1.75rem;padding:.25rem clamp(1.1rem,3vw,1.75rem) .6rem;border-block:1px solid var(--rule,currentColor)}
.article section.summary h2{margin-block:1.1rem .6rem}
section.summary p{white-space:pre-wrap;overflow-wrap:anywhere;font-size:1.05rem;line-height:1.6}

/* Titles and abstracts in further languages, and right-to-left scripts */
.translated h3{font-size:1.2rem;margin-block:0 .6rem}
.translated .keywords{margin-block-end:1rem}
.translated .keywords li{background:var(--paper)}
/* Joined scripts are pulled apart by letter spacing */
[dir=rtl] :is(h1,h2,h3,.name),:is(h1,h2,h3)[dir=rtl],:lang(ar),:lang(fa),:lang(ur),:lang(ps){letter-spacing:0!important}
/* Covers are drawn from left to right, whatever the page around them */
.cover{direction:ltr}
/* A letter shape for Arabic script where the book serifs have none, and more room */
:lang(ar),:lang(fa),:lang(ur),:lang(ps){--serif:"Noto Naskh Arabic","Source Serif 4",Constantia,Cambria,"Geeza Pro","Segoe UI",Tahoma,serif}
.translated:lang(ar),.translated:lang(fa),.translated:lang(ur),.translated:lang(ps){font-family:var(--serif)}
body:lang(ar),.translated[dir=rtl]{line-height:1.85}
/* On a right-to-left page, short facts stay on the reading side whatever their language */
html[dir=rtl] :is(.declarations dd,.affiliations li,.facts p,.collections li,.journal-line),.fulltext div[dir=rtl] :is(th,td){text-align:right}
/* Printed: what the page says, in a book's measure, without what only a screen needs */
.print-id{display:none}
.rail{font:.9rem/1.5 var(--sans);margin-block-start:2.5rem;padding-block-start:.9rem;border-block-start:1px solid var(--rule)}
.rail h2,.article .rail h2{font:600 .85rem/1.3 var(--sans);letter-spacing:.02em;color:var(--deep);margin:0 0 .6rem;padding:0;border:0}
.rail dl{margin:0}.rail dl>div{margin-block:0 .8rem}
.rail dt{font-weight:650}.rail dd{margin:0;color:var(--soft)}
.rail dt a{display:inline-block;padding-block:.2rem}
.languages ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:0 1.25rem}
.languages a,.languages span{display:inline-block;padding-block:.2rem}
.languages [aria-current]{font-weight:650;color:var(--ink)}
.foot .languages{flex-basis:100%}
/* Things a finger has to hit: at least 24 pixels high */
.trail a,.where a,.foot a,.footer li a,.ft-links a,.ft-back a,.list .meta a,.every a,.board a,.top-row a{display:inline-block;min-height:24px;padding-block:.15rem}
.meta a,.actions a,.all-link a,.news a{display:inline-block;min-height:24px;padding-block:.1rem}
.ft-links a,.ft-back a{padding-block:.3rem}
.ft-back a{min-width:24px;text-align:center}
.issue-title h1{margin:0 0 .5rem;font-size:clamp(1.9rem,4vw,2.7rem)}
.issue-side h2{font:600 1rem/1.5 var(--sans);margin-block:1.5rem 0}
.issue-side>:first-child{max-width:14rem}
@page{size:A4;margin:18mm 16mm 20mm;@bottom-center{content:counter(page);font:8pt sans-serif;color:#444}}

@media (forced-colors:active){
  .top nav a[aria-current],.contents a[aria-current],.pager a[aria-current]{text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:.3em;box-shadow:none}
  .abstract,.current,.facts,.notice,.head,.list li.lead{border:1px solid CanvasText}
  .shelf a[aria-current] .cover{outline:3px solid Highlight}
}
@media print{
  :root{--paper:#fff;--ink:#000;--soft:#333;--deep:#000;--mist:#fff;--rule:#999;--bright:#555}
  html,body{background:#fff;color:#000}
  body{font:10.5pt/1.4 var(--serif)}
  .top nav,.contents,.actions,.actions.take-more,.skip,.foot nav,.pager,.shelf,.mast,.utility,.navbar,.languages,.footer,.top-row,.trail,.ft-full,.issue-side,.rail{display:none}
  .band{background:none;color:#000}.band a{color:#000}
  main{max-width:none;padding:0;min-height:0}
  .article,.article>article{display:block}
  .print-id{display:block;font:8.5pt/1.4 var(--sans);margin:0 0 10pt;padding-block-end:4pt;border-block-end:.5pt solid #000;overflow-wrap:anywhere}
  .kind{margin-block:0 6pt}
  .article h1{font-size:20pt;line-height:1.15;margin-block-end:8pt}
  h2{font-size:13pt;break-after:avoid;margin-block:14pt 4pt}h3,h4{break-after:avoid}
  .abstract,.glance{background:none;border-inline:0;padding-inline:0}
  .abstract{padding-block:6pt 0}
  .fulltext p,.abstract p{orphans:3;widows:3;margin-block-end:.7em}
  figure,figcaption,table,thead,tr,.notice,.glance,.route,.cite{break-inside:avoid}
  figcaption{break-before:avoid}
  .ft-figure img{max-height:120mm;width:auto;max-width:100%;object-fit:contain}
  .fulltext table{font-size:8.5pt}.ft-scroll{overflow:visible}
  a{color:inherit;text-decoration:none}
  /* A reader of paper cannot click: say where each outside link goes */
  .fulltext a[href^="http"]::after,.strip a[href^="http"]::after{content:" (" attr(href) ")";font:7.5pt var(--sans);overflow-wrap:anywhere;word-break:break-all}
  .ft-references li{break-inside:avoid}
  .ft-links a{display:inline;min-height:0;padding:0}
}`;
