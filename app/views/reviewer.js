import {h, field, due, day, empty, goTo, step, daysLeft, RECOMMENDATION} from '../ui.js';
import {fileList} from './files.js';
import {questionFields, answerList} from './questions.js';
import {expertiseForm} from './finding.js';
import {languagesFor, languagesView} from './languages.js';

async function myAssignments({store}) {
	const [mine, rounds] = await Promise.all([
		store.select('review_assignments', {reviewer_id: store.userId}),
		store.select('rounds'),
	]);
	return mine.map((a) => {
		const paper = rounds.find((r) => r.submission_id === a.submission_id && r.round === a.round);
		const open = ['invited', 'accepted'].includes(a.status) && Boolean(paper);
		return {...a, paper, open};
	}).sort((a, b) => a.due_date - b.due_date);
}

/** Why a request needs nothing more from the reviewer */
const CLOSED = {
	submitted: 'You sent your review.',
	declined: 'You declined this request.',
	cancelled: 'The editor cancelled this request.',
	recused: 'You declared a conflict of interest.',
	closed: 'This request ended before it was finished: the editor decided, or the authors withdrew. Nothing more to do.',
};
const nameOf = (a) => {
	const title = a.paper?.title ?? 'A manuscript you can no longer open';
	return a.round > 1 ? `${title} (version ${a.round})` : title;
};

function answerButtons(ctx, a) {
	const answer = (yes) => ctx.attempt(
		() => ctx.store.rpc('respond_to_invitation', {p_assignment: a.id, p_accept: yes}),
		{done: yes ? 'Accepted. Your review is due on the date shown.' : 'Declined.'});
	return h('div', {class: 'actions'},
		h('button', {type: 'button', 'aria-label': `Accept: ${nameOf(a)}`, onclick: () => answer(true)}, 'Accept'),
		h('button', {type: 'button', class: 'quiet', 'aria-label': `Decline: ${nameOf(a)}`, onclick: () => ctx.confirm(
			`Decline to review “${nameOf(a)}”? You will lose access to it.`, 'Decline', () => answer(false))},
			'Decline'));
}

export async function reviewHome(ctx) {
	const rows = await myAssignments(ctx);
	const open = rows.filter((a) => a.open);
	const past = rows.filter((a) => !a.open);
	// Nothing at all for someone who is not on the journal's reviewer list
	const expertise = await ctx.store.rpc('my_expertise', {p_journal: ctx.journal.id});
	return [
		h('h1', {}, 'Your reviews'),
		open.length === 0 && empty('Nothing is waiting for you.'),
		h('ul', {class: 'rows'}, open.map((a) =>
			h('li', {},
				h('a', {class: 'title', dir: 'auto', href: `#/reviews/${a.id}`}, nameOf(a)),
				h('p', {}, a.status === 'invited' ? 'You are invited. ' : 'To review. ', due(a.due_date)),
				a.status === 'invited' && answerButtons(ctx, a)))),
		past.length > 0 && h('section', {}, h('h2', {}, 'Earlier'),
			h('ul', {class: 'rows'}, past.map((a) =>
				h('li', {},
					a.paper && ['submitted', 'closed'].includes(a.status)
						? h('a', {class: 'title', dir: 'auto', href: `#/reviews/${a.id}`}, nameOf(a))
						: h('span', {class: 'title', dir: 'auto'}, nameOf(a)),
					h('p', {class: 'muted'}, CLOSED[a.status] ?? 'The editor has decided. Nothing more to do.'))))),
		Array.isArray(expertise) && h('section', {}, h('h2', {}, 'What you can review'),
			expertiseForm(ctx, ctx.person.id, expertise, 'Your areas of expertise')),
	];
}

