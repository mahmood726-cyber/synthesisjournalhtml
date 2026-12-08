// The authors' proof: what the editor sends after acceptance, what the author who
// answers does with it, and where it stands. The database holds the rules and the
// exact content of each numbered proof.
import {h, field, day, daysLeft, dayFromNow, empty, step} from '../ui.js';
import {preview, openPrintView} from './fulltext.js';
import {printParts} from '../fulltext/print.js';
import {declarationsOf} from '../statements.js';
import {save} from './manage.js';
import {TYPES} from './files.js';
import {languagesView} from './languages.js';
import {languageOf} from '../languages.js';
import {appendixNames} from './appendices.js';

const NOT_PART = 'Volume, issue, page numbers, DOI and publication date are added at publication and are not part of a proof.';

/** The newest of a paper's proofs, or nothing */
export const newest = (proofs) => [...proofs].sort((a, b) => b.number - a.number)[0];

/** Whether an answer is still being waited for, as far as lists can tell */
export const waiting = (paper, proof) => Boolean(proof) && !proof.closed_at && !proof.answer
	&& (paper.status === 'accepted' ? paper.version === proof.paper_version
		// Prepared and sent while the paper waits for the editor's click
		: Boolean(proof.before_acceptance) && ['submitted', 'under_review'].includes(paper.status)
			&& proof.round === paper.round);

const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const lateness = (proof) => (daysLeft(proof.due_date) < 0 ? `, ${days(-daysLeft(proof.due_date))} late` : '');

/** What an accepted paper waits for the editor to do; nothing while the authors have it */
export function proofNeed(paper) {
	const p = paper.proof;
	// Nothing can be published without the file readers will download
	const unfiled = (text) => ({rank: 3, text: `${text}: no file for readers yet`, action: 'Open'});
	if (!p || p.closed_at) {
		return paper.hasFile ? {rank: 3, text: 'Accepted: send a proof, then publish', action: 'Open'} : unfiled('Accepted');
	}
	if (paper.version !== p.paper_version) {
		return {rank: 2, text: `Changed since proof ${p.number}: send a new one`, action: 'Open'};
	}
	if (p.answer === 'corrections') return {rank: 2, text: `Corrections to proof ${p.number}`, action: 'Open'};
	if (p.answer === 'approved') {
		return paper.hasFile ? {rank: 3, text: `Proof ${p.number} approved: ready to publish`}
			: unfiled(`Proof ${p.number} approved`);
	}
	if (daysLeft(p.due_date) >= 0) return null;
	return {rank: 1, text: `Proof ${p.number} unanswered${lateness(p)}`, proofLate: true, action: 'Open'};
}

/** The one next step on an accepted paper, for its editor */
export function proofStep(proof, status, jump) {
	if (!proof || proof.closed_at) {
		return step('Accepted. Upload the final file, send the authors a proof, then publish.',
			{action: [jump('proof', 'Go to the proof'), jump('publish', 'Go to publishing')]});
	}
	if (!status.current) {
		return step(`The article is not what proof ${proof.number} showed. Send a new proof.`,
			{action: jump('proof', 'Go to the proof')});
	}
	if (proof.answer === 'approved') {
		return step(`The authors approved proof ${proof.number}. Publish.`, {action: jump('publish', 'Go to publishing')});
	}
	if (proof.answer === 'corrections') {
		return step(`The authors listed corrections to proof ${proof.number}. Make them, then send a new proof.`,
			{action: jump('proof', 'See the corrections')});
	}
	return step(`Waiting for the authors to answer proof ${proof.number}, due ${day(proof.due_date)}${lateness(proof)}.`,
		{waiting: daysLeft(proof.due_date) >= 0, urgent: daysLeft(proof.due_date) < 0,
			action: jump('proof', 'Go to the proof')});
}

/** How one proof ended, in a line */
function outcome(p) {
	if (p.answer === 'approved') return `Approved ${day(p.answered_at)}.`;
	if (p.answer === 'corrections') return `Corrections sent ${day(p.answered_at)}.`;
	return p.closed_at ? 'Closed without an answer.' : 'Not answered.';
}

const answers = (p) => p.corrections && h('p', {class: 'prose note', dir: 'auto'}, p.corrections);

const history = (proofs) => proofs.length > 0 && h('details', {}, h('summary', {}, `Earlier proofs: ${proofs.length}`),
	h('ul', {class: 'rows'}, proofs.map((p) => h('li', {},
		h('p', {}, `Proof ${p.number}, sent ${day(p.sent_at)}, due ${day(p.due_date)}. ${outcome(p)}`), answers(p)))));

/**
 * The editor's part of an accepted paper's page
 * @param {object} status  from public.proof_status
 */
