// Preprint screens: the authors' request and consent, the editor's release,
// refusal, appeal answer and withdrawal, and the pages readers see in the app.
// The database holds the rules; these screens ask it and say what it holds.
import {h, field, day, empty, goTo, confirmAll} from '../ui.js';
import {LICENCES, CONSENT, STATEMENTS, GROUPS, COVERED, screeningFor, supported, proposed, badgeGroups,
	preprintsWith, standing} from '../preprints.js';
import {declarationsOf} from '../statements.js';
import {siteLabels} from '../site-labels.js';
import {reportView} from './assistant.js';
import {languagesView} from './languages.js';
import {TYPES, addFile} from './files.js';
import {save} from './manage.js';

/** The words the public pages use, which these screens show in English */
const words = siteLabels('en');
const say = (key, values) => words.t(key, values);

const WARNING = (journal) => say('ppNotice', {journal: journal.name});
const warningBox = (journal) => h('div', {class: 'preprint-warning', role: 'note'},
	h('p', {}, h('strong', {}, say('ppNoticeTitle'))), h('p', {dir: 'auto'}, WARNING(journal)));

const NAMES_SHOWN = 'This journal reviews without telling reviewers who the authors are. A preprint is public and shows your names. Reviewers are asked to undertake not to look for it, but one may still come across it and learn who you are.';

// --- The authors' request ------------------------------------------------------

/**
 * The box that is off until an author ticks it, and the consent it opens. Its
 * controls carry no names, so that nothing of a consent is kept in a draft.
 * @returns {{view: Node, wanted: () => boolean, read: () => string}}
 */
export function consentFields(ctx, {label = 'Also post this version as a preprint'} = {}) {
	const hidden = ctx.journal.review_model === 'double_anonymous';
	const want = h('input', {type: 'checkbox'});
	const licence = h('select', {}, h('option', {value: ''}, 'Choose a licence'),
		LICENCES.map((value) => h('option', {value}, value)));
	const pdfBox = h('input', {type: 'file', accept: '.pdf,application/pdf'});
	const asked = CONSENT.filter(([key]) => key !== 'names' || hidden);
	const agree = confirmAll(asked.map(([, text]) => text), 'I agree to all of these');
	const details = h('div', {class: 'preprint-consent', hidden: true},
		hidden && h('p', {class: 'alert'}, NAMES_SHOWN),
		h('p', {class: 'muted'}, 'What is posted: the manuscript with names, which must be a PDF, exactly as you upload it, including anything hidden in it such as document properties or comments; and the title, abstract, keywords, languages, authors with affiliations and ORCID, and your statements. The corresponding author’s address is posted only if you chose to print it. Notes to the editor are never posted.'),
		field('Licence of the preprint', licence, 'It cannot be taken back from copies others have made. Check that it suits the journal where you hope to publish.'),
		field('PDF to post (needed only if your manuscript is not a PDF)', pdfBox,
			'The journal reads the Word or text file you send, for its checks. This PDF is what is posted. It must be the same manuscript, with names; you answer for it.'),
		agree.view);
	want.addEventListener('change', () => (details.hidden = !want.checked));
	return {
		view: h('div', {class: 'preprint-choice'},
			h('label', {class: 'check'}, want, label),
			h('p', {class: 'muted'}, ctx.journal.preprints_auto
				? 'A preprint is public and is not peer reviewed. It is posted at once, with no editor reading it first, if the journal’s automated checks pass it. You are responsible for what you post. This has no bearing on your submission.'
				: 'A preprint is public and is not peer reviewed. An editor decides whether to post it; that decision has no bearing on your submission.'),
			details),
		wanted: () => want.checked,
		/** Refuses a manuscript that could not be posted, unless a PDF is sent for it */
		requirePdf(manuscript) {
			const sent = pdfBox.files[0];
			if (sent && !/\.pdf$/i.test(sent.name)) throw new Error('the file for the preprint must be a PDF');
			if (!sent) needsPdf(manuscript);
		},
		/** Sends the PDF chosen for the preprint, if there is one */
		async upload(store, id) {
			const sent = pdfBox.files[0];
			if (sent && want.checked) await addFile(store, id, 'preprint_pdf', sent);
		},
		hasPdf: () => Boolean(pdfBox.files[0]),
		/** The consent as the database takes it; refuses what is not complete */
		read() {
			if (!licence.value) throw new Error('choose a licence for the preprint');
			if (!agree.input.checked) {
				throw new Error('tick “I agree to all of these” for the preprint, or untick the preprint');
			}
			return JSON.stringify({licence: licence.value, ...Object.fromEntries(asked.map(([key]) => [key, true]))});
		},
	};
}

