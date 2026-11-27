import {h, field, track, statusMark, empty, day, NEXT} from '../ui.js';
import {fileList, addFile, readFile, KIND, ACCEPT} from './files.js';

async function myPapers({store, journal}) {
	const mine = await store.select('submission_authors', {user_id: store.userId});
	const ids = new Set(mine.map((a) => a.submission_id));
	const all = await store.select('submissions', {journal_id: journal.id});
	const published = new Set((await store.select('articles')).map((a) => a.submission_id));
	return all.filter((s) => ids.has(s.id))
		.map((s) => ({...s, shown: published.has(s.id) ? 'published' : s.status}))
		.sort((a, b) => b.created_at - a.created_at);
}

export async function authorHome(ctx) {
	const papers = await myPapers(ctx);
	return [
		h('div', {class: 'heading'}, h('h1', {}, 'Your manuscripts'),
			h('a', {class: 'button', href: '#/author/new'}, 'Start a submission')),
		papers.length === 0 && empty('You have no manuscripts here yet. Start a submission to see its progress.'),
		h('ul', {class: 'rows'}, papers.map((s) =>
			h('li', {},
				h('a', {class: 'title', dir: 'auto', href: `#/author/${s.id}`}, s.title),
				statusMark(s.shown),
				s.shown !== 'draft' && track(s.shown),
				h('p', {class: 'muted'}, NEXT[s.shown])))),
	];
}

const fileInput = (name) => h('input', {type: 'file', name, accept: ACCEPT, required: true});
const FILE_HINT = 'PDF, Word (.docx), ODT, RTF or text, up to 5 MB.';
const BLIND_HINT = 'Reviewers see only this copy. Remove names from the text, the headers and the file’s properties (in Word: File, Info, Check for Issues, Inspect Document).';

const same = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

