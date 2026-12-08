import {h, field, due, day, isoDay, daysLeft, empty, statusMark, track, STATUS, RECOMMENDATION, dayFromNow, turn, goTo, step} from '../ui.js';
import {fileList, addFile, ACCEPT} from './files.js';
import {editorAppendices} from './appendices.js';
import {classFields} from './classify.js';
import {answerList} from './questions.js';
import {discussion} from './discussion.js';
import {statementList, statementsFor} from './statements.js';
import {notesView, latestNotes} from './notes.js';
import {namedIn, suggestReviewers} from '../reviewer-finding.js';
import {suggestionList} from './finding.js';
import {fillLetter, wordingFor, unfinished} from '../letters.js';
import {screeningSection, screeningFor} from './screening.js';
import {assistantSection} from './assistant.js';
import {tabs} from './manage.js';
import {languageFields, languagesFor, languagesView} from './languages.js';
import {newest, proofNeed, proofStep, proofSection, waiting as proofWaiting} from './proofs.js';
import {preprintRecords, editorPreprint, appealStanding} from './preprints.js';
import {publishingGaps} from '../xml/check.js';
import {automationOn, editorChecks, ofRound, stateMark, serviceProblems, GAP_SHORT} from './automation.js';
import {editorPipeline, riskList} from './pipeline.js';

const PAGE = 50;

const OPEN = ['invited', 'accepted'];
const LIVE = ['submitted', 'under_review'];
const STOPS = ['submitted', 'under_review', 'revisions_requested', 'accepted', 'published', 'rejected', 'withdrawn'];
const FINISHED = ['published', 'rejected', 'withdrawn'];
const UNANSWERED_AFTER = 7;

/** What a paper is waiting for the editor to do, most urgent first */
function needs(s, reviews) {
	if (s.shown === 'accepted') return proofNeed(s);
	if (!LIVE.includes(s.status)) return null;
	const round = reviews.filter((a) => a.round === s.round);
	const open = round.filter((a) => OPEN.includes(a.status));
	const late = open.filter((a) => daysLeft(a.due_date) < 0).length;
	if (late) return {rank: 0, text: `${late} ${late === 1 ? 'review' : 'reviews'} late`, late};
	// What the automated checks hold, or cannot finish, is the editor's
	if (s.checks?.state === 'held') return {rank: 1, text: 'Held by the automated checks', checks: true};
	if (s.checks?.state === 'reading') return null;
	if (s.gap) return {rank: 1, text: GAP_SHORT[s.gap.reason], checks: true};
	const silent = open.filter((a) => a.status === 'invited' && daysLeft(a.invited_at) <= -UNANSWERED_AFTER
		// The journal replaces its own unanswered invitations
		&& !s.automatic?.has(a.id));
	if (silent.length) return {rank: 1, text: `No answer from ${silent.length} after ${UNANSWERED_AFTER} days`};
	if (open.length) return null;
	if (round.some((a) => a.status === 'submitted')) return {rank: 2, text: 'Ready to decide'};
	if (invitesItself(s, reviews)) return null;
	return {rank: 1, text: s.round > 1 ? 'Revision needs a reviewer' : 'Needs a reviewer'};
}

/** Whether the journal will ask this manuscript's reviewers without being asked */
const invitesItself = (s, reviews) => s.checks?.state === 'passed' && Boolean(s.inviting) && !s.decided
	&& !reviews.some((a) => a.round < s.round && a.status === 'submitted');

/** The manuscripts this person edits: never their own, never ones they review */
export async function desk(ctx) {
	const {store, journal} = ctx;
	const auto = await automationOn(ctx);
	const [submissions, authors, assignments, articles, proofs, states, gaps, automatic, decisions, finals] = await Promise.all([
		store.select('submissions', {journal_id: journal.id}),
		store.select('submission_authors'),
		store.select('review_assignments'),
		store.select('articles'),
		store.select('proofs'),
		auto ? store.select('screening_states') : [],
		auto ? store.select('invitation_gaps') : [],
		auto ? store.select('automatic_invitations') : [],
		auto ? store.select('decisions') : [],
		store.select('files', {kind: 'published'}),
	]);
	const asked = new Set(automatic.map((a) => a.assignment_id));
	const own = new Set(authors.filter((a) => a.user_id === store.userId).map((a) => a.submission_id));
	for (const a of assignments) {
		if (a.reviewer_id === store.userId && !['declined', 'cancelled'].includes(a.status)) own.add(a.submission_id);
	}
	const published = new Set(articles.map((a) => a.submission_id));
	return submissions
		.filter((s) => s.status !== 'draft' && !own.has(s.id))
		.map((s) => {
			const reviews = assignments.filter((a) => a.submission_id === s.id);
			const shown = published.has(s.id) ? 'published' : s.status;
			const names = authors.filter((a) => a.submission_id === s.id)
				.sort((a, b) => a.position - b.position).map((a) => a.full_name);
			const proof = newest(proofs.filter((p) => p.submission_id === s.id));
			const checks = ofRound(states.filter((x) => x.submission_id === s.id), s.round);
			const gap = checks?.state === 'passed'
				? ofRound(gaps.filter((x) => x.submission_id === s.id), s.round) : null;
			const paper = {...s, reviews, shown, names, proof, checks, gap, automatic: asked,
				hasFile: finals.some((f) => f.submission_id === s.id),
				inviting: Boolean(auto?.auto_invite),
				// A person has decided on this version before: who reviews it is theirs
				decided: decisions.some((d) => d.submission_id === s.id && d.round === s.round
					&& !d.automatic && !d.from_report)};
			return {...paper, need: needs(paper, reviews)};
		})
		.sort((a, b) => (a.need?.rank ?? 9) - (b.need?.rank ?? 9) || a.created_at - b.created_at);
}