/** Refuses a chosen file that could never be posted, before anything is saved */
export function needsPdf(file) {
	if (file && !/\.pdf$/i.test(file.name)) {
		throw new Error('a preprint is posted as a PDF: choose a PDF for the manuscript with names, or untick the preprint');
	}
}

/** What the database holds about a manuscript's preprint, as far as this person may see it */
export async function preprintRecords(ctx, id) {
	const [requests, history, [link]] = await Promise.all([
		ctx.store.select('preprint_requests', {submission_id: id}),
		ctx.store.rpc('preprint_history', {p_submission: id}),
		ctx.store.select('preprint_links', {submission_id: id}),
	]);
	const [[preprint], versions] = link ? await Promise.all([
		ctx.store.select('preprints', {id: link.preprint_id}),
		ctx.store.select('preprint_versions', {preprint_id: link.preprint_id})]) : [[], []];
	return {requests, history, preprint: preprint ?? null,
		versions: [...versions].sort((a, b) => a.number - b.number)};
}

const live = (records, round) => records.requests.find((q) => q.round === round && !q.cancelled_at);
const roundsOf = (records) => [...new Set([...records.requests.filter((q) => !q.cancelled_at),
	...records.history].map((x) => x.round))].sort((a, b) => b - a);

/** One decision and what followed it, in words */
function decisionLines(d) {
	return [
		d.decision === 'declined' && [h('p', {}, `Declined ${day(d.decided_at)}. The reason given:`),
			h('p', {class: 'prose note', dir: 'auto'}, d.reason)],
		d.decision === 'released' && h('p', {}, `Released ${day(d.decided_at)} as preprint version ${d.number}.`),
		d.appeal && [h('p', {}, `Appeal, ${day(d.appeal.appealed_at)}:`),
			h('p', {class: 'prose note', dir: 'auto'}, d.appeal.body),
			d.appeal.outcome ? [h('p', {}, `Answered ${day(d.appeal.answered_at)}: ${
				d.appeal.outcome === 'upheld' ? 'the refusal stands.' : 'the version will be decided again.'}`),
			h('p', {class: 'prose note', dir: 'auto'}, d.appeal.answer)]
				: h('p', {class: 'muted'}, 'Waiting for an editor’s answer.')],
	];
}

const STANDING = {
	asked: 'Asked for. It takes effect when you send this version.',
	waiting: 'Waiting for an editor to decide whether to post it.',
	reopened: 'After the appeal, waiting for an editor to decide again.',
	released: 'Posted as a preprint.',
	declined: 'Not posted: declined.',
	appealed: 'Declined; your appeal waits for an answer.',
};

const publicLink = (preprint, number) => h('a', {href: `#/preprint/${preprint.id}${number ? `/${number}` : ''}`},
	number ? `Preprint version ${number}` : 'The public preprint page');

