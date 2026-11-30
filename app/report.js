// Figures about the journal's work, computed from the records. No browser needed.

export const median = (values) => {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const days = (from, to) => Math.round((to - from) / 86400000);

/**
 * @param {object} data submissions (not drafts), decisions, assignments, articles
 * @param {Date} [since]  counts only manuscripts submitted from this day
 */
export function figures({submissions, decisions, assignments, articles}, since, now = new Date()) {
	const published = new Map(articles.filter((a) => !a.imported).map((a) => [a.submission_id, a]));
	const chosen = submissions.filter((s) => s.status !== 'draft' && s.submitted_at
		&& (!since || s.submitted_at >= since));
	const ids = new Set(chosen.map((s) => s.id));
	const rows = chosen.map((s) => {
		// A return by the automated checks is not a decision on the work
		const first = decisions.filter((d) => d.submission_id === s.id && !d.withdrawn_at && !d.automatic)
			.sort((a, b) => a.decided_at - b.decided_at)[0];
		const article = published.get(s.id);
		return {
			id: s.id, title: s.title, submitted: s.submitted_at,
			status: article ? 'published' : s.status,
			toDecision: first ? days(s.submitted_at, first.decided_at) : null,
			toPublication: article ? days(s.submitted_at, article.published_at) : null,
		};
	});
	const count = (...statuses) => rows.filter((r) => statuses.includes(r.status)).length;
	const accepted = count('accepted', 'published');
	const rejected = count('rejected');
	const asked = assignments.filter((a) => ids.has(a.submission_id));
	return {
		rows,
		received: rows.length,
		accepted,
		rejected,
		withdrawn: count('withdrawn'),
		open: count('submitted', 'under_review', 'revisions_requested'),
		// Of those with a final answer
		acceptance: accepted + rejected ? accepted / (accepted + rejected) : null,
		toDecision: median(rows.map((r) => r.toDecision).filter((d) => d !== null)),
		toPublication: median(rows.map((r) => r.toPublication).filter((d) => d !== null)),
		reviewsAsked: asked.length,
		reviewsSent: asked.filter((a) => a.status === 'submitted').length,
		reviewsDeclined: asked.filter((a) => a.status === 'declined').length,
		late: asked.filter((a) => ['invited', 'accepted'].includes(a.status)
			&& days(a.due_date, now) >= 1).length,
	};
}

/** One line per reviewer: asked, sent, declined, and late now */
export function reviewerFigures({assignments, reviews}, now = new Date()) {
	const sentOn = new Map(reviews.map((r) => [r.assignment_id, r.submitted_at]));
	const people = new Map();
	for (const a of assignments) {
		const p = people.get(a.reviewer_id)
			?? {id: a.reviewer_id, asked: 0, sent: 0, declined: 0, late: 0, times: []};
		p.asked += 1;
		if (a.status === 'submitted') p.sent += 1;
		if (a.status === 'declined') p.declined += 1;
		if (['invited', 'accepted'].includes(a.status) && days(a.due_date, now) >= 1) p.late += 1;
		if (sentOn.has(a.id)) p.times.push(days(a.invited_at, sentOn.get(a.id)));
		people.set(a.reviewer_id, p);
	}
	return [...people.values()].map(({times, ...p}) => ({...p, usually: median(times)}))
		.sort((a, b) => b.asked - a.asked);
}

/** A spreadsheet file. A cell that could be read as a formula is made plain text. */
export function csv(rows) {
	const cell = (value) => {
		let text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '');
		if (/^[\t\r\n]/.test(text)) text = `'${text}`;
		// Where the spreadsheet splits on ";" or tabs, a formula can also start
		// after one of those, or on a new line
		text = text.replace(/(^|[;\t\r\n])( *)(?=[=+\-@＝＋－＠])/g, "$1$2'");
		return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
	};
	return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
