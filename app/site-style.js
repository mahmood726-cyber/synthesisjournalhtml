// The look of the public journal. One file, nothing loaded from elsewhere, and no
// scripts. Reading text is in a book serif; everything you operate is in the
// system's sans.
export const STYLE = `:root{
  --paper:#fff;--ink:#17262e;--soft:#4e636d;--deep:#0b5963;--on-deep:#fff;--bright:#00879e;
  --mist:#eef5f6;--rule:#cbdcdf;--warn:#a8322d;--warn-mist:#fbeceb;
  --serif:Constantia,Charter,"Bitstream Charter","Source Serif 4","Source Serif Pro",Cambria,Georgia,serif;
  --sans:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Roboto,sans-serif;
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
.skip{position:absolute;inset-inline-start:-999rem}
.skip:focus{inset-inline-start:.75rem;inset-block-start:.75rem;background:var(--paper);padding:.5rem .9rem;z-index:2}

.top,.foot,main{width:100%;max-width:74rem;margin-inline:auto;padding-inline:clamp(1.1rem,4vw,2.5rem)}
.top{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:.5rem 2rem;padding-block-start:1.5rem}
.top::after,.foot::before{content:"";flex-basis:100%;border-block-start:3px solid var(--deep);margin-block-start:.35rem}
.name{font:700 1.75rem/1.15 var(--serif);color:var(--deep);margin:0;text-decoration:none}
.top.front{padding-block-start:3rem}
.top.front .name{font-size:clamp(2.1rem,4.6vw,3.2rem);letter-spacing:-.015em;color:var(--ink);max-width:24ch;text-wrap:pretty}
.top nav{display:flex;flex-wrap:wrap;gap:.25rem 1.6rem;font:.95rem/1.5 var(--sans)}
.top nav a{color:var(--ink);text-decoration:none;padding-block:.35rem}
.top nav a:hover{color:var(--deep);text-decoration:underline}
.top nav a[aria-current]{color:var(--deep);font-weight:650;box-shadow:inset 0 -3px var(--bright)}

main{padding-block:0 4rem;min-height:55vh}
.narrow{max-width:44rem}
.narrow h1{font-size:clamp(1.8rem,4vw,2.4rem);margin-block:2.25rem 1rem}
h2{font-size:1.45rem;color:var(--deep);margin-block:2.75rem .75rem;scroll-margin-top:1rem}
p{margin-block:0 1rem}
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

/* An article */
.article{display:grid;grid-template-columns:minmax(0,44rem);justify-content:center;gap:0 4rem}
@media (min-width:66rem){.article{grid-template-columns:13rem minmax(0,44rem);justify-content:start}}
.contents{font:.9rem/1.45 var(--sans)}
.contents ol{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;padding-block:1rem 0}
.contents a{display:block;padding-block:.3rem;color:var(--ink);text-decoration:none}
.contents a:hover{color:var(--deep);text-decoration:underline}
@media (min-width:66rem){.contents ol{position:sticky;inset-block-start:0;display:block;padding-block:3rem 1rem}}
.kind{margin-block:2.5rem .5rem;font:600 .95rem/1.5 var(--sans);color:var(--deep)}
.article h1{text-wrap:pretty;margin:0 0 1.1rem;font-size:clamp(2rem,4.6vw,2.9rem);line-height:1.12;letter-spacing:-.015em}
.authors,.affiliations{list-style:none;margin:0;padding:0;font-family:var(--sans)}
.authors{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;font-size:1.02rem;font-weight:600}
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
.keywords{list-style:none;display:flex;flex-wrap:wrap;gap:.5rem;margin:0;padding:0;font:.9rem/1.4 var(--sans)}
.keywords li{border:1px solid var(--rule);border-radius:2rem;padding:.3rem .85rem}
.declarations dt{font-weight:700}
.declarations dd{margin:0 0 1rem;white-space:pre-wrap;overflow-wrap:anywhere}
.cite{user-select:all;border-inline-start:4px solid var(--rule);padding-inline-start:1rem;font-size:1.02rem;overflow-wrap:anywhere}

.foot{padding-block:0 2.5rem;font:.88rem/1.7 var(--sans);color:var(--soft);display:flex;flex-wrap:wrap;justify-content:space-between;gap:.5rem 2rem}
.foot::before{border-block-start-width:1px;border-color:var(--rule);margin-block:0 .75rem}
.foot p{margin:0}

@media (max-width:40rem){body{font-size:1.06rem}.route{flex-direction:column;gap:.9rem}.route li{padding:0 0 0 1.6rem}.route li::before{inset:.9rem auto -1.1rem .4rem;width:2px;height:auto}.route li::after{inset-block-start:.15rem}}
@media print{
  :root{--paper:#fff;--ink:#000;--soft:#333;--deep:#000;--mist:#fff;--rule:#999;--bright:#555}
  body{font-size:10.5pt;line-height:1.4}.top nav,.contents,.actions,.skip,.foot nav{display:none}
  .article{display:block}.abstract{padding:0}a{color:inherit;text-decoration:none}h2{break-after:avoid;margin-block-start:14pt}
}`;
