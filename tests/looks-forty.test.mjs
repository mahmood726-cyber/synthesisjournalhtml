// Forty looks for medical journals: each must differ from every other, not only in name.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKS} from '../app/looks.js';
import {SPECS} from '../app/look-specs.js';
import {lookCss} from '../app/look-styles.js';
import {lookCover} from '../app/cover-looks.js';
import {COLOURS} from '../app/site-theme.js';
import {STYLE} from '../app/site-style.js';
import {FACES, MASTS, LISTS, HEADS, ORDERS, palette} from '../app/look-kit.js';

const IDS = Object.keys(LOOKS);
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const journal = {name: 'Journal of Imagined Medicine', about: {}};
const issue = {volume: '2', number: '1', title: 'Movement', articles: [{title: 'A', authors: ['Ada X'], first_page: '1', published_at: new Date('2026-03-01')}, {title: 'B', authors: ['Bo Y', 'Cy Z'], first_page: '9', published_at: new Date('2026-03-12')}]};

test('there are forty looks, each with its own name and words', () => {
	assert.equal(IDS.length, 40);
	assert.equal(new Set(IDS.map((id) => LOOKS[id].name)).size, 40, 'names');
	assert.equal(new Set(IDS.map((id) => LOOKS[id].words)).size, 40, 'words');
	for (const id of IDS) assert.ok(Object.hasOwn(COLOURS, LOOKS[id].colour), id);
});

test('no two looks have the same style sheet, the same cover, or the same paper', () => {
	assert.equal(new Set(IDS.map((id) => lookCss(id))).size, 40, 'style sheets');
	const covers = IDS.map((id) => lookCover(id, journal, issue, escape, COLOURS.teal.light));
	assert.equal(new Set(covers).size, 40, 'covers');
	const papers = SPECS.map((s) => palette(s.hue, s.tint)[0][0]);
	assert.equal(new Set(papers).size, SPECS.length, 'papers');
});

test('looks made of parts differ from each other in at least three of five ways', () => {
	const ways = (a, b) => ['mast', 'list', 'head', 'faces'].filter((k) => a[k] !== b[k]).length + (`${a.cover.gen}${a.cover.tone}` !== `${b.cover.gen}${b.cover.tone}` ? 1 : 0);
	const close = [];
	for (let i = 0; i < SPECS.length; i += 1) for (let j = i + 1; j < SPECS.length; j += 1) if (ways(SPECS[i], SPECS[j]) < 3) close.push(`${SPECS[i].id} / ${SPECS[j].id}`);
	assert.deepEqual(close, []);
});

test('every part a look names exists, and every cover motif is drawn in both tones', () => {
	for (const s of SPECS) {
		assert.ok(FACES[s.faces] && MASTS[s.mast] && LISTS[s.list] && HEADS[s.head] && ORDERS[s.list], s.id);
		assert.ok(['top', 'bottom', 'band', 'centre'].includes(s.cover.place), s.id);
	}
	const motifs = new Set(SPECS.map((s) => s.cover.gen));
	assert.ok(motifs.size >= 14);
	for (const gen of motifs) assert.deepEqual(new Set(SPECS.filter((s) => s.cover.gen === gen).map((s) => s.cover.tone)), new Set(['light', 'dark']), gen);
});

test('a cover is drawn whatever the issue holds, with the name of the journal on it', () => {
	const bare = {volume: '', number: '', title: '', articles: [{title: 'Only', authors: [], first_page: '', published_at: new Date('2026-01-01')}]};
	const long = {...journal, name: 'The Very Long Journal of Clinical and Translational Medicine and Allied Sciences in Practice'};
	for (const id of SPECS.map((s) => s.id)) {
		for (const [j, i] of [[journal, bare], [long, issue], [{name: '<b>&"', about: {}}, issue]]) {
			const svg = lookCover(id, j, i, escape, COLOURS.rust.light);
			assert.match(svg, /^<svg class="cover art lc-/);
			assert.doesNotMatch(svg, /<b>|NaN|undefined/);
		}
	}
});

test('a cover speaks the language of its site: the words and the month, never English on a French or Arabic site', () => {
	const asked = (code, id) => lookCover(id, {...journal, about: {site_language: code}}, issue, escape, COLOURS.teal.light);
	for (const id of ['ledger', 'rail', 'lecture', 'casenotes', 'bedside', 'weekly']) {
		const fr = asked('fr', id);
		assert.doesNotMatch(fr, /March|[Ii]ssue 1|>No\. |Cover:/, `${id} fr`);
		assert.match(fr, /mars 2026|Couverture/, `${id} fr`);
		const ar = asked('ar', id);
		assert.doesNotMatch(ar, /March|>Volume|>Issue|>Number|Cover:/, `${id} ar`);
		assert.match(ar, /غلاف/, `${id} ar`);
	}
	assert.match(asked('en', 'rail'), /Cover: Volume 2, issue 1, March 2026/);
	assert.match(asked('pt', 'stream'), /Capa: Volume 2, número 1, março de 2026/);
});

test('every look keeps the page the reader is on marked in forced-colours mode, and names a generic font family', () => {
	const standard = STYLE;
	assert.match(standard, /forced-colors:active[\s\S]*aria-current[\s\S]*underline/);
	for (const id of IDS) {
		const css = lookCss(id);
		assert.match(css, /forced-colors:active/, id);
		for (const m of css.matchAll(/(?:font-family|--(?:serif|sans|display|num)):([^;}]+)[;}]/g)) {
			const stackValue = m[1].trim();
			if (/^(?:var\(|inherit)/.test(stackValue)) continue;
			assert.match(stackValue, /(?:^|,)\s*(?:serif|sans-serif|monospace|system-ui)\s*(?:,|$)/i, `${id}: ${stackValue.slice(0, 60)}`);
		}
	}
});

test('no look prints a page background: the notebook’s squared paper must not run through the text on paper', () => {
	for (const id of IDS) assert.match(lookCss(id), /@media print\{[^]*body\.look\{background:none!important\}/, id);
});
