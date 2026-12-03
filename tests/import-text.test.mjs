// What an imported article can be given afterwards (full text, pictures, keywords,
// statements, article number), print and linking ISSNs, and the other small
// fixes from loading 25 real articles.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, people, JOURNAL, denied} from './harness.mjs';
import {jatsArticle} from '../app/xml/jats.js';
import {abstractParts} from '../app/xml/common.js';
import {buildSite} from '../app/site.js';

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const details = () => ({title: 'An old article', abstract: 'Text', published: '2021-03-04', volume: '2', issue: '1',
	first_page: '', doi: '10.5555/old.1', licence: 'CC BY 4.0', old_addresses: [],
	authors: [{name: 'Old Author', email: 'old@example.org', affiliation: 'A University, United Kingdom'}]});
const text = (withFigure = false) => ({version: 1, references: [{id: 'r1', text: 'A reference.', doi: null, pmid: null}],
	acknowledgements: null, sections: [{id: 's1', title: 'Introduction', level: 1, blocks: [
		{type: 'paragraph', content: [{text: 'Words '}, {cite: ['r1']}]},
		...(withFigure ? [{type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'A picture'}],
			alt: 'A picture', file: 'g001.png', width: null, height: null}] : [])]}]});
const png = () => Uint8Array.from(Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

const bring = async (site, id = '12') => {
	await site.upload('manager', await site.call('manager', 'import_prepare', JOURNAL, id, 'pdf'), `file ${id}`);
	return site.call('manager', 'import_article', JOURNAL, id, JSON.stringify(details()));
};
const article = async (site, id) => (await site.db.query('select * from public.articles where submission_id = $1', [id])).rows[0];

describe('adding the missing parts to an imported article', () => {
	test('full text, keywords, section, statements and article number are added, and the text is public', withSite(async (site) => {
		const id = await bring(site);
		await site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text(), keywords: ['one', 'two'],
			section: 'Research', elocation_id: 'e0106', competing_interests: 'None.', funding: 'None.',
			data_availability: 'On request.'}));
		assert.equal((await article(site, id)).full_text, null, 'not public until finished');
		await site.call('manager', 'finish_imported_text', id);
		const a = await article(site, id);
		assert.equal(a.full_text.sections[0].title, 'Introduction');
		assert.deepEqual([a.keywords, a.section, a.elocation_id, a.competing_interests, a.data_availability],
			[['one', 'two'], 'Research', 'e0106', 'None.', 'On request.']);
		// A second try is refused
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text()})), /already has a full text/);
	}));

	test('a picture is filled, and the text is finished only once it has arrived', withSite(async (site) => {
		const id = await bring(site);
		const places = await site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text(true)}));
		assert.match(places['g001.png'], new RegExp(`^${id}/`));
		await assert.rejects(site.call('manager', 'finish_imported_text', id), /has not arrived/);
		await site.upload('manager', places['g001.png'], png());
		await site.call('manager', 'finish_imported_text', id);
		assert.deepEqual((await article(site, id)).figure_places, {'g001.png': places['g001.png']});
	}));

	test('only a manager, only an imported article, and only sound text', withSite(async (site) => {
		const id = await bring(site);
		for (const who of ['editor', 'author', 'reviewer1', 'stranger']) {
			await denied(site.call(who, 'add_imported_text', id, JSON.stringify({full_text: text()})));
		}
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({})), /give the full text/);
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: {version: 1}})));
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text(), nonsense: 1})), /not understood/);
		await assert.rejects(site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text(), elocation_id: 'bad id!'})));
		await denied(site.call('stranger', 'finish_imported_text', id));
	}));
});

describe('print and linking ISSN', () => {
	test('a manager records them; the check digit is checked', withSite(async (site) => {
		await site.call('manager', 'set_issns', JOURNAL, '2049-3630', '2049-3630');
		const [j] = (await site.db.query('select issn_print, issn_linking from public.journals where id = $1', [JOURNAL])).rows;
		assert.deepEqual([j.issn_print, j.issn_linking], ['2049-3630', '2049-3630']);
		await assert.rejects(site.call('manager', 'set_issns', JOURNAL, '2049-3631', null), /not valid/);
		await assert.rejects(site.call('manager', 'set_issns', JOURNAL, null, '1234-5678'), /not valid/);
		await denied(site.call('editor', 'set_issns', JOURNAL, '2049-3630', null));
		await site.call('manager', 'set_issns', JOURNAL, '', '');
		const [again] = (await site.db.query('select issn_print from public.journals where id = $1', [JOURNAL])).rows;
		assert.equal(again.issn_print, null);
	}));

	test('the XML carries them, in the order the DTD asks', () => {
		const journal = {slug: 'j', name: 'J', issn: '2049-3630', issn_print: '2049-3649', issn_linking: '2049-3630',
			about: {publisher: 'A Society, Town, Country'}};
		const {xml} = jatsArticle({journal, article: {submission_id: '00000000-0000-4000-8000-000000000001', title: 'T',
			abstract: 'x', authors: ['A B'], author_details: [{name: 'A B', given_names: 'A', family_name: 'B'}],
			published_at: new Date('2026-01-01'), volume: '1', issue: '1', first_page: '1', last_page: '2'}});
		assert.match(xml, /<issn publication-format="electronic">2049-3630<\/issn>\s*<issn publication-format="print">2049-3649<\/issn>\s*<issn-l>2049-3630<\/issn-l>/);
	});
});

