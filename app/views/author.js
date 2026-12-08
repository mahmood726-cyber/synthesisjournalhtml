import {h, field, track, statusMark, empty, day, NEXT, turn, goTo, step, fold} from '../ui.js';
import {fileList, addFile, readFile, KIND, ACCEPT} from './files.js';
import {assistantSection} from './assistant.js';
import {classFields} from './classify.js';
import {abstractBoxes} from './abstract.js';
import {newAppendices, addAppendix, appendixList, appendixPanel} from './appendices.js';
import {discussion} from './discussion.js';
import {languageFields, languagesFor, languagesView} from './languages.js';
import {noteFields, latestNotes, notesView} from './notes.js';
import {statementFields, authorStatementFields, readAuthor, authorsPart, checklistFields, refreshRoles, statementList,
	statementsFor} from './statements.js';
import {authorProof, newest, waiting} from './proofs.js';
import {consentFields, preprintRecords, authorPreprint, preparedChoice} from './preprints.js';
import {automationOn, authorChecks, pledgeFields, ofRound, stateMark, readableOnly, checkReadable, READABLE_ACCEPT,
	READABLE_HINT} from './automation.js';
import {nominationFields} from './pipeline.js';

async function myPapers({store, journal}) {
	const mine = await store.select('submission_authors', {user_id: store.userId});
	const ids = new Set(mine.map((a) => a.submission_id));
	const all = await store.select('submissions', {journal_id: journal.id});
	const published = new Set((await store.select('articles')).map((a) => a.submission_id));
	return all.filter((s) => ids.has(s.id))
		.map((s) => ({...s, shown: published.has(s.id) ? 'published' : s.status}))
		.sort((a, b) => b.created_at - a.created_at);
}

/** Who has to act next, seen by an author */
const WHOSE = {draft: 'Your move', revisions_requested: 'Your move', submitted: 'With the journal',
	under_review: 'With the journal', accepted: 'With the journal'};

export async function authorHome(ctx) {
	const papers = await myPapers(ctx);
	const proofs = await ctx.store.select('proofs');
	const states = await automationOn(ctx) ? await ctx.store.select('screening_states') : [];
	const checksOf = (s) => ofRound(states.filter((c) => c.submission_id === s.id), s.round);
	/** A proof of this paper waiting for this person's answer */
	const asked = (s) => {
		const proof = newest(proofs.filter((p) => p.submission_id === s.id));
		return s.shown !== 'published' && proof?.answerer === ctx.person.id && waiting(s, proof);
	};
	return [
		h('div', {class: 'heading'}, h('h1', {}, 'Your manuscripts'),
			h('a', {class: 'button', href: '#/author/new'}, 'Start a submission')),
		papers.length === 0 && empty('You have no manuscripts here yet. Start a submission to see its progress.'),
		h('ul', {class: 'rows'}, papers.map((s) =>
			h('li', {},
				h('a', {class: 'title', dir: 'auto', href: `#/author/${s.id}`}, s.title),
				statusMark(s.shown),
				(['submitted', 'under_review'].includes(s.shown)
					|| (s.shown === 'revisions_requested' && checksOf(s)?.state === 'returned')) && stateMark(checksOf(s)),
				turn(asked(s) ? 'Your move' : WHOSE[s.shown]),
				s.shown !== 'draft' && track(s.shown),
				h('p', {class: 'muted'}, s.manuscript_number && `Manuscript ${s.manuscript_number}. `,
					asked(s) ? 'Check the proof of your article.' : nextFor(s.shown, checksOf(s)))))),
	];
}

/** What an author is told happens next, where the automated checks have a say */
function nextFor(shown, checks) {
	if (shown === 'submitted' && checks?.state === 'reading') return 'Next: the automated checks finish reading it.';
	if (shown === 'submitted' && checks?.state === 'held') return 'Next: an editor looks at it.';
	if (shown === 'revisions_requested' && checks?.state === 'returned') {
		return 'The automated checks returned it. Open it to correct it, or to say why a point does not apply.';
	}
	return NEXT[shown];
}

/** @param {boolean} [readable]  where only Word and plain text are taken */
const fileInput = (name, readable) => h('input', {type: 'file', name, accept: readable ? READABLE_ACCEPT : ACCEPT,
	required: true});
/** Whether a journal's checks need this file to be one they can read */
const mustRead = (ctx, auto, kind) => readableOnly(auto)
	&& (kind === 'manuscript' || ctx.journal.review_model === 'double_anonymous');
const hintFor = (ctx, auto, kind) => {
	if (kind === 'manuscript') return mustRead(ctx, auto, kind) ? READABLE_HINT : FILE_HINT;
	return mustRead(ctx, auto, kind) ? `${BLIND_HINT} ${READABLE_HINT}` : BLIND_HINT;
};
const FILE_HINT = 'PDF, Word (.docx), ODT, RTF or text, up to 5 MB.';
const BLIND_HINT = 'Reviewers see only this copy. Remove names from the text, the headers and the file’s properties (in Word: File, Info, Check for Issues, Inspect Document).';

const same = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

