// Word equations (Office Math, "OMML") read into the equation tree of math.js.
// Fractions, powers, subscripts, roots, brackets, sums and integrals, functions,
// accents, bars and limits are carried over. Matrices and other structures are
// flattened to their words, and the file's problem list says so: nothing is lost
// silently, and nothing is invented.
import {child, elements, textIn} from './xml-read.js';
import {mathProblems} from './math.js';

const leaf = (t, s) => ({t, s: s.slice(0, 80)});
const SPACE = () => leaf('mtext', ' ');
const row = (parts) => (parts.length === 0 ? SPACE() : parts.length === 1 ? parts[0] : {t: 'mrow', c: parts});
const val = (node, name, fallback) => child(node, name)?.attrs?.['m:val'] ?? fallback;
const yes = (node, name) => {
	const found = child(node, name);
	return found ? !['0', 'false', 'off'].includes(found.attrs?.['m:val'] ?? '1') : false;
};
const kids = (node) => (node?.children ?? []).filter((c) => typeof c !== 'string');
// Integrals keep their limits beside the sign
const SIDE = /^[∫-∳]$/u;

/** Words as numbers, letters (one each, unless upright, as a name) and signs */
function tokens(text, upright) {
	const out = [];
	for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)|(\p{L}+)|(\s+)|([\s\S])/gu)) {
		if (m[1]) out.push(leaf('mn', m[1]));
		else if (m[2]) {
			if (upright) out.push(leaf('mi', m[2]));
			else for (const ch of m[2]) out.push(leaf('mi', ch));
		} else if (m[3]) continue;
		else out.push(leaf('mo', m[4]));
	}
	return out;
}

/**
 * @param {object} node  an m:oMath or m:oMathPara element
 * @returns {{node: object|null, simplified: boolean}}  node is null if nothing sound could be made
 */
export function fromOmml(node) {
	let simplified = false;
	const part = (holder, name) => row(parts(child(holder, name)));

	function parts(holder) {
		const out = [];
		for (const c of kids(holder)) out.push(...one(c));
		return out;
	}

	function one(c) {
		switch (c.name) {
			case 'm:r': case 'w:r': {
				const text = elements(c, 'm:t').concat(elements(c, 'w:t')).map(textIn).join('');
				if (!text) return [];
				const style = val(child(c, 'm:rPr'), 'm:sty', null);
				const plain = Boolean(child(child(c, 'm:rPr'), 'm:nor'));
				if (plain) return [leaf('mtext', text)];
				return tokens(text, style === 'p' || style === 'b');
			}
			case 'm:f': return [{t: 'mfrac', c: [part(c, 'm:num'), part(c, 'm:den')]}];
			case 'm:sSup': return [{t: 'msup', c: [part(c, 'm:e'), part(c, 'm:sup')]}];
			case 'm:sSub': return [{t: 'msub', c: [part(c, 'm:e'), part(c, 'm:sub')]}];
			case 'm:sSubSup': return [{t: 'msubsup', c: [part(c, 'm:e'), part(c, 'm:sub'), part(c, 'm:sup')]}];
			case 'm:sPre': {
				simplified = true;
				return [{t: 'msubsup', c: [SPACE(), part(c, 'm:sub'), part(c, 'm:sup')]}, ...parts(child(c, 'm:e'))];
			}
			case 'm:rad': {
				const properties = child(c, 'm:radPr');
				const degree = child(c, 'm:deg');
				if (yes(properties, 'm:degHide') || !degree || !textIn(degree).trim()) return [{t: 'msqrt', c: [part(c, 'm:e')]}];
				return [{t: 'mroot', c: [part(c, 'm:e'), part(c, 'm:deg')]}];
			}
			case 'm:d': {
				const properties = child(c, 'm:dPr');
				const begin = val(properties, 'm:begChr', '(');
				const end = val(properties, 'm:endChr', ')');
				const between = val(properties, 'm:sepChr', '|');
				const items = elements(c, 'm:e').map((e) => row(parts(e)));
				const out = begin ? [leaf('mo', begin)] : [];
				items.forEach((item, i) => {
					if (i && between) out.push(leaf('mo', between));
					out.push(item);
				});
				if (end) out.push(leaf('mo', end));
				return [{t: 'mrow', c: out.length ? out : [SPACE()]}];
			}
			case 'm:nary': {
				const properties = child(c, 'm:naryPr');
				const sign = leaf('mo', val(properties, 'm:chr', '∫'));
				const low = !yes(properties, 'm:subHide') && textIn(child(c, 'm:sub') ?? {children: []}).trim();
				const high = !yes(properties, 'm:supHide') && textIn(child(c, 'm:sup') ?? {children: []}).trim();
				const side = SIDE.test(sign.s);
				let base = sign;
				if (low && high) base = {t: side ? 'msubsup' : 'munderover', c: [sign, part(c, 'm:sub'), part(c, 'm:sup')]};
				else if (low) base = {t: side ? 'msub' : 'munder', c: [sign, part(c, 'm:sub')]};
				else if (high) base = {t: side ? 'msup' : 'mover', c: [sign, part(c, 'm:sup')]};
				return [{t: 'mrow', c: [base, part(c, 'm:e')]}];
			}
			case 'm:func': return [{t: 'mrow', c: [part(c, 'm:fName'), part(c, 'm:e')]}];
			case 'm:acc': return [{t: 'mover', c: [part(c, 'm:e'), leaf('mo', val(child(c, 'm:accPr'), 'm:chr', '̂'))]}];
			case 'm:bar': {
				const top = val(child(c, 'm:barPr'), 'm:pos', 'top') !== 'bot';
				return [{t: top ? 'mover' : 'munder', c: [part(c, 'm:e'), leaf('mo', '¯')]}];
			}
			case 'm:limLow': return [{t: 'munder', c: [part(c, 'm:e'), part(c, 'm:lim')]}];
			case 'm:limUpp': return [{t: 'mover', c: [part(c, 'm:e'), part(c, 'm:lim')]}];
			case 'm:groupChr': {
				const top = val(child(c, 'm:groupChrPr'), 'm:pos', 'bot') === 'top';
				return [{t: top ? 'mover' : 'munder', c: [part(c, 'm:e'),
					leaf('mo', val(child(c, 'm:groupChrPr'), 'm:chr', top ? '⏞' : '⏟'))]}];
			}
			// Properties say how, not what
			case 'm:rPr': case 'm:ctrlPr': case 'w:rPr': case 'm:fPr': case 'm:sSupPr': case 'm:sSubPr': case 'm:sSubSupPr':
			case 'm:radPr': case 'm:dPr': case 'm:naryPr': case 'm:accPr': case 'm:barPr': case 'm:limLowPr':
			case 'm:limUppPr': case 'm:funcPr': case 'm:groupChrPr': case 'm:boxPr': case 'm:phantPr': case 'm:borderBoxPr':
			case 'm:sPrePr': case 'm:mPr': case 'm:eqArrPr': case 'm:oMathParaPr': case 'm:argPr':
				return [];
			// Words and parts held within another part, read in order
			case 'm:e': case 'm:box': case 'm:borderBox': case 'm:phant': case 'm:oMath': case 'm:num': case 'm:den':
			case 'm:sub': case 'm:sup': case 'm:deg': case 'm:fName': case 'm:lim':
				return parts(c);
			// Matrices and the like: their words, in order, with a note to the author
			default:
				simplified = true;
				return parts(c);
		}
	}

	const tree = row(parts(node));
	if (mathProblems(tree).length || !textIn(node).trim()) return {node: null, simplified};
	return {node: tree, simplified};
}
