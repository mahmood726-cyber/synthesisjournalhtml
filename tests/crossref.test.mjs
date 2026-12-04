// DOIs and Crossref: the deposit file, DOI assignment, notices with their own
// details, sending and asking, and reference DOIs. Every request to Crossref
// goes to a stand-in; nothing here reaches the internet. With XML_OUT set,
// sample files are written there for checking against the official formats.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {crossrefXml} from '../app/deposit.js';
import {jatsNotice} from '../app/xml/jats.js';
import {pmcCheck, packageName, readXml} from '../app/xml/check.js';
import {SAY} from '../app/xml/common.js';
import {crossrefSettings, hidden, outcomeOf, DEPOSIT_HOSTS, REST_WORKS} from '../server/crossref.mjs';
import {start, readSettings} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {readFunders} from '../app/views/crossref.js';
import {freshSite, submitted, decide, publishPaper, denied, people, JOURNAL, statementsVia} from './harness.mjs';

const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};
const base = 'https://j.example.org/';
const journal = {slug: 'jim', name: 'Journal of Imagined Medicine & Care', issn: '1234-5679',
	about: {publisher: 'An Invented Society'}};
const who = {depositor: 'Desk', email: 'desk@example.org', registrant: 'A Society', batch: 'batch-1',
	now: new Date('2026-05-01T12:00:00Z')};
const article = {
	submission_id: '00000000-0000-4000-8000-000000000777', title: 'Walking & glucose <120 workers>',
	abstract: 'Background: Little is known.\n\nResults: It fell.',
	authors: ['Ada Lovelace', 'Suharto'], author_details: [
		{name: 'Ada Lovelace', given_names: 'Ada', family_name: 'Lovelace', affiliation: 'Example University',
			orcid: '0000-0002-1825-0097'},
		{name: 'Suharto', family_name: 'Suharto', affiliation: null, orcid: null}],
	volume: '3', issue: '2', first_page: '15', last_page: '24', doi: '10.5555/jim.1', licence: 'CC BY 4.0',
	file_extension: 'pdf', accepted_on: '2026-02-20', published_at: new Date('2026-03-04T10:00:00Z'),
	funding: 'An invented grant, number 1.',
	full_text: {references: [
		{id: 'r1', text: 'Writer A. A first paper <draft> & more. 2020.', doi: '10.5555/ref.1', pmid: null},
		{id: 'r2', text: 'Writer B. A second paper. 2021.', doi: null, pmid: null},
		{id: 'r3', text: 'Writer C. A third paper. 2022.', doi: null, pmid: null}]},
};
const notice = (kind, n, extra = {}) => ({id: `00000000-0000-4000-8000-00000000c00${n}`,
	submission_id: article.submission_id, kind, body: 'Table 1 had a wrong count.',
	published_at: new Date(`2026-04-0${n}T00:00:00Z`), doi: `10.5555/jim.note.${n}`, volume: '3', issue: '3',
	first_page: null, last_page: null, elocation_id: `e000${n}`, licence: 'CC BY 4.0',
	author_details: [article.author_details[0]], ...extra});
const data = {journal, articles: [article], notices: [notice('correction', 1), notice('retraction', 2)],
	settings: {prefix: '10.5555', crossmark_policy: '10.5555/policy'},
	funders: [{submission_id: article.submission_id, funders: [
		{name: 'Invented Fund', id: 'https://doi.org/10.13039/100000001', awards: ['A-1', 'A <2>']},
		{name: 'Made-up Trust', id: 'https://ror.org/00fq5cm18'}, {name: 'Plain & Co'}]}],
	referenceDois: [{submission_id: article.submission_id, reference_id: 'r2', doi: '10.5555/ref.2'},
		{submission_id: 'another', reference_id: 'r3', doi: '10.5555/wrong'}]};
const messages = (made, title) => made.notes.find((n) => n.title === title)?.messages ?? [];