/** The authors' part of their manuscript's page, once it has been sent */
export function authorPreprint(ctx, paper, records) {
	const rounds = roundsOf(records);
	const published = paper.shown === 'published';
	const withdrawn = records.preprint?.withdrawn_at;
	const next = paper.status === 'revisions_requested' ? paper.round + 1 : paper.round;
	const mayAsk = ctx.journal.preprints && !published && !withdrawn
		&& ['submitted', 'under_review'].includes(paper.status)
		&& !live(records, paper.round) && standing(records.requests, records.history, paper.round) === 'none';
	if (!rounds.length && !records.preprint && !mayAsk) return null;
	const ask = mayAsk && consentFields(ctx, {label: `Post version ${paper.round} as a preprint`});
	const round = (r) => {
		const state = standing(records.requests, records.history, r);
		const request = live(records, r);
		const past = r < paper.round && ['asked', 'waiting', 'reopened'].includes(state);
		const decisions = records.history.filter((d) => d.round === r);
		const latest = decisions.at(-1);
		const appeal = h('textarea', {rows: 4, maxlength: 5000, dir: 'auto'});
		return h('li', {},
			h('h3', {}, `Version ${r}${r === next && r > paper.round ? ', not yet sent' : ''}`),
			h('p', {}, past ? 'A newer version has been sent, so this one can no longer be posted.'
				: published && ['asked', 'waiting', 'reopened'].includes(state)
					? 'The article is published, so no preprint will be posted.' : (ctx.journal.preprints_auto && state === 'waiting' ? 'Waiting for the automated checks. It is posted at once when they pass it.' : STANDING[state]) ?? 'No request stands.'),
			request && h('p', {class: 'muted'}, `Licence chosen: ${request.licence}. Asked ${day(request.requested_at)}.`),
			request?.content && request.content.file_extension !== 'pdf' && state !== 'released'
				&& h('p', {class: 'late'}, 'The manuscript of this version is not a PDF, so it cannot be posted.'),
			decisions.map(decisionLines),
			latest?.decision === 'declined' && !latest.appeal && h('div', {class: 'preprint-appeal'},
				field('Appeal: why should this be looked at again?', appeal, 'You can appeal once for each refusal.'),
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
					'Send this appeal? Only one is possible for this decision.', 'Send appeal',
					() => ctx.attempt(() => ctx.store.rpc('appeal_preprint', {p_decision: latest.id, p_body: appeal.value}),
						{done: 'Appeal sent.'}))}, 'Send appeal')),
			request && !published && ['asked', 'waiting', 'reopened', 'declined'].includes(state)
				&& h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
					`Take back the preprint request for version ${r}?`, 'Take back',
					() => ctx.attempt(() => ctx.store.rpc('cancel_preprint_request', {p_submission: paper.id, p_round: r}),
						{done: 'Preprint request taken back.'}))}, 'Take back this request'));
	};
	return h('section', {id: 'preprint', class: 'preprint-panel'},
		h('h2', {}, 'Preprint'),
		withdrawn && h('p', {class: 'alert', dir: 'auto'},
			`The preprint was withdrawn ${day(withdrawn)}. The public reason: ${records.preprint.withdrawal_reason}`),
		records.preprint && h('p', {}, publicLink(records.preprint)),
		rounds.length > 0 && h('ul', {class: 'rows'}, rounds.map(round)),
		ask && [ask.view, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
			if (!ask.wanted()) throw new Error('tick the box to ask for a preprint');
			await ctx.store.rpc('request_preprint', {p_submission: paper.id, p_consent: ask.read()});
		}, {done: 'Preprint requested. An editor decides.'})}, 'Ask for the preprint')],
		records.preprint && !withdrawn && h('p', {class: 'muted'},
			'To ask for a withdrawal, send the editors a message below and say why.'));
}

/**
 * The authors' choice while a version is being prepared (a draft or a revision)
 * @param {number} round  the version being prepared
 */
export function preparedChoice(ctx, paper, records, round) {
	const request = records && live(records, round);
	if (!ctx.journal.preprints && !request) return null;
	if (records?.preprint?.withdrawn_at) return null;
	const fields = !request && consentFields(ctx);
	const view = request
		? h('div', {class: 'preprint-choice'},
			h('p', {class: 'note'}, `You asked to post this version as a preprint, licence ${request.licence}. It takes effect when you send the version; an editor then decides.`),
			h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(() => ctx.store.rpc(
				'cancel_preprint_request', {p_submission: paper.id, p_round: round}),
			{done: 'Preprint request taken back.'})}, 'Do not ask for a preprint'))
		: fields.view;
	return {view,
		/** Whether this version will carry a request when sent */
		wanted: () => Boolean(request) || fields.wanted(),
		/** A newly ticked request needs a PDF, or a manuscript that is one */
		requirePdf: (manuscript) => fields?.wanted() && fields.requirePdf(manuscript),
		hasPdf: () => Boolean(fields?.hasPdf()),
		/** Saves a newly ticked request; one saved earlier stays as it is */
		async save() {
			if (fields && fields.wanted()) {
				await ctx.store.rpc('request_preprint', {p_submission: paper.id, p_consent: fields.read()});
				await fields.upload(ctx.store, paper.id);
			}
		},
		check: () => fields && fields.wanted() && fields.read(),
	};
}

// --- The editor ----------------------------------------------------------------

