// How the website's own design looks (app/site-front.js). It takes the journal's
// colour from the same variables as the rest of the site. Added only where the
// journal has chosen no other look.
export const FRONT_STYLE = `
:root{--serif:"Sitka Text",Constantia,Charter,"Source Serif 4",Cambria,Georgia,serif;
  --display:"Sitka Display","Sitka Heading",Constantia,Charter,"Source Serif 4",Georgia,serif;
  --dark:color-mix(in srgb,var(--band) 52%,#000);--action:#a8322d}
h1,h2,h3,.name,.foot-name{font-family:var(--display)}
.wrap{width:100%;max-width:76rem;margin-inline:auto;padding-inline:clamp(1.1rem,4vw,2rem)}
main.home{max-width:none;padding:0}
.button.primary{background:var(--action);color:#fff;font:600 .95rem/1.2 var(--sans);padding:.85rem 1.35rem;border-radius:3px;text-decoration:none;white-space:nowrap}
.button.primary:hover{filter:brightness(.9)}
.utility{background:var(--dark);color:#d6e7e9;font:.82rem/1.4 var(--sans)}
.utility .wrap{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;align-items:center;min-height:2.4rem}
.utility a{color:#fff}.utility .end{margin-inline-start:auto}
.mast .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:1rem 1.75rem;padding-block:1.7rem 1.5rem}
.mast .name{flex:0 1 auto;min-width:0;margin:0;padding:0;font-weight:700;font-size:clamp(2.1rem,5.2vw,3.9rem);line-height:1;letter-spacing:-.015em;color:var(--ink);text-decoration:none;max-width:22ch;text-wrap:balance}
.strap{margin:0;padding-inline-start:1.75rem;border-inline-start:1px solid var(--rule);color:var(--soft);font-size:1rem;line-height:1.45;max-width:20rem}
.mast .button{flex:none;margin-inline-start:auto}
@media (min-width:40.01rem){.mast .wrap{flex-wrap:nowrap}}
.strap{flex:0 1 20rem;min-width:0}
/* Inner pages need the journal's name, not its whole front */
.mast.inner .wrap{padding-block:.9rem}.mast.inner .name{font-size:clamp(1.4rem,2.6vw,1.9rem);max-width:none}.mast.inner .strap{display:none}
html{scroll-padding-top:4.5rem}
.navbar a:focus-visible{outline-offset:-3px}
.home .in-issue li:only-child{display:none}
.published{margin-block:.6rem 0}
/* One date is no journey: it is already said under the names */
.route:has(li:only-child){display:none}
.article>article>h1:first-child{margin-block-start:2.25rem}
main.narrow{max-width:76rem}main.narrow>*{max-width:46rem}main.narrow>.part{max-width:none}.narrow>.part>.wrap{padding-inline:0}
.navbar{position:sticky;inset-block-start:0;z-index:1;background:var(--paper);border-block-start:1px solid var(--rule);border-block-end:2px solid var(--ink)}
.navbar nav{display:flex;gap:0 2.1rem;overflow-x:auto;scrollbar-width:thin;font:600 .92rem/1.4 var(--sans)}
.navbar a{color:var(--ink);text-decoration:none;white-space:nowrap;padding-block:.95rem .75rem;border-block-end:3px solid transparent;margin-block-end:-2px}
.navbar a:hover{border-block-end-color:var(--deep)}
.navbar a[aria-current]{border-block-end-color:var(--action)}
.hero{background:var(--dark) radial-gradient(120% 140% at 82% 15%,color-mix(in srgb,var(--band) 90%,#fff) 0,transparent 62%);color:#fff}
.hero .wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,20rem);gap:2rem 5rem;align-items:center;padding-block:clamp(2.5rem,6vw,4.25rem)}
.hero a{color:#fff}
.hero-kind{margin-block:0 1rem;font:600 .95rem/1.4 var(--sans);color:#bfe0e2}
.hero h1,.hero h2{margin:0;font:600 clamp(2rem,4.4vw,3.35rem)/1.12 var(--display);letter-spacing:-.012em;color:#fff;max-width:24ch;text-wrap:balance}
.hero h2 a{text-decoration:none}.hero h2 a:hover{text-decoration:underline}
.hero-text{margin-block:1.35rem 0;font-size:1.15rem;line-height:1.6;color:#e0eff0;max-width:56ch}
.hero-by{margin-block:1rem 0;font:.93rem/1.5 var(--sans);color:#c5e0e2}
.hero-actions{display:flex;flex-wrap:wrap;gap:.8rem;margin-block:1.9rem 0}
.button.outline{background:transparent;color:#fff;box-shadow:inset 0 0 0 1px #fff;font:600 .95rem/1.2 var(--sans);padding:.85rem 1.35rem;border-radius:3px;text-decoration:none}
.button.outline:hover{background:rgb(255 255 255 / .1)}
.hero .cover-box{margin:0}.hero figcaption{color:#c5e0e2}
.hero :focus-visible,.utility :focus-visible,.footer :focus-visible{outline-color:#ffd58a}
.home .news,.home .shelf-part,.home .front-grid{width:100%;max-width:76rem;margin-inline:auto;padding-inline:clamp(1.1rem,4vw,2rem)}
.home .front-grid{padding-block:1rem 3.5rem;gap:0 4.5rem}
@media (min-width:62rem){.home .front-grid{grid-template-columns:minmax(0,1fr) minmax(0,19rem)}}
.home .front-grid>div>h2{color:var(--ink);font-size:1.75rem}
.home .facts h2{margin-block:1.1rem .2rem;color:var(--ink);font-size:1.02rem}
.home .front-grid>div>h2+.list{border-block-start:2px solid var(--ink)}
.home .list li.lead h3,.home .list h3{font-size:1.5rem}
.home .list li.lead .summary{font-size:1rem}
.home aside .current{display:block;background:none;padding:0;margin-block-start:2.75rem}
.home aside .current h2{margin:0 0 .8rem;padding-block-start:.8rem;border-block-start:2px solid var(--ink);font:600 1.2rem/1.3 var(--display)}
/* The opening panel already shows this cover */
.home aside .current-cover,.home aside .current>div>.cover-box{display:none}
.home aside .issue-name{font-size:1.2rem}
.home aside.beside .facts{background:var(--mist)}
.home .shelf-part{padding-block-end:2.5rem}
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
@media (max-width:62rem){.hero .wrap{grid-template-columns:minmax(0,1fr)}.hero-cover{max-width:15rem}.strap{display:none}
  .types>li{grid-template-columns:minmax(0,1fr)}.steps{grid-template-columns:minmax(0,1fr);gap:2rem}
  .standards .wrap,.footer .wrap{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:40rem){.mast .wrap{flex-direction:column;align-items:flex-start}.mast .button{margin-inline-start:0}
  .navbar{position:static}.navbar nav{flex-wrap:wrap;gap:0 1.25rem}.navbar a{padding-block:.6rem .45rem}
  html{scroll-padding-top:0}.hero-cover{max-width:10rem}.mast.inner .button{display:none}
  .standards .wrap,.footer .wrap{grid-template-columns:minmax(0,1fr)}}
[dir=rtl] :is(h1,h2,h3,.name,.foot-name){letter-spacing:0!important}
@media (prefers-color-scheme:dark){:root{--action:#b73a34}.hero,.footer,.utility{--dark:var(--band)}}
@media print{.utility,.navbar,.mast .button,.footer nav,.hero-actions,.steps{display:none}.utility,.hero,.footer,.standards{background:none;color:#000}.hero :is(h1,h2,a,p),.footer :is(p,a){color:#000}}
`;
