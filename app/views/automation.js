// The screens of the automatic steps (docs/automation.md): the manager's
// switches, what authors and editors see of a version's checks, the reviewers'
// promise and a reviewer's own place on the list. The database decides who may
// see and do what; these only show it.
import {h, field, day, empty} from '../ui.js';
import {PLEDGE} from '../statements.js';
import {tabs} from './manage.js';

export const CHECK_STATE = {reading: 'Being read by the automated checks', returned: 'Returned for correction',
	passed: 'Passed the automated checks', held: 'Held for an editor'};

/** The journal's switches where automation is on; otherwise null */
export async function automationOn(ctx) {
	if (!ctx.person) return null;
	const [row] = await ctx.store.select('automation', {journal_id: ctx.journal.id});
	return row?.active ? row : null;
}

/** The newest of a manuscript's rows for one version */
export const ofRound = (rows, round) => rows.find((r) => r.round === round) ?? null;

/** Apart from the checks an author or editor runs by hand */
const HEADING = 'The journal’s checks';

export const stateMark = (state) => state && h('span', {class: `status checks-${state.state}`},
	CHECK_STATE[state.state]);

/** What is wrong with the checking service, in words; nothing when all is well */
export function serviceProblems(service) {
	if (!service) return [];
	if (!service.running) {
		return ['The checking service is not running, so manuscripts wait unread. It runs with the journal program on the self-contained server.'];
	}
	return [
		service.model === 'none' && 'No language model is set up on the server. The rules still run, but no manuscript passes by itself unless the server’s settings allow it: the others are held for an editor.',
		service.model === 'unreachable' && `The language model on the server is not answering${
			service.why ? ` (${service.why})` : ''}. Manuscripts wait for it; after the time set on the server they are held for an editor.`,
		service.retraction === false && 'No readable Retraction Watch file is set up, so no manuscript passes by itself unless the server’s settings allow it.',
	].filter(Boolean);
}

const alerts = (problems) => problems.map((text) => h('p', {class: 'alert'}, text));

// --- The manager's switches -------------------------------------------------

const SWITCHES = [
	['auto_return', 'Return failing papers to their authors automatically',
		'Never a rejection. The authors can correct, or say a point does not apply, which sends it to an editor. After three automatic returns an editor decides.'],
	['auto_invite', 'Invite reviewers automatically',
		'The sending author is asked to promise to review at least four other manuscripts and joins your reviewer list.'],
	['return_early', 'Send a rule problem back at once, without waiting for the model',
		'Works with automatic return.'],
	['require_readable', 'Require a Word (.docx) or plain text manuscript',
		'The checks cannot read the text of a PDF, so a PDF can never pass by itself.'],
	['release_reviews', 'Send reports back to authors automatically',
		'With a request for revision, when every report is in and none needs a person. A rejection, a disagreement, an empty report or anything written to the editor is held. The program never accepts or rejects.'],
	['clock', 'Keep dates',
		'Thirty days to review from the first pass, and ten more to publish. Reminders, a backup reviewer when a review looks late, a week for authors to revise (a month for what the checks send back), three days for a second look.'],
	['subject_fallback', 'Ask anyone free when no subject matches', 'Noted in the manuscript’s record.'],
	['nominees', 'Ask authors to name four possible reviewers',
		'Each is e-mailed a link, joins only if they choose to, and never reviews the person who named them or that person’s co-authors.'],
	['approve_reviewers', 'An editor approves a new reviewer before their first automatic invitation',
		'Approve them under People.'],
	['prepare', 'Prepare manuscripts that are ready to publish',
		'The full text from the Word file, a PDF where LibreOffice and Ghostscript are installed, and a proof to the authors with two days to answer. An editor publishes.'],
	['notices', 'Send notices along the way',
		'Manuscript received and published to authors; reviews received to the handling editor, or to every editor who may handle it.'],
];
const NUMBERS = [
	['reviewers', 'Reviewers invited for each manuscript', 1, 6],
	['replace_days', 'Days before an unanswered invitation is replaced', 1, 90],
	['review_days', 'Days a reviewer has for the review', 3, 180],
	['open_limit', 'Most invitations and reviews one reviewer has open at once', 1, 20],
];

/** What a model's points do: one choice, kept as two switches */
const POINTS = [
	['advice', 'Advice only: editors see them, and the rules alone decide'],
	['hold', 'Hold the paper for an editor'],
	['return', 'Return the paper to its authors by themselves'],
];
const pointsChoice = (settings) => (settings.model_advice ? 'advice' : settings.model_returns ? 'return' : 'hold');