/** What would be posted, as the authors sent it */
function snapshot(ctx, content, licence) {
	const download = () => ctx.attempt(async () => {
		const bytes = await ctx.store.download(content.file_path);
		save(bytes, TYPES[content.file_extension] ?? 'application/octet-stream', `preprint.${content.file_extension}`);
	}, {stay: true});
	return h('div', {class: 'note'},
		h('h4', {dir: 'auto'}, content.title),
		h('ul', {class: 'authors'}, content.author_details.map((a) => h('li', {dir: 'auto'},
			a.name, a.affiliation && `, ${a.affiliation}`, a.orcid && `, ORCID ${a.orcid}`))),
		h('p', {}, `Licence: ${licence}`),
		content.file_path && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: download},
			'Download the file that would be posted')),
		h('details', {}, h('summary', {}, 'Abstract, keywords and statements that would be posted'),
			h('p', {class: 'prose', dir: 'auto'}, content.abstract || 'No abstract.'),
			content.keywords?.length > 0 && h('p', {dir: 'auto'}, `Keywords: ${content.keywords.join(', ')}`),
			content.key_points?.length > 0 && [h('h5', {}, 'Key points'),
				h('ul', {dir: 'auto'}, content.key_points.map((point) => h('li', {}, point)))],
			content.plain_language_summary && [h('h5', {}, 'Plain-language summary'),
				h('p', {class: 'prose', dir: 'auto'}, content.plain_language_summary)],
			languagesView(content, {published: true}),
			declarationsOf(content).map(({title, lines, link, email}) => [h('h5', {}, title),
				lines.length > 0 && h('p', {class: 'prose', dir: 'auto'}, lines.join('\n')),
				link && h('p', {}, link.text), email && h('p', {}, email)])));
}

/** Why a statement made by a program is not offered */
const UNSUPPORTED = 'not offered: the record or the kept report does not show it';

const maker = (key) => (STATEMENTS[key].by === 'program' ? 'Program: ' : 'Editor: ');
/** Why a line is on the page, as the releasing editor is told */
const origin = (key) => {
	if (STATEMENTS[key].by === 'program') return 'from the record or the kept report';
	return Object.hasOwn(COVERED, key) ? 'repeats what you confirm above' : 'added by you';
};

/** What the page will say was looked at, as the boxes now stand */
function pagePreview(chosen) {
	const group = (name, ...body) => h('div', {class: 'badge-group'}, h('dt', {}, say(`ppG_${name}`)), h('dd', {}, body));
	return [...badgeGroups(chosen.map((key) => ({key}))).map(({group: name, lines}) => group(name,
		lines.length ? h('ul', {}, lines.map(({key}) => h('li', {}, h('strong', {}, maker(key)), say(`ppS_${key}`),
			h('span', {class: 'looked'}, ` (${origin(key)})`))))
			: h('p', {class: 'unchecked'}, say('ppNotChecked')))),
	group('peer', h('p', {}, say('ppPeerNot')))];
}

function releaseForm(ctx, paper, request, report) {
	const screening = screeningFor(ctx.journal.review_model);
	const confirmed = confirmAll(screening.map(([, text]) => text), 'I confirm all of these');
	const first = new Set(proposed(request.content, report));
	const chosen = [];
	const preview = h('dl', {class: 'badges preview'});
	const picked = () => chosen.filter((c) => c.input.checked).map((c) => c.key);
	const show = () => preview.replaceChildren(...pagePreview(picked()));
	const groups = GROUPS.filter((g) => g !== 'peer').map((group) => h('fieldset', {class: 'badge-choice'},
		h('legend', {}, say(`ppG_${group}`)),
		Object.entries(STATEMENTS).filter(([, rule]) => rule.group === group).map(([key]) => {
			const may = supported(key, request.content, report);
			const input = h('input', {type: 'checkbox', disabled: !may, checked: first.has(key), onchange: show});
			chosen.push({key, input});
			return h('label', {class: 'check consent'}, input, h('span', {},
				h('strong', {}, maker(key)), say(`ppS_${key}`),
				!may && h('span', {class: 'muted'}, ` (${UNSUPPORTED})`)));
		})));
	show();
	const doi = h('input', {maxlength: 300, placeholder: '10.1234/abcd', dir: 'ltr'});
	const release = () => {
		if (!confirmed.input.checked) {
			ctx.attempt(async () => {
				throw new Error('tick “I confirm all of these” before releasing');
			}, {stay: true});
			return;
		}
		const badges = picked();
		ctx.confirm(`Post “${request.content.title}” as a public preprint? It will name its authors and stay public. It can only be withdrawn with a public notice. The page will list ${badges.length} ${badges.length === 1 ? 'statement' : 'statements'} about what was looked at.`,
			'Release the preprint', () => ctx.attempt(() => ctx.store.rpc('release_preprint', {
				p_submission: paper.id, p_expected_version: paper.version, p_request: request.id, p_report_id: report.id,
				p_confirmed: screening.map(([key]) => key), p_badges: badges, p_doi: doi.value.trim() || null}),
			{done: 'Preprint released.'}));
	};
	return h('div', {class: 'release'},
		h('h3', {}, 'Release it'),
		h('p', {class: 'muted'}, 'Confirm these from your own reading. The automated checks suggest where to look; they decide nothing.'),
		h('fieldset', {class: 'screening'}, h('legend', {}, 'Screening, all needed'), confirmed.view),
		h('h3', {}, 'What the preprint page will say was looked at'),
		h('p', {class: 'muted'}, 'These lines are published when you release. An editor’s line listed here repeats part of what you confirm above. To take a line off, or to add one, open “Add more (optional)”.'),
		preview,
		h('details', {class: 'more-statements'}, h('summary', {}, 'Add more (optional)'),
			h('p', {class: 'muted'}, 'Untick a line to leave it off. Tick another only for what you actually looked at. A program’s line rests on the submission record or on the report kept from this browser. Nothing about numbers, citations, copied text, retraction matches, AI wording or the browser’s model can be published.'),
			groups),
		field('DOI of this version (optional)', doi,
			'Left empty, the journal gives one where it gives DOIs at publication. A DOI is never changed.'),
		h('button', {type: 'button', onclick: release}, 'Release the preprint'));
}