export async function editorHome(ctx, filter) {
	const papers = await desk(ctx);
	ctx.memory.desk = filter ? `#/editor/stage/${filter}` : '#/editor';
	const withheld = ctx.roles.includes('manager')
		? await ctx.store.rpc('withheld_submissions', {p_journal: ctx.journal.id}) : [];
	const late = papers.reduce((n, p) => n + (p.need?.late ?? 0), 0);
	// Said at the top where manuscripts depend on a service that is not there
	const service = await automationOn(ctx)
		? await ctx.store.rpc('screening_service', {p_journal: ctx.journal.id}) : null;
	const shown = papers.filter((p) => !filter ? !FINISHED.includes(p.shown)
		: filter === 'all' ? true : filter === 'late' ? p.need?.late : p.shown === filter);
	const stop = (key) => {
		const count = papers.filter((p) => p.shown === key).length;
		return h('li', {}, h('a', {href: filter === key ? '#/editor' : `#/editor/stage/${key}`,
			'aria-current': filter === key ? 'true' : null, class: count ? '' : 'none'},
			h('strong', {}, String(count)), h('span', {}, STATUS[key])));
	};

	const handled = new Map((await ctx.store.select('handling')).map((x) => [x.submission_id, x.editor_id]));
	const atRisk = ctx.journal.pipeline?.checks ? await riskList(ctx, papers) : null;
	const list = h('ul', {class: 'rows'}, shown.map((p, index) => {
		const round = p.reviews.filter((a) => a.round === p.round);
		const sent = round.filter((a) => a.status === 'submitted').length;
		const waiting = LIVE.includes(p.status) ? round.filter((a) => OPEN.includes(a.status)).length : 0;
		return h('li', {hidden: index >= PAGE,
			'data-find': `${p.title} ${p.names.join(' ')} ${p.manuscript_number ?? ''}`.toLocaleLowerCase(),
			'data-mine': handled.get(p.id) === ctx.person.id ? 'yes' : null},
			h('a', {class: 'title', dir: 'auto', href: `#/editor/${p.id}`}, p.title),
			statusMark(p.shown),
			LIVE.includes(p.status) && stateMark(p.checks),
			turn(whose(p)),
			p.need && h('span', {class: p.need.late ? 'need late' : 'need'}, p.need.text),
			h('p', {class: 'muted', dir: 'auto'},
				`${p.manuscript_number ? `${p.manuscript_number}. ` : ''}${p.names.join(', ')}. Started ${day(p.created_at)}. ${sent} ${sent === 1 ? 'review' : 'reviews'} in, ${waiting} awaited.`));
	}));
	const none = h('p', {class: 'empty', hidden: shown.length > 0});
	let limit = PAGE;
	const more = h('button', {type: 'button', class: 'quiet', onclick: () => {
		limit += PAGE;
		sift();
	}}, 'Show more');
	const sift = () => {
		const words = search.value.toLocaleLowerCase();
		let found = 0;
		for (const row of list.children) {
			const match = row.dataset.find.includes(words) && (!mine.checked || row.dataset.mine);
			found += match ? 1 : 0;
			row.hidden = !match || found > limit;
		}
		none.hidden = found > 0;
		none.textContent = words || mine.checked || filter
			? `No manuscripts match.${filter ? '' : ' Finished ones are listed separately.'}`
			: 'No manuscripts need you.';
		// Coming back from a manuscript keeps the search
		ctx.memory.search = search.value;
		ctx.memory.mine = mine.checked;
		more.hidden = found <= limit;
	};
	const search = h('input', {type: 'search', oninput: sift, value: ctx.memory.search ?? ''});
	const mine = h('input', {type: 'checkbox', onchange: sift});
	mine.checked = Boolean(ctx.memory.mine);
	sift();

	return [
		h('h1', {}, 'Editorial desk'),
		tabs('#/editor'),
		h('ul', {class: 'stops', 'aria-label': 'Manuscripts by stage. Choose one to filter the list.'}, STOPS.map(stop)),
		atRisk,
		late > 0 && h('p', {class: 'alert'}, h('span', {'aria-hidden': 'true'}, '⚠ '),
			h('a', {href: '#/editor/stage/late'}, `${late} ${late === 1 ? 'review is' : 'reviews are'} late`)),
		serviceProblems(service).map((text) => h('p', {class: 'alert'}, text, ' ',
			h('a', {href: '#/editor/automation'}, 'Automatic steps'))),
		withheld.length > 0 && h('p', {class: 'alert'},
			`${withheld.length} open ${withheld.length === 1 ? 'manuscript is' : 'manuscripts are'} withheld from some staff because of conflicts of interest.`,
			withheld.some((w) => w.staff_available === 0)
				&& ' At least one has nobody who can handle it: a manager without a conflict must add an editor.'),
		h('div', {class: 'find'}, field('Find by title or author', search, 'A manuscript number works too.'),
			h('label', {class: 'check'}, mine, 'Only those I handle'),
			h('p', {}, filter
				? h('a', {href: '#/editor'}, 'Show open manuscripts')
				: h('a', {href: '#/editor/stage/all'}, 'Show finished ones too'))),
		none,
		list,
		more,
	];
}

/** Who has to act next, seen from the editorial desk */
function whose(paper) {
	if (paper.need) return 'Your move';
	if (paper.shown === 'revisions_requested') return 'With the authors';
	if (paper.shown === 'accepted' && proofWaiting(paper, paper.proof)) return 'With the authors';
	if (LIVE.includes(paper.status) && paper.checks?.state === 'reading') return 'Being checked';
	return LIVE.includes(paper.status) ? 'With reviewers' : null;
}

