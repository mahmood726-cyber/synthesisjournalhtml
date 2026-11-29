// Announcements, calls for papers and special collections: written by the
// journal's managers and editors.
import {h, field, day, isoDay, empty} from '../ui.js';
import {issuesOf, issueName} from '../issues.js';
import {KINDS, isClosed, collectionsOf} from '../presence.js';
import {tabs} from './manage.js';

function announcementForm(ctx, item, names) {
	const about = item ? `“${item.title}”` : 'the new announcement';
	const kind = h('select', {name: 'kind'},
		Object.entries(KINDS).map(([value, label]) => h('option', {value, selected: item?.kind === value}, label)));
	const published = h('input', {type: 'checkbox', name: 'published'});
	published.checked = Boolean(item?.published_at);
	let draft;
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		ctx.attempt(() => ctx.store.rpc('save_announcement', {p_journal: ctx.journal.id,
			p_announcement: item?.id ?? null, p_kind: data.get('kind'), p_title: data.get('title'),
			p_body: data.get('body'), p_closes_on: data.get('closes') || null,
			p_collection: data.get('collection'), p_published: published.checked}),
		{done: published.checked ? 'Saved. Everyone can read it.' : 'Saved as a draft.', draft});
	}},
	field(`Kind (${about})`, kind),
	field(`Title (${about})`, h('input', {name: 'title', required: true, maxlength: 200, dir: 'auto', value: item?.title ?? ''})),
	field(`Text (${about})`, h('textarea', {name: 'body', required: true, rows: 6, maxlength: 10000, dir: 'auto',
		value: item?.body ?? ''}), 'Plain text. Leave an empty line between paragraphs.'),
	h('div', {class: 'pair'},
		field(`Last day open (${about}, optional)`, h('input', {name: 'closes', type: 'date', min: '2000-01-01',
			max: '2200-01-01', value: item?.closes_on ? isoDay(item.closes_on) : ''}), 'Counted in UTC.'),
		field(`Special collection (${about}, optional)`, h('input', {name: 'collection', maxlength: 100, dir: 'auto',
			list: names, value: item?.collection ?? ''}))),
	h('label', {class: 'check'}, published, `Published, for everyone to read (${about})`),
	h('div', {class: 'actions'},
		h('button', {type: 'submit', class: item ? 'quiet' : null}, item ? `Save ${about}` : 'Save announcement'),
		item && h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			`Remove ${about} for good?`, 'Remove',
			() => ctx.attempt(() => ctx.store.rpc('delete_announcement', {p_announcement: item.id}),
				{done: 'Removed.'}))}, `Remove ${about}`)));
	if (!item) draft = ctx.keepDraft(form, 'announcement');
	return form;
}

function collectionForm(ctx, articles, notes, names) {
	const issues = issuesOf(articles, notes);
	const chosen = h('select', {},
		h('optgroup', {label: 'One article'}, articles.map((a) => h('option', {value: a.submission_id}, a.title))),
		issues.length > 0 && h('optgroup', {label: 'Every article now in an issue'},
			issues.map((issue, i) => h('option', {value: `issue ${i}`}, issueName(issue)))));
	const name = h('input', {required: true, maxlength: 100, dir: 'auto', list: names});
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const issue = /^issue (\d+)$/.exec(chosen.value);
		const ids = issue ? issues[Number(issue[1])].articles.map((a) => a.submission_id) : [chosen.value];
		ctx.attempt(async () => {
			if (!name.value.trim()) throw new Error('give the collection a name');
			await ctx.store.rpc('set_collection', {p_articles: ids, p_name: name.value});
		}, {done: 'Added to the collection.'});
	}},
	field('What to add', chosen), field('Name of the collection', name),
	h('button', {type: 'submit', class: 'quiet'}, 'Add to the collection'));
	return form;
}

export async function announcementsDesk(ctx) {
	const head = [h('h1', {}, 'Announcements'), tabs('#/editor/announcements')];
	if (!ctx.roles.some((r) => r === 'manager' || r === 'editor')) return head;
	const where = {journal_id: ctx.journal.id};
	const [items, articles, notes, memberships] = await Promise.all([
		ctx.store.select('announcements', where), ctx.store.select('articles', where),
		ctx.store.select('issues', where), ctx.store.select('article_collections', where)]);
	items.sort((a, b) => b.updated_at - a.updated_at);
	articles.sort((a, b) => b.published_at - a.published_at);
	const collections = collectionsOf(articles, memberships);
	const names = [...new Set([...collections.map((c) => c.name), ...items.map((a) => a.collection).filter(Boolean)])];
	const state = (a) => (!a.published_at ? 'Draft' : isClosed(a) ? 'Published, closed' : 'Published');
	return [...head,
		h('p', {class: 'muted prose'}, 'Published announcements and calls for papers appear on the journal’s announcements page and in its news feed. Current ones also show on the front page: those with a closing date until it passes, calls without one until you change them, and other announcements for 60 days. A downloaded website marks closed calls as of the day it was made.'),
		h('datalist', {id: 'collection-names'}, names.map((n) => h('option', {value: n}))),
		h('h2', {}, 'Write one'),
		announcementForm(ctx, null, 'collection-names'),
		h('h2', {}, `Written: ${items.length}`),
		items.length === 0 && empty('Nothing has been written yet.'),
		items.map((a) => h('details', {},
			h('summary', {dir: 'auto'}, `${a.title} (${KINDS[a.kind]}. ${state(a)}${
				a.closes_on ? `. Last day ${day(a.closes_on)}` : ''})`),
			announcementForm(ctx, a, 'collection-names'))),
		h('h2', {}, 'Special collections'),
		h('p', {class: 'muted prose'}, 'A published article can belong to one named collection, which gets a page of its own. You can change only articles you may edit.'),
		articles.length === 0 ? empty('Nothing has been published yet.')
			: collectionForm(ctx, articles, notes, 'collection-names'),
		collections.map((c) => [h('h3', {dir: 'auto'}, c.name),
			h('ul', {class: 'rows'}, c.articles.map((a) => h('li', {},
				h('span', {dir: 'auto'}, a.title), ' ',
				h('button', {type: 'button', class: 'quiet', 'aria-label': `Take “${a.title}” out of ${c.name}`,
					onclick: () => ctx.attempt(() => ctx.store.rpc('set_collection',
						{p_articles: [a.submission_id], p_name: null}), {done: 'Taken out.'})}, 'Take out'))))]),
	];
}
