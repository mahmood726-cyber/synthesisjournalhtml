import {h, day, empty} from '../ui.js';
import {ABOUT, heading, zip} from '../site.js';
import {epubFiles, hasEpub, bookDate, EPUB_TYPE} from '../epub.js';
import {issuesOf, issueName, issueSlug} from '../issues.js';
import {ris} from '../cite.js';
import {declarationsOf} from '../statements.js';
import {readPresence, collectionsOf, LABELS} from '../presence.js';
import {newsStrip, currentIssue, shelf} from './public-presence.js';
import {TYPES} from './files.js';
import {languagesView} from './languages.js';
import {languageOf} from '../languages.js';
import {save} from './manage.js';
import {publishedAppendices} from './appendices.js';

export async function journalHome(ctx) {
	const {store, journal} = ctx;
	const own = await readPresence(store.select, journal.id);
	const [articles, notices, notes] = await Promise.all([
		store.select('articles', {journal_id: journal.id}), store.select('article_notices'),
		store.select('issues', {journal_id: journal.id})]);
	articles.sort((a, b) => b.published_at - a.published_at);
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	const list = (chosen) => h('ul', {class: 'articles'}, chosen.map((a) =>
		h('li', {},
			h('h3', {class: 'title', dir: 'auto'},
				h('a', {href: `#/article/${a.submission_id}`},
					retracted.has(a.submission_id) ? `Retracted: ${a.title}` : a.title)),
			h('p', {class: 'by', dir: 'auto'}, a.authors.join(', ')),
			h('p', {class: 'muted'}, `${a.section ? `${a.section}. ` : ''}Published ${day(a.published_at)}`))));
	const issues = issuesOf(articles, notes);
	const loose = articles.filter((a) => !a.volume && !a.issue);
	return [
		h('div', {class: 'masthead'},
			h('h1', {dir: 'auto'}, journal.name),
			h('p', {class: 'lead'}, 'Open-access articles. Anyone can read this page without signing in.'),
			journal.issn && h('p', {class: 'muted'}, `ISSN ${journal.issn}`)),
		newsStrip(own.announcements),
		journal.about?.news && h('section', {class: 'note'}, h('h2', {}, 'News'),
			h('p', {class: 'prose', dir: 'auto'}, journal.about.news)),
		issues.length > 0 && await currentIssue(ctx, issues, own.covers),
		issues.length > 1 && [h('h2', {}, 'Browse the issues'), await shelf(ctx, issues, own.covers),
			h('p', {}, h('a', {href: '#/issues'}, LABELS.allIssues))],
		(loose.length > 0 || articles.length === 0) && [h('h2', {}, 'Published articles'),
			articles.length === 0 ? empty('Nothing has been published yet.') : list(loose)],
		issues.map((issue) => [h('h2', {dir: 'auto'},
			h('a', {href: `#/issue/${issueSlug(issue)}`}, issueName(issue))),
			issue.description && h('p', {class: 'prose', dir: 'auto'}, issue.description),
			list(issue.articles)]),
		h('p', {}, h('a', {href: '#/about'}, 'About the journal')),
	];
}

