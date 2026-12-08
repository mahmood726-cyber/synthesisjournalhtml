// Small helpers. Everything people type reaches the page as text, never as HTML.

/** h('a', {href: '#/x', class: 'y'}, 'text', child) */
export function h(tag, props = {}, ...children) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props ?? {})) {
		if (value === undefined || value === null || value === false) continue;
		if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
		else if (key === 'value') node.value = value;
		else node.setAttribute(key, value === true ? '' : value);
	}
	node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
	return node;
}

let lists = 0;

/**
 * Statements to be read, and the one box that confirms all of them. The box is
 * described by the list, so that a screen reader reads it with the box.
 * @param {string[]} words
 * @param {string} label  what ticking the box says
 * @param {object} [props]  of the box
 * @returns {{input: HTMLInputElement, view: Node[]}}
 */
export function confirmAll(words, label, props = {}) {
	const id = `confirmed-${++lists}`;
	const input = h('input', {type: 'checkbox', 'aria-describedby': id, ...props});
	return {input, view: [h('ul', {class: 'confirmed', id}, words.map((text) => h('li', {}, text))),
		h('label', {class: 'check consent'}, input, label)]};
}

export const STATUS = {
	draft: 'Draft',
	submitted: 'Looking for reviewers',
	under_review: 'In review',
	revisions_requested: 'Revisions requested',
	accepted: 'Accepted',
	published: 'Published',
	rejected: 'Not accepted',
	withdrawn: 'Withdrawn',
};
/** What an author is told happens next */
export const NEXT = {
	draft: 'Not sent yet. Open it to finish and submit.',
	submitted: 'Next: an editor chooses reviewers.',
	under_review: 'Next: reviewers send comments, then the editor decides.',
	revisions_requested: 'The editor asked for changes. Open it to send your revised version.',
	accepted: 'Next: the editor publishes it.',
	published: 'It is on the public journal page.',
	rejected: 'The journal will not publish this version.',
	withdrawn: 'You withdrew it. The journal will not take it further.',
};
export const RECOMMENDATION = {
	accept: 'Accept',
	minor_revisions: 'Minor revisions',
	major_revisions: 'Major revisions',
	reject: 'Reject',
};

export const day = (value) =>
	new Date(value).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

export const isoDay = (value) => new Date(value).toISOString().slice(0, 10);

export const dayFromNow = (days) => isoDay(Date.now() + days * 86400000);

/** Whole days from today to a date; negative means past */
export const daysLeft = (value) =>
	Math.round((new Date(isoDay(value)) - new Date(isoDay(Date.now()))) / 86400000);

export function due(value) {
	const left = daysLeft(value);
	const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
	if (left < 0) {
		return h('span', {class: 'late'}, h('span', {'aria-hidden': 'true'}, '⚠ '),
			`Due ${day(value)}, ${days(-left)} late`);
	}
	return h('span', {}, `Due ${day(value)}, ${left === 0 ? 'today' : `in ${days(left)}`}`);
}

export const statusMark = (status) => h('span', {class: `status status-${status}`}, STATUS[status]);

const STAGES = ['Submitted', 'In review', 'Decision', 'Published'];
const STAGE_OF = {
	draft: -1, submitted: 0, under_review: 1, revisions_requested: 2, rejected: 2, accepted: 2, published: 3,
};

/** Where one manuscript is, as a line of four stops */
export function track(status) {
	if (status === 'withdrawn') return null;
	const at = STAGE_OF[status];
	return h('ol', {class: 'track', 'aria-label': `Progress: ${STATUS[status]}`},
		STAGES.map((stage, i) =>
			h('li', {class: i < at ? 'done' : i === at ? 'here' : '', 'aria-current': i === at ? 'step' : null}, stage)));
}

export const empty = (message) => h('p', {class: 'empty'}, message);

/** Whose move it is on a manuscript; "you" stands out */
export const turn = (text) => text && h('span', {class: text === 'Your move' ? 'turn turn-you' : 'turn'}, text);