const PARTS_HINT = 'Indexes such as PubMed ask for a name in two parts, and we never guess them. Tick the box for a person who has only one name.';
/** The boxes for a name in parts; `whose` names the person where several are listed */
function nameBoxes(prefix, whose = '', values = {}) {
	const given = h('input', {name: `${prefix}Given`, maxlength: 200, dir: 'auto', value: values.given_names ?? ''});
	const family = h('input', {name: `${prefix}Family`, maxlength: 200, dir: 'auto', value: values.family_name ?? ''});
	const whole = String(values.full_name ?? '').trim();
	const only = h('input', {type: 'checkbox', name: `${prefix}Single`, checked: Boolean(whole)
		&& [values.family_name, values.given_names].includes(whole) && !(values.family_name && values.given_names)});
	const parts = [field(`Given names${whose}`, given), field(`Family name${whose}`, family)];
	// Kept on the box so that text put back by the browser can show the same
	only.update = () => {
		for (const [i, control] of [given, family].entries()) {
			parts[i].hidden = only.checked;
			control.required = !only.checked;
		}
	};
	only.addEventListener('change', only.update);
	only.update();
	return [parts, h('label', {class: 'check'}, only, `Only one name${whose}`)];
}
const refreshNames = (form) => form.querySelectorAll('input[name$="Single"]').forEach((box) => box.update());

/** The parts as the boxes of one person hold them; a single name is kept whole */
function partsOf(box, fullName) {
	const get = (end) => box.querySelector(`input[name$="${end}"]`);
	return get('Single').checked ? {given_names: '', family_name: fullName.trim()}
		: {given_names: get('Given').value, family_name: get('Family').value};
}

const part = (title, ...fields) => h('div', {class: 'group'}, h('h2', {}, title), fields);

/** Said to authors beside the boxes for further languages */
const READ_BY = 'Reviewers read them too, so leave out your names.';

/** This person as they last described themselves on a manuscript they sent */
async function lastGiven(ctx) {
	const sent = (await ctx.store.select('submission_authors', {user_id: ctx.store.userId}))
		.filter((a) => a.position === 1);
	const when = new Map((await ctx.store.select('submissions')).map((s) => [s.id, s.created_at]));
	return sent.sort((a, b) => (when.get(b.submission_id) ?? 0) - (when.get(a.submission_id) ?? 0))[0] ?? {};
}