function switchForm(ctx, settings, {staff, chief}) {
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const points = form.elements.model_points.value;
		const given = Object.fromEntries([
			['model_advice', points === 'advice'], ['model_returns', points === 'return'],
			...SWITCHES.map(([key]) => [key, form.elements[key].checked]),
			...NUMBERS.map(([key]) => [key, Number(form.elements[key].value)]),
			['standing_reviewer', form.elements.standing_reviewer.value],
			['licence', form.elements.licence.value],
			['first_year', form.elements.first_year.value ? Number(form.elements.first_year.value) : null]]);
		ctx.attempt(() => ctx.store.rpc('save_automation',
			{p_journal: ctx.journal.id, p_settings: JSON.stringify(given)}), {done: 'Automatic steps saved.'});
	}},
		SWITCHES.map(([key, label, hint]) => {
			const box = h('input', {type: 'checkbox', name: key, 'aria-describedby': `auto-${key}`});
			box.checked = settings[key];
			return h('div', {class: 'switch'}, h('label', {class: 'check'}, box, label),
				h('small', {class: 'muted', id: `auto-${key}`}, hint,
					key === 'require_readable' && ctx.journal.preprints
						&& ' While this is on, authors cannot ask for a preprint, which is posted as the PDF manuscript.'));
		}),
		field('A language model’s points', h('select', {name: 'model_points'}, POINTS.map(([value, label]) =>
			h('option', {value, selected: value === pointsChoice(settings)}, label))),
		'No accuracy has been measured for any model. As advice, a paper can pass by itself although the model raised points; one it marks for editors alone still holds the paper.'),
		h('div', {class: 'pair'}, NUMBERS.map(([key, label, least, most]) => field(label,
			h('input', {type: 'number', name: key, required: true, min: least, max: most, value: String(settings[key])})))),
		field('Editor-in-chief who assesses every manuscript', h('select', {name: 'standing_reviewer'},
			h('option', {value: ''}, 'Nobody'),
			staff.map((p) => h('option', {value: p.user_id, selected: p.user_id === chief}, p.name ?? p.email))),
		'Their assessment is kept apart from the reviews and shown to authors under its own name. They see the authors’ names, and other reports only after saving theirs. Never on a manuscript they wrote or declared an interest in. With this set, nothing is accepted without their assessment and as many reviewers’ reports as are invited above.'),
		h('div', {class: 'pair'},
			field('Licence for published articles', h('input', {name: 'licence', maxlength: 60, value: settings.licence ?? ''}),
				'For example CC BY 4.0.'),
			field('Year of the first volume', h('input', {name: 'first_year', type: 'number', min: 1600, max: 2200,
				value: settings.first_year ? String(settings.first_year) : ''}), 'Used to number volumes.')),
		h('button', {type: 'submit'}, 'Save automatic steps'));
	return form;
}

