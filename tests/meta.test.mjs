// The meta-analysis tools: reading a table of studies, pooling it with allmeta's
// routines, drawing the forest plot, and the R script that checks it all. R and
// metafor, where they are installed here, are the judge. Everything is invented.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {studiesFrom, poolStudies, SOURCE, Z95} from '../app/meta/pool.js';
import {parseStudies, studiesText} from '../app/meta/csv.js';
import {forestSvg, fmt} from '../app/meta/forest.js';
import {replicationScript} from '../app/meta/replicate.js';
import {readXml} from '../app/xml/check.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RSCRIPT = [process.env.RSCRIPT, 'C:/Program Files/R/R-4.6.0/bin/Rscript.exe'].find((p) => p && existsSync(p));

// The k = 8 set that allmeta's pooling code was checked against metafor with
const YI = [0.10, 0.30, 0.50, 0.20, 0.90, 0.40, 1.10, 0.05];
const SEI = [0.20, 0.25, 0.18, 0.30, 0.22, 0.28, 0.35, 0.15];
const difference = YI.map((y, i) => ({label: `Study ${i + 1}`, estimate: y, lower: y - Z95 * SEI[i], upper: y + Z95 * SEI[i]}));
const ratios = YI.map((y, i) => ({label: `Trial ${String.fromCharCode(65 + i)}`, estimate: Math.exp(y),
	lower: Math.exp(y - Z95 * SEI[i]), upper: Math.exp(y + Z95 * SEI[i])}));

describe('pooling with allmeta’s routines', () => {
	test('the copy is the one that was audited', async () => {
		const bytes = await readFile(path.join(HERE, '../app/meta/alm-ma-core.js'));
		// Compared with line endings made alike, as git may change them between systems
		const same = bytes.toString('latin1').split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
		assert.equal(createHash('sha256').update(same, 'latin1').digest('hex'), SOURCE.sha256);
	});

	test('REML on the audited set gives the audited between-study variance', () => {
		const made = poolStudies(studiesFrom(difference, 'difference'), {scale: 'difference'});
		assert.ok(Math.abs(made.tau2 - 0.0712971154) < 1e-7, made.tau2);
		assert.ok(Math.abs(made.mu - 0.4053720468) < 1e-7, made.mu);
		assert.equal(made.k, 8);
		assert.equal(made.df, 7);
		assert.ok(made.knha);
		assert.ok(made.predictionLower < made.lower && made.predictionUpper > made.upper);
		assert.ok(Math.abs(made.weights.reduce((a, b) => a + b, 0) - 1) < 1e-12);
	});

	test('a ratio is pooled on the log scale and turned back', () => {
		const a = poolStudies(studiesFrom(ratios, 'ratio'), {scale: 'ratio'});
		const b = poolStudies(studiesFrom(difference, 'difference'), {scale: 'difference'});
		assert.ok(Math.abs(a.estimate - Math.exp(b.estimate)) < 1e-9);
		assert.ok(Math.abs(a.lower - Math.exp(b.lower)) < 1e-9);
	});

	test('two studies pool without a prediction interval; one, or nonsense, is refused', () => {
		const two = poolStudies(studiesFrom(difference.slice(0, 2), 'difference'), {scale: 'difference'});
		assert.equal(two.predictionLower, null);
		assert.ok(Number.isFinite(two.lower));
		assert.throws(() => studiesFrom(difference.slice(0, 1), 'difference'), /at least two/);
		const bad = (change) => () => studiesFrom([difference[0], {...difference[1], ...change}], 'difference');
		assert.throws(bad({lower: 5}), /lower limit is not below|outside its own interval/);
		assert.throws(bad({estimate: 99}), /outside its own interval/);
		assert.throws(bad({estimate: Number.NaN}), /not a number/);
		assert.throws(bad({label: ''}), /name is empty/);
		assert.throws(bad({label: 'Study 1'}), /used twice/);
		assert.throws(bad({label: 'a\u202Eb'}), /hidden/);
		assert.throws(() => studiesFrom([{label: 'A', estimate: 1, lower: 0, upper: 2}, {label: 'B', estimate: 1, lower: 0.5, upper: 2}], 'ratio'), /above zero/);
		assert.throws(() => studiesFrom(difference, 'odds'), /scale/);
		assert.throws(() => studiesFrom(Array.from({length: 101}, (_, i) => ({label: `S${i}`, estimate: 1, lower: 0.5, upper: 2})), 'ratio'), /at most 100/);
	});
});