describe('the deposit file', () => {
	test('an article carries its references, funders, licence, abstract and full-text links', async () => {
		const made = crossrefXml({...data, notices: []}, base, who);
		await save('crossref-full', made.xml);
		const {xml} = made;
		readXml(xml);
		const page = `${base}articles/${article.submission_id}/`;
		for (const piece of ['version="5.5.0"', '<timestamp>20260501120000</timestamp>',
			'<title>Walking &amp; glucose &lt;120 workers&gt;</title>',
			'<given_name>Ada</given_name><surname>Lovelace</surname>', '<ORCID>https://orcid.org/0000-0002-1825-0097</ORCID>',
			'<jats:abstract><jats:sec><jats:title>Background</jats:title><jats:p>Little is known.</jats:p></jats:sec>',
			'<acceptance_date media_type="online"><month>02</month><day>20</day><year>2026</year></acceptance_date>',
			'<pages><first_page>15</first_page><last_page>24</last_page></pages>',
			'<crossmark><crossmark_policy>10.5555/policy</crossmark_policy><custom_metadata><fr:program name="fundref">',
			'<fr:assertion name="funder_name">Invented Fund<fr:assertion name="funder_identifier">https://doi.org/10.13039/100000001</fr:assertion></fr:assertion><fr:assertion name="award_number">A-1</fr:assertion><fr:assertion name="award_number">A &lt;2&gt;</fr:assertion>',
			'<fr:assertion name="fundgroup"><fr:assertion name="ror">https://ror.org/00fq5cm18</fr:assertion></fr:assertion>',
			'<fr:assertion name="funder_name">Plain &amp; Co</fr:assertion>',
			'<ai:license_ref applies_to="vor" start_date="2026-03-04">https://creativecommons.org/licenses/by/4.0/</ai:license_ref>',
			`<resource>${page}</resource><collection property="crawler-based"><item crawler="similarity-check"><resource>${page}article.pdf</resource></item></collection>`,
			`<collection property="text-mining"><item><resource mime_type="application/pdf">${page}article.pdf</resource>`,
			'<citation key="r1"><doi>10.5555/ref.1</doi><unstructured_citation>Writer A. A first paper &lt;draft&gt; &amp; more. 2020.</unstructured_citation></citation>',
			'<citation key="r2"><doi>10.5555/ref.2</doi>', '<citation key="r3"><unstructured_citation>']) {
			assert.ok(xml.includes(piece), piece);
		}
		assert.doesNotMatch(xml, /<updates>|10\.5555\/wrong|undefined|null/);
		assert.deepEqual(made.items, [{submission_id: article.submission_id, notice_id: null, doi: '10.5555/jim.1'}]);
		assert.deepEqual(messages(made, article.title), ['1 of 3 references have no DOI recorded.']);
		assert.match(messages(made, journal.name)[0], /Crossmark/);
	});

	test('a correction, a retraction and an expression of concern are records of their own that name what they change', async () => {
		for (const [kind, n] of [['correction', 1], ['retraction', 2], ['expression_of_concern', 3]]) {
			const made = crossrefXml({...data, notices: [notice(kind, n)]}, base, who);
			await save(`crossref-${kind}`, made.xml);
			assert.equal(made.count, 2);
			const record = made.xml.split('<journal>')[2];
			assert.ok(record.includes(`<updates><update type="${kind}" date="2026-04-0${n}">10.5555/jim.1</update></updates>`));
			assert.ok(record.includes(`<title>${{correction: 'Correction', retraction: 'Retraction',
				expression_of_concern: 'Expression of concern'}[kind]}: Walking`));
			assert.ok(record.includes(`<item_number item_number_type="article_number">e000${n}</item_number>`));
			assert.ok(record.includes(`<doi_data><doi>10.5555/jim.note.${n}</doi>`));
			assert.ok(record.includes('<surname>Lovelace</surname>'));
			assert.ok(record.includes('<ai:license_ref'));
			assert.doesNotMatch(record, /citation_list|fundref|jats:abstract|collection/);
			assert.deepEqual(made.items[1], {submission_id: article.submission_id,
				notice_id: notice(kind, n).id, doi: `10.5555/jim.note.${n}`});
		}
		// Retraction of an article: the article itself stays in, unchanged
		const both = crossrefXml(data, base, who);
		assert.equal(both.count, 3);
		assert.ok(messages(both, article.title).some((m) => /retracted/.test(m)));
	});

	test('without a Crossmark policy no update is claimed, and what is missing is reported', async () => {
		const bare = {submission_id: 'b', title: 'Bare', abstract: '', authors: ['Ada Lovelace'], author_details: [],
			volume: null, issue: null, first_page: 'e0042', last_page: null, doi: '10.9999/other', licence: 'CC BY',
			file_extension: null, published_at: new Date('2026-01-02T00:00:00Z'), funding: ''};
		const empty = {...notice('correction', 3), submission_id: 'b', doi: '10.5555/n3', volume: null, issue: null,
			elocation_id: null, licence: null, author_details: []};
		const made = crossrefXml({journal, articles: [bare, article], notices: [empty, notice('correction', 1)],
			settings: {prefix: '10.5555', crossmark_policy: null}}, base, who);
		await save('crossref-nocrossmark', made.xml);
		assert.doesNotMatch(made.xml, /crossmark|<updates>|<update /);
		assert.ok(made.xml.includes('<item_number item_number_type="article_number">e0042</item_number>'));
		// Without Crossmark the licence stands on its own
		assert.match(made.xml, /<\/pages>\n<ai:program name="AccessIndicators">/);
		const said = messages(made, 'Bare').join(' ');
		for (const what of [/not under the journal/, /whole name is sent as the surname/, /no abstract/, /No volume/,
			/No funding is recorded/, /no licence is sent/, /Similarity Check/, /No reference list/]) {
			assert.match(said, what);
		}
		const notes = messages(made, 'Correction: Bare').join(' ');
		for (const what of [/No authors are recorded/, /No licence/, /No page numbers/, /Crossmark, which needs/]) {
			assert.match(notes, what);
		}
		assert.match(messages(made, `Correction: ${article.title}`).join(' '), /Crossmark/);
		// No publisher fact is made up for the funding statement
		assert.match(messages(made, article.title).join(' '), /funding statement is not sent/);
		assert.doesNotMatch(made.xml, /invented grant/);
	});

	test('only what has a usable DOI is registered', () => {
		const made = crossrefXml({journal, articles: [article, {...article, submission_id: 'c', title: 'Long',
			doi: `10.5555/${'x'.repeat(201)}`}], notices: [{...notice('correction', 1), doi: null}]}, base, who);
		assert.equal(made.count, 1);
		assert.deepEqual(made.left, [{title: 'Long', reason: 'its DOI is not one Crossref can take'},
			{title: `Correction: ${article.title}`, reason: 'no DOI has been entered'}]);
		// A notice may be registered although its article cannot be
		const alone = crossrefXml({journal, articles: [{...article, doi: null}], notices: [notice('correction', 1)]},
			base, who);
		assert.equal(alone.count, 1);
		assert.match(alone.notes[0].messages.join(' '), /no DOI, so Crossref is not told/);
		assert.throws(() => crossrefXml(data, base, {...who, depositor: 'x'.repeat(131)}), /too long/);
	});

	test('the notice file for PubMed Central passes the checks once its details are recorded', async () => {
		const full = {...journal, copyright_holder: 'The Authors', language: 'en'};
		for (const [kind, n] of [['correction', 1], ['retraction', 2]]) {
			const own = notice(kind, n);
			const {xml, problems} = jatsNotice({journal: full, article, notice: own});
			await save(`jats-${kind}-complete`, xml);
			assert.deepEqual(problems, []);
			assert.deepEqual(pmcCheck(xml).filter((p) => p.level === 'must'), []);
			assert.ok(!pmcCheck(xml).some((p) => p.message === SAY.noNoticeAuthors));
			assert.match(xml, new RegExp(`<volume>3</volume>\\n<issue>3</issue>\\n<elocation-id>e000${n}</elocation-id>`));
			assert.match(xml, /<contrib-group>\n<contrib contrib-type="author"><contrib-id/);
			assert.ok(xml.includes(`<article-id pub-id-type="doi">10.5555/jim.note.${n}</article-id>`));
			assert.ok(xml.indexOf('<contrib-group>') < xml.indexOf('<pub-date'));
		}
		assert.equal(packageName(full, article, notice('correction', 1)), 'jim-3-3-0000000000004000800000000000c001');
		// A notice's own licence comes first; the journal's fills a gap only
		const given = jatsNotice({journal: full, article, notice: notice('correction', 1), licence: 'CC0'});
		assert.match(given.xml, /licenses\/by\/4\.0/);
		const filled = jatsNotice({journal: full, article, notice: notice('correction', 1, {licence: null}), licence: 'CC0'});
		assert.match(filled.xml, /publicdomain\/zero/);
	});
});

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const accepted = async (site) => {
	const paper = await submitted(site);
	await decide(site, 'editor', paper, 'accept', 'Yes');
	return paper;
};
const settings = (site, values, by = 'manager') =>
	site.call(by, 'save_doi_settings', JOURNAL, JSON.stringify(values));
