// How the website's own design looks (app/site-front.js). It takes the journal's
// colour from the same variables as the rest of the site. Added only where the
// journal has chosen no other look.
export const FRONT_STYLE = `
:root{--serif:"Source Serif 4",Charter,"Bitstream Charter",Cambria,Georgia,serif;
  --display:"Source Serif 4",Charter,"Bitstream Charter",Georgia,serif;
  --dark:color-mix(in srgb,var(--band) 52%,#000);--action:var(--deep)}
h1,h2,h3,.name,.foot-name{font-family:var(--display)}
.wrap{width:100%;max-width:76rem;margin-inline:auto;padding-inline:clamp(1.1rem,4vw,2rem)}
main.home{max-width:none;padding:0}
.button.primary{font:600 .95rem/1.2 var(--sans);padding:.85rem 1.35rem;text-decoration:none;white-space:nowrap}
.utility{background:var(--dark);color:#d6e7e9;font:.82rem/1.4 var(--sans)}
.utility .wrap{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;align-items:center;min-height:2.4rem}
.utility a{color:#fff}.utility .end{margin-inline-start:auto}
.mast .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:1rem 1.75rem;padding-block:1rem .9rem}
.mast .name{flex:0 1 auto;min-width:0;margin:0;padding:0;font-weight:700;font-size:clamp(1.8rem,3.4vw,2.7rem);line-height:1.05;letter-spacing:-.015em;color:var(--ink);text-decoration:none;max-width:22ch;text-wrap:balance}
.strap{margin:0;padding-inline-start:1.75rem;border-inline-start:1px solid var(--rule);color:var(--soft);font-size:1rem;line-height:1.45;max-width:20rem}
.mast .button{flex:none;margin-inline-start:auto}
@media (min-width:40.01rem){.mast .wrap{flex-wrap:nowrap}}
.strap{flex:0 1 20rem;min-width:0}
/* Inner pages need the journal's name, not its whole front */
.mast.inner .wrap{padding-block:.9rem}.mast.inner .name{font-size:clamp(1.4rem,2.6vw,1.9rem);max-width:none}.mast.inner .strap{display:none}
html{scroll-padding-top:4.5rem}
.navbar a:focus-visible{outline-offset:-3px}
.home .in-issue li:only-child{display:none}
/* One date is no journey: it is already said under the names */
.route:has(li:only-child){display:none}
.article>article>h1:first-child{margin-block-start:2.25rem}
main.narrow{max-width:76rem}main.narrow>*{max-width:46rem}main.narrow>.part{max-width:none}.narrow>.part>.wrap{padding-inline:0}
.navbar{position:sticky;inset-block-start:0;z-index:1;background:var(--paper);border-block-start:1px solid var(--rule);border-block-end:2px solid var(--ink)}
.navbar nav{display:flex;flex-wrap:wrap;gap:0 1.5rem;font:600 .92rem/1.4 var(--sans)}
.navbar a{color:var(--ink);text-decoration:none;white-space:nowrap;padding-block:.95rem .75rem;border-block-end:3px solid transparent;margin-block-end:-2px}
.navbar a:hover{border-block-end-color:var(--deep)}
.navbar a[aria-current]{border-block-end-color:var(--action)}
.hero{background:var(--dark) radial-gradient(120% 140% at 82% 15%,color-mix(in srgb,var(--band) 90%,#fff) 0,transparent 62%);color:#fff}
.hero .wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,11.5rem);gap:1.5rem 4rem;align-items:center;padding-block:clamp(1.4rem,2.5vw,1.9rem)}
.hero a{color:#fff}
.hero-kind{margin-block:0 .5rem;font:600 .95rem/1.4 var(--sans);color:#bfe0e2}
.hero h1,.hero h2{margin:0;font:600 clamp(1.5rem,2.6vw,2.1rem)/1.15 var(--display);letter-spacing:-.012em;color:#fff;max-width:44ch;text-wrap:balance}
.hero h2 a{text-decoration:none}.hero h2 a:hover{text-decoration:underline}
.hero-text{margin-block:.65rem 0;font-size:1.02rem;line-height:1.5;color:#e0eff0;max-width:72ch;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.hero-by{margin-block:.5rem 0;font:.93rem/1.5 var(--sans);color:#c5e0e2}
.hero-actions{display:flex;flex-wrap:wrap;gap:.8rem;margin-block:.9rem 0}.hero-actions .button{padding-block:.6rem}
.button.outline{background:transparent;color:#fff;box-shadow:inset 0 0 0 1px #fff;font:600 .95rem/1.2 var(--sans);padding:.85rem 1.35rem;text-decoration:none}
.button.outline:hover{background:rgb(255 255 255 / .1)}
.hero .cover-box{margin:0}.hero figcaption{color:#c5e0e2}
.hero :focus-visible,.utility :focus-visible,.footer :focus-visible{outline-color:#ffd58a}
.home .news,.home .shelf-part,.home .front-grid{width:100%;max-width:76rem;margin-inline:auto;padding-inline:clamp(1.1rem,4vw,2rem)}
.home .front-grid{padding-block:0 3.5rem;gap:0 4.5rem}
@media (min-width:62rem){.home .front-grid{grid-template-columns:minmax(0,1fr) minmax(0,19rem)}}
.home .front-grid>div>h2{color:var(--ink);font-size:1.45rem;margin-block:1.25rem .6rem}
.home .list li{padding-block:1.05rem}
.home .list .summary{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.home .facts h2{margin-block:1.1rem .2rem;color:var(--ink);font-size:1.02rem}
.home .front-grid>div>h2+.list{border-block-start:2px solid var(--ink)}
.home .list li.lead h3,.home .list h3{font-size:1.28rem}
.home .list li.lead .summary{font-size:1rem}
/* A picture of the first figure beside the newest few articles: text left, picture right, one size */
.home .list li.has-thumb>.thumb{display:none}
.home .list li.has-thumb>*{grid-column:1}
.home .list li.has-thumb>.thumb{grid-column:2;grid-row:1 / span 4;margin-block-start:.35rem}
.home .list .thumb img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;background:#fff;outline:1px solid var(--rule);outline-offset:-1px}
@media (min-width:40rem){.home .list li.has-thumb{display:grid;grid-template-columns:minmax(0,1fr) 14.5rem;column-gap:1.75rem;align-items:start}.home .list li.has-thumb>.thumb{display:block}}
@media print{.home .list .thumb{display:none}}
.home aside .current{display:block;background:none;padding:0;margin-block-start:1.25rem}
.home aside .current h2{margin:0 0 .8rem;padding-block-start:.8rem;border-block-start:2px solid var(--ink);font:600 1.2rem/1.3 var(--display)}
/* The opening panel already shows this cover */
.home aside .current-cover,.home aside .current>div>.cover-box{display:none}
.home aside .issue-name{font-size:1.2rem}
.home aside.beside .facts{background:var(--mist)}
.home .shelf-part{padding-block-end:2.5rem}
/* The row of covers holds a whole number of them: none is cut in half at the edge */
.home .shelf-part .shelf{grid-auto-columns:calc((100% - 5 * 1.75rem) / 6);scroll-snap-type:x mandatory;padding-inline:0}
@media (max-width:62rem){.home .shelf-part .shelf{grid-auto-columns:calc((100% - 3 * 1.75rem) / 4)}}
@media (max-width:40rem){.home .shelf-part .shelf{grid-auto-columns:calc((100% - 1.75rem) / 2)}}
.part{border-block-start:1px solid var(--rule);padding-block:3.5rem}
.part h2{margin:0 0 1.75rem;color:var(--ink);font-size:1.9rem}
.types{list-style:none;margin:0;padding:0;border-block-start:2px solid var(--ink)}
.types>li{display:grid;grid-template-columns:minmax(0,17rem) minmax(0,1fr) minmax(0,16rem);gap:.4rem 2rem;padding-block:1.4rem;border-block-end:1px solid var(--rule);align-items:baseline}
.types h3{margin:0;font-size:1.35rem}.types p{margin:0;color:var(--soft);font-size:1rem}
.types ul{list-style:none;margin:0;padding:0;font:.87rem/1.6 var(--sans)}
.steps{list-style:none;counter-reset:step;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));margin:0;padding:1rem 0 0}
.steps li{counter-increment:step;position:relative;padding-block-start:2.1rem;padding-inline-end:1.5rem;border-block-start:2px solid var(--rule)}
.steps li::before{content:counter(step);position:absolute;inset-block-start:-1.1rem;inset-inline-start:0;width:2.1rem;height:2.1rem;border-radius:50%;background:var(--paper);border:2px solid var(--deep);color:var(--deep);font:700 .88rem/1.85rem var(--sans);text-align:center}
.steps h3{margin:0 0 .35rem;font-size:1.2rem}.steps p{margin:0;font:.9rem/1.6 var(--sans);color:var(--soft)}
.standards{background:var(--mist);padding-block:3.5rem}
.standards .wrap{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2rem 2.5rem}
.standards h2{margin:0 0 .5rem;padding-block-start:1rem;border-block-start:3px solid var(--deep);color:var(--ink);font-size:1.2rem}
.standards p{margin:0;font:.93rem/1.65 var(--sans);color:var(--soft)}
.footer{background:var(--dark);color:#c3dcde;padding-block:3.25rem 2rem;font:.9rem/1.65 var(--sans)}
.footer .wrap{display:grid;grid-template-columns:minmax(0,1.5fr) repeat(3,minmax(0,1fr));gap:2rem 2.5rem}
.footer a{color:#e4f1f2;text-decoration:none}.footer a:hover{text-decoration:underline}
.footer h2{margin:0 0 .75rem;color:#fff;font:600 .95rem/1.4 var(--sans)}
.footer ul{list-style:none;margin:0;padding:0}.footer li{padding-block:.2rem}
.foot-name{margin:0 0 .75rem;color:#fff;font-size:1.9rem;font-weight:700;line-height:1.15;overflow-wrap:anywhere}
.foot-last{grid-column:1/-1;margin:0;padding-block-start:1.25rem;border-block-start:1px solid rgb(255 255 255 / .16);font-size:.82rem}
@media (max-width:62rem){.hero .wrap{grid-template-columns:minmax(0,1fr)}.hero-cover{max-width:11rem}.strap{display:none}
  .types>li{grid-template-columns:minmax(0,1fr)}.steps{grid-template-columns:minmax(0,1fr);gap:2rem}
  .standards .wrap,.footer .wrap{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:40rem){.mast .wrap{flex-direction:column;align-items:flex-start}.mast .button{margin-inline-start:0}
  .navbar{position:static}.navbar nav{flex-wrap:nowrap;overflow-x:auto;gap:0 1.25rem;scrollbar-width:thin}.navbar a{flex:none;padding-block:.6rem .45rem}
  html{scroll-padding-top:0}.hero-cover{max-width:8rem}.mast.inner .button{display:none}
  .standards .wrap,.footer .wrap{grid-template-columns:minmax(0,1fr)}}
[dir=rtl] :is(h1,h2,h3,.name,.foot-name){letter-spacing:0!important}
@media (prefers-color-scheme:dark){.hero,.footer,.utility{--dark:var(--band)}}
@media print{.utility,.navbar,.mast .button,.footer nav,.hero-actions,.steps{display:none}.utility,.hero,.footer,.standards{background:none;color:#000}.hero :is(h1,h2,a,p),.footer :is(p,a){color:#000}}

/* ---- Second edition: ruled, not boxed. One column to read in, the furniture beside it. ---- */
:lang(ar),:lang(fa),:lang(ur),:lang(ps){--serif:"Noto Naskh Arabic","Source Serif 4",Charter,Georgia,serif;--display:"Noto Naskh Arabic","Source Serif 4",Georgia,serif}
.button,.button.primary,.button.outline{border-radius:0}
.button.primary{background:transparent;color:var(--deep);box-shadow:inset 0 0 0 1.5px var(--deep)}
.button.primary:hover{background:var(--deep);color:var(--on-deep);filter:none;text-decoration:none}
.hero .button.primary{background:#fff;color:var(--dark);box-shadow:none}
.hero .button.primary:hover{background:#e6f1f2;color:var(--dark)}
/* The name, with a mark in the journal's colour */
.mast .name::before{content:"";display:inline-block;inline-size:.3em;block-size:.3em;margin-inline-end:.28em;background:var(--deep);vertical-align:.12em}
.mast.inner .name::before{inline-size:.34em;block-size:.34em}
/* Reading */
.fulltext p,.abstract p{hyphens:auto;hanging-punctuation:first}
h1,h2,h3,.fulltext table,.facts,.contents{hyphens:manual}
sub,sup{line-height:0}
.article h2{font-weight:600;color:var(--ink);font-size:1.5rem;margin-block:3rem .7rem;padding-block-start:.85rem;border-block-start:1px solid var(--rule)}
.article>article>h2:first-child{border-block-start:0}
.article h1{font-weight:600;letter-spacing:-.02em;line-height:1.15;font-size:clamp(1.75rem,3.3vw,2.5rem)}
/* The head of an article: a heavy rule, what kind of paper it is, the title, the people, the terms it stands on */
.kind{margin-block:2.5rem .9rem;padding-block-start:.85rem;border-block-start:3px solid var(--ink);font:600 .85rem/1.4 var(--sans);color:var(--deep)}
.article .trail+.kind{margin-block-start:1.25rem}
.authors{font-size:1.05rem}
.strip{color:var(--soft)}
.authors .more summary{color:var(--deep);text-decoration:none}
/* The abstract is the first thing read: ruled, not tinted */
.abstract{background:none;padding:1.25rem 0 .5rem;margin-block-start:1.75rem;border-block:1px solid var(--rule)}
.abstract h2{font:600 .85rem/1.3 var(--sans);letter-spacing:.02em;color:var(--deep);margin-block:0 .8rem;padding:0;border:0}
.abstract strong{font:650 .82rem/1 var(--sans);color:var(--deep);margin-inline-end:.3rem}
.abstract p{font-size:1.1rem;line-height:1.62}
/* Boxes and pills become ruled lists */
.keywords{gap:.15rem 0}.keywords li{border:0;border-radius:0;padding:0}.keywords li+li::before{content:"\\00b7";margin-inline:.6rem;color:var(--soft)}
.in-issue ul{display:block;margin-block-start:1rem;border-block-start:2px solid var(--ink)}
.in-issue li{border-block-end:1px solid var(--rule)}
.in-issue a{display:flex;gap:.9rem;align-items:baseline;border:0;border-radius:0;background:none;padding:.6rem .1rem}
.in-issue span{min-width:1.6rem;background:none;border-radius:0;padding:0;color:var(--soft);font-weight:600;text-align:start}
.pager a{border-radius:0;border-width:1px 0}
.notice{border-radius:0}
/* A wide screen: contents on one side, the reading column, and the ways to take the article on the other */
@media (min-width:72rem){
  .article{grid-template-columns:13rem minmax(0,1fr);gap:0 3.5rem}
  .article>article{display:grid;grid-template-columns:minmax(0,38rem) minmax(0,13rem);column-gap:3.5rem;align-content:start}
  .article>article>*{grid-column:1;min-width:0}
  .article>article>.actions{grid-column:2;grid-row:1/span 30;align-self:start;position:sticky;inset-block-start:4.5rem;flex-direction:column;align-items:stretch;gap:.2rem;margin-block-start:4.2rem;font-size:.92rem;border-block-start:1px solid var(--rule);padding-block-start:1rem}
  .article>article>.actions .button{text-align:center}
  /* Tables and figures take the text's column and the one beside it. The ways to take the article then
     stay at the top rather than follow the reader down over them */
  .article>article{container-type:inline-size}
  .article>article:has(.fulltext figure)>.actions{position:static}
  .article .fulltext :is(.ft-figure,.ft-tablefig){width:min(100cqw,54.5rem)}
  .article .fulltext figure figcaption,.article .fulltext .ft-notes{max-width:44rem}
}
/* A small screen: the contents become one line to swipe, so the abstract is near the top */
@media (max-width:65.99rem){
  .contents ol{flex-wrap:nowrap;overflow-x:auto;gap:0 1.35rem;padding-block:.15rem;border-block-end:1px solid var(--rule);scrollbar-width:thin}
  .contents a{white-space:nowrap;padding-block:.7rem}
}
/* Things a finger has to hit */
.actions a,.list .meta a,.fulltext li a,.cite-links a{display:inline-block;padding-block:.4rem}
/* Windows high-contrast and similar: every edge that was a colour becomes a line */
.button,.abstract{border:1px solid transparent}
@media (forced-colors:active){.button,.button.primary{border-color:ButtonText}.abstract{border-color:CanvasText}.mast .name::before{background:CanvasText}}


/* One page grid: the About page and the policies sit in the same columns as an article */
main{max-width:76rem;padding-inline:clamp(1.1rem,4vw,2rem)}
.about .kind{display:none}
/* The board: members side by side, each under a rule, the role first */
main.narrow>.board{max-width:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(18rem,1fr));gap:0 3rem;border-block-start:2px solid var(--ink)}
.board li{border-block-start:0}
.board li>.role{order:-1}
.board li>strong{font:600 1.1rem/1.3 var(--display)}
/* Corrections and retractions: a list of notices, each ruled */
main.narrow>.notices{max-width:46rem;list-style:none;margin:0;padding:0}
.notices .notice{margin-block:0;padding:1.1rem 0 .5rem;background:none;border:0;border-block-start:1px solid var(--rule);border-radius:0}
.notices .retracted h2{color:var(--warn)}
.notices h2{font-size:1.05rem;margin:0 0 .4rem;border:0;padding:0}

/* ---- Third edition: the wide screen's right-hand space (from 72rem), and small matters ---- */
/* The About page: the facts an author asks for first, in the column where an article keeps its ways to take it on */
@media (min-width:72rem){
  .article>article>.rail{grid-column:2;grid-row:1/span 30;align-self:start;position:sticky;inset-block-start:4.5rem;margin-block-start:2.6rem}
  /* An issue: the articles in one column, the cover and the index kept in view in the other */
  .issue-grid{display:grid;grid-template-columns:minmax(0,46rem) minmax(0,16rem);justify-content:space-between;gap:0 4rem}
  .issue-title{grid-column:1;grid-row:1}
  .issue-body{grid-column:1;grid-row:2;max-width:none}
  .issue-side{grid-column:2;grid-row:1/span 2;align-self:start;position:sticky;inset-block-start:4.5rem;margin-block-start:1.75rem}
}
.issue-side .in-issue ul{margin-block-start:.6rem}
/* The year and volume lists: the heading in a column of its own beside the list */
@media (min-width:48rem){
  .year,.volume{display:grid;grid-template-columns:9rem minmax(0,1fr);gap:0 2rem;border-block-start:1px solid var(--rule)}
  .year>h2,.volume>h2{margin-block:1.1rem 0;padding:0;border:0;font-size:1.5rem;align-self:start;position:sticky;inset-block-start:4.5rem}
  main.narrow>.year{max-width:57rem}
}
.year:first-of-type,.volume:first-of-type{border-block-start:2px solid var(--ink)}
.volume .shelf.all{grid-auto-flow:row;grid-auto-columns:auto;grid-template-columns:repeat(auto-fill,minmax(10rem,1fr));overflow:visible;gap:1.75rem}
.footer .languages{grid-column:1/-1;padding-block-start:1rem;border-block-start:1px solid rgb(255 255 255 / .16)}
.footer .languages [aria-current]{color:#fff}
.footer li a{display:inline-block;min-height:24px;padding-block:.15rem}
/* A list of points whose words run the other way from the page keeps its bullets inside the column */
.glance ul{padding-inline:1.1rem}
@media print{.mast.inner,.issue-side,.rail{display:none}}
`;
