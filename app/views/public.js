import {h, day, empty} from '../ui.js';

export async function journalHome({store, journal}) {
	const articles = (await store.select('articles', {journal_id: journal.id}))
		.sort((a, b) => b.published_at - a.published_at);
	return [
		h('h1', {}, journal.name),
		h('p', {class: 'lead'}, 'Open-access articles. Anyone can read this page without signing in.'),
		h('h2', {}, 'Published articles'),
		articles.length === 0 && empty('Nothing has been published yet.'),
		h('ul', {class: 'articles'}, articles.map((a) =>
			h('li', {},
				h('h3', {class: 'title', dir: 'auto'}, a.title),
				h('p', {class: 'by', dir: 'auto'}, a.authors.join(', ')),
				h('p', {class: 'muted'}, `Published ${day(a.published_at)}`),
				h('details', {}, h('summary', {}, 'Abstract'), h('p', {class: 'prose', dir: 'auto'}, a.abstract))))),
	];
}