/** What the editor can do next on one manuscript */
function nextStep(paper, unchecked, proofStatus) {
	const jump = (id, label) => h('button', {type: 'button', onclick: () => goTo(id)}, label);
	const need = paper.need;
	if (need?.late) {
		return step(`${need.text}. Give more time, or cancel and ask someone else.`,
			{urgent: true, action: jump('reviewers', 'See the reviewers')});
	}
	if (paper.shown === 'accepted') return proofStep(paper.proof, proofStatus, jump);
	if (need?.rank === 2) return step('The reviews are in.', {action: jump('decide', 'Write the decision')});
	if (need?.checks) return step(`${need.text}.`, {action: jump('checks', 'See the checks')});
	if (LIVE.includes(paper.status) && paper.checks?.state === 'reading') {
		return step('The automated checks are reading it.', {waiting: true, action: jump('checks', 'See the checks')});
	}
	if (need) {
		return step(unchecked ? `${need.text}. Check it at the desk first.` : `${need.text}.`,
			{action: [unchecked && jump('screen', 'Go to the desk check'), jump('invite', 'Choose a reviewer')]});
	}
	if (paper.shown === 'revisions_requested') {
		return step('Waiting for the authors’ revised version.', {waiting: true});
	}
	if (LIVE.includes(paper.status)) {
		const open = paper.reviews.filter((a) => OPEN.includes(a.status)).sort((a, b) => a.due_date - b.due_date);
		if (!open.length) return step('It passed the automated checks; reviewers are being asked.', {waiting: true});
		return step(`Waiting for ${open.length} ${open.length === 1 ? 'review' : 'reviews'}. The next is due ${day(open[0].due_date)}.`,
			{waiting: true});
	}
	return step({published: 'Published.', rejected: 'Closed: not accepted.', withdrawn: 'The authors withdrew it.'}[paper.shown],
		{waiting: true});
}

/** What is recorded of a reviewer's undertaking not to look for public versions */
function undertakingLine(ctx, a, given) {
	const agreed = given.filter((u) => u.assignment_id === a.id && u.agreed_at >= a.invited_at)
		.sort((x, y) => x.agreed_at - y.agreed_at).at(-1);
	if (agreed) {
		return h('p', {class: 'muted'}, `Agreed on ${day(agreed.agreed_at)}: “${agreed.wording}”`);
	}
	return a.status === 'accepted' && ctx.journal.review_model === 'double_anonymous' && ctx.journal.preprints
		&& h('p', {class: 'muted'}, 'Has not yet agreed to the undertaking about preprints; the review cannot be sent without it.');
}

