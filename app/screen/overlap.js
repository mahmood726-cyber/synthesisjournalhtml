// Passages a manuscript shares, word for word, with other documents given to it:
// this journal's own manuscripts and articles, and any text an editor adds.
// It does not search the web or any publisher's collection, and shared words are
// not by themselves copying: methods are often worded alike, quotations are
// quoted, and authors may be building on their own earlier work.
import {finding, squash} from './common.js';

const RUN = 8; // words in a row before they count
const SHOWN = 20; // shortest passage worth showing

function words(text) {
	const list = [];
	for (const m of String(text ?? '').matchAll(/[\p{L}\p{N}]+/gu)) {
		list.push({word: m[0].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(), at: m.index, end: m.index + m[0].length});
	}
	return list;
}

const shingles = (list) => {
	const set = new Set();
	for (let i = 0; i + RUN <= list.length; i += 1) set.add(list.slice(i, i + RUN).map((w) => w.word).join(' '));
	return set;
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
 * @param {{id: string, label: string, title?: string, text: string}[]} others
 */
export function compare(doc, others) {
	const own = doc.parts.filter((p) => p.label !== 'Keywords').map((p) => ({label: p.label, text: p.text, list: words(p.text)}));
	const total = own.reduce((n, p) => n + p.list.length, 0);
	const title = doc.parts.find((p) => p.label === 'Title')?.text ?? '';
	return others.map((other) => {
		const theirs = shingles(words(other.text));
		let shared = 0;
		const passages = [];
		for (const part of own) {
			const covered = new Array(part.list.length).fill(false);
			for (let i = 0; i + RUN <= part.list.length; i += 1) {
				if (theirs.has(part.list.slice(i, i + RUN).map((w) => w.word).join(' '))) covered.fill(true, i, i + RUN);
			}
			for (let i = 0; i < covered.length;) {
				if (!covered[i]) {
					i += 1;
					continue;
				}
				let j = i;
				while (covered[j + 1]) j += 1;
				shared += j - i + 1;
				if (j - i + 1 >= SHOWN) {
					passages.push({where: part.label, words: j - i + 1,
						quote: squash(part.text.slice(part.list[i].at, part.list[j].end)).slice(0, 400)});
				}
				i = j + 1;
			}
		}
		passages.sort((a, b) => b.words - a.words);
		return {id: other.id, label: other.label, share: total ? shared / total : 0, shared,
			titles: other.title ? titleLikeness(title, other.title) : 0, passages: passages.slice(0, 5)};
	}).sort((a, b) => b.share - a.share || b.titles - a.titles);
}

export function similarityChecks(doc, others = []) {
	const title = 'Shared passages and titles';
	if (!others.length) {
		return [finding({id: 'similarity', group: 'integrity', title, result: 'insufficient',
			detail: 'There was nothing to compare with. No search of other publications was made.'})];
	}
	const near = compare(doc, others).filter((m) => m.passages.length || m.share >= 0.08 || m.titles >= 0.8);
	if (!near.length) {
		return [finding({id: 'similarity', group: 'integrity', title, result: doc.read ? 'pass' : 'insufficient',
			detail: `Compared with ${others.length} documents held here; no long shared passage or near-identical title. Other publications were not searched.`})];
	}
	return near.slice(0, 5).map((m) => finding({id: `similarity.${m.id}`, group: 'integrity',
		title: `Shared wording with: ${m.label}`.slice(0, 200), result: 'review',
		action: m.share >= 0.3 || m.titles >= 0.8 ? 'hold' : null,
		detail: `${Math.round(m.share * 100)}% of the words read are in shared runs of ${RUN} or more.${m.titles >= 0.8 ? ' The titles are nearly the same.' : ''} Shared wording is not by itself copying: read the passages.`,
		evidence: m.passages.map((p) => ({where: p.where, quote: p.quote}))}));
}
