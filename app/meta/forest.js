// A forest plot as SVG, from the studies and the pooled result alone. The same
// numbers always give the same drawing, byte for byte; every word in it is
// escaped; it names its own title and description for people who cannot see it.
// It is drawn at 980 units across: as an image it is as sharp as it is asked to be
// (see raster.js), so a figure for PubMed Central is made from this, not from a
// screen capture.

const W = 980;
const LABEL_X = 12;
const PLOT_L = 340;
const PLOT_R = 660;
const EST_X = 690;
const WEIGHT_X = 968;
const ROW = 26;
const TOP = 66;
const COLOUR = '#0b5963';
const INK = '#1a1a1a';
const GREY = '#5c5c5c';

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
	.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const num = (x) => String(Math.round(x * 100) / 100);

/** A number for the table beside the plot */
export function fmt(x) {
	if (!Number.isFinite(x)) return '–';
	const a = Math.abs(x);
	if (a >= 100) return x.toFixed(0);
	if (a >= 10) return x.toFixed(1);
	if (a !== 0 && a < 0.01) return x.toPrecision(2);
	return x.toFixed(2);
}

const RATIO_TICKS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.33, 1.5, 2, 3, 4, 5, 10, 20, 50, 100];

/** Places for the axis marks, at least three, covering the domain */
function ticksFor(lo, hi, ratio) {
	if (ratio) {
		let marks = RATIO_TICKS.filter((t) => t >= lo && t <= hi);
		let from = RATIO_TICKS.findIndex((t) => t >= lo);
		let to = RATIO_TICKS.findLastIndex((t) => t <= hi);
		while (marks.length < 3 && (from > 0 || to < RATIO_TICKS.length - 1)) {
			if (from > 0) from -= 1;
			if (to < RATIO_TICKS.length - 1) to += 1;
			marks = RATIO_TICKS.slice(from, to + 1);
		}
		return marks;
	}
	const span = hi - lo;
	const rough = span / 5;
	const power = 10 ** Math.floor(Math.log10(rough));
	const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
	const out = [];
	for (let t = Math.ceil(lo / step) * step; t <= hi + step * 1e-9; t += step) out.push(Math.round(t / step) * step);
	return out;
}

/**
 * @param {object} data
 * @param {{label: string, estimate: number, lower: number, upper: number}[]} data.studies
 * @param {object} data.pooled  from poolStudies
 * @param {'ratio'|'difference'} data.scale
 * @param {string} [data.measure]  what the estimate is, such as "Risk ratio"
 * @returns {{svg: string, description: string}}
 */