function reviewerRow(ctx, paper, a, review, name, declared, given, automatic) {
	const live = OPEN.includes(a.status) && LIVE.includes(paper.status);
	const WORDS = {declined: 'Declined', cancelled: 'Cancelled', recused: 'Declared a conflict of interest',
		closed: 'Closed before it was finished'};
	const date = h('input', {type: 'date', required: true, min: dayFromNow(0), value: isoDay(a.due_date)});
	return h('li', {},
		h('strong', {}, name),
		// An editor-in-chief who has not assessed yet is not shown what was sent
		h('p', {}, a.status === 'submitted' ? (review ? `Review received. Recommends: ${RECOMMENDATION[review.recommendation]}`
			: 'Review received. Not shown to you yet.')
			: live ? [a.status === 'invited' ? 'Invited, no answer yet. ' : 'Reviewing. ', due(a.due_date)]
				: `${WORDS[a.status] ?? 'Closed'}. Due date was ${day(a.due_date)}.`),
		automatic && h('p', {class: 'muted'}, automatic.expired_at && a.status === 'cancelled'
			? 'Invited by the journal, which ended the invitation.' : 'Invited by the journal.'),
		undertakingLine(ctx, a, given),
		declared && a.status === 'submitted' && h('p', {class: 'late'},
			'This reviewer then declared a conflict. The authors will not be sent these comments.'),
		review && [h('p', {class: 'prose', dir: 'auto'}, review.comments_to_author),
			answerList(review.answers),
			review.comments_to_editor && h('p', {class: 'prose muted', dir: 'auto'}, `Private note: ${review.comments_to_editor}`)],
		live && h('details', {class: 'change', open: daysLeft(a.due_date) < 0},
			h('summary', {}, 'Change the date or cancel'),
			h('div', {class: 'controls'},
			field(`New due date for ${name}`, date),
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Change due date for ${name}`,
				onclick: () => ctx.attempt(() => ctx.store.rpc('change_due_date',
					{p_assignment: a.id, p_due: date.value}), {done: 'Due date changed.'})}, 'Change date'),
			h('button', {type: 'button', class: 'quiet', 'aria-label': `Cancel request to ${name}`, onclick: () => ctx.confirm(
				`Cancel the request to ${name} for “${paper.title}”? They will lose access to it.`, 'Cancel request',
				() => ctx.attempt(() => ctx.store.rpc('cancel_assignment', {p_assignment: a.id}),
					{done: 'Request cancelled.'}))}, 'Cancel request'))));
}

const OUTCOME = {accept: 'Accept', revisions: 'Ask for revisions', reject: 'Do not accept'};

function decisionForm(ctx, paper, received, templates) {
	const now = new Set(paper.reviews.filter((a) => a.round === paper.round).map((a) => a.id));
	const choices = paper.status === 'revisions_requested' ? ['reject'] : Object.keys(OUTCOME);
	const prepared = (choice) => fillLetter(wordingFor(templates, choice),
		{number: paper.manuscript_number, journal: ctx.journal.name});
	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const choice = data.get('decision');
		const left = unfinished(data.get('letter'));
		if (left) {
			ctx.attempt(async () => {
				throw new Error(`the letter to the authors still says ${left}; write your words there, or take it out`);
			}, {stay: true});
			return;
		}
		const waiting = paper.reviews.filter((a) => OPEN.includes(a.status)).length;
		ctx.confirm(`Record “${OUTCOME[choice]}” for “${paper.title}”? The authors will see your letter and the reviewers’ comments.${waiting
			? ` ${waiting} unfinished review ${waiting === 1 ? 'request' : 'requests'} will be closed.` : ''}`,
			'Record decision',
			() => ctx.attempt(() => ctx.store.rpc('record_decision', {
				p_submission: paper.id, p_expected_version: paper.version,
				p_decision: choice, p_letter: data.get('letter'),
				// The reviews on this screen; a newer one blocks the decision
				p_reviews_seen: received.map((r) => r.assignment_id).filter((id) => now.has(id)),
				p_requests_seen: paper.reviews.filter((a) => OPEN.includes(a.status)).map((a) => a.id)}),
			{done: 'Decision recorded.', draft}));
	}},
		field('Decision', h('select', {name: 'decision', required: true, onchange: () => {
			const choice = form.elements.decision.value;
			const letter = form.elements.letter;
			// Never over the editor's own words: only an empty box or an untouched draft
			if (!choice || (letter.value.trim() && !choices.some((c) => letter.value === prepared(c)))) return;
			letter.value = prepared(choice);
			draft.save();
		}},
			h('option', {value: ''}, 'Choose one'),
			choices.map((value) => h('option', {value}, OUTCOME[value]))),
			'Asking for revisions ends this round. The authors can then send a new version.'),
		field('Letter to the authors', h('textarea', {name: 'letter', rows: 8, required: true, maxlength: 50000, dir: 'auto'}),
			'Choosing a decision fills in the journal’s letter. Saved in this browser as you type. The authors also see the reviewers’ comments, without names.'),
		h('button', {type: 'submit'}, 'Record decision'));
	draft = ctx.keepDraft(form, `decision.${paper.id}.${paper.round}`);
	return form;
}

function handlingChoice(ctx, id, people, conflicts, handling) {
	const excluded = new Set(conflicts.map((c) => c.user_id));
	const staff = new Map(people.filter((p) => p.role !== 'reviewer' && !excluded.has(p.user_id))
		.map((p) => [p.user_id, p.name ?? p.email]));
	const select = h('select', {onchange: () => ctx.attempt(() => ctx.store.rpc('assign_editor',
		{p_submission: id, p_editor: select.value || null}), {done: 'Handling editor saved.'})},
		h('option', {value: ''}, 'Nobody yet'),
		[...staff].map(([value, label]) => h('option', {value}, label)));
	select.value = handling?.editor_id ?? '';
	return field('Handling editor', select);
}

/** Which section a manuscript is for, and its keywords */
function classification(ctx, paper, sections) {
	const now = sections.find((x) => x.id === paper.section_id);
	const words = paper.keywords.join(', ');
	// Fixed at the decision, like the title and abstract
	const editable = LIVE.includes(paper.status);
	if (!editable) {
		return [now && h('p', {dir: 'auto'}, `Section: ${now.name}`), words && h('p', {dir: 'auto'}, `Keywords: ${words}`)];
	}
	const fields = classFields(sections, paper);
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(() => ctx.store.rpc('classify', {p_submission: paper.id, ...fields.read(form)}), {done: 'Saved.'});
	}}, fields.view, h('button', {type: 'submit', class: 'quiet'}, sections.length ? 'Save section and keywords' : 'Save keywords'));
	return form;
}

function publishForm(ctx, paper, files, fullText, rules, proofStatus, preview = null) {
	const automatic = Boolean(rules?.on_publication);
	// Only the full text made from the version being published goes out with it
	const saved = fullText && fullText.round === paper.round;
	let draft;
	const ready = files.find((f) => f.kind === 'published');
	const file = h('input', {type: 'file', accept: ACCEPT});
	/** What PubMed Central would still need, with what is typed below taken as it stands */
	const missing = () => {
		if (!preview) return [];
		const typed = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, String(value).trim() || null]));
		const {volume, issue, first_page: firstPage, last_page: lastPage, elocation_id: number, doi, licence} = typed;
		return publishingGaps({journal: ctx.journal, hasPdf: ready?.extension === 'pdf',
			article: {...preview, volume, issue, first_page: firstPage, last_page: lastPage, elocation_id: number, doi, licence}});
	};
	const gaps = h('div', {class: 'gaps', role: 'status', 'aria-live': 'polite'});
	const showGaps = () => {
		let found;
		try {
			found = missing();
		} catch {
			found = null;
		}
		gaps.replaceChildren(...(found === null || !preview ? []
			: found.length ? [h('p', {class: 'late'}, `Not ready for PubMed Central: ${found.length} required ${found.length === 1 ? 'item is' : 'items are'} missing. They cannot be added after publication.`),
				h('ul', {}, found.map((words) => h('li', {dir: 'auto'}, words))),
				h('p', {class: 'muted'}, 'Add the full text with the link above, and fill in the volume, pages and licence here. What belongs to the whole journal (ISSN, publisher, copyright holder) is set under “Journal and website”. A journal that does not apply to PubMed Central may publish as it is.')]
			: [h('p', {class: 'note'}, 'PubMed Central: nothing required is missing from this article.')]));
	};
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const details = Object.fromEntries(new FormData(form));
		if (file.files.length) {
			ctx.attempt(async () => {
				throw new Error('you chose a file but did not upload it; upload it first, or reload to drop it');
			}, {stay: true});
			return;
		}
		const lacking = missing();
		const summary = [`Publish \u201c${paper.title}\u201d?`,
			`File: the uploaded ${ready.extension.toUpperCase()}${ready.extension === 'pdf' ? '' : ' (Google Scholar reads PDF only)'}.`,
			`Volume ${details.volume || 'none'}, issue ${details.issue || 'none'}, ${details.elocation_id
				? `article number ${details.elocation_id}` : `pages ${details.first_page || '?'} to ${details.last_page || '?'}`}.`,
			`DOI: ${details.doi || (automatic ? 'given by the journal’s pattern' : 'none')}. Licence: ${details.licence}.`,
			saved ? 'The saved full text is published with it.' : 'No full text is saved.',
			proofStatus.approved ? `The authors approved proof ${proofStatus.number}.`
				: 'The authors have not approved a proof of it as it stands; your reason is recorded.',
			lacking.length ? `Not ready for PubMed Central: ${lacking.join(' ')} None of this can be added afterwards.` : '',
			'These cannot be changed afterwards, except by a public correction.'].filter(Boolean).join(' ');
		ctx.confirm(summary, 'Publish article', () => ctx.attempt(() => ctx.store.rpc('publish',
			{p_submission: paper.id, p_expected_version: paper.version, p_details: JSON.stringify(details)}),
		{done: ctx.automation ? 'Published. It is now on the journal’s website.' : 'Published. Download the website again and upload it to your host.', draft}));
	}},
		h('div', {class: 'pair'},
			field('Volume (optional)', h('input', {name: 'volume', maxlength: 20})),
			field('Issue (optional)', h('input', {name: 'issue', maxlength: 20})),
			field('First page (optional)', h('input', {name: 'first_page', maxlength: 20})),
			field('Last page (optional)', h('input', {name: 'last_page', maxlength: 20})),
			field('Article number (optional)', h('input', {name: 'elocation_id', maxlength: 20}),
				'Instead of page numbers, for example e12.')),
		field('DOI (optional)', h('input', {name: 'doi', placeholder: '10.1234/abcd'}),
			automatic ? `Left empty, the journal gives one under ${rules.prefix}. A DOI is never changed.`
				: 'A DOI is never changed. It is registered only when it is sent to Crossref.'),
		field('Licence', h('input', {name: 'licence', required: true,
			value: paper.proof?.content?.licence ?? 'CC BY 4.0', maxlength: 60})),
		field('Reason for publishing without the authors’ approval', h('textarea', {name: 'proof_reason', rows: 2,
			maxlength: 1000, dir: 'auto', required: !proofStatus.approved}),
		proofStatus.approved
			? `Leave empty: the authors approved proof ${proofStatus.number}. If you change the licence, that approval no longer covers the article and a reason is needed.`
			: 'Needed because the authors have not approved a proof of the article as it now stands. Recorded in the decision record.'),
		gaps,
		h('button', {type: 'submit', disabled: !ready}, 'Publish article'));
	// Kept while a file is uploaded or the page is redrawn
	draft = ctx.keepDraft(form, `publish.${paper.id}`);
	form.addEventListener('input', showGaps);
	showGaps();
	return h('section', {},
		h('h2', {}, 'Publish'),
		h('p', {}, h('a', {href: `#/editor/${paper.id}/fulltext`}, 'Full text and PDF layout'), ' ',
			h('span', {class: 'muted'}, saved ? 'Full text saved.'
				: fullText ? 'The saved full text is for an earlier version.'
					: 'Optional: make the web text and the PDF from the author’s Word file.')),
		h('div', {class: 'upload'},
			field(ready ? 'Replace the published file' : 'File readers will download', file,
				ready ? `A ${ready.extension.toUpperCase()} file is ready.` : 'Upload the final version first. Google Scholar reads PDF.'),
			h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
				() => addFile(ctx.store, paper.id, 'published', file.files[0]), {done: 'File saved.'})}, 'Upload published file')),
		form);
}

