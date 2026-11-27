import {h, field, track, statusMark, empty} from '../ui.js';
import {fileList, addFile} from './files.js';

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
				h('a', {class: 'title', href: `#/author/${s.id}`}, s.title),
				statusMark(s.shown),
				s.shown === 'draft'
					? h('p', {class: 'muted'}, 'Not sent yet. Open it to add files and submit.')
					: track(s.shown)))),
	];
}

const fileInput = (name) => h('input', {type: 'file', name, required: true});

export async function newPaper(ctx) {
	const coauthors = h('div', {class: 'coauthors'});
	const addRow = () => coauthors.append(h('div', {class: 'pair'},
		field('Co-author name', h('input', {name: 'coName', maxlength: 200, required: true})),
		field('Co-author e-mail', h('input', {name: 'coEmail', type: 'email', required: true}))));
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(async () => {
			const id = await ctx.store.rpc('create_submission', {
				p_journal: ctx.journal.id, p_title: data.get('title'),
				p_abstract: data.get('abstract'), p_author_name: ctx.person.name});
			try {
				const names = data.getAll('coName');
				const emails = data.getAll('coEmail');
				for (let i = 0; i < names.length; i++) {
					await ctx.store.rpc('add_coauthor', {p_submission: id, p_name: names[i], p_email: emails[i]});
				}
				await addFile(ctx.store, id, 'manuscript', data.get('manuscript'));
				await addFile(ctx.store, id, 'anonymised_manuscript', data.get('anonymised'));
				await ctx.store.rpc('submit_submission', {p_submission: id});
			} catch (error) {
				// The draft exists, so take the person to it
				location.hash = `#/author/${id}`;
				throw new Error(`saved as a draft but not sent: ${error.message}`);
			}
			location.hash = `#/author/${id}`;
		}, {done: 'Submitted.'});
	}},
		field('Title', h('input', {name: 'title', required: true, maxlength: 500})),
		field('Abstract', h('textarea', {name: 'abstract', rows: 6, required: true})),
		coauthors,
		h('button', {type: 'button', class: 'quiet', onclick: addRow}, 'Add a co-author'),
		field('Manuscript', fileInput('manuscript'), 'Any file up to 5 MB.'),
		field('Manuscript with names removed', fileInput('anonymised'),
			'Reviewers see only this one. Check the text and the file’s properties for names.'),
		h('button', {type: 'submit'}, 'Submit manuscript'));
	return [h('h1', {}, 'New submission'), form];
}

export async function authorPaper(ctx, id) {
	const paper = (await myPapers(ctx)).find((s) => s.id === id);
	if (!paper) return [h('h1', {}, 'Manuscript not found'), h('a', {href: '#/author'}, 'Back to your manuscripts')];
	const [authors, files, feedback] = await Promise.all([
		ctx.store.select('submission_authors', {submission_id: id}),
		ctx.store.select('files', {submission_id: id}),
		ctx.store.rpc('author_feedback', {p_submission: id}),
	]);
	const draft = paper.status === 'draft';
	const has = (kind) => files.some((f) => f.kind === kind);

	const upload = (kind, label) => {
		const input = h('input', {type: 'file'});
		input.addEventListener('change', () => ctx.attempt(
			() => addFile(ctx.store, id, kind, input.files[0]), {done: 'File added.'}));
		return field(label, input);
	};

	return [
		h('p', {}, h('a', {href: '#/author'}, 'Your manuscripts')),
		h('h1', {class: 'title'}, paper.title),
		statusMark(paper.shown),
		!draft && track(paper.shown),
		h('p', {class: 'by'}, authors.sort((a, b) => a.position - b.position).map((a) => a.full_name).join(', ')),
		h('p', {class: 'prose'}, paper.abstract || 'No abstract yet.'),
		h('h2', {}, 'Files'),
		fileList(ctx, files),
		draft && h('section', {},
			h('h2', {}, 'Finish this draft'),
			!has('manuscript') && upload('manuscript', 'Add the manuscript'),
			!has('anonymised_manuscript') && upload('anonymised_manuscript', 'Add the manuscript with names removed'),
			h('button', {type: 'button', onclick: () => ctx.attempt(
				() => ctx.store.rpc('submit_submission', {p_submission: id}), {done: 'Submitted.'})}, 'Submit manuscript')),
		!draft && h('section', {},
			h('h2', {}, 'Decision and reviewer comments'),
			feedback.length === 0
				? empty('Nothing to show yet. Comments appear here when the editor decides.')
				: feedback.map((f) => h('article', {class: 'note'},
					h('h3', {}, f.source.replace('Decision: accept', 'Decision: accepted')
						.replace('Decision: reject', 'Decision: not accepted')
						.replace('Decision: revisions', 'Decision: revisions requested')),
					h('p', {class: 'prose'}, f.body)))),
	];
}