export function forestSvg({studies, pooled, scale, measure = scale === 'ratio' ? 'Ratio' : 'Difference'}) {
	const ratio = scale === 'ratio';
	const to = ratio ? Math.log : (x) => x;
	const null_ = ratio ? 1 : 0;
	const all = [...studies.flatMap((s) => [s.lower, s.upper]), pooled.lower, pooled.upper, null_,
		...(pooled.predictionLower === null ? [] : [pooled.predictionLower, pooled.predictionUpper])];
	let lo = Math.min(...all);
	let hi = Math.max(...all);
	const pad = (to(hi) - to(lo)) * 0.04 || 0.5;
	const back = ratio ? Math.exp : (x) => x;
	lo = back(to(lo) - pad);
	hi = back(to(hi) + pad);
	const ticks = ticksFor(lo, hi, ratio);
	const [first, last] = [ticks[0], ticks.at(-1)];
	lo = Math.min(lo, first);
	hi = Math.max(hi, last);
	const x = (v) => PLOT_L + ((to(v) - to(lo)) / (to(hi) - to(lo))) * (PLOT_R - PLOT_L);

	const k = studies.length;
	const biggest = Math.max(...pooled.weights);
	const pooledY = TOP + k * ROW + 14;
	const axisY = pooledY + 58;
	const height = axisY + 70;
	const out = [];
	const text = (xAt, y, words, {anchor = 'start', bold = false, size = 13, fill = INK} = {}) => out.push(
		`<text x="${num(xAt)}" y="${num(y)}" font-size="${size}" text-anchor="${anchor}" fill="${fill}"${bold ? ' font-weight="bold"' : ''}>${escape(words)}</text>`);

	const summary = `${measure} ${fmt(pooled.estimate)} (95% CI ${fmt(pooled.lower)} to ${fmt(pooled.upper)}) from ${k} studies; ` +
		`I² ${Math.round(pooled.I2)}%, τ² ${pooled.tau2.toFixed(3)}.`;
	const description = `Forest plot of ${k} studies. ${summary}`;
	text(LABEL_X, 38, 'Study', {bold: true});
	text(EST_X, 38, `${measure} (95% CI)`, {bold: true});
	text(WEIGHT_X, 38, 'Weight', {anchor: 'end', bold: true});
	out.push(`<line x1="${LABEL_X}" y1="48" x2="${WEIGHT_X}" y2="48" stroke="${GREY}" stroke-width="1"/>`);

	// The line of no effect, under everything else
	out.push(`<line x1="${num(x(null_))}" y1="52" x2="${num(x(null_))}" y2="${axisY}" stroke="${GREY}" stroke-width="1" stroke-dasharray="4 3"/>`);
	studies.forEach((s, i) => {
		const y = TOP + i * ROW + ROW / 2;
		const label = s.label.length > 40 ? `${s.label.slice(0, 39)}…` : s.label;
		text(LABEL_X, y + 4, label);
		out.push(`<line x1="${num(x(s.lower))}" y1="${num(y)}" x2="${num(x(s.upper))}" y2="${num(y)}" stroke="${INK}" stroke-width="1.4"/>`);
		const side = 5 + 9 * Math.sqrt(pooled.weights[i] / biggest);
		out.push(`<rect x="${num(x(s.estimate) - side / 2)}" y="${num(y - side / 2)}" width="${num(side)}" height="${num(side)}" fill="${COLOUR}"/>`);
		text(EST_X, y + 4, `${fmt(s.estimate)} [${fmt(s.lower)}, ${fmt(s.upper)}]`);
		text(WEIGHT_X, y + 4, `${(pooled.weights[i] * 100).toFixed(1)}%`, {anchor: 'end'});
	});
	out.push(`<line x1="${LABEL_X}" y1="${pooledY - 14}" x2="${WEIGHT_X}" y2="${pooledY - 14}" stroke="${GREY}" stroke-width="1"/>`);
	text(LABEL_X, pooledY + 4, `Pooled (random effects, k = ${k})`, {bold: true});
	out.push(`<polygon points="${num(x(pooled.lower))},${num(pooledY)} ${num(x(pooled.estimate))},${num(pooledY - 9)} ${num(x(pooled.upper))},${num(pooledY)} ${num(x(pooled.estimate))},${num(pooledY + 9)}" fill="${COLOUR}"/>`);
	text(EST_X, pooledY + 4, `${fmt(pooled.estimate)} [${fmt(pooled.lower)}, ${fmt(pooled.upper)}]`, {bold: true});
	text(WEIGHT_X, pooledY + 4, '100%', {anchor: 'end', bold: true});
	if (pooled.predictionLower !== null) {
		const y = pooledY + 28;
		const [a, b] = [x(pooled.predictionLower), x(pooled.predictionUpper)];
		text(LABEL_X, y + 4, 'Prediction interval', {fill: GREY});
		out.push(`<line x1="${num(a)}" y1="${num(y)}" x2="${num(b)}" y2="${num(y)}" stroke="${COLOUR}" stroke-width="1.6" stroke-dasharray="5 3"/>`,
			`<line x1="${num(a)}" y1="${num(y - 5)}" x2="${num(a)}" y2="${num(y + 5)}" stroke="${COLOUR}" stroke-width="1.6"/>`,
			`<line x1="${num(b)}" y1="${num(y - 5)}" x2="${num(b)}" y2="${num(y + 5)}" stroke="${COLOUR}" stroke-width="1.6"/>`);
		text(EST_X, y + 4, `[${fmt(pooled.predictionLower)}, ${fmt(pooled.predictionUpper)}]`, {fill: GREY});
	}
	out.push(`<line x1="${PLOT_L}" y1="${axisY}" x2="${PLOT_R}" y2="${axisY}" stroke="${INK}" stroke-width="1"/>`);
	for (const t of ticks) {
		out.push(`<line x1="${num(x(t))}" y1="${axisY}" x2="${num(x(t))}" y2="${axisY + 5}" stroke="${INK}" stroke-width="1"/>`);
		text(x(t), axisY + 20, String(Math.round(t * 1000) / 1000), {anchor: 'middle', size: 12});
	}
	text(LABEL_X, height - 14, `Heterogeneity: I² = ${Math.round(pooled.I2)}%, τ² = ${pooled.tau2.toFixed(3)}, Q = ${pooled.Q.toFixed(2)} (df = ${pooled.df}). ` +
		`${pooled.method}${pooled.knha ? ' with the Hartung–Knapp adjustment' : ''}.`, {size: 11, fill: GREY});

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-labelledby="ft-title ft-desc" font-family="Arial, Helvetica, sans-serif">` +
		`<title id="ft-title">${escape(`Forest plot: ${measure}`)}</title><desc id="ft-desc">${escape(description)}</desc>` +
		`<rect width="${W}" height="${height}" fill="#ffffff"/>${out.join('')}</svg>`;
	return {svg, description};
}