export async function newPaper(ctx) {
	const last = await lastGiven(ctx);
	const sections = await ctx.store.select('sections', {journal_id: ctx.journal.id});
	const kind = classFields(sections.filter((x) => x.open));
	const abstract = abstractBoxes(sections, kind.choice);
	const attached = newAppendices(ctx, sections, kind.choice);
	const spoken = languageFields(null, {kept: ctx.savedDraft('new-submission').transLanguage?.length, note: READ_BY});
	const rows = h('div', {class: 'coauthors'});
	let draft;
	// The rows' own legends only: each row holds the legend of its roles too
	const renumber = () => rows.querySelectorAll(':scope > fieldset > legend')
		.forEach((legend, i) => { legend.textContent = `Co-author ${i + 1}`; });
	const addRow = ({focus = false} = {}) => {
		const name = h('input', {name: 'coName', maxlength: 200, required: true, dir: 'auto'});
		const row = h('fieldset', {class: 'pair'}, h('legend', {}),
			field('Name', name),
			field('E-mail', h('input', {name: 'coEmail', type: 'email', required: true})),
			nameBoxes('co'),
			field('Affiliation (optional)', h('input', {name: 'coAffiliation', maxlength: 300, dir: 'auto'})),
			field('ORCID (optional)', h('input', {name: 'coOrcid'})),
			authorStatementFields('this co-author'),
			h('button', {type: 'button', class: 'quiet', onclick: () => {
				row.remove();
				renumber();
				draft.save();
				add.focus();
			}}, 'Remove co-author'));
		rows.append(row);
		renumber();
		if (focus) name.focus();
	};
	const add = h('button', {type: 'button', class: 'quiet', onclick: () => addRow({focus: true})},
		'Add a co-author');
	const me = h('div', {class: 'me'},
		field('Your name as it should appear', h('input', {name: 'myName', required: true, maxlength: 200, dir: 'auto',
			value: last.full_name ?? ctx.person.name}),
			'You are listed first. Any writing system is fine.'),
		h('div', {class: 'pair'}, nameBoxes('my', ' of yours', last)),
		h('p', {class: 'muted'}, PARTS_HINT),
		h('div', {class: 'pair'},
			field('Your affiliation (optional)', h('input', {name: 'myAffiliation', maxlength: 300, dir: 'auto',
				value: last.affiliation ?? ''})),
			field('Your ORCID (optional)', h('input', {name: 'myOrcid', placeholder: '0000-0000-0000-0000',
				value: last.orcid ?? ''}))),
		authorStatementFields('you', {corresponding: true, first: true}));
	const stated = statementFields(null, {funders: ctx.savedDraft('new-submission').funderName?.length,
		interests: [competingField(), fundingField()]});
	const auto = await automationOn(ctx);
	// Where reviewers are invited automatically, the sender promises to review
	const pledge = auto?.auto_invite ? pledgeFields() : null;
	const checklist = checklistFields(ctx.journal.review_model, [], {pledge: Boolean(pledge), subjects: pledge?.view});
	const nominees = auto?.nominees ? nominationFields() : null;
	const notes = noteFields(null, '', ctx.savedDraft('new-submission'));
	// Off until ticked, and never kept with the draft. A preprint is a PDF: the
	// manuscript itself, or one sent for it where the checks need a Word file
	const early = ctx.journal.preprints ? consentFields(ctx) : null;

	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const myName = data.get('myName');
		const coauthors = data.getAll('coName').map((name, i) => ({name, email: data.getAll('coEmail')[i]}));
		const chosen = kind.read(form);
		// Everything is checked before anything is saved
		ctx.attempt(async () => {
			const languages = spoken.empty() ? null : spoken.read();
			const emails = [ctx.person.email, ...coauthors.map((c) => c.email.trim().toLowerCase())];
			if (new Set(emails).size !== emails.length) {
				throw new Error('an e-mail address is listed twice, or a co-author has your own address');
			}
			abstract.check();
			const files = [data.get('manuscript'), data.get('anonymised')];
			checkReadable(auto, files[0], ...(mustRead(ctx, auto, 'anonymised_manuscript') ? [files[1]] : []));
			const [full, blind] = await Promise.all(files.map(readFile));
			if (same(full.bytes, blind.bytes)) {
				throw new Error('the two files are identical; the second must have all names removed');
			}
			const appendices = await attached.read();
			const promise = pledge?.read();
			const named = nominees?.read();
			const boxes = [me, ...rows.children];
			const people = boxes.map((box, i) => ({
				email: i ? coauthors[i - 1].email : ctx.person.email,
				name: i ? coauthors[i - 1].name : myName, ...readAuthor(box)}));
			const names = boxes.map((box, i) => partsOf(box, people[i].name));
			requireRoles(people);
			for (const [i, value] of [data.get('myOrcid'), ...data.getAll('coOrcid')].entries()) {
				if (value?.trim() && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(value.trim())) {
					throw new Error(`the ORCID of ${people[i].name} should look like 0000-0002-1825-0097, without a web address`);
				}
			}
			const statements = JSON.stringify({...stated.read(form), ...authorsPart(people),
				checklist: checklist.read(form)});
			const toEditor = notes.empty() ? null : notes.read();
			const preprint = early?.wanted() ? early.read() : null;
			if (preprint) early.requirePdf(data.get('manuscript'));
			const summary = [`Send “${data.get('title')}” to the journal?`,
				`Authors: ${[myName, ...coauthors.map((c) => c.name)].join(', ')}.`,
				`Manuscript: ${files[0].name}. Copy without names: ${files[1].name}.`,
				preprint && `You also ask to post it as a public preprint, licence ${JSON.parse(preprint).licence}; ${ctx.journal.preprints_auto
					? 'it is posted at once if the automated checks pass it, with no editor reading it first, and you answer for it' : 'an editor decides that'}.`,
				'You cannot change it after sending.'].filter(Boolean).join(' ');
			ctx.confirm(summary, 'Submit manuscript', () => ctx.attempt(async () => {
				const id = await ctx.store.rpc('create_submission', {
					p_journal: ctx.journal.id, p_title: data.get('title'), p_abstract: data.get('abstract'),
					p_author_name: myName, p_coauthors: JSON.stringify(coauthors)});
				try {
					await ctx.store.rpc('describe_submission', {p_submission: id,
						p_competing: data.get('competing'), p_funding: data.get('funding'),
						p_authors: JSON.stringify([{email: ctx.person.email,
							affiliation: data.get('myAffiliation'), orcid: data.get('myOrcid'), ...names[0]},
						...coauthors.map((c, i) => ({email: c.email, affiliation: data.getAll('coAffiliation')[i],
							orcid: data.getAll('coOrcid')[i], ...names[i + 1]}))])});
					await ctx.store.rpc('declare_statements', {p_submission: id, p_statements: statements});
					if (toEditor) await ctx.store.rpc('save_editor_notes', {p_submission: id, ...toEditor});
					if (languages) await ctx.store.rpc('save_languages', {p_submission: id, ...languages});
					if (preprint) await ctx.store.rpc('request_preprint', {p_submission: id, p_consent: preprint});
				} catch (error) {
					error.lead = 'Saved as a draft but not sent.';
					location.hash = `#/author/${id}`;
					throw error;
				}
				draft.clear();
				try {
					if (chosen.p_section || chosen.p_keywords.length) {
						await ctx.store.rpc('classify', {p_submission: id, ...chosen});
					}
					await addFile(ctx.store, id, 'manuscript', files[0]);
					await addFile(ctx.store, id, 'anonymised_manuscript', files[1]);
					if (preprint) await early.upload(ctx.store, id);
					for (const one of appendices) await addAppendix(ctx.store, id, one);
					if (promise) await ctx.store.rpc('pledge_review', {p_submission: id, ...promise});
					if (named) await ctx.store.rpc('save_nominations', {p_submission: id, p_nominees: named});
					await ctx.store.rpc('submit_submission', {p_submission: id});
				} catch (error) {
					// The draft exists with all its authors, so take the person to it
					error.lead = 'Saved as a draft but not sent.';
					location.hash = `#/author/${id}`;
					throw error;
				}
				location.hash = `#/author/${id}`;
			}, {done: 'Submitted.'}));
		}, {stay: true});
	}},
		h('p', {class: 'muted'}, 'All boxes are needed unless marked optional. Your text is saved in this browser as you type; files are not.'),
		ctx.journal.about?.guidelines && h('details', {}, h('summary', {}, 'Author guidelines'),
			h('p', {class: 'prose', dir: 'auto'}, ctx.journal.about.guidelines)),
		part('The paper',
		field('Title', h('textarea', {name: 'title', required: true, maxlength: 500, rows: 2, dir: 'auto'})),
		// The section comes first: it settles what the abstract is asked to hold
		kind.view, abstract.view, spoken.view),
		part('Authors', me, rows, add),
		part('Statements',
			h('p', {class: 'muted'}, 'These are published with the article. Reviewers do not see them.'),
			stated.view),
		part('Files',
		field('Manuscript', fileInput('manuscript', mustRead(ctx, auto, 'manuscript')), hintFor(ctx, auto, 'manuscript')),
		field('Manuscript with names removed', fileInput('anonymised', mustRead(ctx, auto, 'anonymised_manuscript')),
			hintFor(ctx, auto, 'anonymised_manuscript'))),
		h('div', {class: 'group'}, attached.view),
		part('For the editor (optional)', notes.view),
		early && h('div', {class: 'group'}, fold('Preprint (optional)', {}, early.view)),
		nominees && part('Reviewers you name', nominees.view),
		part('Before you send', checklist.view),
		h('button', {type: 'submit'}, 'Check and submit'));
	const earlier = ctx.savedDraft('new-submission').coName?.length ?? 0;
	for (let i = 0; i < earlier; i++) addRow();
	// A reload keeps the titles typed; the files have to be chosen again
	for (let i = ctx.savedDraft('new-submission').appendixTitle?.length ?? 0; i > 0; i--) attached.add();
	draft = ctx.keepDraft(form, 'new-submission');
	if (pledge) {
		if (ctx.savedDraft('new-submission').subjects?.[0]) pledge.keep();
		else pledge.follow(form.elements.keywords.value);
		form.addEventListener('input', (event) => {
			if (event.target.name !== 'keywords') return;
			pledge.follow(event.target.value);
			draft.save();
		});
	}
	refreshRoles(form);
	stated.refresh();
	spoken.refresh();
	refreshNames(form);
	abstract.refresh();
	attached.refresh();
	return [h('h1', {}, 'New submission'), form];
}

