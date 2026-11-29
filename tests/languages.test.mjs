// An article's language, and its title, abstract and keywords in further
// languages: who may say and read them, how they reach the public pages and the
// files indexes take, and the website's own labels in other languages. With
// XML_OUT set, sample files are written there for checking against the official
// schemas.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {freshSite, oldSite, submitted, decide, publishPaper, versionOf, tomorrow, denied, people, JOURNAL}
	from './harness.mjs';
import {LANGUAGES, MOST_ADDED, translationsOf} from '../app/languages.js';
import {LABELS, SITE_LANGUAGES, siteLabels} from '../app/site-labels.js';
import {buildSite} from '../app/site.js';
import {jatsArticle} from '../app/xml/jats.js';
import {pubmedSet} from '../app/xml/pubmed.js';
import {pmcCheck, readXml} from '../app/xml/check.js';
import {doajXml, crossrefXml} from '../app/deposit.js';
import {cslJson, bibtex} from '../app/discover.js';
import {ris} from '../app/cite.js';
import {oai} from '../server/oai.mjs';

const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};
const withSite = (fn, options) => async () => {
	const site = await freshSite(options);
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const FRENCH = {language: 'fr', title: 'La marche après le déjeuner', abstract: 'Contexte : peu connu.\n\nRésultats : baisse.',
	keywords: ['marche', 'glycémie']};
const ARABIC = {language: 'ar', title: 'المشي بعد الغداء', abstract: 'تجربة مُتخيَّلة على ١٢٠ موظفًا.', keywords: ['المشي', 'سكر الدم']};
const ENGLISH = {language: 'en', title: 'Walking after lunch', abstract: 'Little is known.', keywords: ['walking']};

const speak = (site, who, paper, language, translations = []) =>
	site.call(who, 'save_languages', paper, language, JSON.stringify(translations));
const rows = async (site, who, paper) => site.run(who,
	'select round, language, translations from public.manuscript_languages where submission_id = $1 order by round', [paper]);
const draft = (site) => site.call('author', 'create_submission', JOURNAL, 'A made-up trial', 'Abstract', 'Ada Author');

/** A submitted paper that states its languages */
async function sent(site, language = 'en', translations = [FRENCH]) {
	const paper = await draft(site);
	await speak(site, 'author', paper, language, translations);
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	await site.send('author', paper);
	return paper;
}

describe('what may be said', () => {
	test('the database offers exactly the languages the screens do', withSite(async (site) => {
		const {rows: [{codes}]} = await site.db.query('select app.language_codes() as codes');
		assert.deepEqual(codes, [...LANGUAGES.keys()]);
		const {rows: [{most}]} = await site.db.query(`select app.translations_problem('en', $1) as most`,
			[JSON.stringify(['fr', 'ar', 'pt', 'es', 'de', 'sw'].map((language) => ({language, title: 'T'})))]);
		assert.match(most, new RegExp('at most five'));
		assert.equal(MOST_ADDED, 5);
	}));

	test('codes for other services are well formed, and the right-to-left ones are marked', () => {
		for (const l of LANGUAGES.values()) {
			assert.match(l.code, /^[a-z]{2}$/);
			assert.match(l.b, /^[a-z]{3}$/);
			assert.match(l.t, /^[a-z]{3}$/);
			assert.ok(l.name && l.own, l.code);
		}
		assert.deepEqual([...LANGUAGES.values()].filter((l) => l.dir === 'rtl').map((l) => l.code),
			['ar', 'fa', 'he', 'ps', 'ur']);
		assert.deepEqual(['fr', 'de', 'zh'].map((c) => LANGUAGES.get(c).b), ['fre', 'ger', 'chi']);
		assert.deepEqual(['fr', 'de', 'zh'].map((c) => LANGUAGES.get(c).t), ['fra', 'deu', 'zho']);
	});

	test('what is typed is trimmed, empty parts are left out, and words stay as typed', withSite(async (site) => {
		const paper = await draft(site);
		await speak(site, 'author', paper, ' EN ', [
			{language: 'FR', title: '  Un titre <b>&amp;</b> \u200F ', abstract: '  \n Un.\n\nDeux. \n', keywords: [' a ', 'a', '', 'b']},
			{language: '', title: ' ', abstract: '', keywords: []}]);
		assert.deepEqual(await rows(site, 'author', paper), [{round: 1, language: 'en', translations: [
			{language: 'fr', title: 'Un titre <b>&amp;</b> \u200F', abstract: 'Un.\n\nDeux.', keywords: ['a', 'b']}]}]);
		// Saved again, it is replaced; with nothing, it says nothing
		await speak(site, 'author', paper, '', []);
		assert.deepEqual(await rows(site, 'author', paper), [{round: 1, language: null, translations: []}]);
	}));

	test('what cannot be used is refused, and nothing of it is kept', withSite(async (site) => {
		const paper = await draft(site);
		const fr = (more) => [{language: 'fr', title: 'T', ...more}];
		for (const [language, translations, why] of [
			['xx', [], /main language is not one/],
			['en"><script>', [], /main language is not one/],
			[null, fr(), /choose the main language/],
			['fr', fr(), /same as the main language/],
			['en', [...fr(), ...fr()], /added twice/],
			['en', fr({language: 'tlh'}), /choose which language/],
			['en', [{title: 'T'}], /choose which language/],
			['en', [{language: 'fr'}], /give a title, an abstract or keywords/],
			['en', [{language: 'fr', title: '\u200B\u2060', keywords: ['\u200B']}], /give a title/],
			['en', ['fr', 'ar', 'pt', 'es', 'de', 'sw'].map((l) => ({language: l, title: 'T'})), /at most five/],
			['en', fr({title: 'a\nb'}), /title in an added language/],
			['en', fr({title: 'a\u202Eb'}), /title in an added language/],
			['en', fr({title: 'x'.repeat(501)}), /title in an added language/],
			['en', fr({title: 7}), /title in an added language/],
			['en', fr({title: null}), /title in an added language/],
			['en', fr({abstract: 'a\u0007b'}), /abstract in an added language/],
			['en', fr({abstract: 'x'.repeat(10001)}), /abstract in an added language/],
			['en', fr({keywords: 'a,b'}), /keywords in an added language/],
			['en', fr({keywords: Array.from({length: 11}, (_, i) => `k${i}`)}), /at most ten/],
			['en', fr({keywords: [{}]}), /keyword in an added language/],
			['en', fr({keywords: ['x'.repeat(81)]}), /keyword in an added language/],
			['en', fr({email: 'a@example.org'}), /not understood/],
			['en', fr({language: 5}), /not understood/],
			['en', {language: 'fr'}, /not understood/],
			['en', [null], /not understood/],
			['en', 'fr', /not understood/],
			['en', Array.from({length: 21}, () => ({})), /too long/],
		]) {
			await assert.rejects(speak(site, 'author', paper, language, translations), why, JSON.stringify([language, translations]).slice(0, 80));
		}
		assert.deepEqual(await rows(site, 'author', paper), []);
		// Even the database's owner cannot store what the rules refuse
		await assert.rejects(site.db.query(
			`insert into public.manuscript_languages values ($1, 1, 'en', '[{"language":"fr"}]')`, [paper]), /check constraint/);
	}));
});

describe('who may say it and who may read it', () => {
	test('authors save it while they may change the paper; others never', withSite(async (site) => {
		const paper = await draft(site);
		for (const who of ['stranger', 'editor', 'manager', 'reviewer1', 'otherEditor', null]) {
			await denied(speak(site, who, paper, 'en', [FRENCH]));
		}
		await speak(site, 'author', paper, 'en', [FRENCH]);
		for (const who of ['stranger', 'editor', 'manager', 'reviewer1', 'otherEditor']) {
			assert.deepEqual(await rows(site, who, paper), [], who);
		}
		await denied(site.run(null, 'select * from public.manuscript_languages'));
		for (const sql of ['insert into public.manuscript_languages (submission_id, round) values ($1, 9)',
			`update public.manuscript_languages set language = 'ar' where submission_id = $1`,
			'delete from public.manuscript_languages where submission_id = $1']) {
			await denied(site.run('author', sql, [paper]));
		}
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.send('author', paper);
		// Once sent, authors change it only with a revision
		await denied(speak(site, 'author', paper, 'ar'));
	}));

	test('reviewers read it for the version they were asked about, and no names with it', withSite(async (site) => {
		const paper = await sent(site);
		assert.deepEqual(await rows(site, 'reviewer1', paper), []);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		const [seen] = await rows(site, 'reviewer1', paper);
		assert.equal(seen.translations[0].title, FRENCH.title);
		assert.deepEqual(await rows(site, 'reviewer2', paper), []);
		// The record holds nothing about people
		const {rows: columns} = await site.db.query(`select column_name from information_schema.columns
			where table_name = 'manuscript_languages' order by ordinal_position`);
		assert.deepEqual(columns.map((c) => c.column_name),
			['submission_id', 'round', 'language', 'translations', 'saved_at']);
		// A reviewer still reads no author, statement or submission record
		for (const table of ['submission_authors', 'statements', 'declarations', 'submissions']) {
			assert.equal(await site.count('reviewer1', table), 0, table);
		}
		await site.call('reviewer1', 'respond_to_invitation', assignment, false);
		assert.deepEqual(await rows(site, 'reviewer1', paper), []);
	}));

	test('a conflict closes it to a reviewer and an editor', withSite(async (site) => {
		const paper = await sent(site);
		await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.equal((await rows(site, 'reviewer1', paper)).length, 1);
		await site.call('reviewer1', 'declare_conflict', paper);
		assert.deepEqual(await rows(site, 'reviewer1', paper), []);
		assert.equal((await rows(site, 'editor', paper)).length, 1);
		await site.call('editor', 'declare_conflict', paper);
		assert.deepEqual(await rows(site, 'editor', paper), []);
		await denied(site.call('editor', 'correct_languages', paper, await versionOf(site, paper), 'en', '[]'));
	}));

	test('a revision keeps it unless changed, and nobody else sees it before it is sent', withSite(async (site) => {
		const paper = await sent(site);
		const first = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', first, true);
		const again = async (change) => {
			await decide(site, 'editor', paper, 'revisions', 'Change it.');
			if (change) await change();
			const round = (await site.db.query('select round from public.submissions where id = $1', [paper])).rows[0].round;
			await site.addFile('author', paper, 'manuscript', `m${round}`);
			await site.addFile('author', paper, 'anonymised_manuscript', `a${round}`);
			return () => site.call('author', 'submit_revision', paper, 'Revised title', 'Revised', 'Done.');
		};
		await (await again())();
		assert.deepEqual((await rows(site, 'author', paper)).map((r) => [r.round, r.translations[0].title]),
			[[1, FRENCH.title], [2, FRENCH.title]]);
		const send = await again(() => speak(site, 'author', paper, 'en', [ARABIC]));
		// Saved for the third version, which is not yet sent
		assert.deepEqual((await rows(site, 'editor', paper)).map((r) => r.round), [1, 2]);
		assert.deepEqual((await rows(site, 'reviewer1', paper)).map((r) => r.round), [1]);
		assert.equal((await rows(site, 'author', paper)).length, 3);
		await send();
		assert.deepEqual((await rows(site, 'editor', paper)).map((r) => r.translations[0].language), ['fr', 'fr', 'ar']);
		assert.deepEqual((await rows(site, 'reviewer1', paper)).map((r) => r.round), [1]);
	}));

	test('an editor corrects it until publication, against the version in hand', withSite(async (site) => {
		const paper = await sent(site);
		const correct = (who, version, language = 'en', added = [ARABIC]) =>
			site.call(who, 'correct_languages', paper, version, language, JSON.stringify(added));
		let version = await versionOf(site, paper);
		for (const who of ['author', 'stranger', 'reviewer1', 'otherEditor', null]) await denied(correct(who, version));
		await assert.rejects(correct('editor', version - 1), /changed by someone else/);
		await assert.rejects(correct('editor', version, 'ar'), /same as the main language/);
		assert.equal(await correct('editor', version), version + 1);
		assert.equal((await rows(site, 'author', paper))[0].translations[0].language, 'ar');
		await decide(site, 'editor', paper, 'accept', 'Accepted.');
		// A colleague about to publish must look again
		version = await versionOf(site, paper);
		await correct('manager', version, 'en', [FRENCH]);
		await site.addFile('editor', paper, 'published', 'final');
		await assert.rejects(site.call('editor', 'publish', paper, version, '{}'), /changed by someone else/);
		await publishPaper(site, 'editor', paper);
		await denied(correct('editor', await versionOf(site, paper)));
		const {rows: log} = await site.db.query(
			`select action from public.audit_log where submission_id = $1 and action like 'language%' order by at`, [paper]);
		assert.deepEqual(log.map((l) => l.action),
			['languages saved', 'languages corrected by an editor', 'languages corrected by an editor']);
	}));
});

describe('the public record', () => {
	test('publication copies it, and a paper that stated nothing stays silent', withSite(async (site) => {
		const paper = await sent(site, 'ar', [ENGLISH, FRENCH]);
		await decide(site, 'editor', paper, 'accept', 'Accepted.');
		await publishPaper(site, 'editor', paper);
		const other = await submitted(site);
		await decide(site, 'editor', other, 'accept', 'Accepted.');
		await publishPaper(site, 'editor', other);
		const found = await site.run(null, 'select submission_id, language, translations from public.articles');
		const of = (id) => found.find((a) => a.submission_id === id);
		assert.equal(of(paper).language, 'ar');
		assert.deepEqual(of(paper).translations, [ENGLISH, FRENCH]);
		assert.deepEqual([of(other).language, of(other).translations], [null, []]);
	}));

	test('an import brings the languages the old system held', withSite(async (site) => {
		await site.call('manager', 'import_prepare', JOURNAL, '5', null);
		const bring = (who, language = 'fr', added = [ENGLISH]) =>
			site.call(who, 'import_languages', JOURNAL, '5', language, JSON.stringify(added));
		for (const who of ['editor', 'author', 'otherEditor', 'stranger', null]) await denied(bring(who));
		await assert.rejects(bring('manager', 'fr', [FRENCH]), /same as the main/);
		await assert.rejects(bring('manager', 'zz'), /not one of those offered/);
		await bring('manager');
		const id = await site.call('manager', 'import_article', JOURNAL, '5', JSON.stringify({title: 'Ancien',
			published: '2020-01-01', authors: [{name: 'Old Author'}]}));
		const [a] = await site.run(null, 'select language, translations from public.articles where submission_id = $1', [id]);
		assert.deepEqual(a, {language: 'fr', translations: [ENGLISH]});
		await denied(bring('manager'));
		await site.call('manager', 'import_prepare', JOURNAL, '6', null);
		const silent = await site.call('manager', 'import_article', JOURNAL, '6', JSON.stringify({title: 'Older',
			published: '2019-01-01', authors: [{name: 'Old Author'}]}));
		const [b] = await site.run(null, 'select language, translations from public.articles where submission_id = $1', [silent]);
		assert.deepEqual(b, {language: null, translations: []});
	}));

	test('an installed journal can be updated, and what it held stays as it was', async () => {
		const site = await oldSite('0027');
		try {
			await site.call('manager', 'import_prepare', JOURNAL, '1', null);
			const id = await site.call('manager', 'import_article', JOURNAL, '1', JSON.stringify({title: 'Before',
				published: '2020-01-01', authors: [{name: 'Old Author'}]}));
			await site.update();
			const [a] = await site.run(null, 'select language, translations from public.articles where submission_id = $1', [id]);
			assert.deepEqual(a, {language: null, translations: []});
		} finally {
			await site.close();
		}
	});
});

// Made-up records for the files and pages
const journal = {slug: 'jim', name: 'Journal of Imagined Medicine', issn: '1234-5679', contact_email: 'desk@example.org',
	copyright_holder: 'The Authors', about: {publisher: 'An Invented Society\n1 Made-up Street'}};
const fullText = {version: 1, sections: [{id: 's1', title: 'Introduction', level: 1, blocks: [
	{type: 'paragraph', content: [{text: 'Walking helps'}, {cite: ['r1']}, {text: '.'}]},
	{type: 'figure', id: 'g001', label: 'Figure 1', caption: [], alt: 'Two lines.', file: null, width: null, height: null}]}],
references: [{id: 'r1', text: 'Writer A. A paper. 2020. doi:10.5555/ref.1', doi: '10.5555/ref.1', pmid: '123456'}],
acknowledgements: 'We thank the invented volunteers.'};
const article = (n, more = {}) => ({submission_id: `00000000-0000-4000-8000-0000000009${n}`,
	title: 'Walking after lunch', abstract: 'Background: Little is known.\n\nResults: It fell.', authors: ['Ada Lovelace'],
	author_details: [{name: 'Ada Lovelace', given_names: 'Ada', family_name: 'Lovelace', affiliation: 'Example University',
		orcid: '0000-0002-1825-0097'}],
	section: 'Research', keywords: ['walking', 'blood sugar'], volume: '3', issue: '2', first_page: '15', last_page: '24',
	doi: `10.5555/jim.3.${n}`, licence: 'CC BY 4.0', file_extension: 'pdf', competing_interests: 'None declared.',
	funding: 'An invented grant.', received_on: new Date('2026-01-10T00:00:00Z'), accepted_on: '2026-02-20',
	published_at: new Date(`2026-03-${n}T10:00:00Z`), language: 'en', translations: [FRENCH, ARABIC], ...more});
const english = article(11);
const french = article(12, {language: 'fr', title: 'La marche après le déjeuner', abstract: 'Peu de choses sont connues.',
	keywords: ['marche'], translations: [ENGLISH, ARABIC]});
const noEnglish = article(13, {language: 'ar', title: ARABIC.title, abstract: ARABIC.abstract, translations: [FRENCH]});
const silent = article(14, {language: null, translations: []});
const base = 'https://j.example.org/';
const HOSTILE = '"\'></script><script>alert(1)</script><img src=x onerror=alert(2)> & ]]> {n}';

describe('article XML (JATS)', () => {
	test('titles, abstracts and keywords each say their language, in the order the DTD asks', async () => {
		const {xml, problems} = jatsArticle({journal, article: english, fullText, graphics: new Map([['g001', 'tif']])});
		await save('jats-full-languages', xml);
		assert.deepEqual(problems, []);
		readXml(xml);
		assert.match(xml, /<article [^>]*xml:lang="en">/);
		assert.ok(xml.includes('<article-title>Walking after lunch</article-title>\n'
			+ '<trans-title-group xml:lang="fr">\n<trans-title>La marche après le déjeuner</trans-title>\n</trans-title-group>\n'
			+ '<trans-title-group xml:lang="ar">'));
		assert.match(xml, /<trans-abstract xml:lang="fr">\n<p>Contexte : peu connu\.<\/p>/);
		assert.match(xml, /<trans-abstract xml:lang="ar">\n<p>تجربة/);
		assert.match(xml, /<kwd-group kwd-group-type="author" xml:lang="en">\n<kwd>walking<\/kwd>/);
		assert.match(xml, /<kwd-group kwd-group-type="author" xml:lang="fr">\n<kwd>marche<\/kwd>/);
		const order = ['<abstract>', '<trans-abstract xml:lang="fr">', '<trans-abstract xml:lang="ar">', '<kwd-group', '<funding-group>']
			.map((tag) => xml.indexOf(tag));
		assert.deepEqual(order, [...order].sort((a, b) => a - b));
		assert.ok(order.every((at) => at > 0));
		assert.ok(!pmcCheck(xml, {pdf: true}).some((p) => /not well-formed/.test(p.message)));
	});

	test('the article’s own language comes before the one said for the whole journal', async () => {
		const {xml} = jatsArticle({journal: {...journal, language: 'es'}, article: french, fullText, graphics: new Map([['g001', 'tif']])});
		await save('jats-full-languages-french', xml);
		assert.match(xml, /<article [^>]*xml:lang="fr">/);
		assert.match(xml, /<trans-title-group xml:lang="en">/);
		assert.match(jatsArticle({journal: {...journal, language: 'es'}, article: silent}).xml, /<article [^>]*xml:lang="es">/);
		const plain = jatsArticle({journal, article: silent}).xml;
		assert.doesNotMatch(plain, /xml:lang|trans-/);
	});

	test('a language with only some of the three, and hostile words, make a sound file', async () => {
		const {xml} = jatsArticle({journal, article: article(15, {keywords: [], translations: [
			{language: 'fr', abstract: HOSTILE}, {language: 'ar', keywords: [HOSTILE]},
			{language: 'pt', title: HOSTILE}, {language: '"><x', title: 'lost'}, {language: 'en', title: 'same as main'}]})});
		await save('jats-languages-partial', xml);
		readXml(xml);
		assert.doesNotMatch(xml, /<script|<img|lost|same as main/);
		assert.equal(xml.match(/<trans-title-group/g).length, 1);
		assert.equal(xml.match(/<trans-abstract/g).length, 1);
		// One group alone needs no language said, the main one having no keywords
		assert.equal(xml.match(/<kwd-group/g).length, 1);
	});
});

describe('PubMed XML', () => {
	test('English leads, the original title is kept, and other abstracts say their language', async () => {
		const made = pubmedSet({journal, articles: [english, french, noEnglish, silent]});
		await save('pubmed-languages', made.xml);
		assert.equal(made.count, 3);
		assert.deepEqual(made.left, [{title: noEnglish.title,
			reason: 'it is in Arabic and no English title is recorded, which PubMed asks for'}]);
		const [first, second, third] = made.xml.split('</Article>\n');
		assert.match(first, /<ArticleTitle>Walking after lunch<\/ArticleTitle>\n<FirstPage>/);
		assert.match(first, /<Language>EN<\/Language>/);
		assert.doesNotMatch(first, /VernacularTitle/);
		assert.match(first, /<OtherAbstract Language="FR">Contexte/);
		assert.match(first, /<OtherAbstract Language="AR">تجربة/);
		assert.match(second, /<ArticleTitle>Walking after lunch<\/ArticleTitle>\n<VernacularTitle>La marche après le déjeuner<\/VernacularTitle>/);
		assert.match(second, /<Language>FR<\/Language>/);
		assert.match(second, /<Abstract>Little is known\.<\/Abstract>\n<OtherAbstract Language="FR">Peu de choses sont connues\.<\/OtherAbstract>\n<OtherAbstract Language="AR">/);
		assert.doesNotMatch(third, /<Language>|OtherAbstract|VernacularTitle/);
		assert.doesNotMatch(made.xml, /OtherAbstract Language="EN"/);
	});

	test('without an English abstract none is claimed, and a structured one keeps its labels', async () => {
		const made = pubmedSet({journal, articles: [article(16, {language: 'fr', title: 'Titre',
			abstract: 'Background: x.\n\nResults: y.', translations: [{language: 'en', title: HOSTILE}]})]});
		await save('pubmed-languages-structured', made.xml);
		assert.doesNotMatch(made.xml, /<Abstract>|<script|<img/);
		assert.match(made.xml, /<OtherAbstract Language="FR">\n<AbstractText Label="Background">x\.<\/AbstractText>/);
	});

	test('a language said only for the whole journal also needs an English title', () => {
		const made = pubmedSet({journal: {...journal, language: 'es'}, articles: [silent]});
		assert.equal(made.count, 0);
		assert.match(made.left[0].reason, /in Spanish and no English title/);
	});
});

describe('Crossref and DOAJ', () => {
	const depositor = {depositor: 'Desk', email: 'desk@example.org', registrant: 'A Society', batch: 'batch-lang',
		now: new Date('2026-04-01T00:00:00Z')};

	test('Crossref gets the language and an abstract in each, and is told what is not sent', async () => {
		const made = crossrefXml({journal, articles: [english, french, noEnglish, silent]}, base, depositor);
		await save('crossref-languages', made.xml);
		const records = made.xml.split('<journal>').slice(1);
		assert.match(records[0], /<journal_article publication_type="full_text" language="en">/);
		assert.deepEqual([...records[0].matchAll(/<jats:abstract(?: xml:lang="(\w+)")?>/g)].map((m) => m[1]), ['en', 'fr', 'ar']);
		assert.match(records[1], /language="fr"/);
		assert.match(records[3], /<journal_article publication_type="full_text">/);
		assert.match(records[3], /<jats:abstract>/);
		assert.doesNotMatch(made.xml, /original_language_title|La marche après le déjeuner<\/title>\n?<original|marche<\//);
		assert.equal(records[0].match(/<title>/g).length, 1);
		const notes = made.notes.find((n) => n.title === english.title).messages.join(' ');
		assert.match(notes, /Titles in added languages are not sent/);
		assert.match(notes, /Keywords are not part of Crossref/);
	});

	test('DOAJ gets each language by its bibliographic code, the main one first', async () => {
		const {xml} = doajXml({journal, articles: [english, french, noEnglish, silent, article(17, {translations:
			[{language: 'zh', title: HOSTILE, abstract: HOSTILE, keywords: [HOSTILE]}]})]}, base);
		await save('doaj-languages', xml);
		readXml(xml);
		const records = xml.split('<record>').slice(1);
		assert.match(records[0], /^\n<language>eng<\/language>/);
		assert.deepEqual([...records[0].matchAll(/<title language="(\w+)">/g)].map((m) => m[1]), ['eng', 'fre', 'ara']);
		assert.deepEqual([...records[0].matchAll(/<abstract language="(\w+)">/g)].map((m) => m[1]), ['eng', 'fre', 'ara']);
		assert.deepEqual([...records[0].matchAll(/<keywords language="(\w+)">/g)].map((m) => m[1]), ['eng', 'fre', 'ara']);
		assert.ok(records[0].indexOf('<fullTextUrl') < records[0].indexOf('<keywords'));
		assert.match(records[1], /<language>fre<\/language>/);
		assert.match(records[3], /<language>eng<\/language>/);
		assert.match(records[4], /<title language="chi">/);
		assert.doesNotMatch(xml, /<script|<img/);
	});
});

describe('citation files', () => {
	test('RIS, BibTeX and CSL say the main language, and nothing when it is not recorded', () => {
		assert.match(ris(journal, french, base), /\r\nLA {2}- fr\r\n/);
		assert.match(bibtex(journal, french, base), /language = \{fr\}/);
		assert.equal(JSON.parse(cslJson(journal, french, base))[0].language, 'fr');
		for (const text of [ris(journal, silent, base), bibtex(journal, silent, base), cslJson(journal, silent, base)]) {
			assert.doesNotMatch(text, /LA {2}-|language/);
		}
		assert.doesNotMatch(ris(journal, article(18, {language: 'x\r\nER  - '}), base), /LA {2}-/);
	});
});

const pageOf = (files, a) => files.get(`articles/${a.submission_id}/index.html`);
const site = (about, articles, more = {}) => buildSite({journal: {...journal, about: {...journal.about, ...about}},
	articles, notices: [], files: new Map(articles.map((a) => [a.submission_id, new Uint8Array([37])])), ...more}, base);
const structured = (html) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)[1]);

