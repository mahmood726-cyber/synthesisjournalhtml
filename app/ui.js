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

export const STATUS = {
	draft: 'Draft',
	submitted: 'Waiting for reviewers',
	under_review: 'In review',
	revisions_requested: 'Revisions requested',
	accepted: 'Accepted',
	published: 'Published',
	rejected: 'Not accepted',
};
export const RECOMMENDATION = {
	accept: 'Accept',
	minor_revisions: 'Minor revisions',
	major_revisions: 'Major revisions',
	reject: 'Reject',
};

export const day = (value) =>
	new Date(value).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

/** Whole days from today to a due date; negative means late */
export const daysLeft = (value) => {
	const today = new Date().toISOString().slice(0, 10);
	return Math.round((new Date(new Date(value).toISOString().slice(0, 10)) - new Date(today)) / 86400000);
};

export function due(value) {
	const left = daysLeft(value);
	if (left < 0) {
		return h('span', {class: 'late'}, h('span', {'aria-hidden': 'true'}, '⚠ '),
			`${-left} ${left === -1 ? 'day' : 'days'} late`);
	}
	return h('span', {}, left === 0 ? 'Due today' : `Due in ${left} ${left === 1 ? 'day' : 'days'}`);
}

export const statusMark = (status) => h('span', {class: `status status-${status}`}, STATUS[status]);

const STAGES = ['Submitted', 'In review', 'Decision', 'Published'];
const STAGE_OF = {
	draft: -1, submitted: 0, under_review: 1, revisions_requested: 2, rejected: 2, accepted: 2, published: 3,
};

/** Where one manuscript is, as a line of four stops */
export function track(status) {
	const at = STAGE_OF[status];
	return h('ol', {class: 'track', 'aria-label': `Progress: ${STATUS[status]}`},
		STAGES.map((stage, i) =>
			h('li', {class: i < at ? 'done' : i === at ? 'here' : '', 'aria-current': i === at ? 'step' : null}, stage)));
}

export const empty = (message) => h('p', {class: 'empty'}, message);

let fields = 0;
// The label points at the control, so a list's choices do not become part of its name
export function field(label, control, hint) {
	const id = control.id || `field-${++fields}`;
	control.id = id;
	if (hint) control.setAttribute('aria-describedby', `${id}-hint`);
	return h('div', {class: 'field'}, h('label', {for: id}, label),
		hint && h('small', {id: `${id}-hint`}, hint), control);
}

const MESSAGES = [
	[/not allowed|permission denied/, 'You do not have permission to do that.'],
	[/check constraint "submission_authors_email_check"/, 'Check the e-mail address: plain letters, no spaces.'],
	[/submission_authors_submission_id_email_key/, 'That e-mail address is already listed.'],
	[/violates check constraint/, 'A required box is empty or too long.'],
];
export const friendly = (error) => {
	const raw = String(error?.message ?? error);
	const known = MESSAGES.find(([pattern]) => pattern.test(raw));
	return known ? known[1] : raw.charAt(0).toUpperCase() + raw.slice(1);
};
