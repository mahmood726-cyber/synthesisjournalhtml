import {h, field, due, day, empty, goTo, step, daysLeft, RECOMMENDATION} from '../ui.js';
import {fileList} from './files.js';
import {appendixList} from './appendices.js';
import {questionFields, answerList} from './questions.js';
import {expertiseForm} from './finding.js';
import {languagesFor, languagesView} from './languages.js';
import {reviewingSection} from './automation.js';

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
	cancelled: 'This request was cancelled. Nothing more to do.',
	recused: 'You declared a conflict of interest.',
	closed: 'This request ended before it was finished: the editor decided, or the authors withdrew. Nothing more to do.',
};
const nameOf = (a) => {
	const title = a.paper?.title ?? 'A manuscript you can no longer open';
	return a.round > 1 ? `${title} (version ${a.round})` : title;
};

/**
 * The words still to be agreed to for each open request, as the database says.
 * It asks for them where the journal reviews double-anonymously and has to do
 * with preprints, whatever this manuscript's own case.
 * @returns {Promise<Map<string, string>>} by the request's id
 */
async function undertakings(ctx, assignments) {
	const asked = ctx.journal.review_model === 'double_anonymous'
		? assignments.filter((a) => a.open) : [];
	const found = await Promise.all(asked.map(async (a) =>
		[a.id, await ctx.store.rpc('review_undertaking', {p_assignment: a.id})]));
	return new Map(found.filter(([, words]) => words));
}

/** The one box of an undertaking; it has no name, so that no draft keeps it ticked */
const undertakingBox = (words) => {
	const input = h('input', {type: 'checkbox'});
	return {input, view: h('label', {class: 'check consent undertaking'}, input, words)};
};

function answerButtons(ctx, a, words) {
	const box = words && undertakingBox(words);
	const answer = (yes) => ctx.attempt(
		() => ctx.store.rpc('respond_to_invitation', {p_assignment: a.id, p_accept: yes,
			p_undertaking: yes && box ? words : null}),
		{done: yes ? 'Accepted. Your review is due on the date shown.' : 'Declined.'});
	const accept = () => {
		if (!box || box.input.checked) {
			answer(true);
			return;
		}
		ctx.attempt(async () => {
			throw new Error('tick the undertaking to accept, or decline');
		}, {stay: true});
	};
	return h('div', {class: 'invitation'},
		box && box.view,
		h('div', {class: 'actions'},
			h('button', {type: 'button', 'aria-label': `Accept: ${nameOf(a)}`, onclick: accept}, 'Accept'),
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Decline: ${nameOf(a)}`, onclick: () => ctx.confirm(
				`Decline to review “${nameOf(a)}”? You will lose access to it.`, 'Decline', () => answer(false))},
				'Decline')));
}

/** For a review accepted before the undertaking was asked for */
function lateUndertaking(ctx, a, words) {
	const box = undertakingBox(words);
	return h('section', {id: 'undertaking', class: 'note'},
		h('h2', {}, 'Before you send your review'),
		h('p', {}, 'This journal reviews double-anonymously, and asks every reviewer to agree to this. Your review can be sent once you have.'),
		box.view,
		h('p', {class: 'muted'}, `If you have already seen a public version, or know who the authors are, tell the editor in the private note with your review${
			ctx.journal.contact_email ? ` or at ${ctx.journal.contact_email}` : ''}.`),
		h('button', {type: 'button', onclick: () => {
			if (!box.input.checked) {
				ctx.attempt(async () => {
					throw new Error('tick the undertaking first');
				}, {stay: true});
				return;
			}
			ctx.attempt(() => ctx.store.rpc('agree_undertaking', {p_assignment: a.id, p_words: words}),
				{done: 'Undertaking recorded.'});
		}}, 'Record my agreement'));
}

export async function reviewHome(ctx) {
	const rows = await myAssignments(ctx);
	const open = rows.filter((a) => a.open);
	const past = rows.filter((a) => !a.open);
	// Nothing at all for someone who is not on the journal's reviewer list
	const expertise = await ctx.store.rpc('my_expertise', {p_journal: ctx.journal.id});
	const toAgree = await undertakings(ctx, open);
	const place = await reviewingSection(ctx);
	return [
		h('h1', {}, 'Your reviews'),
		open.length === 0 && empty('Nothing is waiting for you.'),
		h('ul', {class: 'rows'}, open.map((a) =>
			h('li', {},
				h('a', {class: 'title', dir: 'auto', href: `#/reviews/${a.id}`}, nameOf(a)),
				h('p', {}, a.status === 'invited' ? 'You are invited. ' : 'To review. ', due(a.due_date)),
				a.status === 'invited' && answerButtons(ctx, a, toAgree.get(a.id))))),
		past.length > 0 && h('section', {}, h('h2', {}, 'Earlier'),
			h('ul', {class: 'rows'}, past.map((a) =>
				h('li', {},
					a.paper && ['submitted', 'closed'].includes(a.status)
						? h('a', {class: 'title', dir: 'auto', href: `#/reviews/${a.id}`}, nameOf(a))
						: h('span', {class: 'title', dir: 'auto'}, nameOf(a)),
					h('p', {class: 'muted'}, CLOSED[a.status] ?? 'The editor has decided. Nothing more to do.'))))),
		place?.view,
		Array.isArray(expertise) && place?.standing !== 'left' && h('section', {}, h('h2', {}, 'What you can review'),
			expertiseForm(ctx, ctx.person.id, expertise, 'Your areas of expertise')),
	];
}

export async function reviewOne(ctx, id) {
	const a = (await myAssignments(ctx)).find((x) => x.id === id);
	if (!a?.paper) return [h('h1', {}, 'Review not available'), h('a', {href: '#/reviews'}, 'Back to your reviews')];
	const files = await ctx.store.select('files', {submission_id: a.submission_id});
	const [mine] = await ctx.store.select('reviews', {assignment_id: id});
	// Only those this reviewer may open: the database settles which
	const appendices = await ctx.store.select('appendices', {submission_id: a.submission_id});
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
	const words = (await undertakings(ctx, [a])).get(a.id);
	const next = !a.open
		? step(CLOSED[a.status] ?? 'The editor has decided. Nothing more to do.', {waiting: true})
		: step([a.status === 'invited' ? 'You are invited. ' : 'To review. ', due(a.due_date)], {
			urgent: daysLeft(a.due_date) < 0,
			action: a.status === 'invited' ? answerButtons(ctx, a, words)
				: h('button', {type: 'button', onclick: () => goTo('review')}, 'Write your review'),
		});
	const work = [
		writing && words && lateUndertaking(ctx, a, words),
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
					&& h('section', {}, h('h2', {}, 'Files'), fileList(ctx, files),
						appendixList(ctx, appendices.filter((x) => x.stored))),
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