describe('the article page', () => {
	test('shows each further title, abstract and keywords in its language and direction', () => {
		const html = pageOf(site({}, [english]), english);
		assert.match(html, /<h1 lang="en" dir="ltr">Walking after lunch<\/h1>/);
		assert.match(html, /<section class="abstract translated" lang="fr" dir="ltr"><h2 id="lang-fr">Français<\/h2>\n<h3>La marche après le déjeuner<\/h3>\n<p class="text">Contexte : peu connu\.<\/p>/);
		assert.match(html, /<section class="abstract translated" lang="ar" dir="rtl"><h2 id="lang-ar">العربية<\/h2>/);
		assert.match(html, /<ul class="keywords"><li>المشي<\/li><li>سكر الدم<\/li><\/ul>/);
		assert.match(html, /<a href="#lang-ar"><bdi lang="ar" dir="rtl">العربية<\/bdi><\/a>/);
		assert.match(html, /<meta name="citation_language" content="en">/);
		assert.match(html, /<meta name="citation_keywords" content="marche" lang="fr">/);
		assert.equal(html.match(/citation_title/g).length, 1);
		const data = structured(html);
		assert.equal(data.inLanguage, 'en');
		assert.deepEqual(data.alternativeHeadline[1], {'@value': ARABIC.title, '@language': 'ar'});
		assert.equal(data.abstract.length, 3);
		assert.deepEqual(data.keywords[1], {'@value': 'marche', '@language': 'fr'});
		assert.match(site({}, [english]).get('feed.xml'), /<entry xml:lang="en">/);
	});

	test('says nothing about a language that was not recorded', () => {
		const html = pageOf(site({}, [silent]), silent);
		assert.doesNotMatch(html, /citation_language|inLanguage|class="abstract translated"|lang="(?!en")/);
		assert.equal(typeof structured(html).abstract, 'string');
		const french_ = pageOf(site({site_language: 'fr'}, [silent]), silent);
		assert.match(french_, /<h1 lang="" dir="auto">/);
	});

	test('nothing typed can leave its place, in any language of the site', () => {
		const bad = article(19, {title: HOSTILE, abstract: HOSTILE, keywords: [HOSTILE], section: HOSTILE,
			translations: [{language: 'fr', title: HOSTILE, abstract: HOSTILE, keywords: [HOSTILE]},
				{language: '" onmouseover="x', title: 'LOST-CODE'}], full_text: {...fullText}});
		for (const [code] of SITE_LANGUAGES) {
			const files = buildSite({journal: {...journal, name: HOSTILE, about: {site_language: code, publisher: HOSTILE,
				news: HOSTILE, guidelines: HOSTILE, board: HOSTILE, policy_ethics: HOSTILE}},
			articles: [{...bad, volume: HOSTILE, issue: '1', old_addresses: ['article/view/1']},
				{...bad, submission_id: 'b', language: HOSTILE, translations: HOSTILE}],
			notices: [{submission_id: bad.submission_id, kind: 'retraction', body: HOSTILE, published_at: new Date()}],
			issues: [{volume: HOSTILE, number: '1', title: HOSTILE, description: HOSTILE}],
			files: new Map([[bad.submission_id, new Uint8Array([37])], ['b', new Uint8Array([37])]])}, base);
			for (const [name, content] of files) {
				if (!/\.(html|xml)$/.test(name)) continue;
				assert.doesNotMatch(content, /<script(?! type="application\/ld\+json">)|<img src=x|LOST-CODE|onmouseover="x/, `${code} ${name}`);
				for (const [, value] of content.matchAll(/ (?:xml:)?lang="([^"]*)"/g)) {
					assert.ok(value === '' || LANGUAGES.has(value), `${code} ${name}: lang="${value}"`);
				}
			}
		}
	});

	test('a site language that is not offered is shown as English', () => {
		for (const wanted of ['de', '"><script>', '__proto__', 'constructor', '']) {
			const files = site({site_language: wanted}, [english]);
			assert.match(files.get('index.html'), /^<!doctype html>\n<html lang="en"><head>/);
		}
	});
});

