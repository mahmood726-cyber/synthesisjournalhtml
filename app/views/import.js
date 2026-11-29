// Moving published articles in from OJS: choose the export files, look at what
// was read, then import. Running it again skips what is already here.
import {h, field, empty} from '../ui.js';
import {tabs} from './manage.js';
import {looksLike} from './files.js';
import {readExport} from '../ojs-import.js';
import {languageOf} from '../languages.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Old OJS addresses of one article, for the pages that send readers on */
function oldAddresses(record, path) {
	const names = [...new Set([record.id, record.urlPath])]
		.filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(n ?? ''));
	return path ? names.flatMap((n) => [`index.php/${path}/article/view/${n}`, `${path}/article/view/${n}`])
		: names.map((n) => `article/view/${n}`);
}

/** What stands in the way of importing one record, or null */
function problem(record, here, listed, today) {
	if (record.skip) return record.skip;
	const earlier = here.get(record.id);
	if (earlier !== undefined) {
		return earlier === record.title ? 'already imported'
			: `another article with the OJS number ${record.id} was imported already: ${earlier}`;
	}
	if (listed.has(record.id)) return 'the same article is listed twice';
	if (record.title.length > 500) return 'the title is longer than 500 characters';
	if (record.abstract.length > 10000) return 'the abstract is longer than 10,000 characters';
	if (record.authors.some((a) => a.name.length > 200)) return 'an author name is longer than 200 characters';
	if (record.published.slice(0, 10) > today) return 'its publication date is in the future';
	return null;
}

/** The embedded file, if it can be stored */
function usableFile(record) {
	const {file} = record;
	if (!file) return {file: null};
	if (!file.bytes.length || !looksLike(file.bytes, file.extension)) {
		return {file: null, note: `the embedded ${file.extension.toUpperCase()} file is damaged and will be left out`};
	}
	if (file.bytes.length > MAX_FILE_BYTES) return {file: null, note: 'the file is larger than 20 MB and will be left out'};
	return {file};
}

async function importOne(ctx, record, file, path) {
	const journal = ctx.journal.id;
	const target = await ctx.store.rpc('import_prepare',
		{p_journal: journal, p_source_id: record.id, p_extension: file?.extension ?? null});
	if (target) await ctx.store.upload(target, file.bytes);
	await ctx.store.rpc('import_author_names', {p_journal: journal, p_source_id: record.id,
		p_authors: JSON.stringify(record.authors.map((a) => ({name: a.name,
			given_names: a.givenNames, family_name: a.familyName})))});
	await ctx.store.rpc('import_languages', {p_journal: journal, p_source_id: record.id,
		p_language: record.language || null, p_translations: JSON.stringify(record.translations)});
	await ctx.store.rpc('import_article', {p_journal: journal, p_source_id: record.id,
		p_details: JSON.stringify({
			title: record.title, abstract: record.abstract, published: record.published.slice(0, 10),
			volume: record.volume, issue: record.issue, first_page: record.firstPage, last_page: record.lastPage,
			doi: record.doi, licence: record.licence, old_addresses: oldAddresses(record, path),
			authors: record.authors.map(({name, email, affiliation, orcid}) => ({name, email, affiliation, orcid})),
		})});
}