function declineForm(ctx, paper, request) {
	const reason = h('textarea', {rows: 4, maxlength: 5000, dir: 'auto'});
	return h('div', {class: 'decline'},
		h('h3', {}, 'Or decline it'),
		field('Reason for declining the preprint', reason,
			'The authors read this and can appeal once. Their submission to the journal is not affected.'),
		h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			'Decline this preprint? The authors will read your reason.', 'Decline the preprint',
			() => ctx.attempt(() => ctx.store.rpc('decline_preprint',
				{p_submission: paper.id, p_request: request.id, p_reason: reason.value}),
			{done: 'Preprint declined.'}))}, 'Decline the preprint'));
}

/** @param {'yes'|'another'|'alone'} may  as the database says of this person */
function appealAnswer(ctx, decision, may) {
	if (may === 'another') {
		return h('p', {class: 'alert'}, 'You declined this version, so another editor must answer this appeal.');
	}
	const answer = h('textarea', {rows: 4, maxlength: 5000, dir: 'auto'});
	const outcome = h('select', {}, h('option', {value: ''}, 'Choose one'),
		h('option', {value: 'upheld'}, 'The refusal stands'),
		h('option', {value: 'reconsider'}, 'Decide this version again'));
	return h('div', {class: 'preprint-appeal'},
		may === 'alone' && h('p', {class: 'alert'}, 'You declined this version. No other editor can handle this manuscript, so you may answer; the decision record will say that no other editor was available.'),
		field('Outcome of the appeal', outcome),
		field('Answer to the authors', answer),
		h('button', {type: 'button', class: 'quiet', onclick: () => {
			if (!outcome.value) {
				ctx.attempt(async () => {
					throw new Error('say whether the refusal stands');
				}, {stay: true});
				return;
			}
			ctx.confirm('Send this answer to the appeal?', 'Send answer', () => ctx.attempt(
				() => ctx.store.rpc('answer_preprint_appeal', {p_decision: decision.id,
					p_reconsider: outcome.value === 'reconsider', p_answer: answer.value}), {done: 'Appeal answered.'}));
		}}, 'Send answer'));
}

function withdrawForm(ctx, paper) {
	const reason = h('textarea', {rows: 3, maxlength: 2000, dir: 'auto'});
	return h('details', {}, h('summary', {}, 'Withdraw the preprint'),
		h('p', {class: 'muted'}, 'Its page stays, with the title, authors, dates, identifiers and your reason. The text and file are no longer offered, in any version. This cannot be undone, and no further version can be posted.'),
		field('Public reason for the withdrawal', reason, 'Readers see these words. Do not repeat anything private.'),
		h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			'Withdraw this preprint? The reason is public and this cannot be undone.', 'Withdraw the preprint',
			() => ctx.attempt(() => ctx.store.rpc('withdraw_preprint',
				{p_submission: paper.id, p_reason: reason.value}), {done: 'Preprint withdrawn.'}))},
		'Withdraw the preprint'));
}

/**
 * For each appeal still waiting, whether this editor may answer it
 * @returns {Promise<Map<string, 'yes'|'another'|'alone'>>} by the refusal's id
 */
