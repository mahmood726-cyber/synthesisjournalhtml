// Links the mentions in a full text that no program linked while reading it: "Figure 1",
// "Table 2" and numbers in brackets such as [3] or [1, 2]. For full text that comes from
// somewhere other than a Word file (an import), so that PubMed Central and readers can
// follow a citation to its reference and a mention to its figure. Only exact matches of
// what is there are linked; nothing else is touched.
import {blocksOf, referenceNumbers} from './model.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {object} fullText a sound full text (see model.js)
 * @returns {{fullText: object, linked: {mentions: number, citations: number}}} a new full text
 */
export function linkMentions(fullText) {
	const copy = structuredClone(fullText);
	const numbers = referenceNumbers(copy);
	const idOf = [...numbers].map(([id, n]) => [n, id]);
	const byNumber = new Map(idOf);
	const targets = blocksOf(copy).filter((b) => (b.type === 'figure' || b.type === 'table') && b.label && b.id)
		.map((b) => ({label: b.label.trim(), id: b.id})).sort((a, b) => b.label.length - a.label.length);
	const mention = targets.length
		? new RegExp(`(?<![\\p{L}\\p{N}])(${targets.map((t) => escapeRe(t.label)).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
	const cited = byNumber.size ? /\[(\d{1,3}(?:\s*(?:,|–|-)\s*\d{1,3})*)\]/g : null;
	const linked = {mentions: 0, citations: 0};

	/** The numbers a bracket holds, ranges written out, or null when any is not a reference */
	const idsOf = (inside) => {
		const ids = [];
		for (const part of inside.split(/\s*,\s*/)) {
			const range = part.split(/\s*[–-]\s*/).map(Number);
			if (range.length > 2 || range.some((n) => !Number.isInteger(n))) return null;
			const [from, to = from] = range;
			if (to < from || to - from > 30) return null;
			for (let n = from; n <= to; n++) {
				if (!byNumber.has(n)) return null;
				ids.push(byNumber.get(n));
			}
		}
		return ids.length ? ids : null;
	};

	const one = (inline) => {
		if (typeof inline.text !== 'string' || inline.link) return [inline];
		const found = [];
		if (mention) for (const m of inline.text.matchAll(mention)) found.push({at: m.index, end: m.index + m[0].length, ref: targets.find((t) => t.label === m[1]).id});
		if (cited) {
			for (const m of inline.text.matchAll(cited)) {
				const ids = idsOf(m[1]);
				if (ids) found.push({at: m.index, end: m.index + m[0].length, cite: ids});
			}
		}
		found.sort((a, b) => a.at - b.at);
		const out = [];
		let from = 0;
		const {text: _, ...style} = inline;
		for (const f of found) {
			if (f.at < from) continue;
			if (f.at > from) out.push({...style, text: inline.text.slice(from, f.at)});
			out.push(f.ref ? {ref: f.ref} : {cite: f.cite});
			linked[f.ref ? 'mentions' : 'citations']++;
			from = f.end;
		}
		if (!out.length) return [inline];
		if (from < inline.text.length) out.push({...style, text: inline.text.slice(from)});
		return out;
	};
	const run = (content) => content.flatMap(one);

	for (const section of copy.sections) {
		for (const block of section.blocks) {
			if (block.type === 'paragraph') block.content = run(block.content);
			else if (block.type === 'list') block.items = block.items.map(run);
		}
	}
	return {fullText: copy, linked};
}
