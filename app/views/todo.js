// The first page after signing in: everything waiting on this person, whatever
// their part in the journal, most pressing first.
import {h, day, daysLeft, empty} from '../ui.js';
import {desk} from './editor.js';
import {newest, waiting} from './proofs.js';
import {preprintTasks} from './preprints.js';
import {standing} from '../preprints.js';
import {missingForIndexing} from '../site.js';
import {nominationAsk} from './pipeline.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function task({href, title, why, action, urgent, rank}) {
	return {rank, node: h('li', {class: urgent ? 'urgent' : null},
		h('div', {}, h('p', {class: 'title', dir: 'auto'}, title),
			h('p', {class: urgent ? 'late' : 'muted'}, why)),
		h('a', {class: 'button', href, 'aria-label': `${action}: ${title}`}, action))};
}

async function authorTasks({store, journal}) {
	const mine = await store.select('submission_authors', {user_id: store.userId});
	if (!mine.length) return [];
	const ids = new Set(mine.map((a) => a.submission_id));
	const papers = (await store.select('submissions', {journal_id: journal.id})).filter((s) => ids.has(s.id));
	const [proofs, articles, requests] = await Promise.all([store.select('proofs'), store.select('articles'),
		store.select('preprint_requests')]);
	const published = new Set(articles.map((a) => a.submission_id));
	const checked = await store.select('screening_states');
	// A refused preprint waits to be read until it is appealed or its request is
	// taken back
	const declined = (await Promise.all(papers.map(async (s) => {
		const live = requests.filter((q) => q.submission_id === s.id && !q.cancelled_at);
		if (!live.length || published.has(s.id)) return [];
		const history = await store.rpc('preprint_history', {p_submission: s.id});
		const unread = live.some((q) => standing(live, history, q.round) === 'declined'
			&& !history.some((d) => d.round === q.round && d.appeal));
		return unread ? [task({rank: 4, href: `#/author/${s.id}`, title: s.title, action: 'Read',
			why: 'The editor declined your preprint and gave a reason.'})] : [];
	}))).flat();
	return declined.concat(papers.flatMap((s) => {
		const proof = newest(proofs.filter((p) => p.submission_id === s.id));
		if (proof?.answerer === store.userId && waiting(s, proof) && !published.has(s.id)) {
			const left = daysLeft(proof.due_date);
			return [task({rank: left < 0 ? 0 : 1, href: `#/author/${s.id}/proof`, title: s.title, action: 'Check',
				why: `Proof ${proof.number} of your article ${left < 0 ? `is ${plural(-left, 'day')} late`
					: `needs your answer by ${day(proof.due_date)}`}.`, urgent: left < 0})];
		}
		if (s.status === 'revisions_requested') {
			const returned = checked.some((c) => c.submission_id === s.id && c.round === s.round && c.state === 'returned');
			return [task({rank: 1, href: `#/author/${s.id}`, title: s.title, action: 'Revise',
				why: returned ? 'The automated checks returned it for correction.'
					: journal.pipeline?.release ? 'Changes were asked for.' : 'The editor asked for changes.'})];
		}
		return s.status === 'draft' ? [task({rank: 5, href: `#/author/${s.id}`, title: s.title, action: 'Finish',
			why: 'Your draft has not been sent.'})] : [];
	}));
}

async function reviewerTasks({store}) {
	const [mine, rounds] = await Promise.all([
		store.select('review_assignments', {reviewer_id: store.userId}), store.select('rounds')]);
	return mine.filter((a) => ['invited', 'accepted'].includes(a.status)).flatMap((a) => {
		const paper = rounds.find((r) => r.submission_id === a.submission_id && r.round === a.round);
		if (!paper) return [];
		const left = daysLeft(a.due_date);
		const when = left < 0 ? `${plural(-left, 'day')} late` : `due ${day(a.due_date)}`;
		return [task(a.status === 'invited'
			? {rank: 0, href: `#/reviews/${a.id}`, title: paper.title, action: 'Answer',
				why: `You are asked to review this; ${when}.`, urgent: left < 0}
			: {rank: left < 0 ? 0 : 2, href: `#/reviews/${a.id}`, title: paper.title, action: 'Review',
				why: `Your review is ${when}.`, urgent: left < 0})];
	});
}