export async function automationPage(ctx) {
	const head = [h('h1', {}, 'Automatic steps'), tabs('#/editor/automation')];
	if (!ctx.automation) {
		return [...head, h('p', {class: 'note'},
			'Automatic steps are available only in the self-contained server edition of the journal, which runs the checks on its own machine. This edition (the browser demo and the hosted service) cannot switch them on. Everything else works as it does.')];
	}
	const [[settings], service] = await Promise.all([
		ctx.store.select('automation', {journal_id: ctx.journal.id}),
		ctx.store.rpc('screening_service', {p_journal: ctx.journal.id})]);
	const manager = ctx.roles.includes('manager');
	const on = Boolean(settings?.active);
	const change = () => ctx.confirm(on
		? 'Switch the automatic steps off? Nothing further is checked, returned or invited by itself. What was recorded stays, and invitations already sent stay open.'
		: 'Switch the automatic steps on? Each manuscript and revision sent from now on is read by the checks on this server. Nothing else happens by itself until you switch it on below.',
	on ? 'Switch off' : 'Switch on', () => ctx.attempt(() => ctx.store.rpc('save_automation',
		{p_journal: ctx.journal.id, p_settings: JSON.stringify({active: !on})}),
	{done: on ? 'Automatic steps are off.' : 'Automatic steps are on.'}));
	const [missing, people, chiefs] = await Promise.all([
		ctx.store.rpc('pipeline_missing', {p_journal: ctx.journal.id}),
		ctx.store.rpc('journal_people', {p_journal: ctx.journal.id}),
		ctx.store.select('standing_reviewers', {journal_id: ctx.journal.id})]);
	const staff = [...new Map(people.filter((p) => p.role !== 'reviewer').map((p) => [p.user_id, p])).values()];
	const preset = () => ctx.confirm('Switch the whole pipeline on? Checks, automatic returns and invitations, one reviewer besides the editor-in-chief, three days to answer an invitation, thirty to review, reports back to authors, dates, named reviewers, preparation for publication and notices; automatic e-mail where the server can send it. Nothing is ever accepted, rejected or published by the program.',
		'Switch everything on', () => ctx.attempt(() => ctx.store.rpc('apply_preset', {p_journal: ctx.journal.id}),
			{done: 'Switched on. Check what is still missing.'}));
	return [...head,
		manager && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: preset}, 'Switch the whole pipeline on')),
		missing.length > 0 && h('div', {class: 'note'}, h('p', {}, 'Still missing:'),
			h('ul', {}, missing.map((text) => h('li', {}, text)))),
		h('p', {}, on ? 'On. Manuscripts sent from now on are read by the checks on this server.'
			: 'Off. The journal works as it always has.'),
		h('h2', {}, 'The checking service'),
		serviceProblems(service).length ? alerts(serviceProblems(service))
			: h('p', {class: 'note'}, service.model === 'ready'
				? 'Running. The language model on the server answers.'
				: 'Running. Whether the language model answers is tried once the automatic steps are on.'),
		manager ? h('p', {}, h('button', {type: 'button', class: on ? 'quiet' : null, onclick: change},
			on ? 'Switch the automatic steps off' : 'Switch the automatic steps on'))
			: empty('Only a manager can change these.'),
		on && !ctx.journal.mail_since && h('p', {class: 'alert'},
			'Automatic e-mail is off, so notices of returns and invitations wait to be sent by hand. Authors and reviewers still see them when they sign in. ',
			h('a', {href: '#/editor/messages'}, 'Messages')),
		on && manager && [h('h2', {}, 'What happens by itself'),
			switchForm(ctx, settings, {staff, chief: chiefs[0]?.user_id})],
		h('p', {class: 'muted prose'}, 'The checks read Word (.docx) and plain text, judge English only and make mistakes; how accurate they or any model are has not been measured. Nothing is rejected automatically, and an editor can overrule any automatic outcome on the manuscript’s page. Papers already with the journal are not read until a new version is sent.'),
	];
}

// --- Authors -----------------------------------------------------------------

/** The files an author may choose, and what is said beside them */
export const readableOnly = (auto) => Boolean(auto?.require_readable);
export const READABLE_ACCEPT = '.docx,.txt';
export const READABLE_HINT = 'Word (.docx) or plain text, up to 5 MB. This journal’s automated checks cannot read the text of a PDF, so a PDF cannot be sent.';

export function checkReadable(auto, ...files) {
	if (readableOnly(auto) && files.some((f) => f?.name && !/\.(docx|txt)$/i.test(f.name))) {
		throw new Error('send the manuscript as a Word (.docx) or plain text file: the automated checks cannot read a PDF');
	}
}

/**
 * The subjects box that goes with the promise to review; filled from the
 * keywords until the author changes it
 * @param {string[]} keywords
 */
export function pledgeFields(keywords = []) {
	const box = h('input', {name: 'subjects', maxlength: 900, dir: 'auto', value: keywords.join(', ')});
	let own = false;
	box.addEventListener('input', () => (own = true));
	return {
		view: field('Subjects you can review (optional)', box,
			'Filled in from your keywords; change them as you like. Up to thirty, separated by commas.'),
		/** When the keywords change */
		follow(text) {
			if (!own) box.value = text;
		},
		/** A draft put back counts as the author's own */
		keep: () => (own = Boolean(box.value)),
		read: () => ({p_words: PLEDGE,
			p_subjects: box.value.split(/[,;،]/).map((w) => w.trim()).filter(Boolean)}),
	};
}

const passage = (p) => h('li', {dir: 'auto'}, h('strong', {}, `${p.where}: `), p.quote);

/**
 * What the authors see of the checks of the version now with the journal
 * @returns {{view: Node[], disputes: () => object[]}}
 */