const row = async (site, paper) => (await site.db.query(
	'select * from public.articles where submission_id = $1', [paper])).rows[0];
const noticesOf = async (site, paper) => (await site.db.query(
	'select * from public.article_notices where submission_id = $1 order by published_at', [paper])).rows;
const logged = async (site, paper) => (await site.db.query(
	'select action from public.audit_log where submission_id = $1', [paper])).rows.map((r) => r.action);
const short = (id) => id.replaceAll('-', '').slice(0, 8);

describe('DOIs', () => {
	test('only a manager sets them up, and only sound settings are taken', withSite(async (site) => {
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(settings(site, {prefix: '10.5555'}, who));
		}
		for (const [bad, said] of [[{prefix: '11.1'}, /prefix_check/], [{suffix_pattern: 'same'}, /pattern_check/],
			[{suffix_pattern: '{id}.'}, /pattern_check/], [{suffix_pattern: 'A {id}'}, /pattern_check/],
			[{suffix_pattern: '{secret}{id}'}, /pattern_check/], [{suffix_pattern: `${'x'.repeat(100)}{id}`}, /pattern_check/],
			[{on_publication: true}, /prefix_needed/], [{crossmark_policy: 'x'}, /crossmark_policy_check/],
			[{depositor_email: 'x'}, /email_check/], [{registrant: 'x'.repeat(256)}, /registrant_check/]]) {
			await assert.rejects(settings(site, bad), said, JSON.stringify(bad));
		}
		for (const bad of ['[]', '"x"', JSON.stringify({registrant: 'x'.repeat(6000)})]) {
			await assert.rejects(site.call('manager', 'save_doi_settings', JOURNAL, bad), /not understood/);
		}
		await settings(site, {prefix: '10.5555', depositor_name: ' Desk ', lookup_references: false});
		const [seen] = await site.run('editor', 'select * from public.doi_settings');
		assert.deepEqual([seen.prefix, seen.suffix_pattern, seen.depositor_name, seen.on_publication],
			['10.5555', '{journal}.{id}', 'Desk', false]);
		for (const who of ['author', 'stranger', 'otherEditor']) assert.equal(await site.count(who, 'doi_settings'), 0, who);
		await denied(site.count(null, 'doi_settings'));
		await denied(site.run('manager', `update public.doi_settings set prefix = '10.6666'`));
		await denied(site.run('manager', `select app.new_doi('${JOURNAL}', '{}')`));
		await denied(site.run('manager', 'select * from app.dois'));
	}));

	test('are given at publication where the journal asks, from the pattern, once', withSite(async (site) => {
		await settings(site, {prefix: '10.5555', suffix_pattern: '{journal}.{year}.v{volume}.{page}-{id}',
			on_publication: true});
		const paper = await accepted(site);
		await publishPaper(site, 'editor', paper, {volume: 'Vol 2', first_page: 'e0007'});
		const doi = `10.5555/pilot.${new Date().getUTCFullYear()}.vvol2.e0007-${short(paper)}`;
		assert.equal((await row(site, paper)).doi, doi);
		// Never changed, by anyone, even with the server's own rights
		for (const sql of [`update public.articles set doi = '10.5555/other' where submission_id = '${paper}'`,
			`update public.articles set doi = null where submission_id = '${paper}'`]) {
			await assert.rejects(site.db.query(sql), /never changed/);
		}
		await assert.rejects(site.call('manager', 'assign_doi', paper), /already has a DOI/);
		await settings(site, {prefix: '10.6666', on_publication: true});
		assert.equal((await row(site, paper)).doi, doi);
		await site.call('editor', 'post_notice', paper, 'correction', 'A number.');
		const [made] = await noticesOf(site, paper);
		assert.equal(made.doi, `10.6666/pilot.${short(made.id)}`);
		await assert.rejects(site.db.query(
			`update public.article_notices set doi = '10.6666/x' where id = '${made.id}'`), /never changed/);
	}));

	test('publication goes ahead without one when the pattern needs a missing fact', withSite(async (site) => {
		await settings(site, {prefix: '10.5555', suffix_pattern: '{volume}.{id}', on_publication: true});
		const paper = await accepted(site);
		await publishPaper(site, 'editor', paper);
		assert.equal((await row(site, paper)).doi, null);
		assert.ok((await logged(site, paper)).some((a) => /no DOI assigned: the DOI pattern needs the volume/.test(a)));
		await assert.rejects(site.call('manager', 'assign_doi', paper), /needs the volume/);
		await settings(site, {prefix: '10.5555', suffix_pattern: '{page}'});
		await assert.rejects(site.call('manager', 'assign_doi', paper), /first page or article number/);
	}));

	test('a typed DOI is kept, and no DOI belongs to two things', withSite(async (site) => {
		await settings(site, {prefix: '10.5555', on_publication: true});
		const first = await accepted(site);
		await publishPaper(site, 'editor', first, {doi: '10.1234/Typed.1'});
		assert.equal((await row(site, first)).doi, '10.1234/Typed.1');
		const second = await accepted(site);
		await assert.rejects(publishPaper(site, 'editor', second, {doi: '10.1234/typed.1'}), /already belongs/);
		assert.equal(await row(site, second), undefined);
		await assert.rejects(site.call('editor', 'post_notice', first, 'correction', 'x',
			JSON.stringify({doi: '10.1234/TYPED.1'})), /already belongs/);
		assert.deepEqual(await noticesOf(site, first), []);
	}));

	test('on request, only by a manager who may edit the paper', withSite(async (site) => {
		const paper = await accepted(site);
		await denied(site.call('manager', 'assign_doi', paper));
		await publishPaper(site, 'editor', paper);
		await site.call('editor', 'post_notice', paper, 'correction', 'x');
		const [made] = await noticesOf(site, paper);
		await assert.rejects(site.call('manager', 'assign_doi', paper), /no DOI prefix/);
		await settings(site, {prefix: '10.5555'});
		for (const who of ['editor', 'author', 'editorAuthor', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'assign_doi', paper));
			await denied(site.call(who, 'assign_doi', paper, made.id));
		}
		// An author who is also made a manager is still shut out of their own paper
		await site.call('manager', 'grant_role', JOURNAL, people.editorAuthor, 'manager');
		await denied(site.call('editorAuthor', 'assign_doi', paper));
		await denied(site.call('manager', 'assign_doi', paper, '00000000-0000-4000-8000-000000000000'));
		assert.equal(await site.call('manager', 'assign_doi', paper), `10.5555/pilot.${short(paper)}`);
		assert.equal(await site.call('manager', 'assign_doi', paper, made.id), `10.5555/pilot.${short(made.id)}`);
		await assert.rejects(site.call('manager', 'assign_doi', paper, made.id), /already has a DOI/);
		assert.ok((await logged(site, paper)).includes(`DOI assigned: 10.5555/pilot.${short(paper)}`));
	}));

	test('an import is never given one by itself', withSite(async (site) => {
		await settings(site, {prefix: '10.5555', on_publication: true});
		await site.call('manager', 'import_prepare', JOURNAL, '5', null);
		const id = await site.call('manager', 'import_article', JOURNAL, '5', JSON.stringify({title: 'Old',
			published: '2020-01-01', authors: [{name: 'A'}]}));
		assert.equal((await row(site, id)).doi, null);
		assert.equal(await site.call('manager', 'assign_doi', id), `10.5555/pilot.${short(id)}`);
	}));
});

