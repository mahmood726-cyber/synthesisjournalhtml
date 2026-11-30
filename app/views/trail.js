// The record of what was done and when: invitations, decisions, publications and
// changes. The database writes it; nobody can edit it from here or anywhere else
// in the program.
import {h, field, empty} from '../ui.js';
import {csv} from '../report.js';
import {tabs, save} from './manage.js';

const PAGE = 100;
const moment = (value) => new Date(value).toLocaleString('en-GB',
	{day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC'});

export async function trailPage(ctx) {
	const manager = ctx.roles.includes('manager');
	const head = [h('h1', {}, 'Decision record'), tabs('#/editor/trail')];
	if (!manager) return [...head, empty('Only a manager can read the record.')];
	const [entries, submissions, people] = await Promise.all([
		ctx.store.select('audit_log', {journal_id: ctx.journal.id}),
		ctx.store.select('submissions', {journal_id: ctx.journal.id}),
		ctx.store.rpc('journal_people', {p_journal: ctx.journal.id}),
	]);
	entries.sort((a, b) => b.at - a.at);
	const titles = new Map(submissions.map((s) => [s.id,
		[s.manuscript_number, s.title].filter(Boolean).join(' ')]));
	const names = new Map(people.map((p) => [p.user_id, p.name ?? p.email]));
	// An entry with no account was made by the program itself
	const who = (id) => (id === null ? 'The journal, automatically'
		: names.get(id) ?? (id === ctx.person.id ? 'You' : `Account ${String(id).slice(0, 8)}`));
	const about = (e) => (e.submission_id ? titles.get(e.submission_id) ?? e.submission_id.slice(0, 8) : '');

	const body = h('tbody', {});
	const none = h('p', {class: 'empty', hidden: true}, 'Nothing matches.');
	let limit = PAGE;
	const more = h('button', {type: 'button', class: 'quiet', onclick: () => {
		limit += PAGE;
		show();
	}}, 'Show more');
	const search = h('input', {type: 'search', oninput: () => show()});
	const found = () => {
		const words = search.value.toLocaleLowerCase();
		return entries.filter((e) => `${e.action} ${about(e)} ${who(e.actor)}`.toLocaleLowerCase().includes(words));
	};
	function show() {
		const chosen = found();
		body.replaceChildren(...chosen.slice(0, limit).map((e) => h('tr', {},
			h('td', {}, moment(e.at)), h('td', {dir: 'auto'}, e.action),
			h('td', {dir: 'auto'}, about(e)), h('td', {dir: 'auto'}, who(e.actor)))));
		more.hidden = chosen.length <= limit;
		none.hidden = chosen.length > 0;
	}
	show();
	const download = () => save(csv([['When (UTC)', 'What', 'Manuscript', 'By'],
		...found().map((e) => [new Date(e.at).toISOString(), e.action, about(e), who(e.actor)])]),
	'text/csv', 'decision-record.csv');

	return [...head,
		h('p', {class: 'muted prose'}, 'Every step the system takes on request is recorded here with its time. Manuscripts you may not handle, such as your own, are left out.'),
		h('div', {class: 'find'}, field('Find in the record', search),
			h('button', {type: 'button', class: 'quiet', onclick: download}, 'Download as a spreadsheet')),
		none,
		h('div', {class: 'scroll'}, h('table', {},
			h('thead', {}, h('tr', {}, ['When (UTC)', 'What', 'Manuscript', 'By'].map((t) => h('th', {scope: 'col'}, t)))),
			body)),
		h('p', {}, more),
	];
}
