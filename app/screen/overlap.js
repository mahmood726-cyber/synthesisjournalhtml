// Passages a manuscript shares, word for word, with other documents given to it:
// this journal's own manuscripts and articles, and any text an editor adds.
// It does not search the web or any publisher's collection, and shared words are
// not by themselves copying: methods are often worded alike, quotations are
// quoted, and authors may be building on their own earlier work.
//
// What follows from a match depends on what was matched (docs/automation.md):
// long passages shared with published work go back to the authors; very large
// overlap, and anything shared with unpublished work, is for an editor. A
// document of unstated kind is treated as unpublished, the more careful of the two.
import {finding, squash} from './common.js';

const RUN = 8; // words in a row before they count
const SHOWN = 20; // shortest passage worth showing
const VERY_LARGE = 0.3; // share of the manuscript's words
const SAME_TITLE = 0.8;
const WORTH_SAYING = 0.08;

function words(text) {
	const list = [];
	for (const m of String(text ?? '').matchAll(/[\p{L}\p{N}]+/gu)) {
		list.push({word: m[0].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(), at: m.index, end: m.index + m[0].length});
	}
	return list;
}

/** Every run of RUN words, in order */
const runs = (list) => {
	const out = [];
	for (let i = 0; i + RUN <= list.length; i += 1) out.push(list.slice(i, i + RUN).map((w) => w.word).join(' '));
	return out;
};

/** How alike two titles are, from 0 to 1, by the words in them */
export function titleLikeness(a, b) {
	const [x, y] = [a, b].map((t) => new Set(words(t).map((w) => w.word)));
	if (!x.size || !y.size) return 0;
	const both = [...x].filter((w) => y.has(w)).length;
	return both / (x.size + y.size - both);
}

/**
 * @param {object} doc  from text.js; the reference list is not compared
 * @param {{id: string, kind?: 'published'|'unpublished', label: string, title?: string, text: string}[]} others
 */
export function compare(doc, others) {
	// The manuscript is cut into runs once, however many documents it is set beside
	const own = doc.parts.filter((p) => p.label !== 'Keywords').map((p) => {
		const list = words(p.text);
		return {label: p.label, text: p.text, list, keys: runs(list)};
	});
	const total = own.reduce((n, p) => n + p.list.length, 0);
	const title = doc.parts.find((p) => p.label === 'Title')?.text ?? '';
	return others.map((other) => {
		const theirs = new Set(runs(words(other.text)));
		let shared = 0;
		let offset = 0;
		const at = []; // places of shared words, counted through the whole manuscript
		const passages = [];
		for (const part of own) {
			const covered = new Array(part.list.length).fill(false);
			for (let i = 0; i < part.keys.length; i += 1) {
				if (theirs.has(part.keys[i])) covered.fill(true, i, i + RUN);
			}
			for (let i = 0; i < covered.length;) {
				if (!covered[i]) {
					i += 1;
					continue;
				}
				let j = i;
				while (covered[j + 1]) j += 1;
				shared += j - i + 1;
				for (let k = i; k <= j; k += 1) at.push(offset + k);
				if (j - i + 1 >= SHOWN) {
					passages.push({where: part.label, words: j - i + 1,
						quote: squash(part.text.slice(part.list[i].at, part.list[j].end)).slice(0, 400)});
				}
				i = j + 1;
			}
			offset += part.list.length;
		}
		passages.sort((a, b) => b.words - a.words);
		return {id: other.id, kind: other.kind ?? null, label: other.label, share: total ? shared / total : 0, shared,
			total, at, titles: other.title ? titleLikeness(title, other.title) : 0, passages: passages.slice(0, 5)};
	}).sort((a, b) => b.share - a.share || b.titles - a.titles);
}

/** What one match calls for */
function actionFor(match) {
	if (match.share >= VERY_LARGE || match.titles >= SAME_TITLE) return 'hold';
	if (match.kind === 'published') return match.passages.length ? 'return' : null;
	return 'hold';
}

export function similarityChecks(doc, others = []) {
	const title = 'Shared passages and titles';
	if (!others.length) {
		return [finding({id: 'similarity', group: 'integrity', title, result: 'insufficient',
			detail: 'There was nothing to compare with. No search of other publications was made.'})];
	}
	const all = compare(doc, others);
	const near = all.filter((m) => m.passages.length || m.share >= WORTH_SAYING || m.titles >= SAME_TITLE);
	// A manuscript put together from several published works is very large overlap
	// too, even where no one of them stands out
	const published = all.filter((m) => m.kind === 'published');
	const union = new Set(published.flatMap((m) => m.at));
	const together = published[0]?.total ? union.size / published[0].total : 0;
	const combined = together >= VERY_LARGE && !published.some((m) => m.share >= VERY_LARGE);
	if (!near.length && !combined) {
		return [finding({id: 'similarity', group: 'integrity', title, result: doc.read ? 'pass' : 'insufficient',
			detail: `Compared with ${others.length} documents held here; no long shared passage or near-identical title. Other publications were not searched.`})];
	}
	// Five of each kind, those that weigh most first, so that many matches of one
	// kind cannot push a match of another kind out of the report
	const weight = (m) => ({hold: 0, return: 1})[actionFor(m)] ?? 2;
	const shown = ['published', 'unpublished', null].flatMap((kind) => near.filter((m) => m.kind === kind)
		.sort((a, b) => weight(a) - weight(b) || b.share - a.share).slice(0, 5));
	const out = shown.map((m) => ({...finding({id: `similarity.${m.id}`, group: 'integrity',
		title: `Shared wording with: ${m.label}`.slice(0, 200), result: 'review', action: actionFor(m),
		detail: `${Math.round(m.share * 100)}% of the words read are in shared runs of ${RUN} or more.${m.titles >= SAME_TITLE ? ' The titles are nearly the same.' : ''} Shared wording is not by itself copying: read the passages.`,
		evidence: m.passages.map((p) => ({where: p.where, quote: p.quote}))}),
	matched: {id: m.id, kind: m.kind ?? 'unpublished'}}));
	if (combined) {
		out.unshift(finding({id: 'similarity.together', group: 'integrity',
			title: 'Shared wording with several published articles taken together', result: 'review', action: 'hold',
			detail: `${Math.round(together * 100)}% of the words read are in runs shared with one published article or another held here.`}));
	}
	return out;
}
