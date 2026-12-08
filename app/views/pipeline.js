// The screens of the editorial pipeline (docs/automation.md): the
// editor-in-chief's assessment, what became of the reports, the one screen that
// publishes, the dates, and the reviewers authors name. The database decides who
// may see and do what; these only show it.
import {h, field, day, empty, RECOMMENDATION} from '../ui.js';

/** Four boxes for people the sending author names as possible reviewers */
export function nominationFields(kept = []) {
	const rows = [0, 1, 2, 3].map((i) => ({
		name: h('input', {name: `nomineeName${i}`, maxlength: 200, dir: 'auto', value: kept[i]?.full_name ?? ''}),
		email: h('input', {name: `nomineeEmail${i}`, type: 'email', maxlength: 254, value: kept[i]?.email ?? ''}),
	}));
	const read = () => rows.map((r) => ({name: r.name.value.trim(), email: r.email.value.trim()}));
	return {
		view: h('section', {id: 'nominees'}, h('h2', {}, 'Four people who could review for this journal'),
			h('p', {class: 'muted'}, 'They will not review your manuscripts, or your co-authors’. Name people who agreed to be named, or whom the journal may reasonably write to: each receives one e-mail, at most one reminder, joins only by their own choice, and is deleted after 30 days if they do not answer.'),
			rows.map((r, i) => h('div', {class: 'pair'},
				field(`Name of reviewer ${i + 1}`, r.name), field(`E-mail of reviewer ${i + 1}`, r.email)))),
		/** The words to save; refused while a box is empty */
		read() {
			const given = read();
			if (given.some((g) => !g.name || !g.email)) {
				throw new Error('name four people, each with a name and an e-mail address');
			}
			return JSON.stringify(given);
		},
		empty: () => read().every((g) => !g.name && !g.email),
	};
}

/** For the To do page of someone an author named */
export async function nominationAsk(ctx) {
	if (!await ctx.store.rpc('my_nomination', {p_journal: ctx.journal.id})) return null;
	const answer = (join, done) => () => ctx.attempt(
		() => ctx.store.rpc('answer_nomination', {p_journal: ctx.journal.id, p_join: join}), {done});
	return h('section', {class: 'note', id: 'nomination'},
		h('h2', {}, 'Would you review for this journal?'),
		h('p', {}, 'An author named you. If you join, you may be invited to review manuscripts in the subjects of theirs, and you can pause or leave under “Your reviews”. Each invitation can be declined.'),
		h('div', {class: 'actions'},
			h('button', {type: 'button', onclick: answer(true, 'You are on the reviewer list.')}, 'Join the reviewers'),
			h('button', {type: 'button', class: 'quiet', onclick: answer(false, 'Your name was removed.')}, 'No, remove my name')));
}

/** The manuscripts at risk of missing their dates, for the editorial desk */
export async function riskList(ctx, papers) {
	const found = await ctx.store.rpc('at_risk', {p_journal: ctx.journal.id});
	if (!found.length) return null;
	return h('section', {class: 'alert', id: 'at-risk'}, h('h2', {}, 'At risk of missing their dates'),
		h('ul', {}, found.map((r) => h('li', {dir: 'auto'},
			h('a', {href: `#/editor/${r.submission_id}`}, papers.find((p) => p.id === r.submission_id)?.title ?? 'A manuscript'),
			` ${r.why}`))));
}

function assessmentForm(ctx, paper, asChief) {
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.confirm('Save this assessment? It cannot be changed, and the authors will receive it under your office, not anonymously.',
			'Save assessment', () => ctx.attempt(() => ctx.store.rpc('save_assessment', {p_submission: paper.id,
				p_round: paper.round, p_recommendation: data.get('recommendation'), p_comments: data.get('comments')}),
			{done: 'Assessment saved.', draft}));
	}},
		!asChief && h('p', {class: 'note'}, 'The editor-in-chief has a conflict of interest here, so another editor assesses this manuscript.'),
		field('Your recommendation', h('select', {name: 'recommendation', required: true},
			h('option', {value: ''}, 'Choose'),
			Object.entries(RECOMMENDATION).map(([value, label]) => h('option', {value}, label)))),
		field('Your comments for the authors', h('textarea', {name: 'comments', required: true, rows: 8,
			maxlength: 50000, dir: 'auto'})),
		h('button', {type: 'submit'}, 'Save assessment'));
	const draft = ctx.keepDraft(form, `assessment.${paper.id}.${paper.round}`);
	return form;
}

function readyForm(ctx, paper, d, proofs) {
	const newest = [...proofs].sort((a, b) => b.number - a.number)[0];
	const approved = newest?.answer === 'approved' && !newest.closed_at && newest.round === paper.round;
	const box = (name, label, value, hint) => field(label, h('input', {name, maxlength: 100, value: value ?? ''}), hint);
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const details = Object.fromEntries(new FormData(form));
		const accepting = d.status !== 'accepted';
		ctx.confirm(`${accepting ? 'Accept and publish' : 'Publish'} “${paper.title}”?${
			accepting ? ' The acceptance is recorded as your decision.' : ''} Volume ${details.volume || 'none'}, issue ${
			details.issue || 'none'}, article number ${details.elocation_id || 'none'}, licence ${details.licence || 'none'}. These cannot be changed afterwards, except by a public correction.`,
		accepting ? 'Accept and publish' : 'Publish article',
		() => ctx.attempt(() => ctx.store.rpc('publish_ready', {p_submission: paper.id,
			p_expected_version: paper.version, p_details: JSON.stringify(details)}), {done: 'Published.'}));
	}},
		h('div', {class: 'pair'}, box('volume', 'Volume', d.volume), box('issue', 'Issue', d.issue, 'The month.'),
			box('elocation_id', 'Article number', d.elocation_id), box('licence', 'Licence', d.licence)),
		box('doi', 'DOI', d.doi, d.doi_on_publication ? 'Left empty, the journal’s pattern gives one.'
			: 'A DOI is never changed.'),
		approved ? h('p', {class: 'note'}, `The authors approved proof ${newest.number}.`)
			: field('Reason for publishing without the authors’ approval of a proof', h('textarea',
				{name: 'proof_reason', rows: 2, maxlength: 1000, required: true, dir: 'auto'}),
			newest ? `Proof ${newest.number} was sent on ${day(newest.sent_at)} and is ${
				newest.answer ? 'answered with corrections' : 'not answered yet'}.` : 'No proof was sent.'),
		h('button', {type: 'submit', disabled: !d.has_file}, d.status === 'accepted' ? 'Publish article' : 'Accept and publish'));
	return form;
}