/** The boxes for what a notice needs to be an article of its own */
function noticeFields(article, rules) {
	const text = (name, label, more = {}, hint = null) => field(label, h('input', {name, maxlength: 20, ...more}), hint);
	return [
		field('Who signs the notice', h('select', {name: 'signed'},
			h('option', {value: ''}, 'Not recorded'), h('option', {value: 'article'}, 'The authors of the article'),
			h('option', {value: 'listed'}, 'The people listed below'))),
		field('People who sign it (if listed)', h('textarea', {name: 'people', rows: 2, maxlength: 20000, dir: 'auto'}),
			'One a line: full name | family name | given names | affiliation | ORCID. Only the full name is needed; indexes ask for the family name.'),
		h('div', {class: 'pair'}, text('volume', 'Volume of the notice'), text('issue', 'Issue of the notice'),
			text('first_page', 'First page of the notice'), text('last_page', 'Last page of the notice'),
			text('elocation_id', 'Article number of the notice', {}, 'Instead of pages, for example e0012.')),
		text('doi', 'DOI of the notice', {maxlength: 300, placeholder: '10.1234/abcd'},
			rules?.on_publication ? `Left empty, the journal gives one under ${rules.prefix}.`
				: 'Its own DOI, not the article’s.'),
		// Not filled in for the editor: what a notice states is permanent
		text('licence', 'Licence of the notice', {maxlength: 200, placeholder: 'CC BY 4.0'},
			article?.licence ? `The article’s own licence is ${article.licence}.` : null),
	];
}

/** What those boxes hold, as the database takes it */
function noticeDetails(data) {
	const details = Object.fromEntries(['doi', 'volume', 'issue', 'first_page', 'last_page', 'elocation_id', 'licence']
		.map((name) => [name, data.get(name).trim()]));
	if (data.get('signed') === 'article') details.authors = 'article';
	if (data.get('signed') === 'listed') {
		details.authors = data.get('people').split('\n').map((line) => line.split('|').map((x) => x.trim()))
			.filter(([name]) => name)
			.map(([name, family = '', given = '', affiliation = '', orcid = '']) =>
				({name, family_name: family, given_names: given, affiliation, orcid}));
		if (!details.authors.length) throw new Error('list who signs the notice, or choose another answer');
	}
	return JSON.stringify(details);
}

/** One published notice, with the boxes for what it still lacks */
function noticeView(ctx, paper, notice, article) {
	const place = notice.elocation_id ? `article number ${notice.elocation_id}`
		: notice.first_page && `page ${notice.first_page}${notice.last_page ? `–${notice.last_page}` : ''}`;
	const stated = [notice.doi && `DOI ${notice.doi}`, notice.volume && `volume ${notice.volume}`,
		notice.issue && `issue ${notice.issue}`, place, notice.licence && `licence ${notice.licence}`,
		notice.author_details?.length && `signed by ${notice.author_details.map((a) => a.name).join(', ')}`].filter(Boolean);
	const missing = !notice.doi || !notice.volume || !place || !notice.licence || !notice.author_details?.length;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.confirm('Add these details to the published notice? What a notice states cannot be changed afterwards.',
			'Add details', () => ctx.attempt(() => ctx.store.rpc('complete_notice',
				{p_submission: paper.id, p_notice: notice.id, p_details: noticeDetails(data)}), {done: 'Details added.'}));
	}},
		// Adding details gives no DOI by itself, so no promise of one is shown
		noticeFields(article, null),
		h('button', {type: 'submit', class: 'quiet'}, 'Add these details'));
	return [
		h('p', {class: 'prose note', dir: 'auto'}, `${NOTICE_WORDS[notice.kind] ?? notice.kind}, ${day(notice.published_at)}: ${notice.body}`),
		stated.length > 0 && h('p', {class: 'muted', dir: 'auto'}, `${stated.join('; ')}.`),
		missing && h('details', {}, h('summary', {}, `Add missing details of this ${NOTICE_WORDS[notice.kind] ?? notice.kind}`), form),
	];
}