export function authorChecks(ctx, paper, {state, report, disputes}) {
	if (!state) return null;
	const returned = paper.status === 'revisions_requested' && state.state === 'returned';
	// Once a person has decided, what the checks said is past
	if (!returned && !['submitted', 'under_review'].includes(paper.status)) return null;
	const mine = disputes.filter((d) => d.round === paper.round);
	const boxes = [];
	const items = returned ? report?.report.items ?? [] : [];
	const read = () => boxes.map(([key, box]) => ({key, why: box.value.trim()})).filter((d) => d.why);
	const send = () => ctx.attempt(async () => {
		if (!read().length) throw new Error('say in the box under a point why it does not apply');
		await ctx.store.rpc('dispute_screening', {p_submission: paper.id, p_points: JSON.stringify(read()), p_send: true});
	}, {done: 'Sent to an editor.'});
	const words = {
		reading: ['Your manuscript is being read by automated checks. Nothing is decided yet.',
			state.waiting && 'They are waiting for the journal’s language model, which can take long.'],
		returned: ['Returned for correction by automated checks. Nothing has been rejected, and no judgement of your work has been made.'],
		passed: [state.automatic
			? 'The automated checks found nothing that must be put right before your manuscript goes further. This is not a judgement of your work.'
			: 'An editor passed your manuscript on for review.'],
		held: [state.disputed
			? 'You said that points do not apply. An editor will look before your manuscript goes further.'
			: 'An editor will look at your manuscript before it goes further. Nothing has been rejected.'],
	}[state.state];
	const view = h('section', {class: 'checks', id: 'checks', 'aria-label': HEADING},
		h('h2', {}, HEADING),
		h('p', {}, stateMark(state)),
		words.filter(Boolean).map((text) => h('p', {}, text)),
		returned && report && [
			h('p', {class: 'muted'}, 'These checks can be wrong. Correct each point and send a new version below, or say why a point does not apply: it then goes to an editor.'),
			report.report.notes?.map((note) => h('p', {class: 'note'}, note)),
			h('ol', {class: 'points'}, items.map((item, i) => {
				const box = h('input', {name: `dispute-${i}`, maxlength: 500, dir: 'auto',
					value: mine.find((d) => d.key === item.key)?.why ?? ''});
				boxes.push([item.key, box]);
				return h('li', {},
					h('h3', {}, item.title),
					h('p', {dir: 'auto'}, item.ask),
					item.source === 'model' && h('p', {class: 'muted'}, 'Suggested by a language model, which can be wrong.'),
					item.passages.length > 0 && h('ul', {class: 'passages'}, item.passages.map(passage)),
					field(`If point ${i + 1} does not apply, say why (optional)`, box));
			})),
			h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: send},
				'Send to an editor without a new version')),
		],
		!returned && mine.length > 0 && h('details', {}, h('summary', {}, 'What you said does not apply'),
			h('ul', {class: 'rows'}, mine.map((d) => h('li', {dir: 'auto'}, `${d.title}: ${d.why}`)))));
	return {view, answering: returned, read};
}

// --- Editors -------------------------------------------------------------------

const GAPS = {
	nobody: 'Nobody else on the reviewer list may be asked automatically: each is an author or co-author of one, shares an institution or an address domain with one, has a declared conflict, is opposed by the authors, would be swapping reviews, has no matching subject, has too many open, has paused or left, or was asked before. Invite somebody yourself, or add reviewers.',
	names: 'The copy for reviewers seems to name an author, so nobody has been invited. Replace the copy, or read it and confirm that it is free of names.',
	unread: 'The copy for reviewers could not be read to look for names (only Word and plain text are read), so nobody has been invited. Replace it, or read it and confirm that it is free of names.',
	no_copy: 'There is no copy with names removed, so nobody has been invited.',
};
export const GAP_SHORT = {nobody: 'No suitable reviewer left', names: 'Check the copy for names',
	unread: 'Check the copy for names', no_copy: 'No copy without names'};

/** Replaces the mark of another manuscript with its title, where the reader may have it */
const named = (text, others) => String(text ?? '').replace(/(?:Manuscript )?\[(other-\d+)\]/g,
	(all, mark) => (others[mark] ? `Manuscript “${others[mark]}”` : 'a manuscript you may not open'));