export async function reviewOne(ctx, id) {
	const a = (await myAssignments(ctx)).find((x) => x.id === id);
	if (!a?.paper) return [h('h1', {}, 'Review not available'), h('a', {href: '#/reviews'}, 'Back to your reviews')];
	const files = await ctx.store.select('files', {submission_id: a.submission_id});
	const [mine] = await ctx.store.select('reviews', {assignment_id: id});
	const replies = await ctx.store.select('revisions', {submission_id: a.submission_id});
	const hidden = ctx.journal.review_model === 'double_anonymous';
	const asked = questionFields(await ctx.store.select('review_questions', {journal_id: ctx.journal.id}));
	const said = languagesFor(await ctx.store.select('manuscript_languages', {submission_id: a.submission_id}), a.round);
	const names = !hidden && (a.open || a.status === 'submitted')
		? await ctx.store.rpc('author_names', {p_submission: a.submission_id}) : [];

	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const choice = data.get('recommendation');
		ctx.confirm(
			`Send your review recommending “${RECOMMENDATION[choice]}”? You cannot change it afterwards.`,
			'Send review',
			() => ctx.attempt(() => ctx.store.rpc('submit_review', {
				p_assignment: id, p_to_author: data.get('toAuthor'), p_to_editor: data.get('toEditor'),
				p_recommendation: choice, p_answers: asked.read(data)}), {done: 'Review sent. Thank you.', draft}));
	}},
		h('p', {class: 'muted'}, 'Your text is saved in this browser as you type.'),
		field('Comments for the authors', h('textarea', {name: 'toAuthor', rows: 10, required: true, maxlength: 50000, dir: 'auto'}),
			'Authors see this after the editor decides. Your name is not shown to them.'),
		asked.view,
		field('Private note for the editor (optional)', h('textarea', {name: 'toEditor', rows: 3, maxlength: 50000, dir: 'auto'})),
		field('Recommendation', h('select', {name: 'recommendation', required: true},
			h('option', {value: ''}, 'Choose one'),
			Object.entries(RECOMMENDATION).map(([value, label]) => h('option', {value}, label)))),
		h('button', {type: 'submit'}, 'Send review'));
	if (a.open && a.status === 'accepted') draft = ctx.keepDraft(form, `review.${id}`);
	const unsent = ctx.savedDraft(`review.${id}`).toAuthor?.[0];

	const writing = a.open && a.status === 'accepted';
	const next = !a.open
		? step(CLOSED[a.status] ?? 'The editor has decided. Nothing more to do.', {waiting: true})
		: step([a.status === 'invited' ? 'You are invited. ' : 'To review. ', due(a.due_date)], {
			urgent: daysLeft(a.due_date) < 0,
			action: a.status === 'invited' ? answerButtons(ctx, a)
				: h('button', {type: 'button', onclick: () => goTo('review')}, 'Write your review'),
		});
	const work = [
		hidden && h('p', {class: 'muted'}, 'The authors’ names are hidden from you.'),
		names.length > 0 && h('p', {class: 'by', dir: 'auto'}, `By ${names.map((n) => n.author_names ?? n).join(', ')}`),
		h('p', {class: 'prose', dir: 'auto'}, a.paper.abstract),
		languagesView(said),
		replies.filter((r) => r.round <= a.round).sort((x, y) => y.round - x.round).map((r) => [
			h('h2', {}, `The authors\u2019 reply with version ${r.round}`),
			h('p', {class: 'prose', dir: 'auto'}, r.response)]),
		writing && h('section', {id: 'review'}, h('h2', {}, 'Your review'), form),
		// A review that can no longer be sent is still there to copy
		!a.open && !mine && unsent && [h('h2', {}, 'Your unsent text'), h('p', {class: 'prose', dir: 'auto'}, unsent)],
		mine && [h('h2', {}, `What you sent on ${day(mine.submitted_at)}`),
			h('p', {class: 'prose', dir: 'auto'}, mine.comments_to_author),
			mine.comments_to_editor && h('p', {class: 'prose muted', dir: 'auto'}, `Private note: ${mine.comments_to_editor}`),
			answerList(mine.answers),
			h('p', {}, `Recommendation: ${RECOMMENDATION[mine.recommendation]}`)],
	];
	return [
		h('p', {}, h('a', {href: '#/reviews'}, 'Your reviews')),
		h('h1', {class: 'title', dir: 'auto'}, nameOf(a)),
		next,
		h('div', {class: 'layout'}, h('div', {}, work),
			h('aside', {class: 'side', 'aria-label': 'Files and conflicts'},
				['accepted', 'submitted'].includes(a.status)
					&& h('section', {}, h('h2', {}, 'Files'), fileList(ctx, files)),
				a.status !== 'declined' && a.status !== 'recused' && h('p', {class: 'danger-zone'},
					h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
						`Declare a conflict of interest for “${a.paper.title}”? You will lose access to it, and this cannot be undone.`,
						'Declare conflict',
						() => ctx.attempt(async () => {
							await ctx.store.rpc('declare_conflict', {p_submission: a.submission_id});
							location.hash = '#/reviews';
						}, {done: 'Conflict recorded.'}))}, 'Declare a conflict of interest')))),
	];
}
