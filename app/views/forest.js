// Forest plot and pooled result: the studies of a meta-analysis go in as a table,
// and out come the plot (as SVG, and as PNG and TIFF sharp enough for PubMed
// Central), the pooled result in words, and an R script that checks it. All of it
// is made on this computer; nothing is sent.
import {h, field} from '../ui.js';
import {save} from './manage.js';
import {parseStudies, studiesText} from '../meta/csv.js';
import {studiesFrom, poolStudies} from '../meta/pool.js';
import {forestSvg, fmt} from '../meta/forest.js';
import {replicationScript} from '../meta/replicate.js';
import {toPng, toTiff} from '../xml/raster.js';

const EXAMPLE = 'study,estimate,lower,upper\nTrial A,0.82,0.61,1.10\nTrial B,0.71,0.52,0.97\nTrial C,0.90,0.70,1.16\nTrial D,0.64,0.40,1.02';
/** Dots per inch for the pictures: what PubMed Central asks for line drawings */
const DPI = 900;
const MEASURES = ['Risk ratio', 'Odds ratio', 'Hazard ratio', 'Mean difference', 'Standardised mean difference'];

/** Words that say the result, for a paper to quote */
const sentence = (pooled, measure) => `The pooled ${measure.toLowerCase()} was ${fmt(pooled.estimate)} (95% CI ${fmt(pooled.lower)} to ${fmt(pooled.upper)}; ` +
	`${pooled.k} studies; I² = ${Math.round(pooled.I2)}%, τ² = ${pooled.tau2.toFixed(3)})${pooled.predictionLower === null ? ''
		: `, with a 95% prediction interval of ${fmt(pooled.predictionLower)} to ${fmt(pooled.predictionUpper)}`}.`;

export function forestPage(ctx) {
	ctx.memory.forest ??= {text: '', measure: MEASURES[0], scale: 'ratio'};
	const memory = ctx.memory.forest;
	const text = h('textarea', {name: 'studies', rows: 9, spellcheck: false, placeholder: EXAMPLE, 'aria-describedby': 'forest-hint',
		onchange: () => {
			memory.text = text.value;
		}});
	text.value = memory.text;
	const measure = h('select', {name: 'measure', onchange: () => {
		memory.measure = measure.value;
		memory.scale = /ratio/i.test(measure.value) ? 'ratio' : 'difference';
		scale.value = memory.scale;
	}}, MEASURES.map((m) => h('option', {value: m, selected: m === memory.measure}, m)));
	const scale = h('select', {name: 'scale', onchange: () => {
		memory.scale = scale.value;
	}}, h('option', {value: 'ratio', selected: memory.scale === 'ratio'}, 'A ratio, pooled on the log scale'),
	h('option', {value: 'difference', selected: memory.scale === 'difference'}, 'A difference, pooled as it is'));
	const result = h('div', {'aria-live': 'polite'});

	const make = () => ctx.attempt(async () => {
		memory.text = text.value;
		const studies = studiesFrom(parseStudies(text.value), scale.value);
		const pooled = poolStudies(studies, {scale: scale.value});
		const {svg, description} = forestSvg({studies, pooled, scale: scale.value, measure: measure.value});
		const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
		if (doc.querySelector('parsererror')) throw new Error('the plot could not be drawn');
		const drawing = document.importNode(doc.documentElement, true);
		drawing.setAttribute('class', 'forest');
		drawing.removeAttribute('width');
		drawing.removeAttribute('height');
		const bytes = new TextEncoder().encode(svg);
		const words = sentence(pooled, measure.value);
		const base = 'forest-plot';
		result.replaceChildren(
			h('h2', {}, 'The result'),
			h('p', {class: 'forest-words', dir: 'auto'}, words),
			h('figure', {class: 'forest-figure'}, drawing, h('figcaption', {class: 'muted'}, description)),
			h('p', {class: 'muted'}, `Pooled by random effects with REML for the variance between studies and the Hartung–Knapp adjustment, as the allmeta project does; the prediction interval uses t on ${pooled.df} degrees of freedom and needs three studies. The R script repeats it with metafor and stops if the two differ.`),
			h('div', {class: 'actions'},
				h('button', {type: 'button', class: 'quiet', onclick: () => save(svg, 'image/svg+xml', `${base}.svg`)}, 'Download SVG'),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
					const made = await toPng(bytes, 'plot.svg', {dpi: DPI});
					save(made.png, 'image/png', `${base}.png`);
				}, {stay: true, done: `PNG made at ${DPI} dots per inch for 6.5 inches across.`})}, `Download PNG (${DPI} dpi)`),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
					const made = await toTiff(bytes, 'plot.svg', {dpi: DPI});
					save(made.tiff, 'image/tiff', `${base}.tif`);
				}, {stay: true, done: `TIFF made at ${DPI} dots per inch for 6.5 inches across.`})}, `Download TIFF (${DPI} dpi)`),
				h('button', {type: 'button', class: 'quiet', onclick: () => save(replicationScript({studies, pooled, title: 'a meta-analysis'}), 'text/plain', 'replicate-pooling.R')},
					'Download R script'),
				h('button', {type: 'button', class: 'quiet', onclick: () => save(studiesText(studies), 'text/csv', 'studies.csv')}, 'Download studies (CSV)')));
	}, {stay: true});

	return [
		h('h1', {}, 'Forest plot and pooled result'),
		h('p', {}, 'For a meta-analysis: give each study’s estimate and its 95% interval, and get the forest plot, the pooled result in words, and a script that checks it in R. Everything is worked out on this computer; nothing is sent.'),
		h('form', {onsubmit: (event) => {
			event.preventDefault();
			make();
		}},
		field('Studies', text, 'One study to a line under a header line naming study, estimate, lower and upper, as in the example shown inside the box. Write decimals with a point. The interval is the 95% confidence interval the paper gives.'),
		h('div', {class: 'pair'}, field('What the estimates are', measure), field('How they are pooled', scale)),
		h('p', {class: 'actions'}, h('button', {type: 'submit'}, 'Make the plot'),
			h('button', {type: 'button', class: 'quiet', onclick: () => {
				text.value = EXAMPLE;
				memory.text = EXAMPLE;
			}}, 'Fill in an example'))),
		result,
	];
}