function reportView({report, others, early}) {
	const say = (text) => named(text, others);
	const finding = (c) => h('li', {},
		h('strong', {dir: 'auto'}, say(c.title)),
		h('p', {dir: 'auto'}, say(c.detail)),
		c.evidence?.length > 0 && h('ul', {class: 'passages'}, c.evidence.map(passage)));
	const raised = report.checks.filter((c) => c.result === 'review');
	const unjudged = report.checks.filter((c) => c.result === 'insufficient');
	const model = report.model;
	return [
		h('p', {}, say(report.meaning)),
		report.held_because && h('p', {class: 'note'}, report.held_because),
		report.reasons?.length > 0 && h('ul', {}, report.reasons.map((r) => h('li', {dir: 'auto'}, say(r)))),
		report.notes?.map((n) => h('p', {class: 'muted', dir: 'auto'}, say(n))),
		h('details', {open: raised.length > 0}, h('summary', {}, `Findings that need review: ${raised.length}`),
			h('ul', {class: 'rows findings'}, raised.map(finding))),
		model?.points?.length > 0 && h('details', {open: true}, h('summary', {}, `The model’s points: ${model.points.length}`),
			h('ul', {class: 'rows findings'}, model.points.map((p) => h('li', {},
				h('p', {dir: 'auto'}, p.concern, p.editorOnly ? ' (not shown to authors)' : ''),
				h('ul', {class: 'passages'}, passage(p)))))),
		unjudged.length > 0 && h('details', {}, h('summary', {}, `Not judged: ${unjudged.length}`),
			h('ul', {class: 'rows findings'}, unjudged.map(finding))),
		h('p', {class: 'muted'}, early ? 'The rules alone: it was sent back before the model finished.'
			: model ? `Language model: ${model.state}, ${model.read} of ${model.of} passages read. ${(model.why ?? []).join(' ')}`
				: 'No language model read it.',
		' A pass covers only the check named. No accuracy has been measured.'),
	];
}

/** Everything about one manuscript's checks, with one step to overrule each outcome */
export async function editorChecks(ctx, paper) {
	const auto = await automationOn(ctx);
	if (!auto) return null;
	const id = paper.id;
	const [states, disputes, gaps, copies, authors, service] = await Promise.all([
		ctx.store.select('screening_states', {submission_id: id}),
		ctx.store.select('screening_disputes', {submission_id: id}),
		ctx.store.select('invitation_gaps', {submission_id: id}),
		ctx.store.select('copy_checks', {submission_id: id}),
		ctx.store.select('author_reports', {submission_id: id}),
		ctx.store.rpc('screening_service', {p_journal: ctx.journal.id})]);
	const state = ofRound(states, paper.round);
	if (!state) return null;
	const kept = await ctx.store.rpc('screening_report', {p_submission: id, p_round: paper.round});
	const open = ['submitted', 'under_review'].includes(paper.status);
	const gap = open ? ofRound(gaps, paper.round) : null;
	const items = ofRound(authors, paper.round)?.report.items ?? [];
	const found = copies.filter((c) => c.round === paper.round && !c.ok)
		.sort((a, b) => b.checked_at - a.checked_at)[0];
	const act = (action, label, done) => h('button', {type: 'button', class: 'quiet',
		onclick: () => ctx.attempt(() => ctx.store.rpc('overrule_screening',
			{p_submission: id, p_expected_version: paper.version, p_action: action}), {done})}, label);
	const pass = (label = 'Pass it for review') => act('pass', label, 'Passed for review.');
	const actions = paper.status === 'revisions_requested'
		? state.state === 'returned' && [pass('Take back the return and pass it for review')]
		: !open ? null : {
			reading: [pass('Do not wait: pass it for review'), act('hold', 'Hold it', 'Held.')],
			held: [pass(), items.length > 0
				&& act('return', 'Return it to the authors with this report', 'Returned to the authors.'),
			act('again', 'Check it again', 'It will be checked again.')],
			passed: [act('hold', 'Hold it', 'Held; unanswered automatic invitations are taken back.'),
				act('again', 'Check it again', 'It will be checked again.')],
			returned: null,
		}[state.state];
	const view = h('section', {class: 'checks', id: 'checks', 'aria-label': HEADING},
		h('h2', {}, HEADING),
		h('p', {}, stateMark(state), !state.automatic && h('span', {class: 'muted'}, ' Set by an editor.')),
		state.state === 'reading' && open && [alerts(serviceProblems(service)),
			h('p', {}, state.waiting ? 'The rules have run; the language model is not answering.'
				: 'Still being read. This is not a pass.')],
		disputes.filter((d) => d.round >= paper.round - 1).length > 0 && [
			h('h3', {}, 'The authors say these do not apply'),
			h('ul', {class: 'rows'}, disputes.filter((d) => d.round >= paper.round - 1).map((d) =>
				h('li', {dir: 'auto'}, h('strong', {}, `${d.title} (version ${d.round}): `), d.why)))],
		gap && h('div', {class: 'note gap'}, h('p', {}, GAPS[gap.reason]),
			['names', 'unread'].includes(gap.reason) && [
				found && gap.reason === 'names' && h('ul', {class: 'passages'}, found.found.map((f) =>
					h('li', {dir: 'auto'}, `${f.who}, ${f.where}: ${f.quote}`))),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
					() => ctx.store.rpc('confirm_anonymised', {p_submission: id}), {done: 'Recorded.'})},
				'I have read the copy: it is free of names')]),
		actions && h('div', {class: 'actions overrule'}, actions),
		kept ? reportView(kept) : h('p', {class: 'muted'}, 'No report has arrived yet.'));
	return {view, state, gap, auto};
}

