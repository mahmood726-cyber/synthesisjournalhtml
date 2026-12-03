// When an article's files are due at PubMed Central: within four weeks of the article
// being published online (the delivery deadline of its participation rules). Dates are
// whole days in UTC, as the XML dates are, so the page and the files never disagree.
const DAY = 24 * 60 * 60 * 1000;
export const DEADLINE_DAYS = 28;

const dayOf = (value) => {
	const time = new Date(value).getTime();
	return Number.isNaN(time) ? null : Math.floor(time / DAY);
};

/**
 * @param {Date|string} published when the article was published
 * @param {string} sent the day the files were delivered (YYYY-MM-DD), if recorded
 * @param {Date} now
 * @returns {{due: string, state: 'sent-late'|'sent'|'overdue'|'due-soon'|'open', days: number}|null}
 *   days: days left (negative once overdue), or days late for a late delivery
 */
export function delivery(published, sent, now = new Date()) {
	const start = dayOf(published);
	if (start === null) return null;
	const due = start + DEADLINE_DAYS;
	const dueText = new Date(due * DAY).toISOString().slice(0, 10);
	if (sent) {
		const done = /^\d{4}-\d\d-\d\d$/.test(sent) ? dayOf(`${sent}T00:00:00Z`) : null;
		if (done !== null) return {due: dueText, state: done > due ? 'sent-late' : 'sent', days: done - due};
	}
	const left = due - dayOf(now);
	return {due: dueText, state: left < 0 ? 'overdue' : left <= 7 ? 'due-soon' : 'open', days: left};
}

/** One line for the page */
export function deliveryText(result) {
	if (!result) return 'No publication date.';
	const {due, state, days} = result;
	const n = (k) => `${Math.abs(k)} day${Math.abs(k) === 1 ? '' : 's'}`;
	return {
		sent: `Delivered in time (due ${due}).`,
		'sent-late': `Delivered ${n(days)} after the deadline (${due}).`,
		overdue: `Overdue by ${n(days)}; was due ${due}.`,
		'due-soon': days === 0 ? `Due today (${due}).` : `Due in ${n(days)} (${due}).`,
		open: `Due ${due} (${n(days)} left).`,
	}[state];
}
