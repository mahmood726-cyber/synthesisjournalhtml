// Arithmetic an editor can have checked before a decision. Two kinds: figures
// found in pasted text that cannot all be right, and a meta-analysis recalculated
// from its study data. It reports what to look at again. A quiet result does not
// mean the statistics are sound, and nothing here accepts or rejects a paper.
import './reprocheck.js';

const number = (text) => Number(String(text).replace(/[,   ]/g, '').replace(/·/g, '.'));
const decimals = (text) => (/[.·](\d+)/.exec(text)?.[1].length ?? 0);
const shown = (text, at, length) => {
	const from = Math.max(0, at - 20);
	return `${from ? '…' : ''}${text.slice(from, at + length + 10).replace(/\s+/g, ' ').trim()}`;
};

/** "12/48 (25%)" or "12 of 48 (25%)": the percentage must follow from the counts */
const SHARE = /(\d{1,7})\s?(?:\/|\bof\b|out of)\s?(\d{1,7})\s?\(\s?(\d{1,3}(?:[.·]\d{1,4})?)\s?%/g;
/** "OR 1.20 (95% CI 0.90 to 1.60)" and the usual ways of writing it */
const RATIO = /\b(?:a?(?:OR|RR|HR|IRR)|odds ratio|risk ratio|hazard ratio|rate ratio|relative risk)\b[\s:=,]{0,4}(\d{1,4}(?:[.·]\d{1,4})?)\s?[([;,]\s?95\s?% (?:CI|confidence interval)[\s:=,]{0,4}(\d{1,4}(?:[.·]\d{1,4})?)\s?(?:to|[-–—,])\s?(\d{1,4}(?:[.·]\d{1,4})?)(?:[^.\n]{0,30}?\bp\s?([<=>≤])\s?(0?[.·]\d{1,8}))?/gi;

/**
 * “Of 212, 61 were walkers and 158 were non-walkers”: two groups, the second of
 * them the opposite of the first, must add up to the whole. Read only where the
 * second says so (“non-…”, “not”, or the other sex), so that a list of
 * overlapping or partial groups is not taken for a split.
 */
const SPLIT = /\b[Oo]f (?:(these|those|them|whom)|(?:the |all )?(\d{1,3}(?:,\d{3})+|\d{1,7})(?: [\p{L}-]{2,20}){0,3}),? (\d{1,3}(?:,\d{3})+|\d{1,7}) (?:were|was|had|have|did) (?:([\p{L}-]{2,30})\b)?[^.;]{0,60}?,? and (\d{1,3}(?:,\d{3})+|\d{1,7})(?: (?:were|was|had|have|did))? (non-?[\p{L}]{2,30}|not\b|women\b|female\b|men\b|male\b)/gu;
const OTHER = {men: 'women', women: 'men', male: 'female', female: 'male'};
const COUNT = /(?<![\p{L}\p{N}.])(?:\d{1,3}(?:,\d{3})+|\d{1,7})(?![\p{L}\p{N}%]|[.,]\d)/gu;

function splits(source, add) {
	let checked = 0;
	for (const m of source.matchAll(SPLIT)) {
		const [, , stated, one, word, other, second] = m;
		// A sex is the opposite only of the other sex
		if (Object.hasOwn(OTHER, second) && OTHER[second] !== word) continue;
		let whole = stated;
		if (!whole) {
			// “Of these”: the last number of the sentence before
			const before = source.slice(Math.max(0, m.index - 300), m.index).replace(/[.\s]+$/, '');
			const sentence = before.slice(Math.max(before.lastIndexOf('. '), before.lastIndexOf('\n')) + 1);
			whole = [...sentence.matchAll(COUNT)].at(-1)?.[0];
		}
		if (!whole) continue;
		checked += 1;
		const [a, b, all] = [number(one), number(other), number(whole)];
		if (a + b !== all) add('look', `${a} and ${b} make ${a + b}, but the group they are split from is given as ${all}.`, m);
	}
	return checked;
}

/**
 * @param {string} text  an abstract or a results section
 * @returns {{checked: number, findings: {severity: 'high'|'look', message: string, where: string}[]}}
 */
export function checkText(text) {
	const source = String(text ?? '').slice(0, 200_000);
	const findings = [];
	const add = (severity, message, match) => findings.push(
		{severity, message, where: shown(source, match.index, match[0].length)});
	let checked = 0;
	for (const m of source.matchAll(SHARE)) {
		const [part, whole] = [number(m[1]), number(m[2])];
		checked += 1;
		if (part > whole || whole === 0) add('high', `${part} of ${whole} is not possible.`, m);
		else {
			const real = (part / whole) * 100;
			const unit = 10 ** -decimals(m[3]);
			// Either way of rounding the last figure is accepted
			if (Math.abs(real - number(m[3])) > unit * 0.5 + 1e-9) {
				add('high', `${part} of ${whole} is ${real.toFixed(Math.max(1, decimals(m[3])))}%, not ${m[3]}%.`, m);
			}
		}
	}
	for (const m of source.matchAll(RATIO)) {
		const [estimate, low, high] = [number(m[1]), number(m[2]), number(m[3])];
		checked += 1;
		if (low > high) add('high', 'The limits of the interval are the wrong way round.', m);
		else if (estimate < low || estimate > high) add('high', 'The estimate lies outside its own interval.', m);
		else if (low > 0 && estimate > 0) {
			// On the log scale a ratio usually sits midway between its limits
			const width = Math.log(high) - Math.log(low);
			const off = Math.abs(Math.log(estimate) - (Math.log(high) + Math.log(low)) / 2);
			const rounding = 0.5 * 10 ** -decimals(m[1]) / estimate;
			if (width > 0 && off > Math.max(0.1 * width, 3 * rounding)) {
				add('look', 'The estimate is far from the middle of its interval on the log scale. Check for a copying error, unless the method gives uneven intervals.', m);
			}
			if (m[5] && width > 0) {
				const z = Math.abs(Math.log(estimate)) / (width / (2 * 1.959964));
				const expected = 2 * (1 - normal(z));
				const p = number(m[5].startsWith('.') ? `0${m[5]}` : m[5]);
				const excludes = low > 1 || high < 1;
				const significant = m[4] === '>' ? false : p < 0.05;
				const clear = expected < 0.03 || expected > 0.08;
				if (clear && excludes !== significant) {
					add('high', `The interval ${excludes ? 'excludes' : 'includes'} 1 but p ${m[4]} ${m[5]} says otherwise (the interval suggests p near ${expected.toPrecision(2)}).`, m);
				}
			}
		}
	}
	checked += splits(source, add);
	return {checked, findings};
}

function normal(z) {
	// Abramowitz and Stegun 7.1.26, good to about 1e-7: ample for this comparison
	const t = 1 / (1 + 0.3275911 * (z / Math.SQRT2));
	const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
	return 1 - 0.5 * poly * Math.exp(-(z * z) / 2);
}

/**
 * Study lines, one each: "name; events; total; events; total" (treatment first)
 * or "name; ratio; lower; upper". Commas, tabs or semicolons separate.
 */
export function readStudies(text) {
	const trials = [];
	const problems = [];
	String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean).forEach((line, i) => {
		const parts = line.split(/\s*[;\t]\s*|\s*,\s+|,(?=\D)/).map((p) => p.trim()).filter(Boolean);
		const separated = parts.length >= 4 ? parts : line.split(/\s*,\s*/);
		const [name, ...rest] = separated;
		const values = rest.map(Number);
		if (values.length === 4 && values.every(Number.isInteger) && values.every((v) => v >= 0)
			&& values[0] <= values[1] && values[2] <= values[3] && values[1] > 0 && values[3] > 0) {
			trials.push({name, tE: values[0], tN: values[1], cE: values[2], cN: values[3]});
		} else if (values.length === 3 && values.every((v) => Number.isFinite(v) && v > 0)
			&& values[1] < values[2]) {
			trials.push({name, effect: values[0], elci: values[1], euci: values[2]});
		} else problems.push(`Line ${i + 1} is not understood: “${line.slice(0, 80)}”.`);
	});
	return {trials, problems};
}

/**
 * Recalculates a random-effects meta-analysis of ratios (REML; normal-theory
 * interval, not the Hartung-Knapp adjustment) and compares what the paper claims.
 * @param {{measure: 'OR'|'RR'|'HR', trials: object[], claimed: object}} data
 */
export function checkPool({measure, trials, claimed}) {
	if (trials.length < 2) throw new Error('give at least two studies');
	if (measure === 'HR' && trials.some((t) => t.effect === undefined)) {
		throw new Error('for hazard ratios give each study’s ratio and its limits, not counts');
	}
	const report = globalThis.RC.check({trials, claimed: {...claimed, measure: measure === 'HR' ? 'HR' : measure}});
	return {overall: report.overall, detail: report.overall_detail, pooled: report.recomputed,
		claims: report.claims.filter((c) => c.claimed !== null), flags: report.flags};
}