export async function newPaper(ctx) {
	const rows = h('div', {class: 'coauthors'});
	let draft;
	const renumber = () => rows.querySelectorAll('legend')
		.forEach((legend, i) => { legend.textContent = `Co-author ${i + 1}`; });
	const addRow = ({focus = false} = {}) => {
		const name = h('input', {name: 'coName', maxlength: 200, required: true, dir: 'auto'});
		const row = h('fieldset', {class: 'pair'}, h('legend', {}),
			field('Name', name),
			field('E-mail', h('input', {name: 'coEmail', type: 'email', required: true})),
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

	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const myName = data.get('myName');
		const coauthors = data.getAll('coName').map((name, i) => ({name, email: data.getAll('coEmail')[i]}));
		// Everything is checked before anything is saved
		ctx.attempt(async () => {
			const emails = [ctx.person.email, ...coauthors.map((c) => c.email.trim().toLowerCase())];
			if (new Set(emails).size !== emails.length) {
				throw new Error('an e-mail address is listed twice, or a co-author has your own address');
			}
			const files = [data.get('manuscript'), data.get('anonymised')];
			const [full, blind] = await Promise.all(files.map(readFile));
			if (same(full.bytes, blind.bytes)) {
				throw new Error('the two files are identical; the second must have all names removed');
			}
			const summary = [`Send “${data.get('title')}” to the journal?`,
				`Authors: ${[myName, ...coauthors.map((c) => c.name)].join(', ')}.`,
				`Manuscript: ${files[0].name}. Copy without names: ${files[1].name}.`,
				'You cannot change it after sending.'].join(' ');
			ctx.confirm(summary, 'Submit manuscript', () => ctx.attempt(async () => {
				const id = await ctx.store.rpc('create_submission', {
					p_journal: ctx.journal.id, p_title: data.get('title'), p_abstract: data.get('abstract'),
					p_author_name: myName, p_coauthors: JSON.stringify(coauthors)});
				await ctx.store.rpc('set_statements', {p_submission: id,
					p_competing: data.get('competing'), p_funding: data.get('funding')});
				draft.clear();
				try {
					await addFile(ctx.store, id, 'manuscript', files[0]);
					await addFile(ctx.store, id, 'anonymised_manuscript', files[1]);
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
		field('Your name as it should appear', h('input', {name: 'myName', required: true, maxlength: 200, dir: 'auto', value: ctx.person.name}),
			'You are listed first. Any writing system is fine.'),
		field('Title', h('textarea', {name: 'title', required: true, maxlength: 500, rows: 2, dir: 'auto'})),
		field('Abstract', h('textarea', {name: 'abstract', rows: 6, required: true, maxlength: 10000, dir: 'auto'})),
		rows,
		add,
		field('Competing interests', h('textarea', {name: 'competing', rows: 2, required: true, maxlength: 5000, dir: 'auto'}),
			'Published with the article. If there are none, write "None".'),
		field('Funding (optional)', h('textarea', {name: 'funding', rows: 2, maxlength: 5000, dir: 'auto'})),
		field('Manuscript', fileInput('manuscript'), FILE_HINT),
		field('Manuscript with names removed', fileInput('anonymised'), BLIND_HINT),
		h('button', {type: 'submit'}, 'Check and submit'));
	const earlier = ctx.savedDraft('new-submission').coName?.length ?? 0;
	for (let i = 0; i < earlier; i++) addRow();
	draft = ctx.keepDraft(form, 'new-submission');
	return [h('h1', {}, 'New submission'), form];
}

function detailsForm(ctx, paper, authors, statement) {
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(async () => {
			for (const [i, a] of authors.entries()) {
				await ctx.store.rpc('set_author_details', {p_submission: paper.id, p_email: a.email,
					p_affiliation: data.getAll('affiliation')[i], p_orcid: data.getAll('orcid')[i]});
			}
			await ctx.store.rpc('set_statements', {p_submission: paper.id,
				p_competing: data.get('competing'), p_funding: data.get('funding')});
		}, {done: 'Details saved.'});
	}},
		authors.map((a) => h('fieldset', {class: 'pair'}, h('legend', {dir: 'auto'}, a.full_name),
			field(`Affiliation of ${a.full_name}`, h('input', {name: 'affiliation', maxlength: 300, dir: 'auto', value: a.affiliation ?? ''})),
			field(`ORCID of ${a.full_name}`, h('input', {name: 'orcid', value: a.orcid ?? '', placeholder: '0000-0000-0000-0000'})))),
		field('Competing interests', h('textarea', {name: 'competing', rows: 2, maxlength: 5000, dir: 'auto',
			value: statement?.competing_interests ?? ''}), 'Published with the article. If there are none, say so.'),
		field('Funding', h('textarea', {name: 'funding', rows: 2, maxlength: 5000, dir: 'auto', value: statement?.funding ?? ''}),
			'Published with the article.'),
		h('button', {type: 'submit', class: 'quiet'}, 'Save author details'));
	return [h('h2', {}, 'Author details and statements'), form];
}

function draftEditor(ctx, paper, authors, files, statement) {
	const id = paper.id;
	const upload = (kind, hint) => {
		const current = files.find((f) => f.kind === kind);
		const input = h('input', {type: 'file', accept: ACCEPT});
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

	return h('section', {},
		h('h2', {}, 'Authors'),
		h('ul', {class: 'rows'}, authors.map((a) => h('li', {},
			h('span', {dir: 'auto'}, a.full_name), ` (${a.email}) `,
			a.user_id !== ctx.person.id && h('button', {type: 'button', class: 'quiet',
				'aria-label': `Remove ${a.full_name}`, onclick: () => ctx.attempt(() => ctx.store.rpc(
					'remove_coauthor', {p_submission: id, p_email: a.email}), {done: 'Co-author removed.'})}, 'Remove')))),
		another,
		detailsForm(ctx, paper, authors, statement),
		h('h2', {}, 'Files'),
		fileList(ctx, files),
		upload('manuscript', FILE_HINT),
		upload('anonymised_manuscript', BLIND_HINT),
		h('h2', {}, 'Send it'),
		h('button', {type: 'button', onclick: () => ctx.confirm(
			`Send “${paper.title}” to the journal with these authors: ${authors.map((a) => a.full_name).join(', ')}? You cannot change it after sending.`,
			'Submit manuscript',
			() => ctx.attempt(() => ctx.store.rpc('submit_submission', {p_submission: id}), {done: 'Submitted.'}))},
			'Submit manuscript'));
}

function revisionForm(ctx, paper) {
	const id = paper.id;
	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(async () => {
			const files = [data.get('manuscript'), data.get('anonymised')];
			const [full, blind] = await Promise.all(files.map(readFile));
			if (same(full.bytes, blind.bytes)) {
				throw new Error('the two files are identical; the second must have all names removed');
			}
			ctx.confirm(`Send the revised version of \u201c${data.get('title')}\u201d with ${files[0].name} and ${files[1].name}? You cannot change it after sending.`,
				'Send revised version',
				() => ctx.attempt(async () => {
					await addFile(ctx.store, id, 'manuscript', files[0]);
					await addFile(ctx.store, id, 'anonymised_manuscript', files[1]);
					await ctx.store.rpc('submit_revision', {p_submission: id, p_title: data.get('title'),
						p_abstract: data.get('abstract'), p_response: data.get('response')});
				}, {done: 'Revised version sent.', draft}));
		}, {stay: true});
	}},
		field('Title', h('textarea', {name: 'title', required: true, maxlength: 500, rows: 2, dir: 'auto', value: paper.title})),
		field('Abstract', h('textarea', {name: 'abstract', rows: 6, required: true, maxlength: 10000, dir: 'auto', value: paper.abstract})),
		field('Your reply to the editor and reviewers', h('textarea', {name: 'response', rows: 8, required: true, maxlength: 50000, dir: 'auto'}),
			'Reviewers read this too, so leave out your names. Say what you changed.'),
		field('Revised manuscript', fileInput('manuscript'), FILE_HINT),
		field('Revised manuscript with names removed', fileInput('anonymised'), BLIND_HINT),
		h('button', {type: 'submit'}, 'Check and send revision'));
	draft = ctx.keepDraft(form, `revision.${id}`);
	return [h('h2', {}, 'Send your revised version'), form];
}

const WITHDRAWABLE = ['submitted', 'under_review', 'revisions_requested'];

const DECISION = {accept: 'accepted', reject: 'not accepted', revisions: 'revisions requested'};

export async function authorPaper(ctx, id) {
	const paper = (await myPapers(ctx)).find((s) => s.id === id);
	if (!paper) return [h('h1', {}, 'Manuscript not found'), h('a', {href: '#/author'}, 'Back to your manuscripts')];
	const [statement] = await ctx.store.select('statements', {submission_id: id});
	const [authors, files, feedback] = await Promise.all([
		ctx.store.select('submission_authors', {submission_id: id}),
		ctx.store.select('files', {submission_id: id}),
		ctx.store.rpc('author_feedback', {p_submission: id}),
	]);
	authors.sort((a, b) => a.position - b.position);
	const draft = paper.status === 'draft';

	return [
		h('p', {}, h('a', {href: '#/author'}, 'Your manuscripts')),
		h('h1', {class: 'title', dir: 'auto'}, paper.title),
		statusMark(paper.shown),
		!draft && track(paper.shown),
		h('p', {class: 'next'}, NEXT[paper.shown]),
		h('p', {class: 'muted'}, `Started ${day(paper.created_at)}. Reference ${paper.id.slice(0, 8)}.`),
		!draft && h('p', {class: 'by', dir: 'auto'}, authors.map((a) => a.full_name).join(', ')),
		h('p', {class: 'prose', dir: 'auto'}, paper.abstract || 'No abstract yet.'),
		draft ? draftEditor(ctx, paper, authors, files, statement) : [
			h('h2', {}, 'Files'),
			fileList(ctx, files),
			paper.status === 'revisions_requested' && [detailsForm(ctx, paper, authors, statement),
				revisionForm(ctx, paper)],
			h('h2', {}, 'Decision and reviewer comments'),
			feedback.length === 0
				? empty('Nothing to show yet. Comments appear here when the editor decides.')
				: feedback.map((f) => h('article', {class: 'note'},
					h('h3', {}, f.source.startsWith('Decision: ')
						? `Decision: ${DECISION[f.source.slice(10)]}` : f.source),
					h('p', {class: 'prose', dir: 'auto'}, f.body))),
			WITHDRAWABLE.includes(paper.status) && h('p', {class: 'danger-zone'},
				h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
					`Withdraw \u201c${paper.title}\u201d? The journal stops considering it, and this cannot be undone.`,
					'Withdraw manuscript',
					() => ctx.attempt(() => ctx.store.rpc('withdraw_submission', {p_submission: id}),
						{done: 'Withdrawn.'}))}, 'Withdraw this manuscript')),
		],
	];
}
