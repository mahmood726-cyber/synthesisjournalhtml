import {h, field, due, day, empty, RECOMMENDATION} from '../ui.js';
import {fileList} from './files.js';

const STATE = {invited: 'Invitation', accepted: 'To review', submitted: 'Sent',
	declined: 'Declined', cancelled: 'Cancelled'};

async function myAssignments({store}) {
	const mine = await store.select('review_assignments', {reviewer_id: store.userId});
	const rows = [];
	for (const a of mine) {
		const [paper] = await store.select('submissions', {id: a.submission_id});
		rows.push({...a, paper});
	}
	return rows.sort((a, b) => a.due_date - b.due_date);
}

const answer = (ctx, assignment, yes) => ctx.attempt(
	() => ctx.store.rpc('respond_to_invitation', {p_assignment: assignment, p_accept: yes}),
	{done: yes ? 'Accepted.' : 'Declined.'});

const answerButtons = (ctx, a) => h('div', {class: 'actions'},
	h('button', {type: 'button', onclick: () => answer(ctx, a.id, true)}, 'Accept'),
	h('button', {type: 'button', class: 'quiet', onclick: () => answer(ctx, a.id, false)}, 'Decline'));

export async function reviewHome(ctx) {
	const rows = await myAssignments(ctx);
	const open = rows.filter((a) => a.paper && ['invited', 'accepted'].includes(a.status));
	const past = rows.filter((a) => !open.includes(a));
	return [
		h('h1', {}, 'Your reviews'),
		open.length === 0 && empty('Nothing is waiting for you.'),
		h('ul', {class: 'rows'}, open.map((a) =>
			h('li', {},
				h('a', {class: 'title', href: `#/reviews/${a.id}`}, a.paper.title),
				h('p', {}, `${STATE[a.status]}. `, due(a.due_date)),
				a.status === 'invited' && answerButtons(ctx, a)))),
		past.length > 0 && h('section', {}, h('h2', {}, 'Earlier'),
			h('ul', {class: 'rows'}, past.map((a) =>
				h('li', {},
					a.paper && a.status === 'submitted'
						? h('a', {class: 'title', href: `#/reviews/${a.id}`}, a.paper.title)
						: h('span', {class: 'title'}, a.paper?.title ?? 'A manuscript you can no longer open'),
					h('p', {class: 'muted'}, `${STATE[a.status]}. Due date was ${day(a.due_date)}.`))))),
	];
}

export async function reviewOne(ctx, id) {
	const a = (await myAssignments(ctx)).find((x) => x.id === id);
	if (!a?.paper) return [h('h1', {}, 'Review not available'), h('a', {href: '#/reviews'}, 'Back to your reviews')];
	const files = await ctx.store.select('files', {submission_id: a.submission_id});
	const [mine] = await ctx.store.select('reviews', {assignment_id: id});

	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(() => ctx.store.rpc('submit_review', {
			p_assignment: id, p_to_author: data.get('toAuthor'), p_to_editor: data.get('toEditor'),
			p_recommendation: data.get('recommendation')}), {done: 'Review sent.'});
	}},
		field('Comments for the authors', h('textarea', {name: 'toAuthor', rows: 8, required: true}),
			'Authors see this after the editor decides. Your name is not shown to them.'),
		field('Private note for the editor', h('textarea', {name: 'toEditor', rows: 3})),
		field('Recommendation', h('select', {name: 'recommendation', required: true},
			h('option', {value: ''}, 'Choose one'),
			Object.entries(RECOMMENDATION).map(([value, label]) => h('option', {value}, label)))),
		h('button', {type: 'submit'}, 'Send review'));

	return [
		h('p', {}, h('a', {href: '#/reviews'}, 'Your reviews')),
		h('h1', {class: 'title'}, a.paper.title),
		h('p', {}, `${STATE[a.status]}. `, a.status !== 'submitted' && due(a.due_date)),
		h('p', {class: 'muted'}, 'The authors’ names are hidden from you.'),
		h('p', {class: 'prose'}, a.paper.abstract),
		a.status === 'invited' && answerButtons(ctx, a),
		a.status !== 'invited' && [h('h2', {}, 'Files'), fileList(ctx, files)],
		a.status === 'accepted' && a.paper.status === 'under_review' && [h('h2', {}, 'Your review'), form],
		a.status === 'accepted' && a.paper.status !== 'under_review' &&
			empty('The editor has already decided, so this review can no longer be sent.'),
		mine && [h('h2', {}, 'What you sent'),
			h('p', {class: 'prose'}, mine.comments_to_author),
			mine.comments_to_editor && h('p', {class: 'prose muted'}, `Private note: ${mine.comments_to_editor}`),
			h('p', {}, `Recommendation: ${RECOMMENDATION[mine.recommendation]}`)],
		h('p', {class: 'danger-zone'},
			h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
				'Declare a conflict of interest? You will lose access to this manuscript, and it cannot be undone.',
				() => ctx.attempt(async () => {
					await ctx.store.rpc('declare_conflict', {p_submission: a.submission_id});
					location.hash = '#/reviews';
				}, {done: 'Conflict recorded.'}))}, 'Declare a conflict of interest')),
	];
}