/** Goes to a part of this page without changing the address */
export function goTo(id) {
	const target = document.getElementById(id);
	target?.scrollIntoView({block: 'center'});
	(target?.matches('input, select, textarea, button') ? target
		: target?.querySelector('input:not([type="hidden"]), select, textarea, button'))?.focus({preventScroll: true});
}

/** The one thing to do next, or what is being waited for */
export function step(text, {waiting = false, urgent = false, action} = {}) {
	return h('div', {class: `step${waiting ? ' waiting' : ''}${urgent ? ' urgent' : ''}`},
		h('p', {}, text), action);
}

let fields = 0;
/**
 * A part that stays closed until it is wanted. It opens itself where a box in it
 * is at fault, which could not otherwise be pointed at.
 */
export function fold(summary, props, ...children) {
	const view = h('details', props, h('summary', {}, summary), ...children);
	view.addEventListener('invalid', () => { view.open = true; }, true);
	return view;
}

// The label points at the control, so a list's choices do not become part of its name
export function field(label, control, hint) {
	const id = control.id || `field-${++fields}`;
	control.id = id;
	if (hint) control.setAttribute('aria-describedby', `${id}-hint`);
	return h('div', {class: 'field'}, h('label', {for: id}, label),
		hint && h('small', {id: `${id}-hint`}, hint), control);
}

// Unsent text is kept in this browser so that a reload or a slip does not lose it
const draftKey = (key) => `pj.draft.${key}`;

export function savedDraft(key) {
	try {
		return JSON.parse(localStorage.getItem(draftKey(key))) ?? {};
	} catch {
		return {};
	}
}

/** Restores a form's text and saves it as the person types. Files are not kept. */
export function keepDraft(form, key) {
	const controls = () => [...form.querySelectorAll('input[name], textarea[name], select[name]')]
		.filter((c) => c.type !== 'file');
	const saved = savedDraft(key);
	const seen = {};
	// A box that is ticked or not keeps that, not its value
	const ticks = (control) => control.type === 'checkbox' || control.type === 'radio';
	for (const control of controls()) {
		const i = seen[control.name] ?? 0;
		seen[control.name] = i + 1;
		const value = saved[control.name]?.[i];
		if (ticks(control)) {
			if (value !== undefined) control.checked = value !== '';
		} else if (value) control.value = value;
	}
	const save = () => {
		const values = {};
		for (const control of controls()) {
			(values[control.name] ??= []).push(!ticks(control) ? control.value : control.checked ? 'yes' : '');
		}
		try {
			localStorage.setItem(draftKey(key), JSON.stringify(values));
		} catch { /* the page still works without it */ }
	};
	form.addEventListener('input', save);
	form.addEventListener('change', save);
	const clear = () => {
		try {
			localStorage.removeItem(draftKey(key));
		} catch { /* nothing to remove */ }
	};
	return {save, clear};
}

export function clearAllDrafts() {
	try {
		Object.keys(localStorage).filter((k) => k.startsWith('pj.draft.'))
			.forEach((k) => localStorage.removeItem(k));
	} catch { /* nothing to remove */ }
}

