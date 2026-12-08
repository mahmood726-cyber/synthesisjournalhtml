// The boxes for the statements an article needs, shared by a new submission, a
// draft and a revision.
import {h, field, confirmAll, fold} from '../ui.js';
import {CREDIT, CHOICES, REGISTRIES, CHECKLIST, ROLE_SETS, PLEDGE, checklistFor, rolesOf, roleSetOf,
	statementsSummary, KEY_POINTS, keyPointsFrom, keyPointsProblem, SUMMARY, summaryProblem} from '../statements.js';

const check = (control, words) => h('label', {class: 'check'}, control, words);

let roleLists = 0;

/**
 * What one author did: a starting set to pick, the roles it comes to in words,
 * and every role in a closed list to adjust. Nothing is chosen for anybody. The
 * select has no name, so that a draft keeps only the roles themselves; send
 * "roles-restored" after putting a draft back.
 * @param {string} whose  names the person in the labels
 * @param {string[]} roles  as saved
 * @param {boolean} first  whether no author comes before this one
 */
function contributionFields(whose, roles, first) {
	const id = `role-words-${++roleLists}`;
	const boxes = CREDIT.map(([key]) => h('input', {type: 'checkbox', name: 'role', value: key,
		checked: roles.includes(key)}));
	const select = h('select', {class: 'role-set', 'aria-describedby': id},
		h('option', {value: ''}, 'Choose a starting set'),
		ROLE_SETS.map(([key, words]) => h('option', {value: key}, words)),
		!first && h('option', {value: 'same'}, 'Same as the author above'),
		h('option', {value: 'each'}, 'Choose each role'));
	const said = h('p', {class: 'role-words', id, 'aria-live': 'polite'});
	const list = h('details', {class: 'role-list'}, h('summary', {}, whose === 'you' ? 'Adjust your roles' : `Adjust the roles of ${whose}`),
		h('div', {class: 'role-boxes'}, CREDIT.map(([, term], i) => check(boxes[i], term))));
	const view = h('fieldset', {class: 'roles contribution'},
		h('legend', {dir: 'auto'}, `What ${whose} did`),
		field(`Starting set for ${whose}`, select), said, list);

	// What the person ticked by hand, kept while they look through the sets
	let own = [];
	const chosen = () => boxes.filter((box) => box.checked).map((box) => box.value);
	const fill = (keys) => boxes.forEach((box) => (box.checked = keys.includes(box.value)));
	const say = () => {
		const terms = rolesOf(chosen()).map(([, term]) => term);
		said.textContent = terms.length ? `Will be published: ${terms.join(', ')}.` : 'No role chosen yet.';
	};
	/** Shows the boxes as they stand: a set they match exactly, or each role */
	const show = () => {
		select.value = roleSetOf(chosen());
		say();
	};
	const restored = () => {
		own = chosen();
		show();
	};
	select.addEventListener('change', () => {
		const set = ROLE_SETS.find(([key]) => key === select.value);
		if (set) fill(set[2]);
		else if (select.value === 'same') {
			const all = [...view.closest('form').querySelectorAll('fieldset.contribution')];
			fill([...all[all.indexOf(view) - 1].querySelectorAll('input[name="role"]:checked')].map((box) => box.value));
		} else {
			// Passing through the sets with the arrow keys loses nothing ticked by hand
			fill(own);
			if (select.value === 'each') list.open = true;
		}
		say();
	});
	// "Same as above" is something done once, not a link between two authors
	select.addEventListener('blur', () => select.value === 'same' && show());
	list.addEventListener('change', restored);
	view.addEventListener('roles-restored', restored);
	restored();
	return view;
}

/** After text kept in this browser is put back */
export const refreshRoles = (form) => form.querySelectorAll('fieldset.contribution')
	.forEach((fields) => fields.dispatchEvent(new Event('roles-restored')));

/**
 * What belongs in one author's own box: what they did, and whether readers
 * write to them. `box` is any element holding these; readAuthor() reads it.
 * @param {string} whose  names the person in the labels
 */
export function authorStatementFields(whose, {roles = [], corresponding = false, first = false} = {}) {
	return [
		check(h('input', {type: 'radio', name: 'corresponding', value: whose, checked: corresponding}),
			`Corresponding author: ${whose}`),
		contributionFields(whose, roles ?? [], first),
	];
}

export const readAuthor = (box) => ({
	roles: [...box.querySelectorAll('input[name="role"]:checked')].map((c) => c.value),
	corresponding: box.querySelector('input[name="corresponding"]').checked,
});

/** The parts of the statements that come from the authors' boxes */
export function authorsPart(people) {
	return {
		corresponding: people.find((p) => p.corresponding)?.email,
		contributions: Object.fromEntries(people.map((p) => [p.email.trim().toLowerCase(), p.roles])),
	};
}