// --- A reviewer's own place on the list -------------------------------------------

const STANDING = {
	active: 'You can be invited, automatically or by an editor.',
	paused: 'You have paused. Nobody can invite you, automatically or by hand, until you resume. Requests you already have stay yours to answer.',
	left: 'You have left the list. You are not invited unless you join again. Requests you already have stay yours to answer. The journal keeps the record of your promise and of your reviews; your subjects were removed.',
};

export async function reviewingSection(ctx) {
	const [auto, [row]] = await Promise.all([automationOn(ctx),
		ctx.store.select('reviewer_standing', {journal_id: ctx.journal.id, user_id: ctx.person.id})]);
	if (!auto && !row) return null;
	const mine = await ctx.store.rpc('my_reviewing', {p_journal: ctx.journal.id});
	if (!mine) return null;
	const set = (standing, label, done, question) => h('button', {type: 'button', class: 'quiet', onclick: () => {
		const go = () => ctx.attempt(() => ctx.store.rpc('set_reviewer_standing',
			{p_journal: ctx.journal.id, p_standing: standing}), {done});
		if (question) ctx.confirm(question, label, go);
		else go();
	}}, label);
	const leave = set('left', 'Leave the reviewer list', 'You have left the list.',
		'Leave the reviewer list? You will not be invited unless you join again, and your subjects are removed. Requests you already have stay yours to answer.');
	const view = h('section', {id: 'place'}, h('h2', {}, 'Your place on the reviewer list'),
		mine.wording && h('p', {class: 'note', dir: 'auto'},
			`On ${day(mine.pledged_on)} you agreed: “${mine.wording}”`),
		h('p', {}, mine.pledged ? `Promised: ${mine.pledged}. ` : '', `Reviews sent: ${mine.done}. Open now: ${mine.open}.`),
		h('p', {}, STANDING[mine.standing]),
		h('div', {class: 'actions'},
			mine.standing === 'active' && [h('p', {class: 'muted'}, 'Pausing stops new invitations until you resume; leaving takes you off the list.'),
				set('paused', 'Pause invitations', 'Paused.'), leave],
			mine.standing === 'paused' && [set('active', 'Resume invitations', 'You can be invited again.'), leave],
			mine.standing === 'left' && set('active', 'Join the list again', 'You are on the list again.')));
	return {view, standing: mine.standing};
}

/** For the people page: what each listed reviewer promised, sent and has open */
export async function commitments(ctx) {
	const auto = await automationOn(ctx);
	if (!auto) return null;
	const rows = await ctx.store.rpc('reviewer_commitments', {p_journal: ctx.journal.id});
	const approved = new Set(auto.approve_reviewers
		? (await ctx.store.select('reviewer_approvals', {journal_id: ctx.journal.id})).map((a) => a.user_id) : []);
	const found = new Map(rows.map((r) => [r.user_id, r]));
	return (userId) => {
		const r = found.get(userId);
		if (!r) return null;
		return h('p', {class: 'muted'}, r.standing === 'paused' && h('strong', {}, 'Paused. '),
			r.standing === 'left' && h('strong', {}, 'Has left the list. '),
			`Promised: ${r.pledged}. Sent: ${r.done}. Open: ${r.open_now}.`,
			auto.approve_reviewers && !approved.has(userId) && userId !== ctx.person.id && h('button',
				{type: 'button', class: 'quiet', onclick: () => ctx.attempt(() => ctx.store.rpc('approve_reviewer',
					{p_journal: ctx.journal.id, p_user: userId}), {done: 'Approved.'})}, 'Approve for automatic invitations'));
	};
}
