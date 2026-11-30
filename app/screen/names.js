// Whether the copy of a manuscript meant for reviewers names one of its authors.
// Looked for: each author's name written out, given and family name in either
// order, initials with the family name, the family name by itself where it starts
// with a capital, e-mail addresses and ORCID identifiers, in the text and in
// whatever else the file holds (headers, comments, properties).
//
// It errs towards finding: a family name that is also a word, or an author who
// cites their own work in the text, stops the automatic invitations until an
// editor has looked. It misses nicknames, other spellings and transliterations,
// names in pictures, and anything that gives an author away without a name. In
// the reference list only a name written out, an address or an identifier counts,
// since authors may cite their earlier work.

const UNSEEN = /[\p{M}\u00AD\u180E\u200B-\u200F\u2060-\u2064\uFEFF]/gu;
const fold = (value) => String(value ?? '').normalize('NFKD')
	.replace(UNSEEN, '').toLowerCase();
const tokens = (text) => [...String(text ?? '').normalize('NFKD')
	.replace(UNSEEN, '').matchAll(/[\p{L}\p{N}]+/gu)]
	.map((m) => ({word: m[0].toLowerCase(), as: m[0], at: m.index, end: m.index + m[0].length}));
const words = (text) => tokens(text).map((t) => t.word);
// Written without spaces between words
const CLOSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const MOST = 20;

/** The ways one author's name is looked for */
function forms(author) {
	const whole = words(author.full_name);
	let family = words(author.family_name);
	let given = words(author.given_names);
	if (!family.length) {
		family = whole.slice(-1);
		given = whole.slice(0, -1);
	}
	const strong = new Map();
	const weak = new Map();
	const add = (map, list) => list.length > 1 && map.set(list.join(' '), list);
	add(strong, whole);
	if (given.length) {
		add(strong, [...given, ...family]);
		add(strong, [...family, ...given]);
		add(strong, [given[0], ...family]);
		add(strong, [...family, given[0]]);
		const initials = given.map((g) => g[0]);
		add(weak, [initials[0], ...family]);
		add(weak, [...family, initials[0]]);
		if (initials.length > 1) {
			add(weak, [...initials, ...family]);
			add(weak, [...family, ...initials]);
			add(weak, [...family, initials.join('')]);
			add(weak, [initials.join(''), ...family]);
		}
	}
	const alone = family.join('').length >= 3 ? family : null;
	const close = CLOSE.test(author.full_name) ? fold(author.full_name).replace(/[^\p{L}]/gu, '') : '';
	return {strong: [...strong.values()], weak: [...weak.values()], alone, close: close.length >= 2 ? close : null};
}

/** The place of a run of words, or -1 */
function find(list, wanted, capital = false) {
	for (let i = 0; i + wanted.length <= list.length; i += 1) {
		if (wanted.every((w, j) => list[i + j].word === w)
			// A letter with no capital form counts too
			&& (!capital || list[i].as[0] !== list[i].as[0].toLowerCase() || list[i].as[0] === list[i].as[0].toUpperCase())) {
			return i;
		}
	}
	return -1;
}

/**
 * @param {object} doc  from text.js: the manuscript as read
 * @param {{label: string, text: string}[]} unshown  everything held in the file (read.js)
 * @param {{full_name: string, given_names?: string, family_name?: string, email?: string, orcid?: string}[]} authors
 * @returns {{who: string, where: string, quote: string}[]}
 */
export function namesIn(doc, unshown, authors) {
	const places = [
		...doc.parts.map((p) => ({where: p.label, text: p.text, all: true})),
		...(doc.references.length ? [{where: 'References', text: doc.references.map((r) => r.text).join('\n'), all: false}] : []),
		// The file's own text holds the reference list too, so only full names count in it
		...unshown.map((p) => ({where: p.label, text: p.text, all: p.label !== 'The Word file’s text'})),
	].map((p) => ({...p, list: tokens(p.text), folded: fold(p.text)}));
	const found = [];
	for (const author of authors) {
		const wanted = forms(author);
		const address = fold(author.email).trim();
		const orcid = /(\d{4})-?(\d{4})-?(\d{4})-?(\d{3}[\dx])/.exec(fold(author.orcid))?.slice(1).join('-');
		for (const place of places) {
			const around = (from, to) => place.text.normalize('NFKD').replace(/[\p{M}]/gu, '')
				.slice(Math.max(0, from - 40), to + 40).replace(/\s+/g, ' ').trim().slice(0, 200);
			const runs = [...wanted.strong.map((w) => [w, false]), ...(place.all ? wanted.weak.map((w) => [w, false]) : []),
				...(place.all && wanted.alone ? [[wanted.alone, true]] : [])];
			let quote = null;
			for (const [run, capital] of runs) {
				const i = find(place.list, run, capital);
				if (i < 0) continue;
				quote = around(place.list[i].at, place.list[i + run.length - 1].end);
				break;
			}
			if (!quote && address && place.folded.includes(address)) quote = address;
			if (!quote && orcid && place.folded.includes(orcid)) quote = orcid;
			if (!quote && wanted.close && place.folded.replace(/[^\p{L}]/gu, '').includes(wanted.close)) quote = author.full_name;
			if (quote) {
				found.push({who: author.full_name, where: place.where, quote});
				if (found.length >= MOST) return found;
				// One place is enough for one author
				break;
			}
		}
	}
	return found;
}