const MESSAGES = [
	[/not allowed|permission denied/, 'That is no longer possible for you. Someone may have changed this since you opened it.'],
	[/submission_authors_email_check/, 'Check each e-mail address: plain letters, no spaces.'],
	[/submission_authors_submission_id_email_key/, 'An e-mail address is listed twice, or a co-author has your own address.'],
	[/full_name_check/, 'Enter each person’s name.'],
	[/(given_names|family_name)_check/, 'A given or family name is too long or holds characters that cannot be used.'],
	[/submissions_title_check/, 'Enter a title of up to 500 characters.'],
	[/submissions_abstract_check/, 'The abstract is longer than 10,000 characters.'],
	[/reviews_comments_to_author_check/, 'Write a comment for the authors.'],
	[/letter_to_author_check/, 'Write a letter to the authors.'],
	[/orcid_check/, 'An ORCID looks like 0000-0002-1825-0097.'],
	[/issn_check/, 'An ISSN looks like 1234-5678.'],
	[/doi_check/, 'A DOI starts with 10. and has no spaces.'],
	[/doi_pattern_check/, 'The DOI pattern needs {id} or {page}, uses only small letters, figures and - . _ ; ( ) /, and does not end in punctuation.'],
	[/doi_prefix_needed/, 'Give the DOI prefix before asking for DOIs at publication.'],
	[/prefix_check/, 'A DOI prefix looks like 10.12345.'],
	[/crossmark_policy_check/, 'The DOI of your update policy starts with 10. and has no spaces.'],
	[/depositor_email_check/, 'Check the depositor’s e-mail address.'],
	[/notice_authors_check/, 'Check each author of the notice: a name, and an ORCID like 0000-0002-1825-0097.'],
	[/notice_place_check/, 'Give either page numbers (a first page before a last one) or an article number.'],
	[/violates check constraint/, 'A box is empty or too long.'],
];
// Which box a refusal is about, by the words of the refusal
const FIELDS = [
	[/added language|language is added/, 'transLanguage'], [/main language/, 'mainLanguage'],
	[/ethics/, 'ethics'], [/where the data/, 'data'], [/AI tool/, 'ai'], [/trial/, 'trial'],
	[/funded the work|funder/, 'fundingChoice'], [/corresponding author/, 'corresponding'],
	[/contribution/, 'role'], [/checklist/, 'checkAll'], [/only one name/, 'authorGiven'],
	[/competing interests/, 'competing'], [/without that approval/, 'proof_reason'],
	[/cover letter/, 'coverLetter'], [/suggested reviewer/, 'suggestedName'], [/opposed reviewer/, 'opposedName'],
	[/desk check/, 'screen-scope'], [/free of names/, 'screen-anonymised'], [/still says/, 'letter'],
	[/title_check/, 'title'], [/abstract_check/, 'abstract'],
	[/listed twice|email_check|email_key/, 'coEmail'], [/address|sign up/, 'email'],
	[/full_name_check/, 'coName'], [/comments_to_author/, 'toAuthor'], [/letter_to_author/, 'letter'],
	[/response/, 'response'], [/orcid/, 'orcid'], [/issn/, 'issn'], [/doi/, 'doi'],
	[/due date/, 'due'], [/the manuscript is the same/, 'manuscript'], [/identical|previous version/, 'anonymised'],
];
export function faultyField(form, error) {
	if (!form?.isConnected) return null;
	const raw = String(error?.message ?? error);
	if (/orcid_check/.test(raw)) {
		const ORCID = /^((https?:\/\/)?(www\.)?orcid\.org\/)?(\d{4}-?){3}\d{3}[\dX]$/i;
		const bad = [...form.querySelectorAll('input[name$="rcid"]')]
			.find((c) => c.value.trim() && !ORCID.test(c.value.trim()));
		if (bad) return bad;
	}
	// The first author with no role chosen
	if (/contribution/.test(raw)) {
		const lacking = [...form.querySelectorAll('fieldset.contribution')]
			.find((f) => !f.querySelector('input[name="role"]:checked'));
		if (lacking) return lacking.querySelector('select');
	}
	const match = FIELDS.find(([pattern, name]) => pattern.test(raw) && form.elements[name]);
	if (!match) return null;
	const found = form.elements[match[1]];
	const control = found.focus ? found : found[0];
	// A box folded away is opened, so that it can be shown
	control.closest?.('details:not([open])')?.setAttribute('open', '');
	return control;
}

export const friendly = (error) => {
	const raw = String(error?.message ?? error);
	const known = MESSAGES.find(([pattern]) => pattern.test(raw));
	const text = known ? known[1] : raw.charAt(0).toUpperCase() + raw.slice(1);
	// Keep any lead-in such as "Saved as a draft but not sent:"
	return error?.lead ? `${error.lead} ${text}` : text;
};