/** What to say where a file was chosen but never added, or nothing */
function unsavedFile() {
	const box = [...document.querySelectorAll('#main input[data-unsaved]')].find((input) => input.files.length);
	return box ? `you chose “${box.files[0].name}” but did not press “${box.dataset.unsaved}”: press it, or clear the box`
		: null;
}

const competingField = (value) => field('Competing interests', h('textarea', {name: 'competing', rows: 2, required: true,
	maxlength: 5000, dir: 'auto', value: value ?? ''}), 'Published with the article. If there are none, write "None".');
const fundingField = (value) => field('Anything else about funding (optional)', h('textarea', {name: 'funding', rows: 2,
	maxlength: 5000, dir: 'auto', value: value ?? ''}), 'For example, what the funders did. Published with the article.');

function requireRoles(people) {
	const idle = people.find((p) => !p.roles.length);
	if (idle) throw new Error(`choose at least one contribution for ${idle.name}`);
}

/**
 * Boxes for the people already listed, plus the statements.
 * @param {object} [current]  the statements saved before
 */
function detailFields(ctx, authors, statement, current, key) {
	const boxes = authors.map((a) => h('fieldset', {class: 'pair'}, h('legend', {dir: 'auto'}, a.full_name),
		nameBoxes('author', ` of ${a.full_name}`, a),
		field(`Affiliation of ${a.full_name} (optional)`,
			h('input', {name: 'affiliation', maxlength: 300, dir: 'auto', value: a.affiliation ?? ''})),
		field(`ORCID of ${a.full_name} (optional)`,
			h('input', {name: 'orcid', value: a.orcid ?? '', placeholder: '0000-0000-0000-0000'})),
		authorStatementFields(a.full_name, {roles: current?.contributions?.[a.email], first: a === authors[0],
			corresponding: current?.corresponding ? current.corresponding === a.email : a.position === 1})));
	const stated = statementFields(current, {funders: ctx.savedDraft(key).funderName?.length,
		interests: [competingField(statement?.competing_interests), fundingField(statement?.funding)]});
	const people = () => authors.map((a, i) => ({email: a.email, name: a.full_name, ...readAuthor(boxes[i])}));
	return {
		view: [h('p', {class: 'muted'}, PARTS_HINT), boxes, stated.view],
		refresh: (form) => {
			refreshRoles(form);
			stated.refresh();
			refreshNames(form);
		},
		/** The authors' names, affiliations and ORCIDs, as the database takes them */
		details: (data) => JSON.stringify(authors.map((a, i) => ({email: a.email,
			affiliation: data.getAll('affiliation')[i], orcid: data.getAll('orcid')[i],
			...partsOf(boxes[i], a.full_name)}))),
		people,
		/** The statements as the boxes now hold them */
		statements: (form, more = {}) => JSON.stringify({...stated.read(form), ...authorsPart(people()), ...more}),
	};
}

/** Keeps typed details through redraws; a change of authors starts them afresh */
const detailsKey = (form, paper, authors) => `${form}.${paper.id}.${authors.map((a) => a.email).join(',')}`;