describe('notices, funders and reference DOIs in the database', () => {
	const fullText = {version: 1, acknowledgements: null,
		sections: [{id: 's1', title: 'Text', level: 1, blocks: []}],
		references: [{id: 'r1', text: 'A reference.', doi: null, pmid: null},
			{id: 'r2', text: 'Another.', doi: '10.5555/ref', pmid: null}]};
	const published = async (site, details = {}) => {
		const paper = await accepted(site);
		const version = async () => (await site.db.query('select version from public.submissions where id = $1', [paper]))
			.rows[0].version;
		await site.call('editor', 'save_full_text', paper, await version(), JSON.stringify(fullText));
		await publishPaper(site, 'editor', paper, details);
		return paper;
	};
	const post = (site, paper, details, by = 'editor', kind = 'correction') =>
		site.call(by, 'post_notice', paper, kind, 'Words.', JSON.stringify(details));

	test('a notice records its own place, licence and authors', withSite(async (site) => {
		const paper = await accepted(site);
		await site.db.query(`update public.submission_authors set affiliation = 'Uni', family_name = 'Author',
			given_names = 'Ada' where submission_id = $1 and position = 1`, [paper]);
		await publishPaper(site, 'editor', paper);
		await post(site, paper, {volume: ' 3 ', issue: '2', elocation_id: 'e0001', licence: 'CC BY 4.0', authors: 'article'});
		await post(site, paper, {first_page: '9', last_page: '10', authors: [
			{name: 'Ed Itor', family_name: 'Itor', given_names: 'Ed', orcid: 'https://orcid.org/0000-0002-1825-0097'}]});
		await site.call('editor', 'post_notice', paper, 'correction', 'Nothing more.');
		const [one, two, three] = await noticesOf(site, paper);
		assert.deepEqual([one.volume, one.issue, one.elocation_id, one.licence], ['3', '2', 'e0001', 'CC BY 4.0']);
		assert.deepEqual([one.author_details.length, one.author_details[0].family_name], [3, 'Author']);
		assert.deepEqual(two.author_details, [{name: 'Ed Itor', given_names: 'Ed', family_name: 'Itor',
			affiliation: null, orcid: '0000-0002-1825-0097'}]);
		assert.deepEqual([three.volume, three.licence, three.author_details, three.doi], [null, null, [], null]);
		// The public sees it, as it sees the notice
		assert.equal((await site.run(null, 'select author_details from public.article_notices')).length, 3);
	}));

	test('bad or oversized notice details are refused whole', withSite(async (site) => {
		const paper = await published(site);
		for (const [bad, said] of [[{colour: 'red'}, /not understood/], [{volume: 'x'.repeat(21)}, /volume_check/],
			[{licence: 'x'.repeat(201)}, /licence_check/], [{doi: 'not a doi'}, /doi_check/],
			[{doi: `10.5555/${'x'.repeat(300)}`}, /doi_check/], [{last_page: '3'}, /notice_place_check/],
			[{elocation_id: 'e1', first_page: '3'}, /notice_place_check/], [{authors: 'everyone'}, /name/],
			[{authors: [{}]}, /name/], [{authors: ['Ada']}, /name/], [{authors: Array(101).fill({name: 'A'})}, /100/],
			[{authors: [{name: 'x'.repeat(201)}]}, /authors_check/], [{authors: [{name: 'A', orcid: '1'}]}, /authors_check/],
			[{authors: [{name: 'A', affiliation: 'x'.repeat(301)}]}, /authors_check/],
			[{volume: 'x'.repeat(100001)}, /not understood/]]) {
			await assert.rejects(post(site, paper, bad), said, JSON.stringify(bad).slice(0, 60));
		}
		assert.deepEqual(await noticesOf(site, paper), []);
		for (const who of ['author', 'stranger', 'otherEditor', 'editorAuthor', null]) {
			await denied(post(site, paper, {volume: '1'}, who));
		}
		await denied(site.run('editor', `select app.notice_details('${paper}', '{}')`));
	}));

	test('missing details can be added once, and stated ones never changed', withSite(async (site) => {
		const paper = await published(site);
		await post(site, paper, {volume: '3'});
		const [made] = await noticesOf(site, paper);
		const complete = (details, by = 'editor', of = paper) =>
			site.call(by, 'complete_notice', of, made.id, JSON.stringify(details));
		for (const who of ['author', 'stranger', 'otherEditor', 'editorAuthor', null]) await denied(complete({}, who));
		const other = await published(site);
		await denied(complete({issue: '1'}, 'editor', other));
		await assert.rejects(complete({volume: '4'}), /not changed/);
		await complete({volume: '3', issue: '1', doi: '10.5555/n.1', authors: [{name: 'Ed Itor'}]});
		await assert.rejects(complete({doi: '10.5555/n.2'}), /not changed/);
		await assert.rejects(complete({authors: [{name: 'Someone Else'}]}), /not changed/);
		await complete({first_page: '4'});
		const [after] = await noticesOf(site, paper);
		assert.deepEqual([after.volume, after.issue, after.doi, after.first_page, after.author_details[0].name,
			after.body], ['3', '1', '10.5555/n.1', '4', 'Ed Itor', 'Words.']);
		await denied(site.run('editor', `update public.article_notices set volume = '9'`));
	}));

	test('funders are recorded by editors of the paper, in the shape Crossref takes', withSite(async (site) => {
		const paper = await accepted(site);
		const keep = (list, by = 'editor') => site.call(by, 'save_funders', paper, JSON.stringify(list));
		await denied(keep([{name: 'Fund'}]));
		await publishPaper(site, 'editor', paper);
		for (const who of ['author', 'stranger', 'otherEditor', 'editorAuthor', null]) {
			await denied(keep([{name: 'Fund'}], who));
		}
		for (const bad of [{}, [{}], [{name: ' '}], [{name: 'x'.repeat(301)}], [{name: 'A\u202Eb'}],
			[{name: 'A', id: 'https://example.org/'}], [{name: 'A', id: null}], [{name: 'A', other: 1}],
			[{name: 'A', awards: 'x'}], [{name: 'A', awards: [1]}], [{name: 'A', awards: ['x'.repeat(101)]}],
			[{name: 'A', awards: Array(21).fill('a')}], Array(21).fill({name: 'A'}), ['A']]) {
			await assert.rejects(keep(bad), /check the funders/, JSON.stringify(bad).slice(0, 60));
		}
		await keep([{name: 'Fund', id: 'https://ror.org/00fq5cm18', awards: ['1']}]);
		assert.equal(await site.count('editor', 'deposit_funders'), 1);
		for (const who of ['author', 'stranger', 'otherEditor']) assert.equal(await site.count(who, 'deposit_funders'), 0);
		await denied(site.count(null, 'deposit_funders'));
		await keep([]);
		assert.equal(await site.count('editor', 'deposit_funders'), 0);
	}));

	test('a reference DOI is saved only when switched on, for a reference that lacks one', withSite(async (site) => {
		const paper = await published(site);
		const confirm = (reference, doi, by = 'editor') =>
			site.call(by, 'confirm_reference_doi', paper, reference, doi);
		await assert.rejects(confirm('r1', '10.5555/found'), /switched off/);
		await settings(site, {lookup_references: true});
		for (const who of ['author', 'stranger', 'otherEditor', 'editorAuthor', null]) {
			await denied(confirm('r1', '10.5555/found', who));
		}
		await assert.rejects(confirm('r2', '10.5555/found'), /no reference without a DOI/);
		await assert.rejects(confirm('r9', '10.5555/found'), /no reference/);
		await assert.rejects(confirm('r1', 'found'), /doi_check/);
		await confirm('r1', '10.5555/found');
		await assert.rejects(confirm('r1', '10.5555/else'), /already saved/);
		// The published reference list is not edited
		assert.equal((await row(site, paper)).full_text.references[0].doi, null);
		for (const who of ['author', 'stranger']) assert.equal(await site.count(who, 'reference_dois'), 0);
		await confirm('r1', null);
		assert.equal(await site.count('editor', 'reference_dois'), 0);
		await assert.rejects(confirm('r1', null), /no DOI is saved/);
	}));

	test('only the server writes the record of deposits', withSite(async (site) => {
		const start = (who, batch = 'batch-1') => site.db.query(
			`select app.deposit_started($1, $2, 'test', $3, '[]', $4) as id`,
			[people[who], JOURNAL, batch, 'a'.repeat(64)]);
		for (const who of ['editor', 'author', 'stranger', 'otherEditor']) await denied(start(who));
		const [{id}] = (await start('manager')).rows;
		await assert.rejects(start('manager', 'batch-2'), /being sent/);
		await site.db.query(`select app.deposit_answered($1, 'received', 200, 'ok')`, [id]);
		// An answer is recorded once
		await site.db.query(`select app.deposit_answered($1, 'refused', 401, 'no')`, [id]);
		await denied(site.db.query('select app.deposit_checked($1, $2, $3)', [people.editor, id, 'x']));
		const [seen] = await site.run('manager', 'select * from public.crossref_deposits');
		assert.deepEqual([seen.outcome, seen.http_status, seen.answer], ['received', 200, 'ok']);
		assert.equal(await site.count('editor', 'crossref_deposits'), 0);
		await denied(site.count(null, 'crossref_deposits'));
		for (const sql of [`insert into public.crossref_deposits (journal_id, system, batch_id, items, xml_sha256, sent_by)
				values ('${JOURNAL}', 'live', 'forged', '[]', '${'a'.repeat(64)}', '${people.manager}')`,
		`update public.crossref_deposits set outcome = 'received'`,
		`select app.deposit_started('${people.manager}', '${JOURNAL}', 'live', 'forged', '[]', '${'a'.repeat(64)}')`,
		`select app.deposit_answered('${id}', 'received', 200, 'x')`]) {
			await denied(site.run('manager', sql));
		}
	}));
});