const choose = (name, kind, value) => {
	const select = h('select', {name, required: true}, h('option', {value: ''}, 'Choose one'),
		CHOICES[kind].map(([key, words]) => h('option', {value: key}, words)));
	select.value = value ?? '';
	return select;
};
const words = (name, value, more = {}) => h('textarea', {name, rows: 2, maxlength: 5000, dir: 'auto',
	value: value ?? '', ...more});
const line = (name, value, more = {}) => h('input', {name, maxlength: 200, dir: 'auto', value: value ?? '', ...more});

let lists = 0;

/**
 * @param {object} [current]  statements saved before, to start from
 * @param {object} places
 * @param {Node[]} places.interests  the competing interests and funding boxes
 * @param {number} [places.funders]  funder rows to make for text kept in this browser
 */
export function statementFields(current, {interests = [], funders: kept = 0} = {}) {
	const now = current ?? {};
	const ethics = choose('ethics', 'ethics', now.ethics?.choice);
	const ethicsText = words('ethicsText', now.ethics?.text, {required: true});
	const data = choose('data', 'data', now.data?.choice);
	const dataText = words('dataText', now.data?.text);
	const ai = choose('ai', 'ai', now.ai?.choice);
	const aiText = words('aiText', now.ai?.text);
	const trial = choose('trial', 'trial', now.trial?.choice);
	const registries = h('datalist', {id: `registries-${++lists}`}, REGISTRIES.map((r) => h('option', {value: r})));
	const registry = line('trialRegistry', now.trial?.registry, {list: registries.id});
	const number = line('trialNumber', now.trial?.number, {maxlength: 100});
	const trialText = words('trialText', now.trial?.text);
	const funding = choose('fundingChoice', 'funding', now.funding?.choice);
	// Off unless the authors say so. (Named anew, so that a draft kept while it
	// started ticked does not tick it again.)
	const printed = h('input', {type: 'checkbox', name: 'printAddress', checked: now.publish_email === true});

	// One point to a line; the limits are the database's, and say what is wrong where the text is
	const keyPoints = h('textarea', {name: 'keyPoints', rows: 5, dir: 'auto',
		maxlength: KEY_POINTS.most * (KEY_POINTS.length + 2), value: (now.key_points ?? []).join('\n')});
	const checkKeyPoints = () => keyPoints.setCustomValidity(keyPointsProblem(keyPointsFrom(keyPoints.value)) ?? '');
	keyPoints.addEventListener('input', checkKeyPoints);
	checkKeyPoints();

	// Paragraphs separated by blank lines; the limits are the database's
	const summary = h('textarea', {name: 'plainLanguageSummary', rows: 8, dir: 'auto',
		maxlength: SUMMARY.length + 200, value: now.plain_language_summary ?? ''});
	const checkSummary = () => summary.setCustomValidity(summaryProblem(summary.value) ?? '');
	summary.addEventListener('input', checkSummary);
	checkSummary();

	const rows = h('div', {class: 'coauthors'});
	const renumber = () => rows.querySelectorAll('legend').forEach((l, i) => { l.textContent = `Funder ${i + 1}`; });
	const addFunder = (funder = {}) => {
		const row = h('fieldset', {class: 'pair'}, h('legend', {}),
			field('Funder name', line('funderName', funder.name, {maxlength: 300})),
			field('Grant numbers (optional)', line('funderGrants', funder.grants?.join(', '), {maxlength: 2000}),
				'Separate several with commas.'),
			h('button', {type: 'button', class: 'quiet', onclick: () => {
				row.remove();
				renumber();
				rows.dispatchEvent(new Event('change', {bubbles: true}));
				update();
			}}, 'Remove funder'));
		rows.append(row);
		renumber();
	};
	const add = h('button', {type: 'button', class: 'quiet', onclick: () => {
		addFunder();
		update();
		rows.lastChild.querySelector('input').focus();
	}}, 'Add a funder');
	for (const funder of now.funding?.funders ?? []) addFunder(funder);
	while (rows.children.length < kept) addFunder();

	const aiField = field('AI use: which tool, for what, and how you checked it', aiText);
	const registered = h('div', {class: 'pair'}, field('Trial registry', registry), field('Registration number', number),
		registries);
	const unregistered = field('Why the trial was not registered', trialText);
	const funded = h('div', {class: 'funders'}, rows, add);

	/** Shows the boxes that go with each choice, and asks for those that are needed */
	function update() {
		const show = (node, shown, ...needed) => {
			node.hidden = !shown;
			for (const control of needed) control.required = shown;
		};
		dataText.required = ['repository', 'on_request', 'not_shared'].includes(data.value);
		show(aiField, ai.value === 'used', aiText);
		show(registered, trial.value === 'registered', registry, number);
		show(unregistered, trial.value === 'not_registered', trialText);
		if (funding.value === 'funded' && !rows.children.length) addFunder();
		show(funded, funding.value === 'funded', ...rows.querySelectorAll('input[name="funderName"]'));
	}
	for (const control of [data, ai, trial, funding]) control.addEventListener('change', update);
	update();

	// The long optional boxes stay closed until wanted, or hold something
	const thanks = words('acknowledgements', now.acknowledgements);
	const extras = fold('Acknowledgements, key points and plain-language summary (optional)', {},
		field('Acknowledgements (optional)', thanks, 'People or groups to thank who are not authors, with their permission.'),
		field('Key points (optional)', keyPoints,
			`Up to ${KEY_POINTS.most} short points in your own words saying what the article found, one to a line, each at most ${
				KEY_POINTS.length} characters, as plain text. They are published beside the abstract and are not shown to reviewers.`),
		field('Plain-language summary (optional)', summary,
			`For a reader with no training in the field: what is this about? What did the authors find? What does it mean? Use short sentences and explain any abbreviation. Plain text, at most ${SUMMARY.length} characters, paragraphs separated by a blank line. It is published beside the abstract and is not shown to reviewers.`));
	const showFilled = () => {
		if ([thanks, keyPoints, summary].some((box) => box.value.trim())) extras.open = true;
	};
	showFilled();

	const view = [
		field('Ethics approval and consent', ethics),
		field('Ethics approval and consent: details', ethicsText,
			'The committee, its reference number and how consent was obtained; or why approval was not needed.'),
		field('Data availability', data),
		field('Data availability: details', dataText,
			'Where the data are (with a link or DOI), how to ask for them, or why they cannot be shared.'),
		field('Funding', funding), funded,
		interests,
		field('Use of AI tools', ai, 'Tools used in writing, analysis or images. Spelling checkers need not be listed.'),
		aiField,
		field('Trial registration', trial), registered, unregistered,
		extras,
		check(printed, 'Print the corresponding author’s e-mail address with the article, so that readers can write'),
	];

	return {view,
		/** Called after text kept in this browser is put back */
		refresh: () => {
			update();
			checkKeyPoints();
			checkSummary();
			showFilled();
		},
		read(form) {
			const get = (name) => form.elements[name]?.value.trim() ?? '';
			const funders = funding.value !== 'funded' ? [] : [...rows.children].map((row) => ({
				name: row.querySelector('input[name="funderName"]').value.trim(),
				grants: row.querySelector('input[name="funderGrants"]').value.split(/[,;،]/).map((g) => g.trim())
					.filter(Boolean),
			})).filter((f) => f.name || f.grants.length);
			return {
				ethics: {choice: ethics.value, text: get('ethicsText')},
				data: {choice: data.value, text: get('dataText')},
				ai: {choice: ai.value, text: ai.value === 'used' ? get('aiText') : ''},
				trial: {choice: trial.value,
					...(trial.value === 'registered' ? {registry: get('trialRegistry'), number: get('trialNumber')} : {}),
					...(trial.value === 'not_registered' ? {text: get('trialText')} : {})},
				funding: {choice: funding.value, funders},
				acknowledgements: get('acknowledgements'),
				key_points: keyPointsFrom(keyPoints.value),
				plain_language_summary: summary.value.trim(),
				publish_email: printed.checked,
			};
		}};
}

