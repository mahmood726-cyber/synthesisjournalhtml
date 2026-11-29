// The journal's policies: read them, put any in your own words, and adopt them.
import {h, field, day, empty} from '../ui.js';
import {policiesOf, adoptedOn, preprintPolicyAdoptedOn, ownKey, NEEDED} from '../policies.js';
import {tabs} from './manage.js';

export async function policiesPage(ctx) {
	const {journal} = ctx;
	const manager = ctx.roles.includes('manager');
	const policies = policiesOf(journal);
	const adopted = adoptedOn(journal);
	/** Saves the journal's record with these statements changed */
	const keep = (changes, done) => ctx.attempt(() => ctx.store.rpc('update_journal', {
		p_journal: journal.id, p_name: journal.name, p_issn: journal.issn ?? '',
		p_contact: journal.contact_email ?? '',
		p_about: JSON.stringify(Object.fromEntries(Object.entries({...journal.about, ...changes})
			.filter(([, value]) => value)))}), {done});
	const missing = [...new Set(policies.flatMap((p) => p.missing))];

	const adopt = () => ctx.confirm(
		'Adopt these policies for the journal? Adopting says the publisher has read them and will follow them. They stop being marked as drafts on the public website.',
		'Adopt the policies',
		() => keep({policies_adopted: new Date().toISOString().slice(0, 10)}, 'Policies adopted.'));

	const one = (policy) => {
		const box = h('textarea', {rows: 10, maxlength: 5000, dir: 'auto', value: policy.text});
		return h('details', {class: 'policy-entry'},
			h('summary', {}, policy.title,
				policy.own && h('span', {class: 'status'}, 'Your wording'),
				policy.draft && h('span', {class: 'status status-revisions_requested'}, 'Draft until adopted by itself'),
				policy.missing.length > 0 && h('span', {class: 'status status-revisions_requested'}, 'Needs details')),
			policy.missing.length > 0 && h('p', {class: 'late'},
				`Fill in ${policy.missing.map((key) => NEEDED[key]).join(', ')} under “Journal and website”.`),
			manager ? [field(`Wording: ${policy.title}`, box),
				h('div', {class: 'actions'},
					h('button', {type: 'button', class: 'quiet', 'aria-label': `Save ${policy.title}`,
						onclick: () => {
							if (!box.value.trim()) return;
							keep({[ownKey(policy.id)]: box.value.trim()}, 'Policy saved.');
						}}, 'Save this wording'),
					policy.own && h('button', {type: 'button', class: 'quiet', 'aria-label': `Restore the standard ${policy.title}`,
						onclick: () => ctx.confirm(`Replace your wording of “${policy.title}” with the standard one?`,
							'Restore', () => keep({[ownKey(policy.id)]: ''}, 'Standard wording restored.'))}, 'Use the standard wording'))]
				: h('p', {class: 'prose', dir: 'auto'}, policy.text || 'Not written yet.'));
	};
	const groups = [...new Set(policies.map((p) => p.group))];

	return [
		h('h1', {}, 'Policies'),
		tabs('#/editor/policies'),
		h('p', {class: 'prose'}, 'The journal has these from the first day, written to cover what COPE, DOAJ and PubMed Central ask a journal to state. Read each one: it is a promise your journal makes. Following COPE guidance is not the same as being a COPE member, which you apply for separately.'),
		adopted ? h('p', {class: 'note'}, `Adopted on ${day(adopted)}. A change you make is public at once.`)
			: h('div', {class: 'step urgent'}, h('p', {}, 'These policies are public but marked as drafts until the publisher adopts them.'),
				manager && h('button', {type: 'button', onclick: adopt}, 'Adopt the policies')),
		!preprintPolicyAdoptedOn(journal) ? h('div', {class: 'step'},
			h('p', {}, 'The policy on preprints is adopted by itself, and is shown on the website only while the journal has a preprint stream. It is a draft until then.'),
			manager && h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
				'Adopt the policy on preprints? Adopting says the publisher has read it and will follow it.',
				'Adopt it', () => keep({preprint_policy_adopted: new Date().toISOString().slice(0, 10)},
					'Policy on preprints adopted.'))}, 'Adopt the preprint policy'))
			: h('p', {class: 'note'}, `Policy on preprints adopted on ${day(preprintPolicyAdoptedOn(journal))}.`),
		missing.length > 0 && h('p', {class: 'alert'}, `Still to be filled in: ${missing.map((key) => NEEDED[key]).join(', ')}.`),
		policies.length === 0 ? empty('No policies.') : groups.map((group) => [h('h2', {}, group),
			policies.filter((p) => p.group === group).map(one)]),
	];
}