export async function appealStanding(ctx, records) {
	const waiting = records.history.filter((d) => d.appeal && !d.appeal.outcome);
	return new Map(await Promise.all(waiting.map(async (d) =>
		[d.id, await ctx.store.rpc('preprint_appeal_answerer', {p_decision: d.id})])));
}

/**
 * The editor's part of a manuscript's page
 * @param {object} extra  reports (kept check reports), answering (see
 *   appealStanding), authors, rules (the DOI settings)
 */
export function editorPreprint(ctx, paper, records, {reports = [], answering = new Map(), authors = [], rules = null}) {
	const rounds = roundsOf(records);
	if (!rounds.length && !records.preprint) return null;
	const published = paper.shown === 'published';
	const {preprint} = records;
	const state = standing(records.requests, records.history, paper.round);
	const request = live(records, paper.round);
	const open = ['waiting', 'reopened'].includes(state) && !published && !preprint?.withdrawn_at;
	const report = [...reports].filter((r) => r.round === paper.round)
		.sort((a, b) => b.recorded_at - a.recorded_at || String(a.id).localeCompare(String(b.id)))[0];
	const asker = request && authors.find((a) => a.user_id === request.requested_by)?.full_name;
	const hidden = ctx.journal.review_model === 'double_anonymous';
	const unanswered = records.history.filter((d) => d.appeal && !d.appeal.outcome);
	return h('section', {id: 'preprint', class: 'preprint-panel'},
		h('h2', {}, 'Preprint'),
		hidden && h('p', {class: 'alert'}, preprint
			? 'A preprint of this manuscript is public and names the authors. Reviewers are asked to undertake not to look for it, but one may come across it, so review may not be anonymous to them.'
			: 'Posting a preprint names the authors while review is meant to be anonymous. Reviewers are asked to undertake not to look for it; no program can tell whether they do.'),
		preprint && h('p', {}, publicLink(preprint)),
		preprint?.withdrawn_at && h('p', {class: 'alert', dir: 'auto'},
			`Withdrawn ${day(preprint.withdrawn_at)}. Public reason: ${preprint.withdrawal_reason}`),
		open && [
			h('h3', {}, `Version ${paper.round} waits for your decision`),
			h('p', {class: 'muted'}, `Asked by ${asker ?? 'an author'} on ${day(request.requested_at)}, who confirmed: ${
				CONSENT.filter(([key]) => request.consent[key] === true).map(([, text]) => text).join(' ')}`),
			request.content.title !== paper.title && h('p', {class: 'late'},
				'The title on this manuscript has changed since the authors asked. The preprint would carry what they sent.'),
			snapshot(ctx, request.content, request.licence),
			request.content.file_extension !== 'pdf'
				? h('p', {class: 'late'}, 'The manuscript of this version is not a PDF, so it cannot be posted. You can decline, saying so.')
				: !ctx.journal.preprints ? h('p', {class: 'late'}, 'The preprint stream is switched off, so nothing can be released.')
					: !report ? h('div', {class: 'step urgent'},
						h('p', {}, 'Run the automated checks on this version and keep the report before releasing.'),
						h('button', {type: 'button', onclick: () => {
							const panel = document.querySelector('#checks > details');
							if (panel) panel.open = true;
							goTo('checks');
						}}, 'Go to the checks'))
						: [h('details', {class: 'latest-report'}, h('summary', {},
							`Latest kept report, ${day(report.recorded_at)}: ${report.route.replaceAll('_', ' ')}`),
						h('div', {class: 'assistant'}, reportView({checks: report.report.checks,
							summary: {route: report.route, meaning: '', reasons: []}}))),
						releaseForm(ctx, paper, request, report)],
			declineForm(ctx, paper, request),
		],
		!open && state === 'asked' && h('p', {class: 'muted'}, 'A preprint was asked for a version not yet sent.'),
		unanswered.map((d) => [h('h3', {}, `Appeal about version ${d.round}`), decisionLines(d),
			appealAnswer(ctx, d, answering.get(d.id))]),
		records.history.length > 0 && h('details', {}, h('summary', {}, `Preprint decisions: ${records.history.length}`),
			h('ul', {class: 'rows'}, [...records.history].reverse().map((d) => h('li', {},
				h('p', {}, `Version ${d.round}`), decisionLines(d))))),
		preprint && records.versions.length > 0 && h('ul', {class: 'rows'}, [...records.versions].reverse().map((v) => h('li', {},
			publicLink(preprint, v.number), ` posted ${day(v.posted_at)}. ${v.doi ? `DOI ${v.doi}.` : 'No DOI.'} `,
			!v.doi && ctx.roles.includes('manager') && rules?.prefix && h('button', {type: 'button', class: 'quiet',
				'aria-label': `Assign a DOI to preprint version ${v.number}`, onclick: () => ctx.confirm(
					`Give version ${v.number} a DOI under ${rules.prefix}? A DOI is permanent.`, 'Assign DOI',
					() => ctx.attempt(() => ctx.store.rpc('assign_preprint_doi',
						{p_submission: paper.id, p_number: v.number}), {done: 'DOI assigned.'}))}, 'Assign DOI')))),
		preprint && !preprint.withdrawn_at && withdrawForm(ctx, paper));
}