function detailsForm(ctx, paper, authors, statement, current, kept, promise = {}) {
	let draft;
	const key = detailsKey('details', paper, authors);
	const details = detailFields(ctx, authors, statement, current, key);
	const saved = latestNotes(kept);
	const notes = noteFields(saved, saved?.cover_letter, ctx.savedDraft(key));
	const checklist = checklistFields(ctx.journal.review_model, current?.checklist, promise);
	const save = async () => {
		const data = new FormData(form);
		await ctx.store.rpc('describe_submission', {p_submission: paper.id,
			p_authors: details.details(data), p_competing: data.get('competing'),
			p_funding: data.get('funding')});
		await ctx.store.rpc('declare_statements', {p_submission: paper.id,
			p_statements: details.statements(form, {checklist: checklist.read(form)})});
		await ctx.store.rpc('save_editor_notes', {p_submission: paper.id, ...notes.read()});
	};
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(save, {done: 'Details saved.', draft});
	}},
		details.view,
		notes.view,
		checklist.view,
		// Saved as far as it is filled in; sending asks for the rest
		h('button', {type: 'submit', class: 'quiet', formnovalidate: true}, 'Save author details and statements'));
	draft = ctx.keepDraft(form, key);
	details.refresh(form);
	return {form, save, draft: () => draft, ticked: () => checklist.ticked(form),
		view: [h('h2', {}, 'Author details and statements'), form]};
}

function draftEditor(ctx, paper, authors, files, statement, sections, current, kept, said, records,
	{auto, promised, appendices = [], nominations = []} = {}) {
	const id = paper.id;
	const early = preparedChoice(ctx, paper, records, paper.round);
	const upload = (kind, hint) => {
		const current = files.find((f) => f.kind === kind);
		const input = h('input', {type: 'file', accept: mustRead(ctx, auto, kind) ? READABLE_ACCEPT : ACCEPT,
			'data-unsaved': kind === 'manuscript' ? 'Upload manuscript' : 'Upload copy without names'});
		return h('div', {class: 'upload'},
			field(current ? `Replace: ${KIND[kind]}` : `Add: ${KIND[kind]}`, input,
				current ? `A ${current.extension.toUpperCase()} file is saved. ${hint}` : hint),
			h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
				() => addFile(ctx.store, id, kind, input.files[0]), {done: 'File saved.'})},
				`Upload ${kind === 'manuscript' ? 'manuscript' : 'copy without names'}`));
	};
	const another = h('form', {class: 'inline', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(another);
		ctx.attempt(() => ctx.store.rpc('add_coauthor',
			{p_submission: id, p_name: data.get('name'), p_email: data.get('email')}), {done: 'Co-author added.'});
	}},
		field('Co-author name', h('input', {name: 'name', required: true, maxlength: 200, dir: 'auto'})),
		field('Co-author e-mail', h('input', {name: 'email', type: 'email', required: true})),
		h('button', {type: 'submit', class: 'quiet'}, 'Add co-author'));
	const pledge = auto?.auto_invite ? pledgeFields(paper.keywords) : null;
	const details = detailsForm(ctx, paper, authors, statement, current, kept,
		{pledge: Boolean(pledge), promised, subjects: pledge?.view});
	if (pledge && ctx.savedDraft(detailsKey('details', paper, authors)).subjects?.[0]) pledge.keep();
	const nominees = auto?.nominees ? nominationFields(nominations) : null;
	const kind = classFields(sections.filter((x) => x.open || x.id === paper.section_id), paper);
	const classForm = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(saveKind, {done: 'Saved.'});
	}}, kind.view, h('button', {type: 'submit', class: 'quiet'}, sections.length ? 'Save section and keywords' : 'Save keywords'));
	classForm.addEventListener('input', (event) => event.target.name === 'keywords' && pledge?.follow(event.target.value));
	const saveKind = () => ctx.store.rpc('classify', {p_submission: id, ...kind.read(classForm)});
	// Kept apart from the section, but follows it
	const abstract = abstractBoxes(sections, kind.choice, paper.abstract, {needed: false});
	const title = h('textarea', {name: 'title', required: true, maxlength: 500, rows: 2, dir: 'auto', value: paper.title});
	const saveAbstract = async () => {
		await ctx.store.rpc('save_title', {p_submission: id, p_title: title.value});
		await ctx.store.rpc('save_abstract', {p_submission: id, p_abstract: abstract.value()});
	};
	const abstractForm = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(async () => {
			await saveAbstract();
			abstractDraft.clear();
		}, {done: 'Saved.'});
	}}, field('Title', title), abstract.view,
		h('button', {type: 'submit', class: 'quiet', formnovalidate: true}, 'Save title and abstract'));
	const abstractDraft = ctx.keepDraft(abstractForm, `abstract.${paper.id}`);
	abstract.refresh();
	const key = `languages.${paper.id}`;
	const spoken = languageFields(said, {kept: ctx.savedDraft(key).transLanguage?.length, note: READ_BY,
		action: h('p', {}, h('button', {type: 'submit', class: 'quiet'}, 'Save language details'))});
	const languageForm = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(saveLanguages, {done: 'Saved.'});
	}}, spoken.view);
	const languageDraft = ctx.keepDraft(languageForm, key);
	spoken.refresh();
	const saveLanguages = async () => {
		if (!said && spoken.empty()) return;
		await ctx.store.rpc('save_languages', {p_submission: id, ...spoken.read()});
		languageDraft.clear();
	};
	// Sending saves what is in the boxes first, so nothing typed is left behind
	const send = () => {
		if (!classForm.reportValidity() || !abstractForm.reportValidity() || !languageForm.reportValidity()
			|| !details.form.reportValidity()) return;
		const forgotten = unsavedFile();
		if (forgotten) {
			ctx.attempt(async () => { throw new Error(forgotten); }, {stay: true});
			return;
		}
		ctx.confirm(
			`Send “${title.value.trim()}” to the journal with these authors: ${authors.map((a) => a.full_name).join(', ')}?${
				early?.wanted() ? ` You also ask to post it as a public preprint; ${ctx.journal.preprints_auto
					? 'it is posted at once if the automated checks pass it, with no editor reading it first' : 'an editor decides that'}.` : ''} You cannot change it after sending.`,
			'Submit manuscript',
			() => ctx.attempt(async () => {
				// An unfinished consent stops here, before anything is sent
				early?.check();
				if (early?.wanted() && !early.hasPdf() && !files.some((f) => f.kind === 'preprint_pdf')
					&& files.some((f) => f.kind === 'manuscript' && f.extension !== 'pdf')) {
					throw new Error('a preprint is posted as a PDF: upload the manuscript as a PDF, or do not ask for a preprint');
				}
				await early?.save();
				await details.save();
				await saveKind();
				abstract.check();
				await saveAbstract();
				abstractDraft.clear();
				await saveLanguages();
				if (pledge) {
					if (!details.ticked()) throw new Error('confirm the list before sending');
					await ctx.store.rpc('pledge_review', {p_submission: id, ...pledge.read()});
				}
				if (nominees) await ctx.store.rpc('save_nominations', {p_submission: id, p_nominees: nominees.read()});
				await ctx.store.rpc('submit_submission', {p_submission: id});
			}, {done: 'Submitted.', draft: details.draft()}));
	};

	return h('section', {},
		h('h2', {}, sections.length ? 'Section and keywords' : 'Keywords'),
		classForm,
		h('h2', {}, 'Title and abstract'),
		abstractForm,
		languageForm,
		h('h2', {}, 'Authors'),
		h('ul', {class: 'rows'}, authors.map((a) => h('li', {},
			h('span', {dir: 'auto'}, a.full_name), ` (${a.email}) `,
			a.user_id !== ctx.person.id && h('button', {type: 'button', class: 'quiet',
				'aria-label': `Remove ${a.full_name}`, onclick: () => ctx.attempt(() => ctx.store.rpc(
					'remove_coauthor', {p_submission: id, p_email: a.email}), {done: 'Co-author removed.'})}, 'Remove')))),
		another,
		details.view,
		h('h2', {}, 'Files'),
		fileList(ctx, files),
		upload('manuscript', hintFor(ctx, auto, 'manuscript')),
		upload('anonymised_manuscript', hintFor(ctx, auto, 'anonymised_manuscript')),
		appendixPanel(ctx, paper, paper.round, appendices,
			sections.find((x) => x.id === paper.section_id)?.checklist),
		assistantSection(ctx, {paper, authors, files, stated: current}),
		early && [h('h2', {}, 'Preprint (optional)'), early.view],
		nominees?.view,
		h('h2', {}, 'Send it'),
		h('button', {type: 'button', id: 'send', onclick: send}, 'Submit manuscript'));
}

