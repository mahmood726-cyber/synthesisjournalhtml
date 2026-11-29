// Where publishing in several languages meets what was built beside it: proofs,
// the print layout and the EPUB, and the website's covers, announcements and
// special collections in the journal's own language.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, decide, versionOf, tomorrow, JOURNAL} from './harness.mjs';
import {png} from './pictures.mjs';
import {buildSite, zip} from '../app/site.js';
import {epubFiles} from '../app/epub.js';
import {printParts} from '../app/fulltext/print.js';
import {articleBody, contentsOf, WORDS} from '../app/fulltext/html.js';
import {declarationsHtml} from '../app/statements.js';
import {validateFullText} from '../app/fulltext/model.js';
import {readXml} from '../app/xml/check.js';
import {openZip} from '../app/fulltext/unzip.js';
import {siteLabels} from '../app/site-labels.js';
import {collectionSlug, LABELS, KINDS} from '../app/presence.js';

const FRENCH = {language: 'fr', title: 'La marche après le déjeuner', abstract: 'Contexte : peu connu.\n\nRésultats : baisse.',
	keywords: ['marche', 'glycémie']};
const ARABIC = {language: 'ar', title: 'المشي بعد الغداء', abstract: 'تجربة متخيلة.', keywords: ['المشي', 'سكر الدم']};
const HOSTILE = '"\'></section><script>alert(1)</script><img src=x onerror=alert(2)> & ]]>';

const text = (words) => ({text: words});
const paragraph = (words, more = []) => ({type: 'paragraph', content: [text(words), ...more]});

describe('a proof and the languages it shows', () => {
	const NEEDS_REASON = /have not approved a proof of the article as it now stands/;
	const body = {version: 1, acknowledgements: '', references: [],
		sections: [{id: 's1', title: 'Results', level: 1, blocks: [paragraph('Made-up results.')]}]};

	/** An accepted paper whose authors stated its language and a French title, with a proof sent */
	async function proofed(site) {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'A made-up trial', 'Abstract', 'Ada Author');
		await site.call('author', 'save_languages', paper, 'en', JSON.stringify([FRENCH]));
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.send('author', paper);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await site.call('editor', 'save_full_text', paper, await versionOf(site, paper), JSON.stringify(body));
		await site.addFile('editor', paper, 'published', 'final');
		await send(site, paper);
		return paper;
	}
	const send = async (site, paper) =>
		site.call('editor', 'send_proof', paper, await versionOf(site, paper), tomorrow(), '', null);
	const latest = async (site, paper) => (await site.db.query(
		'select * from public.proofs where submission_id = $1 order by number desc limit 1', [paper])).rows[0];
	const approve = async (site, paper) =>
		site.call('author', 'answer_proof', (await latest(site, paper)).id, true, '');
	const correct = async (site, paper, language, added) => site.call('editor', 'correct_languages', paper,
		await versionOf(site, paper), language, JSON.stringify(added));
	const publish = async (site, paper) =>
		site.call('editor', 'publish', paper, await versionOf(site, paper), '{}');
	const lastAction = async (site, paper) => (await site.db.query(
		'select action from public.audit_log where submission_id = $1 order by at desc limit 1', [paper])).rows[0].action;
	const withSite = (fn) => async () => {
		const site = await freshSite();
		try {
			await fn(site);
		} finally {
			await site.close();
		}
	};

	test('shows them, and an approval of it counts at publication', withSite(async (site) => {
		const paper = await proofed(site);
		const {content} = await latest(site, paper);
		assert.equal(content.language, 'en');
		assert.deepEqual(content.translations, [FRENCH]);
		await approve(site, paper);
		assert.deepEqual(await site.call('author', 'proof_status', paper), {number: 1, current: true, approved: true});
		// No reason is asked for
		await publish(site, paper);
		assert.equal(await lastAction(site, paper), 'published with the authors’ approval of proof 1');
		const [article] = await site.run(null, 'select language, translations from public.articles');
		assert.deepEqual(article, {language: 'en', translations: [FRENCH]});
	}));

	for (const [what, language, added] of [
		['a translated title', 'en', [{...FRENCH, title: 'Un autre titre'}]],
		['a translated abstract', 'en', [{...FRENCH, abstract: 'Autre.'}]],
		['the main language', 'de', [FRENCH]],
		['the removal of a language', 'en', []],
	]) {
		test(`correcting ${what} after approval makes the approval stale`, withSite(async (site) => {
			const paper = await proofed(site);
			await approve(site, paper);
			await correct(site, paper, language, added);
			assert.deepEqual(await site.call('editor', 'proof_status', paper), {number: 1, current: false, approved: false});
			await assert.rejects(publish(site, paper), NEEDS_REASON);
			assert.equal((await site.run(null, 'select 1 from public.articles')).length, 0);
			// A new proof of the corrected article can be approved, and counts
			await send(site, paper);
			await approve(site, paper);
			await publish(site, paper);
			assert.equal(await lastAction(site, paper), 'published with the authors’ approval of proof 2');
			const [article] = await site.run(null, 'select language, translations from public.articles');
			assert.deepEqual(article, {language, translations: added});
		}));
	}

	test('a proof corrected before the answer cannot be approved', withSite(async (site) => {
		const paper = await proofed(site);
		await correct(site, paper, 'en', [{...FRENCH, title: 'Un autre titre'}]);
		await assert.rejects(approve(site, paper), /has changed since this proof was sent/);
	}));
});