/**
 * What waits on an editor, for the To do page
 * @param {object[]} papers  the editor's desk
 * @returns {Promise<{paper: object, why: string, action: string}[]>}
 */
export async function preprintTasks(ctx, papers) {
	const [requests, decisions, appeals] = await Promise.all([ctx.store.select('preprint_requests'),
		ctx.store.select('preprint_decisions'), ctx.store.select('preprint_appeals')]);
	const found = await Promise.all(papers.map(async (paper) => {
		const own = decisions.filter((d) => d.submission_id === paper.id)
			.map((d) => ({...d, appeal: appeals.find((a) => a.decision_id === d.id)}));
		for (const d of own.filter((x) => x.appeal && !x.appeal.outcome)) {
			// An appeal that somebody else must answer is no task of this person's
			if (d.decided_by !== ctx.person.id
				|| await ctx.store.rpc('preprint_appeal_answerer', {p_decision: d.id}) !== 'another') {
				return [{paper, why: 'An appeal about its preprint waits for an answer.', action: 'Answer appeal'}];
			}
		}
		const state = standing(requests.filter((q) => q.submission_id === paper.id), own, paper.round);
		if (!ctx.journal.preprints || !['waiting', 'reopened'].includes(state)
			|| ['published', 'withdrawn'].includes(paper.shown)) return [];
		return [{paper, why: 'Its preprint waits for your decision.', action: 'Decide preprint'}];
	}));
	return found.flat();
}

// --- What readers see in the app -------------------------------------------------

export async function preprintsPage(ctx) {
	const [preprints, versions] = await Promise.all([
		ctx.store.select('preprints', {journal_id: ctx.journal.id}), ctx.store.select('preprint_versions')]);
	const kept = preprintsWith(preprints, versions);
	return [
		h('h1', {}, say('preprints')),
		warningBox(ctx.journal),
		h('p', {}, say('ppListIntro')),
		kept.length === 0 ? empty(say('ppNone')) : h('ul', {class: 'articles'}, kept.map((p) => h('li', {},
			h('h3', {class: 'title', dir: 'auto'}, h('a', {href: `#/preprint/${p.id}`}, p.latest.title)),
			h('p', {class: 'by', dir: 'auto'}, p.latest.authors.join(', ')),
			h('p', {class: 'muted'}, `${p.withdrawn_at ? `${say('ppWithdrawnMark')}. ` : ''}${say('preprint')}. ${
				say('ppVersion', {n: p.latest.number})}. ${say('ppPosted', {date: day(p.latest.posted_at)})}`)))),
	];
}

function badgesView(version, published) {
	return [h('h2', {}, say('ppBadges')),
		h('p', {class: 'muted'}, say('ppBadgesIntro')),
		h('dl', {class: 'badges'}, badgeGroups(version.badges).map(({group, lines}) => h('div', {class: 'badge-group'},
			h('dt', {}, say(`ppG_${group}`)),
			h('dd', {}, lines.length ? h('ul', {}, lines.map((b) => h('li', {},
				h('span', {class: `by-whom ${b.by}`}, say(b.by === 'program' ? 'ppByProgram' : 'ppByEditor')), ' ',
				say(`ppS_${b.key}`), b.source && h('span', {class: 'looked'}, ` ${say(`ppSrc_${b.source}`)}`))))
				: h('p', {class: 'unchecked'}, say('ppNotChecked'))))),
		h('div', {class: 'badge-group'}, h('dt', {}, say('ppG_peer')), h('dd', {},
			h('p', {}, h('strong', {}, say('ppPeerNot'))), published && h('p', {}, say('ppPeerPublished')))))];
}