describe('the Crossref part of settings.json', () => {
	const account = {user: 'role', password: 'p&ss word/+"<'};

	test('is checked, and no message repeats a value', () => {
		assert.equal(crossrefSettings(null), null);
		assert.deepEqual(crossrefSettings({test: account}), {test: account});
		assert.deepEqual(crossrefSettings({live: account, site: base}), {live: account, site: base});
		for (const bad of ['x', [], {host: 'https://evil.example/'}, {test: {user: 'secret-user'}},
			{live: {user: 'u', password: 'secret\n'}}, {test: {user: 'u', password: 'x'.repeat(201)}},
			{site: 'http://secret.example/'}, {site: 'https://secret.example'}, {site: 'https://u@secret.example/'}]) {
			assert.throws(() => crossrefSettings(bad), (error) => {
				assert.doesNotMatch(error.message, /secret|evil|xxxx/);
				return /settings\.json/.test(error.message);
			}, JSON.stringify(bad));
		}
	});

	test('a broken settings file is reported without its contents', async () => {
		const dir = await mkdtemp(path.join(tmpdir(), 'pj-crossref-set-'));
		try {
			for (const text of ['{"crossref": {"test": {"password": hunter2secret}}}',
				'{"crossref": {"test": {"password": "hunter2secret" "user": 1}}}']) {
				await writeFile(path.join(dir, 'settings.json'), text);
				await assert.rejects(readSettings(dir), (error) => {
					assert.doesNotMatch(error.message, /hunter|secret/);
					return /is not valid/.test(error.message);
				});
			}
			await writeFile(path.join(dir, 'settings.json'), JSON.stringify({crossref: {test: account}}));
			assert.deepEqual((await readSettings(dir)).crossref, {test: account});
		} finally {
			await rm(dir, {recursive: true, force: true});
		}
	});

	test('passwords are taken out of whatever comes back', () => {
		const escaped = 'p&amp;ss word/+&quot;&lt;';
		const words = `a ${account.password} b ${encodeURIComponent(account.password)} c ${escaped} d`;
		assert.equal(hidden(words, account), 'a [hidden] b [hidden] c [hidden] d');
		assert.equal(hidden('<role>role/x role.</role> roles', account), '<role>[hidden]/x [hidden].</role> roles');
		assert.deepEqual([outcomeOf(200, 'Your batch submission was successfully received.'), outcomeOf(200, 'Hello'),
			outcomeOf(401, ''), outcomeOf(429, ''), outcomeOf(503, 'successfully received'), outcomeOf(302, '')],
		['received', 'unclear', 'refused', 'refused', 'unclear', 'unclear']);
		assert.deepEqual(readFunders('Fund A | https://ror.org/00fq5cm18 | 1; 2\n\nFund B\n'),
			[{name: 'Fund A', id: 'https://ror.org/00fq5cm18', awards: ['1', '2']}, {name: 'Fund B'}]);
	});
});

