// How the journal's contents are arranged: its sections, and words about issues.
import {h, field, empty} from '../ui.js';
import {tabs} from './manage.js';
import {issuesOf, issueName} from '../issues.js';
import {coverSection} from './covers.js';
import {ABSTRACT_FORMS, WORDS} from '../abstract.js';
import {CHECKLISTS} from '../appendices.js';

function sectionForm(ctx, section, count) {
	const open = h('input', {type: 'checkbox', name: 'open'});
	open.checked = section?.open ?? true;
	const named = section ? `section ${section.name}` : 'new section';
	const headings = h('select', {name: 'abstractForm'}, h('option', {value: ''}, 'No set headings'),
		ABSTRACT_FORMS.map(([key, list]) => h('option', {value: key}, list.join(', '))));
	headings.value = section?.abstract_form ?? '';
	const checklist = h('select', {name: 'checklist'}, h('option', {value: ''}, 'None asked'),
		CHECKLISTS.map(([key, name, what]) => h('option', {value: key}, `${name} (${what})`)));
	checklist.value = section?.checklist ?? '';
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(async () => {
			const saved = await ctx.store.rpc('save_section', {p_journal: ctx.journal.id, p_section: section?.id ?? null,
				p_name: data.get('name'), p_policy: data.get('policy'), p_position: Number(data.get('position')) || 0,
				p_open: open.checked});
			await ctx.store.rpc('set_abstract_rules', {p_section: saved, p_form: headings.value,
				p_words: Number(data.get('abstractWords')) || null});
			await ctx.store.rpc('set_section_checklist', {p_section: saved, p_checklist: checklist.value});
		}, {done: 'Section saved.'});
	}},
	h('div', {class: 'pair'},
		field(`Name of ${named}`, h('input', {name: 'name', required: true, maxlength: 100, dir: 'auto', value: section?.name ?? ''})),
		field(`Place in the list (${named})`, h('input', {name: 'position', type: 'number', min: 0, max: 999,
			value: section?.position ?? count + 1}))),
	field(`What belongs in it (${named})`,
		h('textarea', {name: 'policy', rows: 2, maxlength: 5000, dir: 'auto', value: section?.policy ?? ''}),
		'Authors see this when they choose a section, and it is shown on the public website.'),
	h('div', {class: 'pair'},
		field(`Abstract headings (${named})`, headings),
		field(`Most words in the abstract, optional (${named})`, h('input', {name: 'abstractWords', type: 'number',
			min: WORDS.least, max: WORDS.most, value: section?.abstract_words ?? ''}))),
	field(`Completed reporting checklist authors must attach (${named})`, checklist,
		'Authors get it from the guideline’s own website and attach it with each version they send.'),
	h('label', {class: 'check'}, open, 'Takes new submissions'),
	h('div', {class: 'actions'},
		h('button', {type: 'submit', class: section ? 'quiet' : null}, section ? `Save ${named}` : 'Add section'),
		section && h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			`Remove the section “${section.name}”? Only a section with no manuscripts can be removed.`, 'Remove section',
			() => ctx.attempt(() => ctx.store.rpc('delete_section', {p_section: section.id}), {done: 'Section removed.'}))},
		`Remove ${named}`)));
	return form;
}

function issueForm(ctx, issue) {
	const name = issueName({volume: issue.volume, number: issue.number});
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(() => ctx.store.rpc('save_issue', {p_journal: ctx.journal.id, p_volume: issue.volume,
			p_number: issue.number, p_title: data.get('title'), p_description: data.get('description')}),
		{done: 'Issue saved.'});
	}},
	h('h3', {}, `${name} (${issue.articles.length} ${issue.articles.length === 1 ? 'article' : 'articles'})`),
	field(`Title of ${name} (optional)`, h('input', {name: 'title', maxlength: 200, dir: 'auto', value: issue.title})),
	field(`About ${name} (optional)`,
		h('textarea', {name: 'description', rows: 3, maxlength: 5000, dir: 'auto', value: issue.description})),
	h('button', {type: 'submit', class: 'quiet'}, `Save ${name}`));
	return form;
}

export async function contentsPage(ctx) {
	const [sections, articles, notes] = await Promise.all([
		ctx.store.select('sections', {journal_id: ctx.journal.id}),
		ctx.store.select('articles', {journal_id: ctx.journal.id}),
		ctx.store.select('issues', {journal_id: ctx.journal.id}),
	]);
	sections.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
	const manager = ctx.roles.includes('manager');
	const issues = issuesOf(articles, notes);
	return [
		h('h1', {}, 'Sections and issues'),
		tabs('#/editor/contents'),
		h('h2', {}, 'Sections'),
		h('p', {class: 'muted'}, 'Kinds of article, such as research or editorials. With open sections, authors must choose one.'),
		sections.length === 0 && empty('There are no sections. Every submission is treated alike.'),
		manager
			? [sections.map((s) => sectionForm(ctx, s, sections.length)), sectionForm(ctx, null, sections.length)]
			: h('ul', {class: 'rows'}, sections.map((s) => h('li', {dir: 'auto'}, s.name, s.open ? '' : ' (closed)'))),
		h('h2', {}, 'Issues'),
		h('p', {class: 'muted'}, 'An issue appears when an article is published with its volume or issue number.'),
		issues.length === 0 && empty('No published article has a volume or issue number yet.'),
		issues.map((issue) => issueForm(ctx, issue)),
		await coverSection(ctx, issues),
	];
}