export async function importPage(ctx) {
	const top = [h('h1', {}, 'Import from OJS'), tabs('#/editor/import')];
	if (!ctx.roles.includes('manager')) return [...top, empty('Only a manager can import articles.')];

	const files = h('input', {type: 'file', accept: '.xml', multiple: true});
	const path = h('input', {type: 'text', maxlength: 60, placeholder: 'for example: myjournal'});
	const result = h('div', {});

	const read = () => ctx.attempt(async () => {
		if (!files.files.length) throw new Error('choose a file first');
		const short = path.value.trim().replace(/^\/+|\/+$/g, '');
		if (short && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(short)) {
			throw new Error('the short name is one word from the old web address, without slashes');
		}
		const here = new Map((await ctx.store.rpc('imported_articles', {p_journal: ctx.journal.id}))
			.map((r) => [r.source_id, r.title]));
		const today = new Date().toISOString().slice(0, 10);
		const listed = new Set();
		const found = [];
		const unread = [];
		for (const chosen of files.files) {
			try {
				for (const record of readExport(await chosen.text())) {
					const blocked = problem(record, here, listed, today);
					if (!blocked) listed.add(record.id);
					const {file, note} = blocked ? {file: null} : usableFile(record);
					const state = h('p', {class: blocked ? 'muted' : ''},
						blocked ? `Will not be imported: ${blocked}.` : 'Ready to import.');
					const notes = [...record.notes ?? [], ...note ? [note] : []];
					if (!blocked && record.authors.some((a) => !a.email)) notes.push('an author has no e-mail address');
					const row = h('li', {},
						h('strong', {class: 'title', dir: 'auto'}, record.title || 'No title'),
						!blocked && h('p', {class: 'muted', dir: 'auto'},
							`${record.authors.map((a) => a.name).join(', ')}. Published ${record.published.slice(0, 10)}.`
							+ ` ${file ? `${file.extension.toUpperCase()} file.` : 'No file.'}`
						+ `${record.language ? ` Language: ${[record.language, ...record.translations.map((t) => t.language)]
							.map((code) => languageOf(code).name).join(', also ')}.` : ''}`),
						!blocked && notes.length > 0 && h('ul', {}, notes.map((n) => h('li', {}, `Note: ${n}.`))),
						state);
					found.push({record, file, blocked, short, row, state});
				}
			} catch (error) {
				unread.push(`${chosen.name}: ${error.message}.`);
			}
		}
		const ready = found.filter((f) => !f.blocked);
		const summary = h('p', {role: 'status'},
			`${found.length} ${found.length === 1 ? 'article' : 'articles'} read; ${ready.length} ready to import.`);
		const go = h('button', {type: 'button', disabled: ready.length === 0, onclick: () => ctx.confirm(
			`Import ${ready.length} ${ready.length === 1 ? 'article' : 'articles'}? They become public at once, marked as imported, and cannot be removed.`,
			'Import', () => ctx.attempt(async () => {
				go.disabled = true;
				let done = 0;
				for (const item of ready) {
					item.state.textContent = 'Importing…';
					try {
						await importOne(ctx, item.record, item.file, item.short);
						item.state.textContent = 'Imported.';
						done += 1;
					} catch (error) {
						item.state.className = 'late';
						item.state.textContent = `Not imported: ${error.message}.`;
					}
				}
				summary.textContent = `Imported ${done} of ${ready.length}.${done < ready.length
					? ' Read the reasons below, then choose the files again to retry.' : ''}`;
			}, {stay: true, done: 'Import finished. Download the website again and upload it to your host.'}))},
			`Import ${ready.length} ${ready.length === 1 ? 'article' : 'articles'}`);
		result.replaceChildren(h('h2', {}, 'What was found'), ...unread.map((u) => h('p', {class: 'late'}, u)),
			summary, go, h('ul', {class: 'rows'}, found.map((f) => f.row)));
	}, {stay: true, done: 'Files read. Nothing has been imported yet.'});

	return [
		...top,
		h('p', {}, 'In OJS, open Tools, then Native XML Plugin, then Export Issues (or Export Articles). Save the file and choose it here.'),
		h('p', {class: 'muted'}, 'Published articles come across with their authors, abstract, issue, pages, DOI, licence and file, their language, and any title, abstract and keywords in further languages. Reviews, user accounts and unpublished submissions are not part of that export and are not imported; nor are keywords in the article’s main language.'),
		field('OJS export files (.xml)', files),
		field('Short name of the journal in the old web address (optional)', path,
			'In …/index.php/myjournal/article/view/12 it is myjournal. The downloaded website then sends old article links to the new pages.'),
		h('p', {}, h('button', {type: 'button', onclick: read}, 'Read the files')),
		result,
	];
}