describe('the website’s own labels', () => {
	/** What is wrong with a table of labels: every way a language can be incomplete */
	function gaps(table) {
		const wrong = [];
		const names = (words) => [...String(words).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
		for (const [code, block] of Object.entries(table)) {
			if (!LANGUAGES.has(code)) wrong.push(`${code} is not a known language`);
			for (const key of Object.keys(block)) if (!(key in table.en)) wrong.push(`${code}: ${key} is not in English`);
			for (const [key, english_] of Object.entries(table.en)) {
				const found = block[key];
				if (typeof english_ === 'string') {
					if (typeof found !== 'string' || !found.trim() && key !== 'listSeparator') wrong.push(`${code}: ${key} is missing`);
					else if (names(found).join() !== names(english_).join()) wrong.push(`${code}: ${key} fills in other words`);
					continue;
				}
				if (typeof found !== 'object' || !found) {
					wrong.push(`${code}: ${key} is missing`);
					continue;
				}
				for (const form of new Intl.PluralRules(code).resolvedOptions().pluralCategories) {
					if (!found[form]?.trim()) wrong.push(`${code}: ${key} lacks the form "${form}"`);
					else if (names(found[form]).some((n) => n !== 'n')) wrong.push(`${code}: ${key} fills in other words`);
				}
				if (!found.other?.includes('{n}')) wrong.push(`${code}: ${key} drops the number`);
			}
		}
		return wrong;
	}

	test('every language offered is complete', () => {
		assert.deepEqual(Object.keys(LABELS), ['en', 'fr', 'pt', 'ar']);
		assert.deepEqual(gaps(LABELS), []);
		for (const block of Object.values(LABELS)) {
			assert.equal(Intl.DateTimeFormat.supportedLocalesOf(block.dates).length, 1);
		}
	});

	test('the check notices a language that is not', () => {
		const {abstract, ...rest} = LABELS.fr;
		const found = gaps({en: LABELS.en, fr: rest,
			ar: {...LABELS.ar, articleCount: {other: '{n}'}, noticeHeading: '{kind}', extra: 'x', skip: ' '}});
		for (const wanted of ['fr: abstract is missing', 'ar: articleCount lacks the form "two"',
			'ar: noticeHeading fills in other words', 'ar: extra is not in English', 'ar: skip is missing']) {
			assert.ok(found.includes(wanted), wanted);
		}
	});

	test('a missing label is given in English, and an unknown one is an error', () => {
		const words = siteLabels('fr', {en: LABELS.en, fr: {dates: 'fr-FR', skip: 'Aller'}});
		assert.equal(words.t('skip'), 'Aller');
		assert.equal(words.t('abstract'), 'Abstract');
		assert.equal(words.n('articleCount', 2), '2 articles');
		assert.equal(words.n('articleCount', 1), '1 article');
		assert.throws(() => words.t('nothing-of-the-kind'), /no label/);
		assert.equal(siteLabels('ar').n('articleCount', 2), 'مقالان');
		assert.equal(siteLabels('ar').n('afterDays', 5), 'بعد 5 أيام');
		assert.equal(siteLabels('pt').date('2026-03-04').includes('março'), true);
		assert.equal(siteLabels('ar').date('2026-03-04').includes('2026'), true);
	});

	const rich = {board: 'Ann | Editor | Uni', news: 'Our news.', review: 'Open review.', licence: 'CC BY 4.0.',
		fees: 'None.', access: 'Open.', archiving: 'Kept.', guidelines: 'Write.'};
	const old = {...english, old_addresses: ['article/view/1'], full_text: fullText, ethics_statement: 'Approved.',
		corresponding: {name: 'Ada Lovelace'}, imported: true};
	const built = (site_language) => buildSite({journal: {...journal, about: {...journal.about, ...rich, site_language}},
		articles: [old, french, {...silent, section: null}],
		notices: [{submission_id: silent.submission_id, kind: 'retraction', body: 'Gone.', published_at: new Date()}],
		issues: [{volume: '3', number: '2', title: 'Special', description: 'About.'}],
		files: new Map([old, french, silent].map((a) => [a.submission_id, new Uint8Array([37])]))}, base);

	for (const code of ['fr', 'pt', 'ar']) {
		test(`the whole site in ${code}: labels translated, the journal’s words and policies not`, () => {
			const files = built(code);
			const dir = code === 'ar' ? ' dir="rtl"' : '';
			for (const [name, content] of files) {
				if (!name.endsWith('.html')) continue;
				assert.ok(content.includes(`<html lang="${code}"${dir}>`), name);
				// The policies are English text, which uses some of the same words
				if (name === 'policies.html') continue;
				// Words of the English site that must not be left as labels. The line to
				// copy into a reference list and the page's own metadata are not labels
				for (const english_ of ['Skip to content', 'About the journal', 'Download the article', 'History of this article',
					'>Declarations<', 'How to cite', 'Latest articles', 'Current issue', 'Read this issue', 'Draft policies',
					'In this issue', 'All articles', 'This article has moved', 'Published <time', 'Retracted: ']) {
					const body = content.replace(/<head>[\s\S]*<\/head>|<title>.*<\/title>/, '').replace(/<p class="cite".*<\/p>/, '');
					assert.ok(!body.includes(english_), `${name}: ${english_}`);
				}
			}
			const words = siteLabels(code);
			const page = pageOf(files, old);
			for (const key of ['skip', 'abstract', 'declarations', 'howToCite', 'declaration_ethics', 'references',
				'acknowledgements', 'imported', 'received']) assert.ok(page.includes(words.t(key)), key);
			// The article keeps its own language and direction inside the page
			assert.match(page, /<h1 lang="en" dir="ltr">/);
			assert.match(page, /<ol class="ft-references" lang="en" dir="ltr">/);
			const policies = files.get('policies.html');
			assert.match(policies, /<h3 lang="en" dir="ltr">Peer review<\/h3>/);
			assert.match(policies, /<p lang="en" dir="ltr" class="text">The journal follows the guidance of the Committee/);
			// A paragraph the journal wrote is not called English
			assert.match(policies, /<p lang="" dir="auto" class="text">CC BY 4\.0\.<\/p>/);
			assert.match(files.get('about.html'), /<p class="text" lang="" dir="auto">Open review\.<\/p>/);
		});
	}

	test('the English site stays left to right, and marks only a French article’s mixed statements', () => {
		for (const [name, content] of built('en')) {
			if (!name.endsWith('.html')) continue;
			// Only words of a recorded language are set apart, none of the journal's
			assert.doesNotMatch(content, /<html[^>]*rtl|<bdi lang="">/, name);
			if (!name.includes(french.submission_id)) assert.doesNotMatch(content, /lang=""/, name);
		}
		assert.match(built(undefined).get('index.html'), /<html lang="en"><head>/);
	});
});

describe('OAI-PMH', () => {
	test('records say the language and give each further title and abstract', withSite(async (db) => {
		await db.db.query(`update public.journals set contact_email = 'desk@example.org' where id = $1`, [JOURNAL]);
		const paper = await draft(db);
		await speak(db, 'author', paper, 'fr', [ENGLISH, {...ARABIC, title: HOSTILE}]);
		await db.addFile('author', paper, 'manuscript');
		await db.addFile('author', paper, 'anonymised_manuscript');
		await db.send('author', paper);
		await decide(db, 'editor', paper, 'accept', 'Accepted.');
		await publishPaper(db, 'editor', paper);
		// Read as a visitor, as the server does
		const answer = oai({data: {asUser: (who, sql, params) => db.run(who, sql, params)}, base: () => base});
		const xml = await answer(new URLSearchParams('verb=ListRecords&metadataPrefix=oai_dc'));
		await save('oai-languages', xml);
		readXml(xml.replace(/^<\?xml[^>]*>\n/, ''));
		assert.match(xml, /<dc:title xml:lang="fr">A made-up trial<\/dc:title><dc:title xml:lang="en">Walking after lunch<\/dc:title><dc:title xml:lang="ar">&quot;/);
		assert.match(xml, /<dc:description xml:lang="ar">/);
		assert.match(xml, /<dc:subject xml:lang="en">walking<\/dc:subject>/);
		assert.match(xml, /<dc:language>fra<\/dc:language>/);
		assert.doesNotMatch(xml, /<script|<img/);
	}));
});

test('only usable further languages are read from a record', () => {
	assert.deepEqual(translationsOf({}), []);
	assert.deepEqual(translationsOf({translations: 'x'}), []);
	assert.deepEqual(translationsOf({language: 'en', translations: [null, {}, {language: 'fr'}, {language: 'en', title: 'T'},
		{language: 'zz', title: 'T'}, {language: 'fr', title: 5, keywords: 'x', abstract: ' A '}]})
		.map((t) => [t.language.code, t.title, t.abstract, t.keywords]), [['fr', '', 'A', []]]);
});