export async function aboutPage({journal}) {
	return [
		h('h1', {}, `About ${journal.name}`),
		journal.issn && h('p', {}, `ISSN ${journal.issn}`),
		ABOUT.filter(([key]) => key !== 'news' && journal.about?.[key]).map(([key, label]) => [
			h('h2', {}, heading(label)),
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
	const [member] = await ctx.store.select('article_collections', {submission_id: id});
	const [early] = await ctx.store.select('preprints', {article_id: id});
	const collection = member && collectionsOf([article], [member])[0];
	const issue = (article.volume || article.issue)
		&& issueSlug({volume: article.volume ?? '', number: article.issue ?? ''});
	const where = [article.volume && `Volume ${article.volume}`, article.issue && `issue ${article.issue}`,
		article.first_page && `pages ${article.first_page}${article.last_page ? `–${article.last_page}` : ''}`]
		.filter(Boolean).join(', ');
	const download = () => ctx.attempt(async () => {
		const bytes = await ctx.store.download(article.file_path);
		save(bytes, TYPES[article.file_extension], `article.${article.file_extension}`);
	}, {stay: true});
	/** The full text as a book, made here from the article and its pictures */
	const book = () => ctx.attempt(async () => {
		const files = new Map(await Promise.all(Object.entries(article.figure_places ?? {})
			.map(async ([name, place]) => [name, await ctx.store.download(place)])));
		const bytes = zip(epubFiles({journal: ctx.journal, article, notices, files}), bookDate(article, notices));
		save(bytes, EPUB_TYPE, 'article.epub');
	}, {stay: true});
	const cite = () => {
		save(ris(ctx.journal, article, ''), 'application/x-research-info-systems', 'citation.ris');
	};
	const stops = [['Received', article.received_on], ['Accepted', article.accepted_on],
		['Published', article.published_at]].filter(([, when]) => when);
	return [h('article', {class: 'reading'},
		h('p', {}, h('a', {href: '#/'}, ctx.journal.name)),
		article.section && h('p', {class: 'muted', dir: 'auto'}, article.section),
		h('h1', {class: 'title', dir: 'auto', lang: languageOf(article.language)?.code},
			retracted ? `Retracted: ${article.title}` : article.title),
		notices.map((n) => h('div', {class: n.kind === 'retraction' ? 'alert' : 'note'},
			h('h2', {}, `${{retraction: 'Retraction', expression_of_concern: 'Expression of concern'}[n.kind] ?? 'Correction'}, ${day(n.published_at)}`),
			h('p', {class: 'prose', dir: 'auto'}, n.body))),
		h('ul', {class: 'authors'}, article.author_details.map((a) => h('li', {dir: 'auto'},
			a.name, a.affiliation && `, ${a.affiliation}`, a.orcid && `, ORCID ${a.orcid}`))),
		where && h('p', {class: 'muted'}, `${where}.`),
		issue && h('p', {}, h('a', {href: `#/issue/${issue}`}, 'All articles in this issue')),
		collection && h('p', {dir: 'auto'}, `${LABELS.collection}: `,
			h('a', {href: `#/collection/${collection.slug}`}, collection.name)),
		article.doi && h('p', {}, `https://doi.org/${article.doi}`),
		early && h('p', {}, 'An earlier version was posted as a preprint: ',
			h('a', {href: `#/preprint/${early.id}`}, early.withdrawn_at ? 'Withdrawn preprint' : 'Preprint')),
		article.file_path && h('p', {}, h('button', {type: 'button', onclick: download},
			`Download article (${article.file_extension.toUpperCase()})`)),
		hasEpub(article) && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: book}, 'Download as EPUB')),
		h('ol', {class: 'route', 'aria-label': 'History of this article'},
			stops.map(([label, when]) => h('li', {}, h('strong', {}, label), day(when)))),
		article.imported && h('p', {class: 'muted'}, 'Imported from the journal’s earlier system.'),
		article.abstract && h('section', {class: 'abstract'}, h('h2', {}, 'Abstract'),
			h('p', {class: 'prose', dir: 'auto', lang: languageOf(article.language)?.code}, article.abstract)),
		article.plain_language_summary && h('section', {class: 'summary'}, h('h2', {}, 'Plain-language summary'),
			article.plain_language_summary.split(/\n\s*\n/).filter((part) => part.trim())
				.map((part) => h('p', {class: 'prose', dir: 'auto', lang: languageOf(article.language)?.code}, part.trim()))),
		article.key_points?.length > 0 && h('section', {class: 'key-points'}, h('h2', {}, 'Key points'),
			h('ul', {}, article.key_points.map((point) => h('li', {dir: 'auto'}, point)))),
		article.keywords?.length > 0 && [h('h2', {}, 'Keywords'),
			h('p', {class: 'prose', dir: 'auto'}, article.keywords.join(', '))],
		languagesView(article, {published: true}),
		publishedAppendices(ctx, article),
		declarationsOf(article).map(({title, lines, link, email}) => [h('h2', {}, title),
			lines.length > 0 && h('p', {class: 'prose', dir: 'auto'}, lines.join('\n')),
			link && h('p', {}, h('a', {href: link.address, rel: 'noopener'}, link.text)),
			email && h('p', {}, h('a', {href: `mailto:${email}`}, email))]),
		h('p', {}, `Licence: ${article.licence ?? 'not stated'}`),
		h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: cite}, 'Download citation (RIS)')))];
}