export async function preprintPage(ctx, id, wanted) {
	const [preprint] = await ctx.store.select('preprints', {id});
	const versions = preprint ? (await ctx.store.select('preprint_versions', {preprint_id: id}))
		.sort((a, b) => a.number - b.number) : [];
	const version = wanted ? versions.find((v) => v.number === Number(wanted)) : versions.at(-1);
	if (!version) return [h('h1', {}, 'Preprint not found'), h('a', {href: '#/preprints'}, 'All preprints')];
	const newest = versions.at(-1).number;
	const [article] = preprint.article_id
		? await ctx.store.select('articles', {submission_id: preprint.article_id}) : [];
	const retracted = article && (await ctx.store.select('article_notices', {submission_id: article.submission_id}))
		.some((n) => n.kind === 'retraction');
	const gone = preprint.withdrawn_at;
	const download = () => ctx.attempt(async () => {
		const bytes = await ctx.store.download(version.file_path);
		save(bytes, TYPES.pdf, 'preprint.pdf');
	}, {stay: true});
	return [h('article', {class: 'reading preprint'},
		h('p', {}, h('a', {href: '#/preprints'}, say('preprints'))),
		warningBox(ctx.journal),
		h('p', {class: 'muted'}, `${say(gone ? 'ppWithdrawn' : 'preprint')}. ${say('ppVersion', {n: version.number})}`),
		h('h1', {class: 'title', dir: 'auto'}, version.title),
		gone && h('div', {class: 'note preprint-gone'}, h('h2', {}, say('ppWithdrawn')),
			h('p', {}, say('ppWithdrawnOn', {date: day(gone)})),
			h('h3', {}, say('ppReason')), h('p', {class: 'prose', dir: 'auto'}, preprint.withdrawal_reason)),
		version.number < newest && h('p', {class: 'note'},
			h('strong', {}, 'A newer version of this preprint exists: '),
			h('a', {href: `#/preprint/${id}/${newest}`}, say('ppVersion', {n: newest}))),
		article && h('div', {class: 'note'}, h('p', {}, 'A version of this work was later published as an article in this journal: ',
			h('a', {href: `#/article/${article.submission_id}`, dir: 'auto'}, article.title)),
		retracted && h('p', {}, h('strong', {}, say('ppRetractedArticle')))),
		h('ul', {class: 'authors'}, version.author_details.map((a) => h('li', {dir: 'auto'},
			a.name, a.affiliation && `, ${a.affiliation}`, a.orcid && `, ORCID ${a.orcid}`))),
		h('p', {class: 'muted'}, say('ppPosted', {date: day(version.posted_at)})),
		version.doi && h('p', {}, `https://doi.org/${version.doi}`),
		version.file_path && h('p', {}, h('button', {type: 'button', onclick: download}, say('ppDownload'))),
		!gone && version.abstract && h('section', {class: 'abstract'}, h('h2', {}, 'Abstract'),
			h('p', {class: 'prose', dir: 'auto'}, version.abstract)),
		!gone && version.keywords.length > 0 && h('p', {dir: 'auto'}, `Keywords: ${version.keywords.join(', ')}`),
		!gone && version.key_points?.length > 0 && [h('h2', {}, 'Key points'),
			h('ul', {dir: 'auto'}, version.key_points.map((point) => h('li', {}, point)))],
		!gone && version.plain_language_summary && [h('h2', {}, 'Plain-language summary'),
			h('p', {class: 'prose', dir: 'auto'}, version.plain_language_summary)],
		!gone && languagesView(version, {published: true}),
		!gone && badgesView(version, article),
		!gone && [h('h2', {}, say('ppStated')), declarationsOf(version).map(({title, lines, link, email}) => [
			h('h3', {}, title), lines.length > 0 && h('p', {class: 'prose', dir: 'auto'}, lines.join('\n')),
			link && h('p', {}, h('a', {href: link.address, rel: 'noopener'}, link.text)),
			email && h('p', {}, h('a', {href: `mailto:${email}`}, email))])],
		h('p', {}, `Licence: ${version.licence}`),
		h('h2', {}, say('ppVersions')),
		h('ul', {class: 'rows'}, [...versions].reverse().map((v) => h('li', {},
			h('a', {href: `#/preprint/${id}/${v.number}`, 'aria-current': v.number === version.number ? 'page' : null},
				say('ppVersion', {n: v.number})), ` ${say('ppPosted', {date: day(v.posted_at)})}`))))];
}
