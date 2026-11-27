import {h, field, due, day, daysLeft, empty, statusMark, track, STATUS, RECOMMENDATION} from '../ui.js';
import {fileList} from './files.js';
import {dayFromNow} from '../demo-data.js';

const OPEN = ['invited', 'accepted'];

/** The manuscripts this person edits: never their own, never ones they review */
async function desk({store, journal}) {
	const [submissions, authored, assignments, articles] = await Promise.all([
		store.select('submissions', {journal_id: journal.id}),
		store.select('submission_authors', {user_id: store.userId}),
		store.select('review_assignments'),
		store.select('articles'),
	]);
	const own = new Set(authored.map((a) => a.submission_id));
	for (const a of assignments) {
		if (a.reviewer_id === store.userId && !['declined', 'cancelled'].includes(a.status)) own.add(a.submission_id);
	}
	const published = new Set(articles.map((a) => a.submission_id));
	return submissions
		.filter((s) => s.status !== 'draft' && !own.has(s.id))
		.map((s) => {
			const reviews = assignments.filter((a) => a.submission_id === s.id);
			return {...s, reviews,
				shown: published.has(s.id) ? 'published' : s.status,
				late: reviews.filter((a) => OPEN.includes(a.status) && s.status === 'under_review' &&
					daysLeft(a.due_date) < 0).length};
		})
		.sort((a, b) => b.late - a.late || a.created_at - b.created_at);
}

const STOPS = ['submitted', 'under_review', 'revisions_requested', 'accepted', 'published', 'rejected'];

export async function editorHome(ctx, filter) {
	const papers = await desk(ctx);
	const manager = ctx.roles.includes('manager');
	const withheld = manager
		? await ctx.store.rpc('withheld_submissions', {p_journal: ctx.journal.id}) : [];
	const late = papers.reduce((n, p) => n + p.late, 0);
	const shown = papers.filter((p) => !filter || (filter === 'late' ? p.late : p.shown === filter));
	const stop = (key, label, count) => h('li', {},
		h('a', {href: filter === key ? '#/editor' : `#/editor/stage/${key}`,
			'aria-current': filter === key ? 'true' : null, class: count ? '' : 'none'},
			h('strong', {}, String(count)), h('span', {}, label)));

	return [
		h('h1', {}, 'Editorial desk'),
		h('ul', {class: 'stops', 'aria-label': 'Manuscripts by stage. Choose one to filter the list.'},
			STOPS.map((s) => stop(s, STATUS[s], papers.filter((p) => p.shown === s).length))),
		late > 0 && h('p', {class: 'alert'}, h('span', {'aria-hidden': 'true'}, '⚠ '),
			h('a', {href: '#/editor/stage/late'}, `${late} ${late === 1 ? 'review is' : 'reviews are'} late`)),
		withheld.map((w) => h('p', {class: 'alert'},
			`One open manuscript is withheld from ${w.staff_excluded} of ${w.staff_excluded + w.staff_available} staff because of a conflict of interest.`,
			w.staff_available === 0 && ' Nobody can handle it. Add another editor.')),
		filter && h('p', {}, h('a', {href: '#/editor'}, 'Show all manuscripts')),
		shown.length === 0 && empty(filter ? 'No manuscripts match.' : 'No manuscripts need you.'),
		h('ul', {class: 'rows'}, shown.map((p) => {
			const sent = p.reviews.filter((a) => a.status === 'submitted').length;
			const waiting = p.reviews.filter((a) => OPEN.includes(a.status)).length;
			return h('li', {},
				h('a', {class: 'title', href: `#/editor/${p.id}`}, p.title),
				statusMark(p.shown),
				h('p', {class: 'muted'}, `${sent} ${sent === 1 ? 'review' : 'reviews'} in, ${waiting} awaited`,
					p.late > 0 && h('span', {class: 'late'}, `. ${p.late} late`)));
		})),
	];
}