// A made-up article in Arabic, with a French title and abstract added
const fullText = {version: 1, acknowledgements: 'Merci.', sections: [
	{id: 's1', title: 'Introduction', level: 1, blocks: [paragraph('Un.', [{cite: ['r1']}])]},
	// Ids that the page would otherwise use for itself
	{id: 'references', title: 'Une partie', level: 1, blocks: [paragraph('Deux.')]},
	{id: 'acknowledgements', title: 'Une autre', level: 1, blocks: [paragraph('Trois.')]},
], references: [{id: 'r1', text: 'Auteur. Un texte. 2020.', doi: null, pmid: null}]};
const article = {submission_id: '00000000-0000-4000-8000-000000000911', title: 'المشي', abstract: 'تجربة.',
	authors: ['Ada Author'], author_details: [{name: 'Ada Author', affiliation: 'Université'}], section: null,
	keywords: ['مشي'], volume: '1', issue: '1', first_page: null, last_page: null, doi: null, licence: 'CC BY 4.0',
	file_extension: null, figure_places: {}, full_text: fullText, language: 'ar', translations: [FRENCH],
	published_at: new Date('2026-06-01T10:00:00Z'), funding: 'Une bourse.\nUne autre.', competing_interests: 'Aucun.'};
const journal = {name: 'Revue', issn: '1234-5679', contact_email: 'desk@example.org', about: {}};

