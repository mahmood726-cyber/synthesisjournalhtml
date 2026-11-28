// The arithmetic check: it flags what is wrong and stays quiet about what is not.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkText, readStudies, checkPool} from '../app/stats/check.js';

const messages = (text) => checkText(text).findings.map((f) => f.message);

test('correct figures raise nothing', () => {
	const text = 'Events occurred in 12/48 (25%) and 7 of 52 (13.5%). The odds ratio 2.14 (95% CI 0.76 to 6.03; p=0.15). '
		+ 'HR 0.80 (95% CI 0.70-0.92; p = 0.002). Also 1/3 (33%) and 2/3 (67%).';
	const result = checkText(text);
	assert.equal(result.checked, 6);
	assert.deepEqual(result.findings, []);
});

test('impossible and contradictory figures are reported', () => {
	assert.match(messages('12/48 (35%)')[0], /is 25\.0%, not 35%/);
	assert.match(messages('50/40 (80%)')[0], /not possible/);
	assert.match(messages('RR 2.50 (95% CI 1.10 to 1.90)')[0], /outside its own interval/);
	assert.match(messages('OR 1.2 (95% CI 2.0 to 0.9)')[0], /wrong way round/);
	assert.match(messages('HR 0.80 (95% CI 0.70 to 0.92; p=0.40)')[0], /excludes 1 but p/);
	assert.match(messages('OR 1.10 (95% CI 0.60 to 2.00), p<0.001')[0], /includes 1 but p/);
	assert.ok(messages('OR 1.90 (95% CI 0.90 to 2.00)').some((m) => /far from the middle/.test(m)));
	assert.equal(checkText('Nothing numeric here.').checked, 0);
});

test('study lines are read, and unclear ones refused', () => {
	const {trials, problems} = readStudies('A; 12; 100; 20; 100\nB, 0.8, 0.6, 1.1\nC; 5; 3; 1; 10\nwords');
	assert.deepEqual(trials[0], {name: 'A', tE: 12, tN: 100, cE: 20, cN: 100});
	assert.deepEqual(trials[1], {name: 'B', effect: 0.8, elci: 0.6, euci: 1.1});
	assert.equal(problems.length, 2);
});

test('a pooled result is recalculated and compared', () => {
	// Two identical studies pool to their own ratio with no heterogeneity
	const trials = readStudies('A; 20; 100; 40; 100\nB; 20; 100; 40; 100').trials;
	const odds = (20 / 80) / (40 / 60);
	const agree = checkPool({measure: 'OR', trials, claimed: {est: Number(odds.toFixed(3))}});
	assert.ok(Math.abs(agree.pooled.est - odds) < 1e-9);
	assert.equal(agree.pooled.tau2, 0);
	assert.match(agree.overall, /REPRODUCES/);
	assert.match(checkPool({measure: 'OR', trials, claimed: {est: 0.9}}).overall, /DIVERGES/);
	assert.throws(() => checkPool({measure: 'HR', trials, claimed: {}}), /hazard ratios/);
	assert.throws(() => checkPool({measure: 'OR', trials: trials.slice(1), claimed: {}}), /two studies/);
});
