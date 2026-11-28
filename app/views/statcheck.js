// The editor's arithmetic check. Everything is worked out in this browser;
// nothing is sent anywhere.
import {h, field} from '../ui.js';
import {checkText, readStudies, checkPool} from '../stats/check.js';
import {tabs} from './manage.js';

const round = (x) => (typeof x === 'number' ? Number(x.toFixed(3)) : x);

export async function statcheckPage() {
	const out = h('div', {role: 'status'});
	const text = h('textarea', {rows: 10, maxlength: 200000, dir: 'auto'});
	const runText = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const {checked, findings} = checkText(text.value);
		out.replaceChildren(
			h('p', {class: 'next'}, checked === 0
				? 'No figures in a form this check reads were found, so nothing was checked.'
				: `${checked} ${checked === 1 ? 'figure' : 'figures'} checked, ${findings.length} to look at again.`),
			h('ul', {class: 'tasks'}, findings.map((f) => h('li', {class: f.severity === 'high' ? 'urgent' : ''},
				h('div', {}, h('p', {class: 'title'}, f.message), h('p', {class: 'muted', dir: 'auto'}, f.where))))));
	}}, field('Paste an abstract or results section', text,
		'Checked: counts against percentages, and ratios against their 95% intervals and p values.'),
	h('button', {type: 'submit'}, 'Check the figures'));

	const result = h('div', {role: 'status'});
	const measure = h('select', {name: 'measure'}, ['OR', 'RR', 'HR'].map((m) => h('option', {value: m}, m)));
	const studies = h('textarea', {rows: 8, maxlength: 50000, dir: 'ltr',
		placeholder: 'Study A; 12; 100; 20; 100'});
	const claimed = ['est', 'lci', 'uci', 'I2'].map((name) => h('input', {name, type: 'number', step: 'any'}));
	const runPool = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const {trials, problems} = readStudies(studies.value);
		const values = Object.fromEntries(claimed.filter((c) => c.value !== '').map((c) => [c.name, Number(c.value)]));
		if (problems.length) {
			result.replaceChildren(h('ul', {}, problems.map((p) => h('li', {class: 'late'}, p))));
			return;
		}
		try {
			const report = checkPool({measure: measure.value, trials, claimed: values});
			const p = report.pooled;
			result.replaceChildren(
				h('p', {class: 'next'}, Object.keys(values).length ? `${report.overall}. ${report.detail}` : 'Recalculated. Give the paper’s figures to compare them.'),
				p ? h('p', {}, `Recalculated from ${p.k} studies: ${measure.value} ${round(p.est)} (95% CI ${round(p.lci)} to ${round(p.uci)}), I² ${round(p.I2)}%, tau² ${round(p.tau2)}, 95% prediction interval ${round(p.pi_lci)} to ${round(p.pi_uci)}.`) : '',
				report.claims.length ? h('div', {class: 'scroll'}, h('table', {},
					h('thead', {}, h('tr', {}, ['Figure', 'Paper', 'Recalculated', 'Result'].map((t) => h('th', {scope: 'col'}, t)))),
					h('tbody', {}, report.claims.map((c) => h('tr', {}, h('th', {scope: 'row'}, c.quantity),
						h('td', {}, String(round(c.claimed))), h('td', {}, String(round(c.recomputed) ?? '—')),
						h('td', {}, c.verdict)))))) : '',
				h('ul', {}, report.flags.map((f) => h('li', {dir: 'auto'}, `${f.title}: ${f.detail}`))),
				h('p', {class: 'muted'}, 'Method: random effects with REML, a normal-theory interval (not Hartung-Knapp), and a t prediction interval with one fewer degree of freedom than studies. A paper using another method can differ for good reason.'));
		} catch (error) {
			result.replaceChildren(h('p', {class: 'late'}, error.message));
		}
	}},
		field('Measure', measure),
		field('Studies, one on each line', studies,
			'Either name; events; total; events; total (treatment first), or name; ratio; lower limit; upper limit.'),
		h('div', {class: 'pair'}, field('Paper’s pooled ratio', claimed[0]), field('Paper’s lower limit', claimed[1]),
			field('Paper’s upper limit', claimed[2]), field('Paper’s I² (%)', claimed[3])),
		h('button', {type: 'submit'}, 'Recalculate'));

	return [
		h('h1', {}, 'Check statistics'),
		tabs('#/editor/statistics'),
		h('p', {class: 'muted prose'}, 'An aid for editors. It runs in this browser and sends nothing out. Finding nothing does not show the analysis is right.'),
		h('h2', {}, 'Figures in the text'), runText, out,
		h('h2', {}, 'Recalculate a meta-analysis'), runPool, result,
	];
}