describe('further languages on paper and in the book', () => {
	test('the print layout shows each further title, abstract and keywords in its direction', () => {
		assert.deepEqual(validateFullText(fullText), []);
		const {body} = printParts({journal, article: {...article, translations: [FRENCH, {...ARABIC, language: 'fa'}]},
			fullText});
		assert.match(body, /<section class="pj-abstract pj-translated" lang="fr" dir="ltr"><h2>Français<\/h2>\n<h3>La marche après le déjeuner<\/h3>\n<p>Contexte : peu connu\.<\/p>\n<p>Résultats : baisse\.<\/p>\n<p class="pj-keywords">marche, glycémie<\/p><\/section>/);
		assert.match(body, /<section class="pj-abstract pj-translated" lang="fa" dir="rtl">/);
		assert.match(body, /<p class="pj-keywords">المشي، سكر الدم<\/p>/);
		const bad = printParts({journal, article: {...article, translations: [{language: 'fr', title: HOSTILE,
			abstract: HOSTILE, keywords: [HOSTILE]}]}, fullText}).body;
		assert.doesNotMatch(bad, /<script|<img/);
		assert.doesNotMatch(printParts({journal, article: {...article, translations: []}, fullText}).body, /pj-translated/);
	});

	test('the EPUB shows them, lists them in its contents and stays well-formed', async () => {
		const files = epubFiles({journal, article: {...article, translations: [FRENCH,
			{language: 'pt', title: HOSTILE, abstract: HOSTILE, keywords: [HOSTILE]}]}});
		for (const [name, content] of files) {
			if (/\.(xhtml|opf|xml)$/.test(name)) readXml(content.replace(/^<\?xml[^>]*>\n/, ''));
		}
		const page = files.get('OEBPS/article.xhtml');
		assert.match(page, /<section xml:lang="fr" lang="fr" dir="ltr">\n<h2 id="lang-fr">Français<\/h2>\n<h3>La marche après le déjeuner<\/h3>/);
		assert.match(page, /<dd dir="auto">Une bourse\.<br\/>Une autre\.<\/dd>/);
		assert.doesNotMatch(page, /<script|<img src=x|<br>/);
		const contents = files.get('OEBPS/nav.xhtml');
		assert.match(contents, /href="article\.xhtml#lang-fr">Français</);
		// Every line of the contents leads to one place, and no place is named twice
		const ids = [...page.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
		assert.equal(new Set(ids).size, ids.length);
		for (const [, id] of contents.matchAll(/href="article\.xhtml#([^"]*)"/g)) assert.ok(ids.includes(id), id);
		// The whole book can be packed and opened again
		assert.ok(await openZip(zip(files)));
	});

	test('declarations take a translated heading, attributes and an XML line break together', () => {
		assert.equal(declarationsHtml({funding: 'A\nB'}, {heading: (id) => `<${id}>`, attributes: ' lang=""', br: '<br/>'}),
			'<dt>&lt;funding&gt;</dt><dd lang="">A<br/>B</dd>');
	});

	test('translated headings keep anchors apart from the full text’s own ids', () => {
		const words = {...WORDS, acknowledgements: 'Remerciements', references: 'Références'};
		assert.deepEqual(contentsOf(fullText, {words}).slice(-2),
			[['ft-acknowledgements-own', 'Remerciements'], ['ft-references-own', 'Références']]);
		const html = articleBody(fullText, {words, own: ' lang="ar" dir="rtl"'});
		assert.match(html, /<h2 id="ft-references-own">Références<\/h2>\n<ol class="ft-references" lang="ar" dir="rtl">/);
		assert.match(html, /<h2 id="ft-acknowledgements-own">Remerciements<\/h2>/);
		const page = buildSite({journal: {...journal, about: {site_language: 'fr'}}, articles: [article], notices: [],
			files: new Map()}, 'https://j.example.org/').get(`articles/${article.submission_id}/index.html`);
		const ids = [...page.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
		assert.equal(new Set(ids).size, ids.length);
		// The author's headings are marked as the article's language; the page's own are not
		assert.match(page, /<a href="#ft-references"><bdi lang="ar" dir="rtl">Une partie<\/bdi><\/a>/);
		assert.match(page, /<a href="#ft-references-own">Références<\/a>/);
		assert.match(page, /<a href="#ft-acknowledgements-own">Remerciements<\/a>/);
	});
});

/** Made-up words a journal and its authors might write, so that none of the page's are English */
const SAID = {
	fr: {journal: 'Revue imaginée', article: 'La marche', abstract: 'Peu de choses.', person: 'Zoé Durand',
		heading: 'Méthode', note: 'Texte bref.', collection: 'Sommeil', picture: 'Une vague', painter: 'Zoé Durand',
		issue: 'Numéro d’été'},
	ar: {journal: 'المجلة المتخيلة', article: 'المشي بعد الغداء', abstract: 'معلومات قليلة.', person: 'ليلى حداد',
		heading: 'الطريقة', note: 'نص قصير.', collection: 'النوم', picture: 'موجة', painter: 'ليلى حداد',
		issue: 'عدد الصيف'},
};

function siteIn(code, labels = code) {
	const w = SAID[code];
	const book = {version: 1, acknowledgements: w.note, sections: [
		{id: 's1', title: w.heading, level: 1, blocks: [paragraph(w.note, [{cite: ['r1']}]),
			{type: 'figure', id: 'g001', label: '1', caption: [], alt: w.picture, file: null, width: null, height: null}]}],
	references: [{id: 'r1', text: `${w.person}. ${w.article}. 2020.`, doi: null, pmid: null}]};
	const one = (n, more = {}) => ({submission_id: `00000000-0000-4000-8000-0000000009${n}`, title: w.article,
		abstract: w.abstract, authors: [w.person], author_details: [{name: w.person}], section: w.heading,
		keywords: [w.heading], volume: '1', issue: '1', first_page: null, last_page: null, doi: null,
		licence: 'CC BY 4.0', file_extension: null, figure_places: {}, language: code, translations: [],
		published_at: new Date(`2026-03-${n}T10:00:00Z`), ...more});
	const articles = [one(11, {full_text: book}), one(12, {issue: '2'})];
	const note = (id, more = {}) => ({id, kind: 'call', title: w.note, body: w.abstract, closes_on: null,
		collection: null, published_at: new Date('2026-06-01'), updated_at: new Date('2026-06-02'), ...more});
	const place = `${JOURNAL}/00000000-0000-4000-8000-0000000000aa`;
	return {articles, files: buildSite({
		journal: {...journal, name: w.journal, about: {site_language: labels, news: w.note, publisher: w.journal,
			review: w.note, licence: 'CC BY 4.0', fees: w.note, guidelines: w.note}},
		articles, notices: [], files: new Map(), now: new Date('2026-06-10T12:00:00Z'),
		issues: [{volume: '1', number: '2', title: w.issue, description: w.note}],
		announcements: [note('open', {closes_on: new Date('2026-06-30'), collection: w.collection}),
			note('shut', {closes_on: new Date('2026-06-02'), collection: w.collection}),
			note('new', {kind: 'announcement'}),
			note('old', {kind: 'announcement', published_at: new Date('2025-01-01')})],
		covers: [{storage_path: place, journal_id: JOURNAL, volume: '1', number: '2', extension: 'png',
			description: w.picture, credit: w.painter, stored: true}],
		coverFiles: new Map([[place, png()]]),
		memberships: [{submission_id: articles[0].submission_id, name: w.collection}],
	}, 'https://j.example.org/')};
}

/**
 * What a reader sees or hears on a page, without the head, the drawn covers (their
 * words are not translated) and the line to copy into a reference list
 */
function said(page) {
	let body = page.replace(/^[\s\S]*?<\/head>/, '').replace(/<p class="cite"[\s\S]*?<\/p>/g, '');
	// A drawn cover holds a picture of its own, so the innermost goes first
	for (let before; before !== body;) {
		before = body;
		body = body.replace(/<svg\b(?:(?!<svg\b)[\s\S])*?<\/svg>/g, '');
	}
	const spoken = [...body.matchAll(/ (?:aria-label|alt|title)="([^"]*)"/g)].map((m) => m[1]);
	return `${body.replace(/<[^>]*>/g, ' ')} ${spoken.join(' ')}`
		.replace(/https?:\/\/\S+|\S+@\S+|&#?\w+;/g, ' ');
}

/** Names of things, written the same in every language */
const NAMES = new Set(['ISSN', 'ORCID', 'DOI', 'EPUB', 'PDF', 'RIS', 'BibTeX', 'CC', 'BY', 'PubMed']);
/** Words of the English website that French does not share */
const ENGLISH = new RegExp(`\\b(the|of|and|for|this|all|with|about|read|download|published|latest|browse|call|papers?|${
	''}issues?|closed|closes|posted|cover|announcements?|news|current|earlier|special)\\b`, 'gi');

describe('the website in the journal’s language, with covers, announcements, a collection and an EPUB', () => {
	for (const code of ['fr', 'ar']) {
		test(`no English labels are left on the ${code} site`, () => {
			const {files, articles} = siteIn(code);
			const slug = collectionSlug(SAID[code].collection);
			const wanted = ['index.html', 'archive.html', 'announcements.html', `collections/${slug}.html`,
				'issues/v1-n1.html', 'issues/v1-n2.html', `articles/${articles[0].submission_id}/index.html`];
			for (const name of wanted) assert.ok(files.has(name), name);
			for (const [name, content] of files) {
				// The policies are built-in English and are never translated
				if (!name.endsWith('.html') || name === 'policies.html') continue;
				const words = said(content);
				const found = code === 'ar'
					// Nothing in this journal is written in Latin letters but names of things
					? (words.match(/[A-Za-z]{2,}/g) ?? []).filter((word) => !NAMES.has(word))
					: words.match(ENGLISH) ?? [];
				assert.deepEqual(found, [], name);
			}
			const feed = files.get('feed.xml');
			for (const english of [...Object.values(LABELS), ...Object.values(KINDS)]) {
				// French shares no whole one of these
				assert.ok(!feed.includes(`<title>${english}`), english);
			}
			// The words are there, in the journal's language
			const t = siteLabels(code).t;
			const all = [...files].filter(([name]) => name.endsWith('.html')).map(([, content]) => content).join('\n');
			for (const key of ['downloadEpub', 'announcements', 'allAnnouncements', 'announcement', 'call',
				'currentAnnouncements', 'earlierAnnouncements', 'closed', 'collection', 'collections', 'about_news']) {
				assert.ok(all.includes(t(key)), key);
			}
			for (const key of ['closesOn', 'closedOn', 'postedOn', 'collectionLine', 'coverCredit']) {
				assert.ok(all.includes(t(key).split('{')[0]), key);
			}
			assert.ok(feed.includes(`<title>${t('closedAnnouncementTitle', {kind: t('call'), title: SAID[code].note})}</title>`));
			// Direction and language, and the journal's own words marked as theirs
			const front = files.get('index.html');
			assert.ok(front.includes(code === 'ar' ? '<html lang="ar" dir="rtl">' : '<html lang="fr">'));
			assert.match(front, /<img class="cover own" src="covers\/[0-9a-f-]{36}\.png" alt="[^"]+" lang=""/);
			assert.ok(files.get(`collections/${slug}.html`).includes(`<h1 lang="" dir="auto">${SAID[code].collection}</h1>`));
			assert.ok(files.get(`articles/${articles[0].submission_id}/article.epub`) instanceof Uint8Array);
		});
	}

	test('the check notices English left behind', () => {
		assert.deepEqual(said('<head></head><p aria-label="Special">Call for papers</p><svg><svg></svg>the</svg>')
			.match(ENGLISH), ['Call', 'for', 'papers', 'Special']);
		// The same journals with English labels are caught on every such page
		for (const code of ['fr', 'ar']) {
			for (const [name, content] of siteIn(code, 'en').files) {
				if (!name.endsWith('.html') || name === 'policies.html') continue;
				const found = code === 'ar'
					? said(content).match(/[A-Za-z]{2,}/g)?.filter((word) => !NAMES.has(word))
					: said(content).match(ENGLISH);
				assert.ok(found?.length, `${code} ${name}`);
			}
		}
	});
});