/**
 * The short checklist before a first submission: listed, and confirmed by one box
 * @param {object} [promise]  where reviewers are invited automatically
 * @param {boolean} [promise.pledge]  adds the promise to review as one more line of
 *   the same list; the journal records it apart
 * @param {boolean} [promise.promised]  it was already given for this draft
 * @param {Node} [promise.subjects]  the box for subjects that goes with it
 */
export function checklistFields(model, ticked = [], {pledge = false, promised = false, subjects = null} = {}) {
	const keys = checklistFor(model);
	// The box has a name of its own: a draft of the separate boxes must not tick it,
	// nor a draft ticked before the promise was part of the list
	const name = pledge ? 'checkAllPledge' : 'checkAll';
	const words = [...keys.map((key) => CHECKLIST[key]), ...(pledge ? [PLEDGE] : [])];
	const all = confirmAll(words, 'I confirm all of these',
		{name, required: true, checked: keys.every((key) => ticked.includes(key)) && (!pledge || promised)});
	return {
		view: h('fieldset', {class: 'checklist'}, h('legend', {}, 'Please confirm'), all.view, subjects),
		read: (form) => (form.querySelector(`input[name="${name}"]`).checked ? keys : []),
		ticked: (form) => form.querySelector(`input[name="${name}"]`).checked,
	};
}

/** What was stated, for the authors and editors to read */
export const statementList = (body, authors) => (body
	? h('dl', {class: 'answers'}, statementsSummary(body, authors).map(({title, text}) => [
		h('dt', {}, title), h('dd', {class: 'prose', dir: 'auto'}, text)]))
	: h('p', {class: 'muted'}, 'No statements were recorded for this version.'));

/** The newest saved set, or the one for a version */
export const statementsFor = (rows, round) => rows
	.filter((r) => round === undefined || r.round === round)
	.sort((a, b) => b.round - a.round)[0]?.body;
