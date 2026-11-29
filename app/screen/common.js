// The words every screening check answers in. They follow the Synthesis
// checklist (github.com/mahmood726-cyber/e156-ecosystem-starter, docs/
// SYNTHESIS-HUMAN-CHECKLIST.md): "Pass" covers the stated check and the material
// read, nothing more; a mismatch is not a confirmed error; missing material is
// never a pass.

export const RESULTS = Object.freeze({pass: 'Pass', review: 'Review needed',
	insufficient: 'Insufficient evidence', na: 'N/A'});

/**
 * @param {object} check
 * @param {string} check.id
 * @param {'technical'|'reporting'|'numbers'|'references'|'integrity'|'ai'} check.group
 * @param {keyof RESULTS} check.result
 * @param {{where: string, quote: string}[]} [check.evidence]
 * @param {'return'|'hold'|null} [check.action]  "return": the authors can put it right.
 *   "hold": an editor must look before anything else happens.
 */
export const finding = ({id, group, title, result, detail, evidence = [], action = null}) => ({
	id, group, title, result, detail, evidence: evidence.slice(0, 12),
	action: result === 'review' ? action : null,
});

export const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** The words around a match, so that an editor can find the place */
export function around(text, at, length, side = 40) {
	const from = Math.max(0, at - side);
	const to = Math.min(text.length, at + length + side);
	return `${from ? '…' : ''}${squash(text.slice(from, to))}${to < text.length ? '…' : ''}`;
}

/** Every place a pattern (with the g flag) is found, with where it is */
export function search(parts, pattern, limit = 12) {
	const found = [];
	for (const part of parts) {
		for (const match of part.text.matchAll(pattern)) {
			found.push({where: part.label, quote: around(part.text, match.index, match[0].length), match});
			if (found.length >= limit) return found;
		}
	}
	return found;
}