/** Sent where a version corrected after an automatic return comes with no reply */
export const NO_REPLY = 'No reply was written. This version was sent to correct points raised by the automated checks.';

function revisionForm(ctx, paper, authors, statement, sections, current, kept, said, records,
	{auto, checks, appendices = []} = {}) {
	const id = paper.id;
	const early = preparedChoice(ctx, paper, records, paper.round + 1);
	const kind = classFields(sections.filter((x) => x.open || x.id === paper.section_id), paper);
	const key = detailsKey('revision', paper, authors);
	const spoken = languageFields(said, {kept: ctx.savedDraft(key).transLanguage?.length,
		note: `${READ_BY} If you change the title or abstract, change these to match.`});
	const details = detailFields(ctx, authors, statement, current, key);
	const abstract = abstractBoxes(sections, kind.choice, paper.abstract);
	// Who is suggested and opposed stays; a cover letter belongs to one version
	const notes = noteFields(latestNotes(kept),
		kept.find((n) => n.round === paper.round + 1)?.cover_letter, ctx.savedDraft(key));
	let draft;
	// Returned by the checks: the files are what matters, and the rest stays as sent
	const brief = Boolean(checks?.answering);
	const about = [
		field('Title', h('textarea', {name: 'title', required: true, maxlength: 500, rows: 2, dir: 'auto', value: paper.title})),
		kind.view,
		abstract.view,
	];
	const reply = field(`Your reply to the editor and reviewers${brief ? ' (optional)' : ''}`,
		h('textarea', {name: 'response', rows: brief ? 4 : 8, required: !brief, maxlength: 50000, dir: 'auto'}),
		'Reviewers read this too, so leave out your names. Say what you changed.');
	const pickers = [
		field('Revised manuscript', fileInput('manuscript', mustRead(ctx, auto, 'manuscript')),
			hintFor(ctx, auto, 'manuscript')),
		field('Revised manuscript with names removed',
			fileInput('anonymised', mustRead(ctx, auto, 'anonymised_manuscript')), hintFor(ctx, auto, 'anonymised_manuscript')),
	];
	const editorOnly = [notes.view, early && [h('h3', {}, 'Preprint (optional)'), early.view]];
	const others = brief && fold('Change details, or write a reply', {class: 'change'},
		about, reply, spoken.view, details.view, editorOnly);
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const chosen = kind.read(form);
		ctx.attempt(async () => {
			abstract.check();
			const needed = sections.find((x) => x.id === chosen.p_section)?.checklist;
			if (needed && !appendices.some((x) => x.round === paper.round + 1 && x.checklist === needed && x.stored)) {
				throw new Error(`attach the completed ${needed.toUpperCase()} reporting checklist above, with “Add this file”`);
			}
			const forgotten = unsavedFile();
			if (forgotten) throw new Error(forgotten);
			const files = [data.get('manuscript'), data.get('anonymised')];
			checkReadable(auto, files[0], ...(mustRead(ctx, auto, 'anonymised_manuscript') ? [files[1]] : []));
			const [full, blind] = await Promise.all(files.map(readFile));
			if (same(full.bytes, blind.bytes)) {
				throw new Error('the two files are identical; the second must have all names removed');
			}
			requireRoles(details.people());
			const statements = details.statements(form);
			const listed = details.details(data);
			const toEditor = notes.read();
			const languages = said || !spoken.empty() ? spoken.read() : null;
			early?.check();
			if (early?.wanted()) early.requirePdf(files[0]);
			ctx.confirm(`Send the revised version of \u201c${data.get('title')}\u201d with ${files[0].name} and ${files[1].name}?${
				early?.wanted() ? ` You also ask to post this version as a public preprint; ${ctx.journal.preprints_auto
					? 'it is posted at once if the automated checks pass it, with no editor reading it first' : 'an editor decides that'}.` : ''} You cannot change it after sending.`,
				'Send revised version',
				() => ctx.attempt(async () => {
					await addFile(ctx.store, id, 'manuscript', files[0]);
					await addFile(ctx.store, id, 'anonymised_manuscript', files[1]);
					await ctx.store.rpc('declare_statements', {p_submission: id, p_statements: statements});
					await ctx.store.rpc('save_editor_notes', {p_submission: id, ...toEditor});
					if (languages) await ctx.store.rpc('save_languages', {p_submission: id, ...languages});
					await early?.save();
					// Points said not to apply go with this version, to an editor
					if (checks?.answering) {
						await ctx.store.rpc('dispute_screening',
							{p_submission: id, p_points: JSON.stringify(checks.read()), p_send: false});
					}
					await ctx.store.rpc('submit_revision', {p_submission: id, p_title: data.get('title'),
						p_abstract: data.get('abstract'),
						p_response: data.get('response').trim() || (brief ? NO_REPLY : ''),
						p_competing: data.get('competing'), p_funding: data.get('funding'),
						p_authors: listed, ...chosen});
				}, {done: 'Revised version sent.', draft}));
		}, {stay: true});
	}},
		brief ? [pickers, others] : [about, reply, spoken.view, details.view, pickers, editorOnly],
		h('button', {type: 'submit'}, 'Check and send revision'));
	draft = ctx.keepDraft(form, key);
	// A reply typed before is not hidden away
	if (others && form.elements.response.value.trim()) others.open = true;
	details.refresh(form);
	spoken.refresh();
	abstract.refresh();
	return [h('h2', {}, 'Send your revised version'), form];
}