/** How a kind of notice reads in a sentence */
const NOTICE_WORDS = {correction: 'correction', retraction: 'retraction', expression_of_concern: 'expression of concern'};

function noticeForm(ctx, paper, notices, article, rules) {
	const views = notices.map((n) => noticeView(ctx, paper, n, article));
	if (notices.some((n) => n.kind === 'retraction')) {
		return h('section', {}, h('p', {class: 'late'}, 'This article has been retracted.'), views);
	}
	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const kind = data.get('kind');
		const words = NOTICE_WORDS[kind] ?? kind;
		ctx.confirm(`Publish this ${words} for \u201c${paper.title}\u201d? It is public and cannot be removed, and its details cannot be changed.`,
			`Publish ${words}`, () => ctx.attempt(() => ctx.store.rpc('post_notice',
				{p_submission: paper.id, p_kind: kind, p_body: data.get('body'), p_details: noticeDetails(data)}),
			{done: ctx.automation ? 'Notice published. It is now on the journal’s website.' : 'Notice published. Download the website again and upload it to your host.', draft}));
	}},
		field('Kind of notice', h('select', {name: 'kind'},
			h('option', {value: 'correction'}, 'Correction'), h('option', {value: 'retraction'}, 'Retraction'),
			h('option', {value: 'expression_of_concern'}, 'Expression of concern'))),
		field('What readers should know', h('textarea', {name: 'body', rows: 4, required: true, maxlength: 5000, dir: 'auto'})),
		h('details', {}, h('summary', {}, 'Details for indexes (DOI, pages, authors, licence)'),
			h('p', {class: 'muted'}, 'Crossref and PubMed Central treat a notice as an article of its own. What you leave empty is reported as missing.'),
			noticeFields(article, rules)),
		h('button', {type: 'submit', class: 'quiet'}, 'Publish notice'));
	draft = ctx.keepDraft(form, `notice.${paper.id}`);
	return h('section', {}, h('h2', {}, 'Correct, retract or express concern'), views, form);
}

/** An editor's correction of the language details, until the article is published */
function languageCorrection(ctx, paper, said) {
	if (!(LIVE.includes(paper.status) || paper.shown === 'accepted')) return null;
	const key = `languages.${paper.id}.${paper.round}`;
	let draft;
	const spoken = languageFields(said, {kept: ctx.savedDraft(key).transLanguage?.length,
		title: 'Correct the language details', note: 'Reviewers see what you save here.',
		action: h('p', {}, h('button', {type: 'submit', class: 'quiet'}, 'Save language details'))});
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(async () => ctx.store.rpc('correct_languages',
			{p_submission: paper.id, p_expected_version: paper.version, ...spoken.read()}),
		{done: 'Language details saved.', draft});
	}}, spoken.view);
	draft = ctx.keepDraft(form, key);
	spoken.refresh();
	return form;
}

