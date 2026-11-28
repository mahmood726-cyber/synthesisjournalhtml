// Reviewers' areas of expertise, and the suggestions made from them.
import {h, field} from '../ui.js';

const FIRST = 5;

/**
 * Where a reviewer, or the journal's staff, write what the reviewer knows about
 * @param {string} label  names the box
 */
export function expertiseForm(ctx, userId, words, label) {
	const box = h('input', {name: 'expertise', maxlength: 3000, dir: 'auto', value: words.join(', ')});
	return h('form', {class: 'upload', onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(() => ctx.store.rpc('set_expertise', {p_journal: ctx.journal.id, p_user: userId,
			p_keywords: box.value.split(/[,;،]/).map((w) => w.trim()).filter(Boolean)}), {done: 'Expertise saved.'});
	}},
		field(label, box, 'Up to thirty keywords, separated by commas. Editors use them to find reviewers.'),
		h('button', {type: 'submit', class: 'quiet'}, 'Save expertise'));
}

/**
 * The ranked reviewers for one manuscript, each with the reasons in words
 * @param {ReturnType<import('../reviewer-finding.js').suggestReviewers>} found
 * @param {(userId: string) => void} choose  puts a person in the invitation form
 */
export function suggestionList({ranked, flagged, excluded}, choose) {
	if (!ranked.length && !flagged.length && !excluded.length) return null;
	const entry = (p) => h('li', {},
		h('strong', {dir: 'auto'}, p.name),
		p.warnings?.map((w) => h('p', {class: 'late', dir: 'auto'}, w)),
		h('p', {class: 'muted', dir: 'auto'}, p.why),
		h('button', {type: 'button', class: 'quiet', onclick: () => choose(p.user_id)}, `Choose ${p.name}`));
	const list = (people) => h('ol', {class: 'suggestions'}, people.map(entry));
	return h('div', {class: 'finding'},
		h('h3', {}, 'Who might review it'),
		h('p', {class: 'muted'}, 'In order of matching expertise, then fewer reviews in hand, then more earlier reviews sent on time. Only manuscripts you can open are counted. You decide.'),
		ranked.length ? list(ranked.slice(0, FIRST)) : h('p', {class: 'empty'}, 'Nobody on the list can be suggested without a warning.'),
		ranked.length > FIRST && h('details', {}, h('summary', {}, `Show ${ranked.length - FIRST} more`),
			list(ranked.slice(FIRST))),
		flagged.length > 0 && h('details', {}, h('summary', {}, `Look twice before asking: ${flagged.length}`),
			list(flagged)),
		excluded.length > 0 && h('details', {}, h('summary', {}, `Cannot be asked: ${excluded.length}`),
			h('ul', {class: 'people-named'}, excluded.map((p) => h('li', {dir: 'auto'}, `${p.name}: ${p.why}`)))));
}