const WITHDRAWABLE = ['submitted', 'under_review', 'revisions_requested'];

const DECISION = {accept: 'accepted', reject: 'not accepted', revisions: 'revisions requested',
	returned: 'returned for correction'};

export async function authorPaper(ctx, id) {
	const paper = (await myPapers(ctx)).find((s) => s.id === id);
	if (!paper) return [h('h1', {}, 'Manuscript not found'), h('a', {href: '#/author'}, 'Back to your manuscripts')];
	const [statement] = await ctx.store.select('statements', {submission_id: id});
	const replies = await ctx.store.select('revisions', {submission_id: id});
	const languages = await ctx.store.select('manuscript_languages', {submission_id: id});
	const [authors, files, feedback, declared, kept] = await Promise.all([
		ctx.store.select('submission_authors', {submission_id: id}),
		ctx.store.select('files', {submission_id: id}),
		ctx.store.rpc('author_feedback', {p_submission: id}),
		ctx.store.select('declarations', {submission_id: id}),
		ctx.store.select('editor_notes', {submission_id: id}),
	]);
	const appendices = await ctx.store.select('appendices', {submission_id: id});
	authors.sort((a, b) => a.position - b.position);
	const draft = paper.status === 'draft';
	const records = await preprintRecords(ctx, id);
	const sections = await ctx.store.select('sections', {journal_id: ctx.journal.id});

	const revising = paper.status === 'revisions_requested';
	const proofs = await ctx.store.select('proofs', {submission_id: id});
	const proof = newest(proofs);
	const asked = paper.shown !== 'published' && proof?.answerer === ctx.person.id && waiting(paper, proof);
	const auto = await automationOn(ctx);
	// What the authors may see of the checks of the version now with the journal
	let checks = null;
	let state = null;
	if (auto && !draft && paper.shown !== 'published') {
		const [states, reports, disputes] = await Promise.all(['screening_states', 'author_reports', 'screening_disputes']
			.map((table) => ctx.store.select(table, {submission_id: id})));
		state = ofRound(states, paper.round);
		checks = authorChecks(ctx, paper, {state, report: ofRound(reports, paper.round), disputes});
	}
	// Reports can be sent on before any editor has decided
	const released = revising && feedback.some((f) => f.source.startsWith('Reports:'))
		&& !feedback.some((f) => f.source.startsWith('Decision: '));
	const [clock] = revising && ctx.journal.pipeline?.checks ? await ctx.store.select('clocks', {submission_id: id}) : [];
	const due = clock?.author_due && clock.author_round === paper.round ? ` Please send it by ${day(clock.author_due)}.` : '';
	const top = [
		h('p', {}, h('a', {href: '#/author'}, 'Your manuscripts')),
		h('h1', {class: 'title', dir: 'auto'}, paper.title),
		statusMark(paper.shown),
		!draft && track(paper.shown),
		asked ? step(`Check the proof of your article and answer by ${day(proof.due_date)}.`,
			{action: h('a', {class: 'button', href: `#/author/${id}/proof`}, 'Open the proof')})
			: step(checks?.answering
				? `Returned for correction by automated checks. Read the points below, then send a corrected version.${due}`
				: released ? `The reports are in; no editor has decided yet. Read them below, then send your revised version.${due}`
					: revising ? `The editor asked for changes. Read the comments below, then send your revised version.${due}`
						: nextFor(paper.shown, state), {
				waiting: !revising && !draft,
				action: revising ? h('button', {type: 'button', onclick: () => goTo('revise')}, 'Go to the revision form')
					: draft && h('button', {type: 'button', onclick: () => goTo('send')}, 'Go to the end'),
			}),
	];
	const reference = h('p', {class: 'muted'}, `Started ${day(paper.created_at)}. ${paper.manuscript_number
		? `Manuscript ${paper.manuscript_number}` : `Reference ${paper.id.slice(0, 8)}`}.`);
	if (draft) {
		return [top, reference, h('p', {class: 'prose', dir: 'auto'}, paper.abstract || 'No abstract yet.'),
			draftEditor(ctx, paper, authors, files, statement, sections,
				statementsFor(declared, paper.round), kept, languagesFor(languages, paper.round), records,
				{auto, appendices, nominations: auto?.nominees
					? await ctx.store.select('nominations', {submission_id: id}) : [], promised: auto?.auto_invite
					&& (await ctx.store.select('review_pledges', {submission_id: id, user_id: ctx.person.id})).length > 0})];
	}
	// The report is shown once, with the checks, and not again as a letter
	const comments = checks?.answering ? feedback.filter((f) => f.source !== 'Decision: returned') : feedback;
	// What to change comes first; the form to send it follows.
	// After an automatic return the form comes straight after the points.
	const brief = revising && Boolean(checks?.answering);
	const required = sections.find((x) => x.id === paper.section_id)?.checklist;
	const panel = revising && appendixPanel(ctx, paper, paper.round + 1, appendices, required);
	const lacking = required && !appendices.some((x) => x.round === paper.round + 1 && x.checklist === required && x.stored);
	const revise = revising && h('div', {id: 'revise'},
		// Added first: each file is saved at once, apart from the form below
		brief && !lacking ? fold('Appendices (optional)', {open: appendices.some((x) => x.round === paper.round + 1)}, panel)
			: panel,
		// Starts from what was saved for the new version, or what went with the last
		revisionForm(ctx, paper, authors, statement, sections, statementsFor(declared), kept,
			languagesFor(languages), records, {auto, checks, appendices}));
	const work = [
		checks?.view,
		brief && revise,
		h('p', {class: 'by', dir: 'auto'}, authors.map((a) => a.full_name).join(', ')),
		h('p', {class: 'prose', dir: 'auto'}, paper.abstract || 'No abstract yet.'),
		languagesView(languagesFor(languages, paper.round)),
		h('details', {}, h('summary', {}, 'The statements you sent'),
			statementList(statementsFor(declared, paper.round), authors)),
		notesView(kept.filter((n) => n.round <= paper.round))
			&& h('details', {}, h('summary', {}, 'What you told the editor'),
				notesView(kept.filter((n) => n.round <= paper.round))),
		authorProof(ctx, paper, proofs),
		authorPreprint(ctx, paper, records),
		!(brief && comments.length === 0) && h('h2', {}, 'Decision and reviewer comments'),
		brief && comments.length === 0 ? null : comments.length === 0
			? empty('Nothing to show yet. Comments appear here when the editor decides.')
			: comments.map((f) => h('article', {class: 'note'},
				h('h3', {}, f.source.startsWith('Decision: ')
					? `Decision: ${DECISION[f.source.slice(10)]}` : f.source),
				h('p', {class: 'prose', dir: 'auto'}, f.body))),
		!brief && revise,
		replies.sort((a, b) => b.round - a.round).map((r) => [
			h('h2', {}, `Your reply with version ${r.round}, sent ${day(r.submitted_at)}`),
			h('p', {class: 'prose', dir: 'auto'}, r.response)]),
		await discussion(ctx, id, 'authors'),
	];
	return [top,
		h('div', {class: 'layout'}, h('div', {}, work),
			h('aside', {class: 'side', 'aria-label': 'Files and details'},
				h('section', {}, h('h2', {}, 'Files'), fileList(ctx, files),
					// Those of a version being prepared are listed with the revision form
					appendixList(ctx, appendices.filter((x) => x.round <= paper.round))),
				h('section', {}, reference),
				WITHDRAWABLE.includes(paper.status) && h('p', {class: 'danger-zone'},
					h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
						`Withdraw \u201c${paper.title}\u201d? The journal stops considering it, and this cannot be undone.`,
						'Withdraw manuscript',
						() => ctx.attempt(() => ctx.store.rpc('withdraw_submission', {p_submission: id}),
							{done: 'Withdrawn.'}))}, 'Withdraw this manuscript')))),
	];
}