export async function editorPaper(ctx, id) {
	const open = await desk(ctx);
	const paper = open.find((p) => p.id === id);
	if (!paper) {
		return [h('h1', {}, 'Manuscript not available'),
			h('p', {}, 'It may not exist, or a conflict of interest hides it from you.'),
			h('a', {href: ctx.memory.desk}, 'Back to the editorial desk')];
	}
	const canInvite = LIVE.includes(paper.status);
	const [statement] = await ctx.store.select('statements', {submission_id: id});
	const sections = await ctx.store.select('sections', {journal_id: ctx.journal.id});
	const talk = await discussion(ctx, id, 'editors');
	const templates = await ctx.store.select('decision_templates', {journal_id: ctx.journal.id});
	const screenings = await ctx.store.select('screenings', {submission_id: id});
	const reports = await ctx.store.select('check_reports', {submission_id: id});
	const given = await ctx.store.select('review_undertakings', {submission_id: id});
	const stated = statementsFor(await ctx.store.select('declarations', {submission_id: id}), paper.round);
	const kept = await ctx.store.select('editor_notes', {submission_id: id});
	const said = languagesFor(await ctx.store.select('manuscript_languages', {submission_id: id}), paper.round);
	const [fullText] = await ctx.store.select('full_texts', {submission_id: id});
	const [people, [handling], notices] = await Promise.all([
		ctx.store.rpc('journal_people', {p_journal: ctx.journal.id}),
		ctx.store.select('handling', {submission_id: id}),
		ctx.store.select('article_notices', {submission_id: id}),
	]);
	const [[article], [doiRules]] = await Promise.all([ctx.store.select('articles', {submission_id: id}),
		ctx.store.select('doi_settings', {journal_id: ctx.journal.id})]);
	const [authors, files, reviews, decisions, choices, conflicts, log, replies] = await Promise.all([
		ctx.store.select('submission_authors', {submission_id: id}),
		ctx.store.select('files', {submission_id: id}),
		Promise.all(paper.reviews.map((a) => ctx.store.select('reviews', {assignment_id: a.id}))),
		ctx.store.select('decisions', {submission_id: id}),
		ctx.store.rpc('reviewer_choices', {p_submission: id}),
		ctx.store.select('conflicts', {submission_id: id}),
		ctx.roles.includes('manager') ? ctx.store.select('audit_log', {submission_id: id}) : [],
		ctx.store.select('revisions', {submission_id: id}),
	]);
	const appendices = await ctx.store.select('appendices', {submission_id: id});
	// The article as publication would make it, to say what PubMed Central would still need
	const preview = paper.shown === 'accepted' ? await ctx.store.rpc('article_preview', {p_submission: id}).catch(() => null) : null;
	const checks = await editorChecks(ctx, paper);
	const automatic = checks ? await ctx.store.select('automatic_invitations', {submission_id: id}) : [];
	const rows = (list) => h('ul', {class: 'rows'}, list.map((a) => reviewerRow(ctx, paper, a,
		received.find((x) => x.assignment_id === a.id), nameOf(a.reviewer_id), declared.has(a.reviewer_id),
		given, automatic.find((x) => x.assignment_id === a.id && x.invited_at.getTime() === a.invited_at.getTime()))));
	const thisRound = paper.reviews.filter((a) => a.round === paper.round);
	const earlier = paper.reviews.filter((a) => a.round < paper.round);
	const others = conflicts.filter((c) => c.reason === 'declared' && c.user_id !== ctx.person.id);
	const received = reviews.flat();
	const declared = new Set(conflicts.filter((c) => c.reason === 'declared').map((c) => c.user_id));
	const nameOf = (userId) => choices.find((c) => c.user_id === userId)?.full_name ?? 'Someone outside the reviewer list';
	const current = decisions.filter((d) => !d.withdrawn_at).sort((a, b) => b.decided_at - a.decided_at)[0];

	// Whom the authors suggested or opposed, by address or name
	const notes = latestNotes(kept);
	const reviewerOf = (userId) => ({name: choices.find((c) => c.user_id === userId)?.full_name,
		email: people.find((p) => p.user_id === userId && p.role === 'reviewer')?.email});
	const asked = (userId) => {
		if (namedIn(notes?.opposed, reviewerOf(userId))) return 'the authors ask that they do not review';
		return namedIn(notes?.suggested, reviewerOf(userId)) ? 'suggested by the authors' : null;
	};
	const labelled = (c) => {
		const why = [c.problem, asked(c.user_id)].filter(Boolean).join('; ');
		return why ? `${c.full_name} (${why})` : c.full_name;
	};
	const send = (data) => ctx.attempt(() => ctx.store.rpc('invite_reviewer', {
		p_submission: id, p_reviewer: data.get('reviewer'), p_due: data.get('due')}),
	{done: 'Invitation recorded.'});
	const reviewer = h('select', {name: 'reviewer', required: true},
		h('option', {value: ''}, 'Choose a reviewer'),
		choices.map((c) => h('option', {value: c.user_id, disabled: Boolean(c.problem)}, labelled(c))));
	// Ranked from the requests and reviews on the manuscripts this editor can open
	const found = canInvite && suggestReviewers({paper, authors, choices, people, notes,
		expertise: await ctx.store.select('reviewer_expertise', {journal_id: ctx.journal.id}),
		assignments: open.flatMap((p) => p.reviews), reviews: await ctx.store.select('reviews')});
	const invite = h('form', {class: 'inline', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(invite);
		const opposed = namedIn(notes?.opposed, reviewerOf(data.get('reviewer')));
		if (!opposed) send(data);
		else {
			ctx.confirm(`The authors ask that ${reviewerOf(data.get('reviewer')).name} does not review this manuscript${
				opposed.reason ? `: “${opposed.reason}”` : ''}. You decide. Invite anyway?`, 'Invite anyway',
			() => send(data));
		}
	}},
		field('Reviewer', reviewer),
		field('Review due', h('input', {type: 'date', name: 'due', required: true,
			min: dayFromNow(0), value: dayFromNow(21)})),
		h('button', {type: 'submit'}, 'Invite reviewer'));

	// The last version that was reviewed: those who reported on it and may still be asked
	const reported = canInvite ? earlier.filter((a) => a.status === 'submitted') : [];
	const lastRound = Math.max(0, ...reported.map((a) => a.round));
	const again = reported.filter((a) => a.round === lastRound
		&& choices.some((c) => c.user_id === a.reviewer_id && !c.problem)
		&& !thisRound.some((b) => b.reviewer_id === a.reviewer_id)
		&& !namedIn(notes?.opposed, reviewerOf(a.reviewer_id))).map((a) => a.reviewer_id);
	const inviteAgain = again.length > 0 && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => {
		const due = invite.elements.due;
		if (!due.reportValidity()) return;
		ctx.confirm(`Ask ${again.map(nameOf).join(' and ')} to review version ${paper.round}, due ${day(new Date(due.value))}?`,
			'Send invitations', () => ctx.attempt(async () => {
				for (const userId of again) {
					await ctx.store.rpc('invite_reviewer', {p_submission: id, p_reviewer: userId, p_due: due.value});
				}
			}, {done: 'Invitations recorded.'}));
	}}, `Invite the ${again.length === 1 ? 'reviewer' : `${again.length} reviewers`} of version ${lastRound} again`));

	const cleaned = h('input', {type: 'file', accept: ACCEPT});
	const revisable = ['accepted', 'rejected', 'revisions_requested'].includes(paper.status) && paper.shown !== 'published';

	const proofs = await ctx.store.select('proofs', {submission_id: id});
	const pipeline = await editorPipeline(ctx, paper, {assignments: paper.reviews, conflicts, proofs,
		published: paper.shown === 'published'});
	const early = await preprintRecords(ctx, id);
	const answering = await appealStanding(ctx, early);
	// Whether the newest proof still shows the article, which the database works out
	const proofStatus = paper.shown === 'accepted'
		? await ctx.store.rpc('proof_status', {p_submission: id}) : null;

	const names = authors.sort((a, b) => a.position - b.position).map((a) => a.full_name).join(', ');
	const heading = (text, id) => h('h2', {id}, text);

	const work = [
		h('p', {class: 'by', dir: 'auto'}, names),
		h('p', {class: 'prose', dir: 'auto'}, paper.abstract),
		languagesView(said),
		languageCorrection(ctx, paper, said),
		notesView(kept) && h('details', {class: 'for-editor', open: paper.status === 'submitted'},
			h('summary', {}, 'From the authors, for editors only'), notesView(kept)),
		replies.sort((a, b) => b.round - a.round).map((r) => [
			heading(`The authors\u2019 reply with version ${r.round}`),
			h('p', {class: 'prose', dir: 'auto'}, r.response)]),
		checks?.view,
		pipeline?.view,
		assistantSection(ctx, {paper, authors, files, stated, fullText, reports}),
		screeningSection(ctx, paper, authors, stated, screenings),
		editorPreprint(ctx, paper, early, {reports, answering, authors, rules: doiRules}),
		heading(paper.round > 1 ? `Reviewers of version ${paper.round}` : 'Reviewers', 'reviewers'),
		thisRound.length === 0 && empty('No reviewer has been invited for this version yet.'),
		rows(thisRound),
		earlier.length > 0 && h('details', {}, h('summary', {}, 'Reviews of earlier versions'), rows(earlier)),
		ctx.roles.includes('manager') && others.length > 0 && [heading('Declared conflicts'),
			h('ul', {class: 'rows'}, others.map((c) => h('li', {}, `${nameOf(c.user_id)}, ${day(c.recorded_at)} `,
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
					`Lift the conflict declared by ${nameOf(c.user_id)} on \u201c${paper.title}\u201d? Do this only if it was recorded by mistake.`,
					'Lift conflict',
					() => ctx.attempt(() => ctx.store.rpc('lift_conflict', {p_submission: id, p_user: c.user_id}),
						{done: 'Conflict lifted.'}))}, `Lift: ${nameOf(c.user_id)}`))))],
		canInvite && h('section', {id: 'invite'}, heading('Invite a reviewer'),
			early.preprint && ctx.journal.review_model === 'double_anonymous' && h('p', {class: 'alert'},
				'A public preprint of this manuscript names its authors. Reviewers undertake not to look for it when they accept; one may still come across it.'),
			inviteAgain,
			invite,
			suggestionList(found, (userId) => {
				reviewer.value = userId;
				reviewer.focus();
			})),
		current && [heading(`${current.automatic ? 'Returned automatically'
			: current.from_report ? 'Returned with the report of the checks' : 'Decision letter'}, ${day(current.decided_at)}`),
			h('p', {class: 'prose', dir: 'auto'}, current.letter_to_author)],
		canInvite && h('section', {id: 'decide'}, heading('Decide'), pipeline?.reportsHidden
			? h('p', {class: 'note'}, 'Save your assessment first; the reports and the decision then open to you.')
			: decisionForm(ctx, paper, received, templates)),
		paper.status === 'revisions_requested'
			&& [heading('Close this manuscript'), decisionForm(ctx, paper, received, templates)],
		paper.shown === 'accepted' && proofSection(ctx, paper, proofs, proofStatus, authors),
		paper.shown === 'accepted' && h('div', {id: 'publish'},
			publishForm(ctx, paper, files, fullText, doiRules, proofStatus, preview)),
		paper.shown === 'published' && proofs.length > 0
			&& h('p', {}, h('a', {href: `#/editor/${id}/proof`}, 'See the proofs sent to the authors')),
		paper.shown === 'published' && noticeForm(ctx, paper, notices, article, doiRules),
		paper.shown === 'published' && fullText
			&& h('p', {}, h('a', {href: `#/editor/${id}/fulltext`}, 'See the full text and its PDF layout')),
		revisable && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			`Take back the decision on “${paper.title}”? The authors will no longer see it. Reviewers who had not finished must be invited again.`,
			'Take back decision',
			() => ctx.attempt(() => ctx.store.rpc('reopen_decision', {p_submission: id, p_expected_version: paper.version}),
				{done: 'Decision taken back.'}))}, 'Take back this decision')),
		paper.shown === 'published' && h('p', {}, h('a', {href: `#/article/${id}`}, 'See the public article page')),
		talk,
	];

	const particulars = [
		h('section', {}, h('h2', {}, 'Files'),
			fileList(ctx, files),
			editorAppendices(ctx, paper, appendices),
			canInvite && h('details', {}, h('summary', {}, 'Replace the copy reviewers see'),
				field('New copy with names removed', cleaned),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
					() => addFile(ctx.store, id, 'anonymised_manuscript', cleaned.files[0]), {done: 'File saved.'})},
				'Upload copy'))),
		h('section', {}, handlingChoice(ctx, id, people, conflicts, handling)),
		h('section', {}, h('h2', {}, sections.length ? 'Section and keywords' : 'Keywords'), classification(ctx, paper, sections)),
		h('section', {},
			h('details', {open: paper.shown === 'accepted'}, h('summary', {}, 'Author details and statements'),
				h('ul', {class: 'authors'}, authors.map((a) => h('li', {dir: 'auto'}, a.full_name, a.email && ` (${a.email})`,
					a.affiliation && `, ${a.affiliation}`, a.orcid && `, ORCID ${a.orcid}`))),
				h('p', {class: 'prose', dir: 'auto'}, `Competing interests: ${statement?.competing_interests || 'not given'}`),
				h('p', {class: 'prose', dir: 'auto'}, `Funding: ${statement?.funding || 'none stated'}`),
				statementList(stated, authors)),
			log.length > 0 && h('details', {}, h('summary', {}, 'History'),
				h('ol', {class: 'history'}, log.sort((a, b) => a.at - b.at).map((e) =>
					h('li', {}, `${e.action}, ${day(e.at)}`))))),
		h('p', {class: 'danger-zone'}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			`Declare a conflict of interest for “${paper.title}”? You will lose access to it, and this cannot be undone.`,
			'Declare conflict',
			() => ctx.attempt(async () => {
				await ctx.store.rpc('declare_conflict', {p_submission: id});
				location.hash = '#/editor';
			}, {done: 'Conflict recorded.'}))}, 'Declare a conflict of interest')),
	];

	return [
		h('p', {}, h('a', {href: ctx.memory.desk}, 'Editorial desk')),
		h('h1', {class: 'title', dir: 'auto'}, paper.title),
		statusMark(paper.shown),
		paper.manuscript_number && h('p', {class: 'muted'}, `Manuscript ${paper.manuscript_number}`),
		track(paper.shown),
		nextStep(paper, canInvite && !screeningFor(screenings, paper.round)
			&& !paper.reviews.some((a) => a.round === paper.round), proofStatus),
		h('div', {class: 'layout'}, h('div', {}, work), h('aside', {class: 'side', 'aria-label': 'Files and details'}, particulars)),
	];
}