export function proofSection(ctx, paper, proofs, status, authors) {
	const sorted = [...proofs].sort((a, b) => b.number - a.number);
	const [latest, ...earlier] = sorted;
	const answerer = latest && authors.find((a) => a.user_id === latest.answerer)?.full_name;
	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const number = (latest?.number ?? 0) + 1;
		ctx.confirm(`Send proof ${number} of “${paper.title}” to the authors? It shows the article as it stands now. If the full text or the published file changes afterwards, a new proof is needed.`,
			'Send proof', () => ctx.attempt(() => ctx.store.rpc('send_proof', {p_submission: paper.id,
				p_expected_version: paper.version, p_due: data.get('due'), p_note: data.get('note'),
				p_licence: data.get('licence')}), {done: 'Proof sent to the authors.', draft}));
	}},
		h('div', {class: 'pair'},
			field('Proof answer due', h('input', {type: 'date', name: 'due', required: true, min: dayFromNow(0),
				value: dayFromNow(7)})),
			field('Licence shown in the proof', h('input', {name: 'licence', required: true, maxlength: 60,
				value: latest?.content?.licence ?? 'CC BY 4.0'}))),
		field('Note to the authors (optional)', h('textarea', {name: 'note', rows: 3, maxlength: 5000, dir: 'auto'}),
			'Sent with the e-mail and shown with the proof.'),
		h('button', {type: 'submit', class: latest ? 'quiet' : null}, latest ? 'Send a new proof' : 'Send proof to the authors'));
	draft = ctx.keepDraft(form, `proof-send.${paper.id}`);

	let stands;
	if (!latest) stands = h('p', {}, 'No proof has been sent.');
	else if (latest.closed_at) {
		stands = h('p', {}, `Proof ${latest.number} was closed when the decision was taken back. ${outcome(latest)}`);
	} else {
		stands = [
			!status.current && h('p', {class: 'alert'},
				`The article is not what proof ${latest.number} showed, so that proof does not count. Send a new one.`),
			h('p', {}, `Proof ${latest.number}, sent ${day(latest.sent_at)}, due ${day(latest.due_date)}${
				latest.answer ? '' : lateness(latest)}. ${latest.answer ? outcome(latest)
				: `Waiting for ${answerer ?? 'the author'}.`}`),
			answers(latest),
		];
	}
	const late = latest && !latest.answer && !latest.closed_at && daysLeft(latest.due_date) < 0;
	return h('section', {id: 'proof'},
		h('h2', {}, 'Proof for the authors'),
		h('p', {class: 'muted'}, 'The authors are shown the saved full text as a web page and print layout, with the published file if one is uploaded; without full text, the uploaded PDF. Upload the final file first: one added or replaced later means a new proof.'),
		stands,
		latest && h('p', {}, h('a', {href: `#/editor/${paper.id}/proof`}, `See what proof ${latest.number} showed`)),
		late && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
			() => ctx.store.rpc('remind_proof', {p_submission: paper.id}),
			{done: 'Reminder prepared. See “Messages”.'})}, 'Prepare a reminder about the proof')),
		form,
		history(earlier ?? []));
}

/** The authors' part of their manuscript's page, once a proof has been sent */
export function authorProof(ctx, paper, proofs) {
	const latest = newest(proofs);
	if (!latest) return null;
	const mine = latest.answerer === ctx.person.id && waiting(paper, latest) && paper.shown !== 'published';
	return h('section', {},
		h('h2', {}, 'Proof of your article'),
		h('p', {}, `Proof ${latest.number}, sent ${day(latest.sent_at)}, answer due ${day(latest.due_date)}. ${
			latest.answer || latest.closed_at ? outcome(latest) : 'Not answered yet.'}`),
		h('p', {}, h('a', {class: mine ? 'button' : null, href: `#/author/${paper.id}/proof`},
			mine ? 'Check the proof' : 'Read the proof')));
}

/** The article as a proof holds it, laid out as its web page */
function webProof(article, files) {
	const authors = article.author_details?.length ? article.author_details
		: article.authors.map((name) => ({name}));
	const main = languageOf(article.language)?.code;
	return h('article', {class: 'reading proof', 'aria-label': 'The article as it will appear'},
		article.section && h('p', {class: 'muted', dir: 'auto'}, article.section),
		h('h2', {class: 'title', dir: 'auto', lang: main}, article.title),
		h('ul', {class: 'authors'}, authors.map((a) => h('li', {dir: 'auto'},
			a.name, a.affiliation && `, ${a.affiliation}`, a.orcid && `, ORCID ${a.orcid}`))),
		article.abstract && [h('h3', {}, 'Abstract'),
			h('p', {class: 'prose', dir: 'auto', lang: main}, article.abstract)],
		article.keywords?.length > 0 && [h('h3', {}, 'Keywords'),
			h('p', {class: 'prose', dir: 'auto'}, article.keywords.join(', '))],
		// An approval covers the language and what is said in further ones
		languagesView(article, {level: 3}),
		article.full_text ? preview(article.full_text, files)
			: h('p', {class: 'note'}, 'This article has no web full text: readers get its title, authors, abstract, statements and the file.'),
		declarationsOf(article).map(({title, lines, link, email}) => [h('h3', {}, title),
			lines.length > 0 && h('p', {class: 'prose', dir: 'auto'}, lines.join('\n')),
			link && h('p', {}, h('a', {href: link.address, rel: 'noopener noreferrer', target: '_blank'}, link.text)),
			email && h('p', {}, email)]),
		h('p', {}, `Licence: ${article.licence ?? 'not stated'}`));
}