/**
 * What the pipeline adds to a manuscript's page for its editors
 * @returns {Promise<{view: Node[], reportsHidden: boolean}|null>}
 */
export async function editorPipeline(ctx, paper, {assignments, conflicts, proofs, published}) {
	if (!ctx.journal.pipeline?.checks) return null;
	const id = paper.id;
	const [chiefs, assessments, outcomes, clocks, nominations] = await Promise.all([
		ctx.store.select('standing_reviewers', {journal_id: ctx.journal.id}),
		ctx.store.select('assessments', {submission_id: id}),
		ctx.store.select('report_outcomes', {submission_id: id}),
		ctx.store.select('clocks', {submission_id: id}),
		ctx.store.select('nominations', {submission_id: id})]);
	const chief = chiefs[0]?.user_id;
	const live = ['submitted', 'under_review', 'accepted'].includes(paper.status) && !published;
	const mine = assessments.find((a) => a.round === paper.round);
	const content = assessments.some((a) => a.recommendation === 'accept');
	const wanted = Boolean(chief) && live && !mine && !content;
	const standIn = Boolean(chief) && chief !== ctx.person.id && conflicts.some((c) => c.user_id === chief);
	const maySave = wanted && (chief === ctx.person.id || standIn);
	const reportsHidden = wanted && chief === ctx.person.id
		&& assignments.some((a) => a.round === paper.round && a.status === 'submitted');
	const outcome = outcomes.find((o) => o.round === paper.round);
	const clock = clocks[0];
	const ready = live && outcome?.outcome === 'ready';
	const d = ready ? await ctx.store.rpc('ready_details', {p_submission: id}) : null;
	const view = [
		clock?.started_at && live && h('p', {class: 'muted', id: 'dates'},
			`First passed the checks on ${day(clock.started_at)}: day ${Math.floor((Date.now() - clock.started_at) / 86400000)} of 40.`),
		paper.status === 'revisions_requested' && clock?.author_due && clock.author_round === paper.round
			&& h('p', {class: 'muted'}, `The authors’ revision is due by ${day(clock.author_due)}.`),
		(chief || assessments.length > 0) && h('section', {id: 'assessment'},
			h('h2', {}, 'Editor-in-chief’s assessment'),
			[...assessments].sort((a, b) => b.round - a.round).map((a) => [
				h('p', {class: 'muted'}, `Version ${a.round}, ${day(a.saved_at)}: ${RECOMMENDATION[a.recommendation]}.${
					a.as_chief ? '' : ' Written by another editor.'} Written knowing the authors’ names.`),
				h('p', {class: 'prose', dir: 'auto'}, a.comments_to_author)]),
			reportsHidden && h('p', {class: 'note'}, 'The other reports are hidden from you until you save your assessment.'),
			maySave ? assessmentForm(ctx, paper, chief === ctx.person.id)
				: wanted && !assessments.length && empty('Not saved yet.')),
		outcome?.outcome === 'held' && h('p', {class: 'alert', id: 'held'},
			`Nothing has been sent to the authors: an editor reads first. ${outcome.reason}`),
		outcome?.outcome === 'revisions' && h('p', {class: 'note'},
			`The reports were sent to the authors on ${day(outcome.at)} with a request for revision. No editor has decided.`),
		ready && d && h('section', {id: 'ready'}, h('h2', {}, d.has_file ? 'Ready to publish' : 'Every report is content'),
			h('p', {}, d.has_file ? 'Every report is content. Nothing is published until you do it.'
				: 'Nothing is published until you do it.'),
			d.notes.length > 0 && h('ul', {class: 'note'}, d.notes.map((n) => h('li', {dir: 'auto'}, n))),
			d.missing.length > 0 && h('div', {class: 'note'}, h('p', {}, 'Not recorded, and not made up:'),
				h('ul', {}, d.missing.map((m) => h('li', {}, m)))),
			!d.has_file && h('p', {class: 'alert'},
				'There is no file for readers yet. Record the acceptance under “Decide”, then upload the PDF and publish.'),
			h('p', {}, d.has_text && h('a', {href: `#/editor/${id}/fulltext`}, 'See the full text'), ' ',
				proofs.length > 0 && h('a', {href: `#/editor/${id}/proof`}, 'See the proof')),
			readyForm(ctx, {...paper, version: d.version}, d, proofs)),
		nominations.length > 0 && h('details', {id: 'named'}, h('summary', {}, 'People the authors named as reviewers'),
			h('ul', {class: 'rows'}, nominations.map((n) => h('li', {dir: 'auto'},
				`${n.full_name} (${n.email}): ${n.joined_at ? 'on the reviewer list'
					: n.invited_at ? `asked on ${day(n.invited_at)}, not joined`
						: 'not yet written to; without outgoing e-mail, invite them under People'}`)))),
	];
	return {view, reportsHidden};
}