describe('the table of studies', () => {
	test('is read in any column order, with quoted names, tabs or commas', () => {
		const rows = parseStudies('Upper,study,lower,estimate\n2.0,"Smith, 2020",0.5,1.0\n3,Jones 2021,1,2');
		assert.deepEqual(rows[0], {label: 'Smith, 2020', estimate: 1, lower: 0.5, upper: 2});
		assert.equal(parseStudies('study\testimate\tlower\tupper\nA\t1\t0.5\t2\nB\t1\t0.5\t2').length, 2);
		assert.deepEqual(parseStudies(studiesText(rows)), rows);
		assert.deepEqual(parseStudies('study,estimate,lower,upper\r\n"say ""hi""",1,0.5,2\r\n')[0].label, 'say "hi"');
	});

	test('refuses what it cannot read, and says where', () => {
		assert.throws(() => parseStudies(''), /give the studies/);
		assert.throws(() => parseStudies('study,estimate,lower\nA,1,0.5'), /no “upper” column/);
		assert.throws(() => parseStudies('study,estimate,lower,upper,study\nA,1,0.5,2,x'), /twice/);
		assert.throws(() => parseStudies('study,estimate,lower,upper\nA,1,0.5'), /line 2 has 3 fields/);
		assert.throws(() => parseStudies('study,estimate,lower,upper\nA,1,0.5,x'), /line 2: “x” is not a number/);
		assert.throws(() => parseStudies('study,estimate,lower,upper\nA,"1,5",0.5,2'), /write a decimal point/);
		assert.throws(() => parseStudies('study,estimate,lower,upper\n"A,1,0.5,2'), /not closed/);
		assert.throws(() => parseStudies('study,estimate,lower,upper\n"A"x,1,0.5,2'), /follows a closing/);
		assert.throws(() => parseStudies(`study,estimate,lower,upper\n${'A,1,0.5,2\n'.repeat(5000)}`), /too long|at most/);
	});
});

describe('the forest plot', () => {
	const pooled = poolStudies(studiesFrom(ratios, 'ratio'), {scale: 'ratio'});
	const draw = (studies, scale = 'ratio', extra = {}) => forestSvg({studies, pooled: poolStudies(studiesFrom(studies, scale), {scale}), scale, ...extra});

	test('is well-formed, draws each study once and the pooled result once, and says what it shows', () => {
		const {svg, description} = draw(ratios, 'ratio', {measure: 'Risk ratio'});
		const {root} = readXml(svg);
		assert.equal(root.name, 'svg');
		assert.equal((svg.match(/<rect /g) ?? []).length, 1 + ratios.length);
		assert.equal((svg.match(/<polygon /g) ?? []).length, 1);
		assert.match(svg, /<title id="ft-title">Forest plot: Risk ratio<\/title>/);
		assert.match(description, /^Forest plot of 8 studies\. Risk ratio \d\.\d\d \(95% CI \d\.\d\d to \d\.\d\d\) from 8 studies; I² \d+%, τ² 0\.\d{3}\.$/);
		assert.match(svg, /Prediction interval/);
		assert.match(svg, /Hartung–Knapp/);
	});

	test('is the same every time, and escapes every word', () => {
		assert.equal(draw(ratios).svg, draw(ratios).svg);
		const hostile = ratios.map((s, i) => (i === 0 ? {...s, label: '<script>alert(1)</script> & "x" \''} : s));
		const {svg} = draw(hostile, 'ratio', {measure: '<b>Risk</b>'});
		assert.doesNotMatch(svg, /<script|<b>/);
		assert.match(svg, /&lt;script&gt;/);
		assert.doesNotThrow(() => readXml(svg));
	});

	test('draws two studies without a prediction interval, and a difference on its own scale', () => {
		const two = draw(difference.slice(0, 2), 'difference');
		assert.doesNotMatch(two.svg, /Prediction interval/);
		const linear = draw(difference, 'difference');
		assert.doesNotThrow(() => readXml(linear.svg));
		assert.match(linear.svg, />0<\/text>/);
	});

	test('numbers are written the same way each time', () => {
		assert.equal(fmt(0.5712), '0.57');
		assert.equal(fmt(12.34), '12.3');
		assert.equal(fmt(123.4), '123');
		assert.equal(fmt(0.0031), '0.0031');
		assert.equal(fmt(Number.NaN), '–');
		assert.ok(pooled.k === 8);
	});
});

describe('the R script', () => {
	const make = (rows, scale) => {
		const studies = studiesFrom(rows, scale);
		return replicationScript({studies, pooled: poolStudies(studies, {scale}), title: 'An invented review, "quoted" \\ and more'});
	};

	test('holds the studies and what the program found, and nothing else is trusted', () => {
		const script = make(ratios, 'ratio');
		assert.match(script, /^# Replication of the pooled result of: An invented review/);
		assert.match(script, /rma\(yi = yi, sei = sei, data = d, slab = study, method = "REML", test = "knha",\n\s+control = list\(threshold = 1e-10, maxiter = 1000\)\)/);
		assert.match(script, /expected <- c\(estimate = /);
		assert.match(script, /pi_lower = back/);
		assert.doesNotMatch(make(difference.slice(0, 2), 'difference'), /pi_lower/);
		const hostile = make(ratios.map((s, i) => (i === 0 ? {...s, label: 'A "quoted" \\ name, second part'} : s)), 'ratio');
		assert.match(hostile, /A \\"\\"quoted\\"\\" \\\\ name/);
	});

	for (const [name, rows, scale] of [['a ratio', ratios, 'ratio'], ['a difference', difference, 'difference'],
		['two studies', ratios.slice(0, 2), 'ratio'], ['three studies', difference.slice(0, 3), 'difference']]) {
		test(`R and metafor agree with the program on ${name}`, {skip: RSCRIPT ? false : 'R is not installed here'}, async () => {
			const folder = await mkdtemp(path.join(tmpdir(), 'pj-r-'));
			try {
				const file = path.join(folder, 'replicate.R');
				await writeFile(file, make(rows, scale));
				const run = spawnSync(RSCRIPT, [file], {cwd: folder, encoding: 'utf8', timeout: 120000});
				assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
				assert.match(run.stdout, /R agrees with the journal's tool\./);
			} finally {
				await rm(folder, {recursive: true, force: true});
			}
		});
	}
});