/** The answering author's two ways to answer */
function answerForm(ctx, paper, proof, current) {
	let draft;
	const send = (approve, words, done) => ctx.attempt(() => ctx.store.rpc('answer_proof',
		{p_proof: proof.id, p_approve: approve, p_corrections: words}), {done, draft: approve ? undefined : draft});
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const words = new FormData(form).get('corrections');
		ctx.confirm(`Send these corrections to proof ${proof.number} to the editors? Each proof takes one answer.`,
			'Send corrections', () => send(false, words, 'Corrections sent.'));
	}},
		field('Corrections', h('textarea', {name: 'corrections', rows: 8, required: true, maxlength: 20000, dir: 'auto'}),
			'Say where each one is and what it should say.'),
		h('button', {type: 'submit', class: 'quiet'}, 'Send corrections'));
	draft = ctx.keepDraft(form, `proof.${proof.id}`);
	return h('section', {id: 'answer'},
		h('h2', {}, 'Your answer'),
		h('p', {}, 'You answer for all the authors. Either approve the proof, or list what must be corrected.'),
		current && h('p', {}, h('button', {type: 'button', onclick: () => ctx.confirm(
			`Approve proof ${proof.number} of “${paper.title}” for all the authors, as it is shown here?`,
			'Approve proof', () => send(true, '', 'Proof approved.'))}, 'Approve this proof')),
		form);
}

/** @param {'author'|'editor'} side  whose screen it is reached from */
export async function proofPage(ctx, id, side) {
	const [proofs, [paper], authors, published] = await Promise.all([
		ctx.store.select('proofs', {submission_id: id}), ctx.store.select('submissions', {id}),
		ctx.store.select('submission_authors', {submission_id: id}),
		ctx.store.select('articles', {submission_id: id})]);
	const back = h('p', {}, h('a', {href: `#/${side}/${id}`}, 'Back to the manuscript'));
	const [latest, ...earlier] = proofs.sort((a, b) => b.number - a.number);
	if (!paper || !latest) return [back, h('h1', {}, 'Proof'), empty('There is no proof here for you to read.')];

	const open = !latest.closed_at && !published.length;
	const {current} = open ? await ctx.store.rpc('proof_status', {p_submission: id}) : {current: false};
	const article = latest.content;
	// A picture replaced since the proof was sent is no longer stored
	const files = new Map(await Promise.all(Object.entries(latest.figures ?? {})
		.map(async ([name, place]) => [name, await ctx.store.download(place).catch(() => null)])));
	const answerer = authors.find((a) => a.user_id === latest.answerer)?.full_name ?? 'one of the authors';
	const mine = side === 'author' && latest.answerer === ctx.person.id;
	const download = () => ctx.attempt(async () => {
		const bytes = await ctx.store.download(latest.file_path);
		save(bytes, TYPES[latest.file_extension], `proof-${latest.number}.${latest.file_extension}`);
	}, {stay: true});

	return [
		back,
		h('h1', {}, `Proof ${latest.number}`),
		h('p', {class: 'title', dir: 'auto'}, paper.title),
		h('p', {}, `Sent ${day(latest.sent_at)}. Answer due ${day(latest.due_date)}${
			latest.answer || latest.closed_at ? '' : lateness(latest)}. ${latest.answer || latest.closed_at
			? outcome(latest) : 'Not answered yet.'}`),
		answers(latest),
		open && !current && h('p', {class: 'alert'}, side === 'author'
			? 'The article has changed since this proof was sent, so it cannot be approved. The editor can send a new one.'
			: 'The article is not what this proof showed, so the proof does not count. Send a new one.'),
		published.length > 0 && h('p', {class: 'note'}, 'The article has been published. This proof is kept as it was sent.'),
		!mine && h('p', {class: 'muted', dir: 'auto'}, `${answerer} answers for the authors.`),
		latest.note && h('div', {class: 'note'}, h('h2', {}, 'Note from the editors'),
			h('p', {class: 'prose', dir: 'auto'}, latest.note)),
		h('p', {class: 'muted'}, `Read the whole article: its web page below${
			article.full_text ? ', the print layout' : ''}${latest.file_path ? ' and the file' : ''}. ${NOT_PART}`),
		h('p', {class: 'actions'},
			article.full_text && h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
				async () => openPrintView(printParts({journal: ctx.journal, article, fullText: article.full_text, files})),
				{stay: true, done: 'Print layout opened in a new window.'})}, 'Open the print layout'),
			latest.file_path && h('button', {type: 'button', class: 'quiet', onclick: download},
				`Download the file readers will get (${latest.file_extension.toUpperCase()})`)),
		webProof(article, files),
		appendixNames(article),
		mine && open && !latest.answer && answerForm(ctx, paper, latest, current),
		history(earlier),
	];
}
