// Equations. An equation in the full text is a small tree of known parts, never
// markup written by anyone: {t: 'mfrac', c: [top, bottom]}, {t: 'mi', s: 'x'}.
// Every output builds MathML from the tree itself, so nothing typed can become
// an element, an attribute or a script. A tree that is not sound is refused where
// the full text is checked, and drawn as its plain words wherever it still turns
// up. The subset is what MathML 2 (the JATS DTD's) and every browser know.

/** Parts that hold words */
export const LEAVES = new Set(['mi', 'mn', 'mo', 'mtext']);
/** Parts that hold parts, with how many; null means any number from one */
export const ARITY = {mrow: null, msqrt: null, mfrac: 2, msup: 2, msub: 2, msubsup: 3, mroot: 2, mover: 2,
	munder: 2, munderover: 3};
export const MATH_LIMITS = {depth: 14, nodes: 400, text: 80, words: 4000};

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// What the full text's own check refuses in any string
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩￾￿]/;

/**
 * What is wrong with an equation, as sentences; an empty list means it is sound.
 * @param {*} node  the tree
 */
export function mathProblems(node) {
	const found = [];
	let nodes = 0;
	let letters = 0;
	const note = (say) => {
		if (found.length < 3 && !found.includes(say)) found.push(say);
	};
	const walk = (x, depth) => {
		nodes += 1;
		if (nodes > MATH_LIMITS.nodes) return note(`An equation has more than ${MATH_LIMITS.nodes} parts.`);
		if (depth > MATH_LIMITS.depth) return note(`An equation is nested more than ${MATH_LIMITS.depth} levels deep.`);
		if (!isObject(x) || typeof x.t !== 'string') return note('An equation holds a part that is not understood.');
		if (LEAVES.has(x.t)) {
			if (Object.keys(x).some((k) => k !== 't' && k !== 's')) return note('An equation holds a part with something extra.');
			if (typeof x.s !== 'string' || !x.s.length || x.s.length > MATH_LIMITS.text || HIDDEN.test(x.s)) {
				return note('An equation holds a word that is empty, too long or hidden.');
			}
			letters += x.s.length;
			if (letters > MATH_LIMITS.words) return note('An equation holds too many characters.');
			return;
		}
		if (!Object.hasOwn(ARITY, x.t)) return note(`An equation holds a part (${String(x.t).slice(0, 12)}) that is not known.`);
		if (Object.keys(x).some((k) => k !== 't' && k !== 'c')) return note('An equation holds a part with something extra.');
		if (!Array.isArray(x.c) || !x.c.length || x.c.length > MATH_LIMITS.nodes
			|| (ARITY[x.t] !== null && x.c.length !== ARITY[x.t])) {
			return note(`An equation holds a ${x.t} with the wrong number of parts.`);
		}
		for (const part of x.c) walk(part, depth + 1);
	};
	walk(node, 1);
	return found;
}

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
	.replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * The equation as MathML, or an empty string if it is not sound.
 * @param {*} node  the tree
 * @param {object} [options]
 * @param {string} [options.prefix]  'mml:' where the markup is JATS
 * @param {boolean} [options.display]  set on a displayed equation
 * @param {string} [options.id]  the element's identifier; PubMed Central's checker requires one on JATS MathML
 */
export function mathMarkup(node, {prefix = '', display = false, id = ''} = {}) {
	if (mathProblems(node).length) return '';
	const make = (x) => (LEAVES.has(x.t) ? `<${prefix}${x.t}>${escape(x.s)}</${prefix}${x.t}>`
		: `<${prefix}${x.t}>${x.c.map(make).join('')}</${prefix}${x.t}>`);
	// The namespace is said once, on the outer element
	const ns = prefix ? ' xmlns:mml="http://www.w3.org/1998/Math/MathML"' : ' xmlns="http://www.w3.org/1998/Math/MathML"';
	return `<${prefix}math${ns}${id ? ` id="${id}"` : ''}${display ? ' display="block"' : ''}>${make(node)}</${prefix}math>`;
}

/** The equation as plain words, for searching, counting and screens that cannot draw it */
export function mathText(node) {
	if (mathProblems(node).length) return '';
	const out = [];
	const walk = (x) => {
		if (LEAVES.has(x.t)) out.push(x.s);
		else x.c.forEach(walk);
	};
	walk(node);
	return out.join('');
}
