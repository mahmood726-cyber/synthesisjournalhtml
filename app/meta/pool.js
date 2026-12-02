// Pooling the studies of a meta-analysis, with the audited routines of the allmeta
// project (alm-ma-core.js, copied unchanged from its shared/ma-core.js: see
// SOURCE). Studies are given as an estimate and its 95% interval, as papers give
// them; a ratio (risk, odds or hazard) is pooled on the log scale and turned back,
// a difference on its own scale. REML for the between-study variance and the
// Hartung-Knapp adjustment with t on k - 1 degrees of freedom, as the Cochrane
// Handbook asks for few studies; no floor on the adjustment, so that the result
// agrees with metafor's own (rma, method "REML", test "knha"). The prediction
// interval uses t on k - 1 degrees of freedom and needs three studies.
import './alm-ma-core.js';

const core = globalThis.AlmMaCore;
export const SOURCE = Object.freeze({name: 'allmeta shared/ma-core.js', commit: 'b4a432d8',
	sha256: '486008d2f2fa457e3770850cf5dd794789ece038ebb811861f9fdc9916bbee3b'});
export const LIMITS = Object.freeze({studies: 100, label: 80, bytes: 30000});
/** The normal quantile for a 95% interval */
export const Z95 = 1.959963984540054;

const HIDDEN = /[\u0000-\u001F\u007F-\u009F‪-‮⁦-⁩￾￿]/;

/**
 * Studies as the pool needs them.
 * @param {{label: string, estimate: number, lower: number, upper: number}[]} rows
 * @param {'ratio'|'difference'} scale
 * @returns {object[]} each with yi and vi on the analysis scale
 */
export function studiesFrom(rows, scale) {
	if (scale !== 'ratio' && scale !== 'difference') throw new Error('the scale is “ratio” or “difference”');
	if (!Array.isArray(rows) || rows.length < 2) throw new Error('at least two studies are needed');
	if (rows.length > LIMITS.studies) throw new Error(`at most ${LIMITS.studies} studies can be pooled here`);
	const seen = new Set();
	return rows.map((row, i) => {
		const where = `Study ${i + 1}${typeof row?.label === 'string' && row.label ? ` (${row.label.slice(0, 30)})` : ''}`;
		const label = typeof row?.label === 'string' ? row.label.trim() : '';
		if (!label || label.length > LIMITS.label || HIDDEN.test(label)) throw new Error(`${where}: the name is empty, too long or holds a hidden character`);
		if (seen.has(label.toLowerCase())) throw new Error(`${where}: the name is used twice`);
		seen.add(label.toLowerCase());
		const {estimate, lower, upper} = row;
		for (const [name, value] of [['estimate', estimate], ['lower limit', lower], ['upper limit', upper]]) {
			if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${where}: the ${name} is not a number`);
		}
		if (!(lower < upper)) throw new Error(`${where}: the lower limit is not below the upper limit`);
		if (estimate < lower || estimate > upper) throw new Error(`${where}: the estimate is outside its own interval`);
		const to = scale === 'ratio' ? Math.log : (x) => x;
		if (scale === 'ratio' && lower <= 0) throw new Error(`${where}: a ratio and its limits must be above zero`);
		const se = (to(upper) - to(lower)) / (2 * Z95);
		if (!(se > 0)) throw new Error(`${where}: the interval is too narrow to use`);
		return {label, estimate, lower, upper, yi: to(estimate), vi: se * se, se};
	});
}

/**
 * @param {object[]} studies  from studiesFrom
 * @param {object} [options]
 * @param {'ratio'|'difference'} [options.scale]
 * @param {string} [options.method]  τ² estimator; REML unless a few studies call for another
 * @param {boolean} [options.knha]  the Hartung-Knapp adjustment, on by default
 */
export function poolStudies(studies, {scale = 'ratio', method = 'REML', knha = true} = {}) {
	if (!core) throw new Error('the pooling routines did not load');
	const yi = studies.map((s) => s.yi);
	const vi = studies.map((s) => s.vi);
	const fit = core.pool(yi, vi, {method, knha, pi: studies.length >= 3, level: 0.95});
	const back = scale === 'ratio' ? Math.exp : (x) => x;
	const weights = vi.map((v) => 1 / (v + fit.tau2));
	const total = weights.reduce((a, b) => a + b, 0);
	return {
		k: studies.length, scale, method, knha: fit.knha, tau2: fit.tau2, I2: fit.I2, Q: fit.Q, df: studies.length - 1,
		mu: fit.mu, se: fit.se,
		estimate: back(fit.mu), lower: back(fit.ciLo), upper: back(fit.ciHi),
		predictionLower: Number.isFinite(fit.piLo) ? back(fit.piLo) : null,
		predictionUpper: Number.isFinite(fit.piHi) ? back(fit.piHi) : null,
		weights: weights.map((w) => w / total),
	};
}