describe('article numbers and abstracts', () => {
	test('the XML and the page use a recorded article number', () => {
		const journal = {slug: 'j', name: 'J', issn: '2049-3630', about: {publisher: 'A Society, Town, Country'}};
		const base = {submission_id: '00000000-0000-4000-8000-000000000001', title: 'T', abstract: 'x', authors: ['A B'],
			author_details: [{name: 'A B', given_names: 'A', family_name: 'B'}], published_at: new Date('2026-01-01'),
			volume: '1', issue: '1', first_page: '', last_page: ''};
		const {xml} = jatsArticle({journal, article: {...base, elocation_id: 'e0106'}});
		assert.match(xml, /<elocation-id>e0106<\/elocation-id>/);
		assert.doesNotMatch(xml, /<fpage>/);
		const site = buildSite({journal: {...journal, id: 'j'}, articles: [{...base, journal_id: 'j', elocation_id: 'e0106', licence: 'CC BY 4.0',
			file_extension: 'pdf', file_path: 'p', keywords: [], doi: null}], notices: [], files: new Map([[base.submission_id, new Uint8Array(1)]])}, 'https://example.org/');
		const page = [...site].find(([name]) => /^articles\/[^/]+\/index\.html$/.test(name));
		assert.ok(page, 'an article page');
		assert.match(String(page[1]), /article e0106/);
		assert.doesNotMatch(String(page[1]), /pages e0106/);
	});

	test('an abstract label written with no space after the colon is still a label', () => {
		const parts = abstractParts('BACKGROUND:Old risk.\nMETHODS:We looked.\nRESULTS:It fell.\nCONCLUSIONS:Good.');
		assert.deepEqual(parts.map((p) => p.label?.toLowerCase()), ['background', 'methods', 'results', 'conclusions']);
		assert.equal(parts[0].text, 'Old risk.');
	});
});

describe('dates, corresponding author and funders on an imported article', () => {
	test('they are recorded and appear in the XML', withSite(async (site) => {
		const id = await bring(site);
		await site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text(),
			received_on: '2020-10-01', accepted_on: '2021-01-15', corresponding: {name: 'Old Author', email: 'Old@Example.org'},
			funders: [{name: 'A Fund', id: 'https://ror.org/052gg0110', awards: ['G-1']}]}));
		await site.call('manager', 'finish_imported_text', id);
		const a = await article(site, id);
		assert.equal(a.received_on.toISOString().slice(0, 10), '2020-10-01');
		assert.equal(a.accepted_on.toISOString().slice(0, 10), '2021-01-15');
		assert.deepEqual(a.corresponding, {name: 'Old Author', email: 'old@example.org'});
		assert.equal(a.funders[0].name, 'A Fund');
		const journal = {slug: 'j', name: 'J', issn: '2049-3630', about: {publisher: 'A Society, Town, Country'}};
		const {xml} = jatsArticle({journal, article: a});
		assert.match(xml, /<date date-type="received"/);
		assert.match(xml, /<date date-type="accepted"/);
		assert.match(xml, /<email>old@example\.org<\/email>/);
		assert.match(xml, /<institution>A Fund<\/institution>/);
	}));

	test('dates out of order, a bad address or a bad funder are refused', withSite(async (site) => {
		const id = await bring(site);
		const add = (extra) => site.call('manager', 'add_imported_text', id, JSON.stringify({full_text: text(), ...extra}));
		await assert.rejects(add({received_on: '2021-02-01', accepted_on: '2021-01-01'}), /must not come after/);
		await assert.rejects(add({accepted_on: '2030-01-01'}), /must not come after/);
		await assert.rejects(add({corresponding: {name: 'X', email: 'not an address'}}), /corresponding author/);
		await assert.rejects(add({corresponding: {name: ''}}), /corresponding author/);
		await assert.rejects(add({funders: [{nothing: 1}]}), /funders are not understood/);
		await assert.rejects(add({corresponding: {name: 'Somebody Else'}}), /must be one of the authors/);
	}));
});