async function editorTasks(ctx) {
	const papers = await desk(ctx);
	const early = (await preprintTasks(ctx, papers)).map((t) => task({rank: 2, href: `#/editor/${t.paper.id}`,
		title: t.paper.title, why: t.why, action: t.action}));
	// Where nothing sends itself, say that somebody must
	const unsent = ctx.mail && ctx.journal.mail_since ? []
		: (await ctx.store.select('messages')).filter((m) => !m.sent_at);
	const send = unsent.length ? [task({rank: 2, href: '#/editor/messages', title: 'Messages to send', action: 'Open',
		why: `${plural(unsent.length, 'message waits', 'messages wait')} for a person to send: nothing goes by itself.`})] : [];
	return early.concat(send, papers.filter((p) => p.need).map((p) => task({rank: p.need.late ? 0 : 2 + p.need.rank,
		href: `#/editor/${p.id}`, title: p.title, why: `${p.need.text}.`,
		urgent: Boolean(p.need.late || p.need.proofLate),
		action: p.need.action ?? (p.need.rank === 3 ? 'Publish' : p.need.rank === 2 ? 'Decide' : 'Open')})));
}

/** What a journal still needs before it can work well; for managers */
async function setUp(ctx) {
	const people = await ctx.store.rpc('journal_people', {p_journal: ctx.journal.id});
	const others = new Set(people.filter((p) => p.user_id !== ctx.person.id && ['manager', 'editor'].includes(p.role))
		.map((p) => p.user_id));
	const steps = [
		[people.some((p) => p.role === 'reviewer'), 'Add your reviewers', 'Editors can only invite people on this list.',
			'#/editor/people'],
		[others.size > 0, 'Bring in your colleagues', 'A second editor can handle what you cannot, such as your own papers.',
			'#/editor/people'],
		[missingForIndexing(ctx.journal).length === 0, 'Describe the journal',
			'Readers and indexes such as DOAJ expect these statements.', '#/editor/journal'],
		ctx.mail && [Boolean(ctx.journal.mail_since), 'Switch on automatic e-mail',
			'Invitations and decisions then send themselves.', '#/editor/messages'],
	].filter(Boolean);
	if (steps.every(([done]) => done)) return null;
	return h('section', {}, h('h2', {}, 'Finish setting up'),
		h('ul', {class: 'tasks setup'}, steps.map(([done, title, why, href]) => h('li', {class: done ? 'ticked' : null},
			h('div', {}, h('p', {class: 'title'}, title), h('p', {class: 'muted'}, done ? 'Done.' : why)),
			!done && h('a', {class: 'button quiet', href, 'aria-label': `Go: ${title}`}, 'Go')))));
}

export async function todoPage(ctx) {
	const editing = ctx.roles.length > 0;
	const found = (await Promise.all([authorTasks(ctx), reviewerTasks(ctx), editing ? editorTasks(ctx) : []]))
		.flat().sort((a, b) => a.rank - b.rank);
	const checklist = ctx.roles.includes('manager') ? await setUp(ctx) : null;
	const named = ctx.journal.pipeline?.nominations ? await nominationAsk(ctx) : null;
	return [
		h('div', {class: 'heading'}, h('h1', {}, 'To do'),
			h('a', {class: 'button quiet', href: '#/author/new'}, 'Start a submission')),
		named,
		found.length
			? h('ul', {class: 'tasks', 'aria-label': 'Waiting on you'}, found.map((t) => t.node))
			: empty('Nothing is waiting on you.'),
		checklist,
	];
}