describe('sending from a running journal, to stand-ins only', () => {
	const PASSWORD = 'a long made-up password';
	const SECRET = 'cr0ss&secret pass';
	const calls = [];
	const waits = [];
	const lines = [];
	let answers = [];
	let folder;
	let running;
	let manager;
	let author;
	let paper;

	/** Stands for the whole of the outside world */
	const standIn = async (url, options = {}) => {
		calls.push({url: new URL(url), ...options});
		const next = answers.shift();
		assert.ok(next, `unexpected request: ${new URL(url).host}`);
		return typeof next === 'function' ? next() : next;
	};
	const visitor = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};
	const everything = async () => JSON.stringify(await Promise.all(
		['crossref_deposits', 'audit_log', 'doi_settings'].map((t) => running.data.own(`select * from public.${t}`))));

	const consoleError = console.error;
	before(async () => {
		// Whatever the server reports by any route is watched for the password
		console.error = (...parts) => lines.push(parts.join(' '));
		folder = await mkdtemp(path.join(tmpdir(), 'pj-crossref-'));
		await writeFile(path.join(folder, 'settings.json'), JSON.stringify({port: 0, crossref: {
			test: {user: 'tester', password: SECRET}, site: base}}));
		running = await start({dataDir: folder, log: (line) => lines.push(String(line)), fetch: standIn,
			wait: async (ms) => waits.push(ms)});
		manager = visitor();
		await manager.auth.setup({journal: 'Test Journal', slug: 'test', review_model: 'double_anonymous',
			email: 'manager@example.org', password: PASSWORD});
		const {link} = await manager.auth.invite('author@example.org');
		author = visitor();
		await author.auth.accept(link.split('#/link/')[1], PASSWORD);
		const [found] = await manager.store.select('journals', {slug: 'test'});
		await manager.store.rpc('update_journal', {p_journal: found.id, p_name: found.name, p_issn: '1234-5679',
			p_contact: 'desk@example.org', p_about: '{}'});
		paper = await author.store.rpc('create_submission', {p_journal: found.id, p_title: 'A sent article',
			p_abstract: 'Short.', p_author_name: 'Ada Author', p_coauthors: '[]'});
		for (const kind of ['manuscript', 'anonymised_manuscript']) {
			const place = await author.store.rpc('add_file', {p_submission: paper, p_kind: kind, p_extension: 'pdf'});
			await author.store.upload(place, new TextEncoder().encode(`%PDF-1.7 ${kind}`));
		}
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Yes', p_reviews_seen: [], p_requests_seen: []});
		await manager.store.rpc('save_full_text', {p_submission: paper, p_expected_version: await version(),
			p_full_text: JSON.stringify({version: 1, acknowledgements: null,
				sections: [{id: 's1', title: 'Text', level: 1, blocks: []}],
				references: Array.from({length: 13}, (_, i) => ({id: `r${i + 1}`, text: `Reference number ${i + 1} & more.`,
					doi: i === 1 ? '10.5555/known' : null, pmid: null}))})});
		const file = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(file, new TextEncoder().encode('%PDF-1.7 final'));
		await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(),
			p_details: JSON.stringify({volume: '1', doi: '10.5555/sent.1',
			proof_reason: 'Made-up test paper; no proof was sent.'})});
		await manager.store.rpc('save_doi_settings', {p_journal: found.id, p_settings: JSON.stringify({prefix: '10.5555'})});
	});
	after(async () => {
		console.error = consoleError;
		await running?.close();
		if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});

	test('says what it can do, and nothing secret', async () => {
		assert.deepEqual(await manager.auth.crossref.status(), {test: true, live: false, site: base});
		await assert.rejects(author.auth.crossref.status(), /not allowed/);
		await assert.rejects(visitor().auth.crossref.status(), /sign in/);
		const about = await (await globalThis.fetch(`${running.address}api/site`)).text();
		assert.doesNotMatch(about, /cr0ss|tester/);
		assert.equal(calls.length, 0);
	});

	test('refuses before anything leaves: wrong person, system or missing facts', async () => {
		await assert.rejects(author.auth.crossref.send('test'), /not allowed/);
		await assert.rejects(visitor().auth.crossref.send('test'), /sign in/);
		await assert.rejects(manager.auth.crossref.send('live'), /no account for Crossref/);
		for (const bad of ['evil', '__proto__', 'toString']) {
			await assert.rejects(manager.auth.crossref.send(bad), /choose the test system/);
		}
		await assert.rejects(manager.auth.crossref.send('test', 'x'), /not known/);
		await assert.rejects(manager.auth.crossref.send('test', '00000000-0000-4000-8000-000000000000'), /no published/);
		await assert.rejects(manager.auth.crossref.send('test'), /depositor name/);
		assert.equal(calls.length, 0);
		assert.deepEqual(await manager.store.select('crossref_deposits'), []);
		const [found] = await manager.store.select('journals', {slug: 'test'});
		await manager.store.rpc('save_doi_settings', {p_journal: found.id, p_settings: JSON.stringify({prefix: '10.5555',
			depositor_name: 'Desk', depositor_email: 'doi@example.org', registrant: 'A Society'})});
	});

	test('sends over HTTPS to the documented address, follows no redirect and records the answer', async () => {
		answers = [new Response(`<html><body><h2>SUCCESS</h2><p>Your batch submission was successfully received.</p>
			<p>${SECRET}</p><p>for tester</p></body></html>`, {status: 200})];
		const result = await manager.auth.crossref.send('test', paper);
		assert.equal(result.outcome, 'received');
		assert.match(result.answer, /successfully received\. \[hidden\] for \[hidden\]$/);
		const [call] = calls.splice(0);
		assert.equal(call.url.href, 'https://test.crossref.org/servlet/deposit');
		assert.deepEqual([call.method, call.redirect, call.url.search], ['POST', 'error', '']);
		assert.ok(call.signal instanceof AbortSignal);
		assert.deepEqual([...call.body.keys()].sort(), ['fname', 'login_id', 'login_passwd', 'operation']);
		assert.deepEqual([call.body.get('operation'), call.body.get('login_id'), call.body.get('login_passwd')],
			['doMDUpload', 'tester', SECRET]);
		const sent = await call.body.get('fname').text();
		const [kept] = await manager.store.select('crossref_deposits');
		assert.equal(call.body.get('fname').name, `${kept.batch_id}.xml`);
		assert.ok(sent.includes(`<doi_batch_id>${kept.batch_id}</doi_batch_id>`));
		assert.ok(sent.includes(`<resource>${base}articles/${paper}/</resource>`));
		assert.ok(sent.includes('<doi>10.5555/sent.1</doi>'));
		assert.doesNotMatch(sent, /secret|manager@example|author@example/);
		assert.deepEqual([kept.outcome, kept.http_status, kept.system, kept.items.length], ['received', 200, 'test', 1]);
		assert.ok(kept.sent_at instanceof Date);
		assert.doesNotMatch(await everything(), /cr0ss/);
		assert.doesNotMatch(lines.join('\n'), /cr0ss|login_passwd/);
		assert.match(lines.join('\n'), /Crossref deposit pj-.*received \(HTTP 200\)/);
		await assert.rejects(author.store.rpc('assign_doi', {p_submission: paper}), /not allowed/);
		assert.deepEqual(await author.store.select('crossref_deposits'), []);
	});

	test('records refusals and failures without passing on what could hold the account', async () => {
		for (const [answer, outcome, status] of [
			[new Response(`Unauthorized: ${encodeURIComponent(SECRET)}`, {status: 401}), 'refused', 401],
			[new Response('x'.repeat(200000), {status: 500}), 'unclear', 500],
			[() => {
				throw Object.assign(new TypeError(`fetch failed ${SECRET}`), {cause: new Error('unexpected redirect')});
			}, 'unclear', null],
			[() => {
				throw Object.assign(new Error(`https://test.crossref.org/?pwd=${SECRET}`), {name: 'TimeoutError'});
			}, 'unclear', null]]) {
			answers = [answer];
			const result = await manager.auth.crossref.send('test');
			assert.deepEqual([result.outcome, result.status], [outcome, status]);
			assert.ok(result.answer.length <= 4000);
			assert.doesNotMatch(result.answer, /secret/);
		}
		calls.length = 0;
		assert.equal((await manager.store.select('crossref_deposits')).length, 5);
		assert.doesNotMatch(await everything() + lines.join('\n'), /cr0ss/);
	});

	test('asks what became of a deposit and keeps the report', async () => {
		const [first] = (await manager.store.select('crossref_deposits')).sort((a, b) => a.sent_at - b.sent_at);
		await assert.rejects(author.auth.crossref.check(first.id), /not allowed/);
		await assert.rejects(manager.auth.crossref.check('x'), /not known/);
		await assert.rejects(manager.auth.crossref.check('00000000-0000-4000-8000-000000000000'), /not known/);
		assert.equal(calls.length, 0);
		answers = [new Response(`<doi_batch_diagnostic status="completed"><batch_data><record_count>1</record_count>
			<success_count>1</success_count><warning_count>0</warning_count><failure_count>0</failure_count></batch_data>
			<echo>${SECRET.replace('&', '&amp;')}</echo></doi_batch_diagnostic>`)];
		const result = await manager.auth.crossref.check(first.id);
		assert.deepEqual([result.records, result.succeeded, result.failed], [1, 1, 0]);
		const [call] = calls.splice(0);
		assert.equal(call.url.origin + call.url.pathname, `${DEPOSIT_HOSTS.test}/servlet/submissionDownload`);
		assert.equal(call.redirect, 'error');
		assert.deepEqual(Object.fromEntries(call.url.searchParams),
			{usr: 'tester', pwd: SECRET, file_name: `${first.batch_id}.xml`, type: 'result'});
		const kept = (await manager.store.select('crossref_deposits', {id: first.id}))[0];
		assert.ok(kept.checked_at instanceof Date);
		assert.match(kept.report, /\[hidden\]/);
		answers = [new Response(SECRET, {status: 403})];
		await assert.rejects(manager.auth.crossref.check(first.id), /HTTP 403/);
		answers = [() => {
			throw new Error(`bad ${SECRET}`);
		}];
		await assert.rejects(manager.auth.crossref.check(first.id), (error) => !/secret/.test(error.message));
		calls.length = 0;
		assert.doesNotMatch(await everything() + lines.join('\n'), /cr0ss/);
	});

	test('searches for reference DOIs only when switched on, sending only reference words', async () => {
		await assert.rejects(manager.auth.crossref.lookup(paper), /switched off/);
		const [found] = await manager.store.select('journals', {slug: 'test'});
		await manager.store.rpc('save_doi_settings', {p_journal: found.id, p_settings: JSON.stringify({prefix: '10.5555',
			lookup_references: true})});
		await assert.rejects(author.auth.crossref.lookup(paper), /not allowed/);
		await assert.rejects(manager.auth.crossref.lookup('x'), /not known/);
		assert.equal(calls.length, 0);
		const item = {DOI: '10.5555/found', title: ['A <b>title</b>'], 'container-title': ['J'],
			author: [{family: 'Writer', ORCID: 'x'}], issued: {'date-parts': [[2020]]}, extra: 'dropped'};
		answers = Array.from({length: 10}, () => () => Response.json({message: {items: [item, {DOI: 'nonsense'}]}}));
		const first = await manager.auth.crossref.lookup(paper);
		assert.deepEqual([first.total, first.next, first.found.length, first.problem], [12, 10, 10, null]);
		assert.deepEqual(first.found[0].candidates, [{doi: '10.5555/found', title: 'A <b>title</b>', journal: 'J',
			authors: 'Writer', year: 2020}]);
		const asked = calls.splice(0);
		for (const [i, call] of asked.entries()) {
			assert.equal(call.url.origin + call.url.pathname, REST_WORKS);
			assert.deepEqual([call.method, call.redirect, call.body], ['GET', 'error', undefined]);
			assert.deepEqual([...call.url.searchParams.keys()], ['rows', 'select', 'query.bibliographic']);
			// Only the words of the reference: the one with a DOI is not asked about
			assert.equal(call.url.searchParams.get('query.bibliographic'),
				`Reference number ${[1, 3, 4, 5, 6, 7, 8, 9, 10, 11][i]} & more.`);
			assert.deepEqual(call.headers, {'User-Agent': 'plainjournal', Accept: 'application/json'});
		}
		assert.equal(waits.length, 9);
		assert.ok(waits.every((ms) => ms >= 1000));
		// Nothing is saved until a person confirms it
		assert.deepEqual(await manager.store.select('reference_dois'), []);
		await manager.store.rpc('confirm_reference_doi',
			{p_submission: paper, p_reference: 'r1', p_doi: '10.5555/found'});
		answers = [new Response('', {status: 429})];
		const busy = await manager.auth.crossref.lookup(paper, 9);
		assert.deepEqual([busy.total, busy.found, busy.next], [11, [], 9]);
		assert.match(busy.problem, /fewer searches/);
		answers = [new Response('<html>')];
		assert.match((await manager.auth.crossref.lookup(paper)).problem, /could not be read/);
		answers = [() => {
			throw new TypeError('fetch failed');
		}];
		assert.match((await manager.auth.crossref.lookup(paper)).problem, /could not be reached/);
		calls.length = 0;
	});

	test('keeps the password out of every file but settings.json', async () => {
		const {readdir} = await import('node:fs/promises');
		const backup = await running.data.backup('by-hand');
		for (const name of await readdir(backup, {recursive: true})) {
			assert.doesNotMatch(name, /settings/);
		}
		assert.match(await readFile(path.join(folder, 'settings.json'), 'utf8'), /cr0ss/);
	});
});