export async function editorPaper(ctx, id) {
	const paper = (await desk(ctx)).find((p) => p.id === id);
	if (!paper) {
		return [h('h1', {}, 'Manuscript not available'),
			h('p', {}, 'It may not exist, or a conflict of interest hides it from you.'),
			h('a', {href: '#/editor'}, 'Back to the editorial desk')];
	}
	const [authors, files, reviews, decisions, choices, log] = await Promise.all([
		ctx.store.select('submission_authors', {submission_id: id}),
		ctx.store.select('files', {submission_id: id}),
		Promise.all(paper.reviews.map((a) => ctx.store.select('reviews', {assignment_id: a.id}))),
		ctx.store.select('decisions', {submission_id: id}),
		ctx.store.rpc('reviewer_choices', {p_submission: id}),
		ctx.roles.includes('manager') ? ctx.store.select('audit_log', {submission_id: id}) : [],
	]);
	const received = reviews.flat();
	const nameOf = (userId) => choices.find((c) => c.user_id === userId)?.full_name ?? 'Someone outside the reviewer list';
	const canInvite = ['submitted', 'under_review'].includes(paper.status);

	const invite = h('form', {class: 'inline', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(invite);
		ctx.attempt(() => ctx.store.rpc('invite_reviewer', {
			p_submission: id, p_reviewer: data.get('reviewer'), p_due: data.get('due')}),
		{done: 'Invitation recorded.'});
	}},
		field('Reviewer', h('select', {name: 'reviewer', required: true},
			h('option', {value: ''}, 'Choose a reviewer'),
			choices.map((c) => h('option', {value: c.user_id, disabled: Boolean(c.problem)},
				c.problem ? `${c.full_name} (${c.problem})` : c.full_name)))),
		field('Review due', h('input', {type: 'date', name: 'due', required: true,
			min: dayFromNow(0), value: dayFromNow(21)})),
		h('button', {type: 'submit'}, 'Invite reviewer'));

	const decision = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(decision);
		ctx.attempt(() => ctx.store.rpc('record_decision', {
			p_submission: id, p_expected_version: paper.version,
			p_decision: data.get('decision'), p_letter: data.get('letter'),
			// The reviews on this screen; a newer one blocks the decision
			p_reviews_seen: received.map((r) => r.assignment_id)}), {done: 'Decision recorded.'});
	}},
		field('Decision', h('select', {name: 'decision', required: true},
			h('option', {value: ''}, 'Choose one'),
			h('option', {value: 'accept'}, 'Accept'),
			h('option', {value: 'revisions'}, 'Ask for revisions'),
			h('option', {value: 'reject'}, 'Do not accept'))),
		field('Letter to the authors', h('textarea', {name: 'letter', rows: 6, required: true}),
			'The authors will also see the reviewers’ comments listed above, without names.'),
		h('button', {type: 'submit'}, 'Record decision'));

	return [
		h('p', {}, h('a', {href: '#/editor'}, 'Editorial desk')),
		h('h1', {class: 'title'}, paper.title),
		statusMark(paper.shown),
		track(paper.shown),
		h('p', {class: 'by'}, authors.sort((a, b) => a.position - b.position).map((a) => a.full_name).join(', ')),
		h('p', {class: 'prose'}, paper.abstract),
		fileList(ctx, files),
		h('h2', {}, 'Reviewers'),
		paper.reviews.length === 0 && empty('No reviewer has been invited yet.'),
		h('ul', {class: 'rows'}, paper.reviews.map((a) => {
			const r = received.find((x) => x.assignment_id === a.id);
			return h('li', {},
				h('strong', {}, nameOf(a.reviewer_id)),
				h('p', {}, a.status === 'submitted' ? `Review received. Recommends: ${RECOMMENDATION[r.recommendation]}`
					: OPEN.includes(a.status) && paper.status === 'under_review'
						? [a.status === 'invited' ? 'Invited, no answer yet. ' : 'Reviewing. ', due(a.due_date)]
						: `${a.status === 'declined' ? 'Declined' : a.status === 'cancelled' ? 'Cancelled' : 'Closed by the decision'}. Due date was ${day(a.due_date)}.`),
				r && [h('p', {class: 'prose'}, r.comments_to_author),
					r.comments_to_editor && h('p', {class: 'prose muted'}, `Private note: ${r.comments_to_editor}`)],
				OPEN.includes(a.status) && h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
					`Cancel the request to ${nameOf(a.reviewer_id)}? They will lose access to the manuscript.`,
					() => ctx.attempt(() => ctx.store.rpc('cancel_assignment', {p_assignment: a.id}),
						{done: 'Request cancelled.'}))}, 'Cancel request'));
		})),
		canInvite && [h('h2', {}, 'Invite a reviewer'), invite],
		canInvite && [h('h2', {}, 'Decide'), decision],
		decisions.length > 0 && [h('h2', {}, 'Decision letter'),
			decisions.map((d) => h('p', {class: 'prose'}, d.letter_to_author))],
		paper.shown === 'accepted' && h('p', {}, h('button', {type: 'button', onclick: () => ctx.confirm(
			'Publish this article? Its title, abstract and authors become public.',
			() => ctx.attempt(() => ctx.store.rpc('publish', {p_submission: id, p_expected_version: paper.version}),
				{done: 'Published.'}))}, 'Publish article')),
		paper.shown === 'published' && h('p', {}, h('a', {href: '#/'}, 'See it on the public journal page')),
		log.length > 0 && h('details', {}, h('summary', {}, 'History'),
			h('ol', {class: 'history'}, log.sort((a, b) => a.at - b.at).map((e) =>
				h('li', {}, `${e.action}, ${day(e.at)}`)))),
		h('p', {class: 'danger-zone'}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			'Declare a conflict of interest? You will lose access to this manuscript, and it cannot be undone.',
			() => ctx.attempt(async () => {
				await ctx.store.rpc('declare_conflict', {p_submission: id});
				location.hash = '#/editor';
			}, {done: 'Conflict recorded.'}))}, 'Declare a conflict of interest')),
	];
}
