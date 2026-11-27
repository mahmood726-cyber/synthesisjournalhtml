import {h, day, empty} from '../ui.js';
import {ABOUT} from '../site.js';
import {TYPES} from './files.js';

export async function journalHome({store, journal}) {
	const [articles, notices] = await Promise.all([
		store.select('articles', {journal_id: journal.id}), store.select('article_notices')]);
	articles.sort((a, b) => b.published_at - a.published_at);
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	return [
		h('div', {class: 'masthead'},
			h('h1', {dir: 'auto'}, journal.name),
			h('p', {class: 'lead'}, 'Open-access articles. Anyone can read this page without signing in.'),
			journal.issn && h('p', {class: 'muted'}, `ISSN ${journal.issn}`)),
		h('h2', {}, 'Published articles'),
		articles.length === 0 && empty('Nothing has been published yet.'),
		h('ul', {class: 'articles'}, articles.map((a) =>
			h('li', {},
				h('h3', {class: 'title', dir: 'auto'},
					h('a', {href: `#/article/${a.submission_id}`},
						retracted.has(a.submission_id) ? `Retracted: ${a.title}` : a.title)),
				h('p', {class: 'by', dir: 'auto'}, a.authors.join(', ')),
				h('p', {class: 'muted'}, `Published ${day(a.published_at)}`)))),
		h('p', {}, h('a', {href: '#/about'}, 'About the journal')),
	];
}

export async function aboutPage({journal}) {
	return [
		h('h1', {}, `About ${journal.name}`),
		journal.issn && h('p', {}, `ISSN ${journal.issn}`),
		ABOUT.filter(([key]) => journal.about?.[key]).map(([key, label]) => [
			h('h2', {}, label.split(':')[0].split(' (')[0]),
			h('p', {class: 'prose', dir: 'auto'}, journal.about[key])]),
		journal.contact_email && [h('h2', {}, 'Contact'), h('p', {}, journal.contact_email)],
		Object.keys(journal.about ?? {}).length === 0 && empty('The journal has not written this page yet.'),
	];
}

export async function articlePage(ctx, id) {
	const [article] = await ctx.store.select('articles', {submission_id: id});
	if (!article) return [h('h1', {}, 'Article not found'), h('a', {href: '#/'}, 'Back to the journal')];
	const notices = (await ctx.store.select('article_notices', {submission_id: id}))
		.sort((a, b) => a.published_at - b.published_at);
	const retracted = notices.some((n) => n.kind === 'retraction');
	const where = [article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`,
		article.first_page && `pages ${article.first_page}${article.last_page ? `–${article.last_page}` : ''}`]
		.filter(Boolean).join(', ');
	const download = () => ctx.attempt(async () => {
		const bytes = await ctx.store.download(article.file_path);
		const url = URL.createObjectURL(new Blob([bytes], {type: TYPES[article.file_extension]}));
		const link = h('a', {href: url, download: `article.${article.file_extension}`});
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}, {stay: true});
	return [
		h('p', {}, h('a', {href: '#/'}, ctx.journal.name)),
		h('h1', {class: 'title', dir: 'auto'}, retracted ? `Retracted: ${article.title}` : article.title),
		notices.map((n) => h('div', {class: n.kind === 'retraction' ? 'alert' : 'note'},
			h('h2', {}, `${n.kind === 'retraction' ? 'Retraction' : 'Correction'}, ${day(n.published_at)}`),
			h('p', {class: 'prose', dir: 'auto'}, n.body))),
		h('ul', {class: 'authors'}, article.author_details.map((a) => h('li', {dir: 'auto'},
			a.name, a.affiliation && `, ${a.affiliation}`, a.orcid && `, ORCID ${a.orcid}`))),
		h('p', {class: 'muted'}, `${where ? `${where}. ` : ''}${article.accepted_on ? `Accepted ${day(article.accepted_on)}. ` : ''}Published ${day(article.published_at)}.`),
		article.doi && h('p', {}, `https://doi.org/${article.doi}`),
		article.file_path && h('p', {}, h('button', {type: 'button', onclick: download},
			`Download article (${article.file_extension.toUpperCase()})`)),
		article.imported && h('p', {class: 'muted'}, 'Imported from the journal’s earlier system.'),
		[['Abstract', article.abstract], ['Competing interests', article.competing_interests], ['Funding', article.funding]]
			.filter(([, text]) => text).map(([title, text]) => [h('h2', {}, title), h('p', {class: 'prose', dir: 'auto'}, text)]),
		h('p', {}, `Licence: ${article.licence ?? 'not stated'}`),
	];
}
