// Files attached beside a manuscript: who may add, remove and open them, what a
// reviewer sees under anonymous review, the checklist a section requires, and how
// they are published on the website, in the XML and in the package. Everyone and
// every file is invented.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {freshSite, submitted, decide, publishPaper, versionOf, tomorrow, denied, people, JOURNAL}
	from './harness.mjs';
import {CHECKLISTS, numbered, appendixName, sizeOf} from '../app/appendices.js';
import {APPENDIX_TYPES, looksLike} from '../app/filetype.js';
import {jatsArticle, supplementsOf} from '../app/xml/jats.js';
import {pmcCheck, pmcPackage} from '../app/xml/check.js';
import {buildSite, articlePath} from '../app/site.js';

/** On GitHub, kept for NLM's own checks */
const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};

/** An article with an appendix of every kind and all that PubMed Central asks for */
const complete = {submission_id: '00000000-0000-4000-8000-000000000555', title: 'An invented study with appendices',
	abstract: ['Background', 'Methods', 'Results', 'Conclusions'].map((h) => `${h}: Invented.`).join('\n'),
	authors: ['Ada Author'], author_details: [{name: 'Ada Author', given_names: 'Ada', family_name: 'Author'}],
	section: 'Original research', keywords: ['invented'], volume: '1', issue: '1', first_page: '1', last_page: '4',
	licence: 'CC BY 4.0', published_at: new Date('2026-01-02'), received_on: new Date('2025-10-01'),
	accepted_on: new Date('2025-12-01'), competing_interests: 'None.', funding: 'None.',
	appendices: Object.keys(APPENDIX_TYPES).map((extension, i) => ({extension, title: `Invented <file> & ${i + 1}`,
		checklist: i ? null : 'consort', bytes: 10, place: 'x'})),
	full_text: {version: 1, acknowledgements: null,
		references: [{id: 'r1', text: 'An invented reference.', doi: null, pmid: null}],
		sections: [{id: 's1', title: 'Introduction', level: 1,
			blocks: [{type: 'paragraph', content: [{text: 'Invented words '}, {cite: ['r1']}]}]}]}};

function withSite(use, options) {
	return async () => {
		const site = await freshSite(options);
		try {
			await use(site);
		} finally {
			await site.close();
		}
	};
}

const rows = async (site, who, sql, params) => site.run(who, sql, params);
const seen = async (site, who) => (await rows(site, who,
	'select title from public.appendices order by added_at, title')).map((r) => r.title);
/** What the file store would show this person of a place */
const opens = async (site, who, place) => (await site.run(who,
	`select 1 from storage.objects where bucket_id = 'papers' and name = $1`, [place])).length > 0;

/** Adds an appendix and its contents, as the screens and the file store do */
async function attach(site, who, paper, title, {checklist = null, extension = 'pdf', contents} = {}) {
	const place = await site.call(who, 'add_appendix', paper, title, extension, checklist);
	await site.upload(who, place, contents ?? `${title} of ${paper}`);
	await site.db.query(`insert into storage.objects (bucket_id, name) values ('papers', $1)
		on conflict do nothing`, [place]);
	return place;
}
const idOf = async (site, place) => (await site.db.query(
	'select id from public.appendices where storage_path = $1', [place])).rows[0].id;

async function draft(site) {
	const paper = await site.call('author', 'create_submission', JOURNAL, 'A made-up review', 'Abstract', 'Ada Author');
	await site.addFile('author', paper, 'manuscript');
	await site.addFile('author', paper, 'anonymised_manuscript');
	return paper;
}
async function underReview(site, paper, who = 'reviewer1') {
	const assignment = await site.call('editor', 'invite_reviewer', paper, people[who], tomorrow());
	await site.call(who, 'respond_to_invitation', assignment, true);
	return assignment;
}

describe('their names and kinds', () => {
	test('appendices and checklists are counted apart, in the order given', () => {
		const list = numbered([{extension: 'pdf', checklist: 'care'}, {extension: 'csv', checklist: null},
			{extension: 'png'}]);
		assert.deepEqual(list.map((a) => [appendixName(a), a.file]),
			[['Checklist 1', 'checklist-1.pdf'], ['Appendix 1', 'appendix-1.csv'], ['Appendix 2', 'appendix-2.png']]);
		assert.deepEqual(numbered(undefined), []);
		assert.deepEqual([sizeOf(0), sizeOf(400), sizeOf(12_000), sizeOf(1_400_000)], ['', '1 KB', '12 KB', '1.4 MB']);
	});

	test('the screens and the database know the same guidelines and kinds of file', withSite(async (site) => {
		const paper = await draft(site);
		await assert.rejects(site.call('author', 'add_appendix', paper, 'x', 'pdf', 'moose'), /checklist/);
		for (const [checklist] of CHECKLISTS) {
			await site.call('author', 'add_appendix', paper, checklist, 'pdf', checklist);
		}
		for (const extension of Object.keys(APPENDIX_TYPES).filter((e) => e !== 'pdf')) {
			await site.call('author', 'add_appendix', paper, extension, extension, null);
		}
		for (const bad of ['exe', 'html', 'svg', 'zip', 'docm', '', null]) {
			await assert.rejects(site.call('author', 'add_appendix', paper, 'x', bad, null), /an appendix is/);
		}
		assert.equal(looksLike(new TextEncoder().encode('a,b\n1,2'), 'csv'), true);
		assert.equal(looksLike(new Uint8Array([80, 75, 3, 4]), 'xlsx'), true);
		assert.equal(looksLike(new TextEncoder().encode('MZ'), 'exe'), false);
		assert.equal(looksLike(new TextEncoder().encode('%PDF-'), 'png'), false);
	}));
});

describe('who may change them', () => {
	test('authors of a draft, with a title, at most ten, and nobody else', withSite(async (site) => {
		const paper = await draft(site);
		for (const who of ['editor', 'manager', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'add_appendix', paper, 'A table', 'pdf', null));
		}
		for (const bad of ['', '   ', 'x'.repeat(301), 'two\nlines', `turned${String.fromCharCode(0x202e)}`]) {
			await assert.rejects(site.call('author', 'add_appendix', paper, bad, 'pdf', null), undefined,
				JSON.stringify(bad.slice(0, 20)));
		}
		const place = await attach(site, 'author', paper, 'A table');
		for (let i = 2; i <= 10; i += 1) await site.call('author', 'add_appendix', paper, `More ${i}`, 'pdf', null);
		await assert.rejects(site.call('author', 'add_appendix', paper, 'Eleventh', 'pdf', null), /at most ten/);
		const id = await idOf(site, place);
		for (const who of ['editor', 'reviewer1', 'stranger', null]) {
			await denied(site.call(who, 'remove_appendix', id));
		}
		await site.call('author', 'remove_appendix', id);
		assert.equal((await site.db.query('select 1 from app.removed_files where path = $1', [place])).rows.length, 1);
		assert.equal((await site.db.query('select 1 from app.appendix_uploads where storage_path = $1', [place])).rows.length, 0);
	}));

	test('only whoever registered a place fills it, once, and not beyond 5 MB', withSite(async (site) => {
		const paper = await draft(site);
		const place = await site.call('author', 'add_appendix', paper, 'A table', 'csv', null);
		for (const who of ['editor', 'reviewer1', 'stranger']) {
			await assert.rejects(site.upload(who, place), /not allowed/);
		}
		await assert.rejects(site.db.query('select app.record_upload($1, 5242881, md5($2))', [place, 'x']), /at most 5 MB/);
		const asked = async () => (await site.run('author', 'select public.upload_slot($1) as slot', [place]))[0].slot;
		assert.equal(await asked(), 'csv');
		await site.upload('author', place);
		assert.equal(await asked(), null);
		await assert.rejects(site.upload('author', place), /not allowed/);
		for (const table of ['app.appendix_uploads']) await denied(site.run('author', `select * from ${table}`));
		await denied(site.run('author', 'update public.appendices set released = true'));
		await denied(site.run('editor', 'delete from public.appendices'));
	}));

	test('a version cannot be sent while a file has not arrived, nor changed once sent', withSite(async (site) => {
		const paper = await draft(site);
		const place = await site.call('author', 'add_appendix', paper, 'A table', 'pdf', null);
		await assert.rejects(site.send('author', paper), /has not arrived/);
		await site.upload('author', place);
		await site.send('author', paper);
		await denied(site.call('author', 'add_appendix', paper, 'Late', 'pdf', null));
		await denied(site.call('editor', 'add_appendix', paper, 'Late', 'pdf', null));
		await denied(site.call('author', 'remove_appendix', await idOf(site, place)));
	}));
});

describe('who may open them', () => {
	test('under double-anonymous review a reviewer sees only what an editor has released', withSite(async (site) => {
		const paper = await draft(site);
		const place = await attach(site, 'author', paper, 'A table');
		await site.send('author', paper);
		await underReview(site, paper);
		assert.deepEqual(await seen(site, 'author'), ['A table']);
		assert.deepEqual(await seen(site, 'editor'), ['A table']);
		for (const who of ['reviewer1', 'reviewer2', 'stranger', 'otherEditor']) {
			assert.deepEqual(await seen(site, who), [], who);
			assert.equal(await opens(site, who, place), false, who);
		}
		assert.equal(await opens(site, null, place), false);
		const id = await idOf(site, place);
		for (const who of ['author', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'release_appendix', id, true));
		}
		await site.call('editor', 'release_appendix', id, true);
		assert.deepEqual(await seen(site, 'reviewer1'), ['A table']);
		assert.equal(await opens(site, 'reviewer1', place), true);
		// Only the reviewers of this paper
		assert.equal(await opens(site, 'reviewer2', place), false);
		await site.call('editor', 'release_appendix', id, false);
		assert.deepEqual(await seen(site, 'reviewer1'), []);
	}));

	test('under open review a reviewer who accepted sees them without a release', withSite(async (site) => {
		const paper = await draft(site);
		const place = await attach(site, 'author', paper, 'A table');
		await site.send('author', paper);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		assert.deepEqual(await seen(site, 'reviewer1'), []);
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		assert.deepEqual(await seen(site, 'reviewer1'), ['A table']);
		assert.equal(await opens(site, 'reviewer1', place), true);
		assert.deepEqual(await seen(site, 'reviewer2'), []);
	}, {model: 'open'}));

	test('a revision has its own: editors and reviewers see it only once it is sent', withSite(async (site) => {
		const paper = await draft(site);
		await attach(site, 'author', paper, 'First version');
		await site.send('author', paper);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		const place = await attach(site, 'author', paper, 'Second version');
		assert.deepEqual(await seen(site, 'editor'), ['First version']);
		assert.equal(await opens(site, 'editor', place), false);
		await site.addFile('author', paper, 'manuscript', 'a new manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript', 'a new copy');
		await site.call('author', 'submit_revision', paper, 'A made-up review', 'Abstract', 'Done.', 'None.', '', '[]');
		assert.deepEqual(await seen(site, 'editor'), ['First version', 'Second version']);
	}));
});

describe('a release that was a mistake', () => {
	test('is taken back by an editor even after the decision, but never given then', withSite(async (site) => {
		const paper = await draft(site);
		const place = await attach(site, 'author', paper, 'A table');
		await site.send('author', paper);
		const assignment = await underReview(site, paper);
		const id = await idOf(site, place);
		await site.call('editor', 'release_appendix', id, true);
		// A reviewer who has sent a review keeps sight of that version
		await site.call('reviewer1', 'submit_review', assignment, 'To the authors', '', 'major_revisions');
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		assert.deepEqual(await seen(site, 'reviewer1'), ['A table']);
		for (const who of ['author', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'release_appendix', id, false));
		}
		await site.call('editor', 'release_appendix', id, false);
		assert.deepEqual(await seen(site, 'reviewer1'), []);
		assert.equal(await opens(site, 'reviewer1', place), false);
		await denied(site.call('editor', 'release_appendix', id, true));
	}));
});

describe('a section that requires a checklist', () => {
	test('only a manager chooses it, and every version sent must hold it', withSite(async (site) => {
		const section = await site.call('manager', 'save_section', JOURNAL, null, 'Reviews', '', 1, true);
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'set_section_checklist', section, 'prisma'));
		}
		await assert.rejects(site.call('manager', 'set_section_checklist', section, 'moose'), /not known/);
		await site.call('manager', 'set_section_checklist', section, 'prisma');
		const paper = await draft(site);
		await site.call('author', 'classify', paper, section, []);
		await assert.rejects(site.send('author', paper), /completed PRISMA reporting checklist/);
		await attach(site, 'author', paper, 'An ordinary file');
		await attach(site, 'author', paper, 'The wrong one', {checklist: 'strobe'});
		await assert.rejects(site.send('author', paper), /completed PRISMA/);
		await attach(site, 'author', paper, 'Completed PRISMA checklist', {checklist: 'prisma'});
		await site.send('author', paper);
		await decide(site, 'editor', paper, 'revisions', 'Please revise.');
		await site.addFile('author', paper, 'manuscript', 'a new manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript', 'a new copy');
		const revise = () => site.call('author', 'submit_revision', paper, 'A made-up review', 'Abstract', 'Done.',
			'None.', '', '[]');
		await assert.rejects(revise(), /completed PRISMA/);
		await attach(site, 'author', paper, 'Completed PRISMA checklist', {checklist: 'prisma'});
		await revise();
	}));
});

describe('publication', () => {
	test('a complete article with every kind of appendix is well formed', async () => {
		const {xml} = jatsArticle({journal: {slug: 'sample', name: 'Invented Journal', issn: '1234-5679',
			language: 'en', copyright_holder: 'Invented Society', about: {publisher: 'Invented Society'}},
		article: complete});
		await save('jats-full-appendices', xml);
		assert.equal(xml.match(/<supplementary-material /g).length, 7);
		assert.ok(!pmcCheck(xml, {pdf: true, imagesLater: true}).some((p) => p.level === 'must'));
	});

	async function published(site) {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Accepted.');
		const table = await attach(site, 'editor', paper, 'Full results & <all> tables', {extension: 'csv'});
		const list = await attach(site, 'editor', paper, 'Completed STROBE checklist', {checklist: 'strobe'});
		await publishPaper(site, 'editor', paper, {volume: '1', first_page: '1'});
		const article = (await site.db.query('select * from public.articles where submission_id = $1', [paper])).rows[0];
		const journal = (await site.db.query('select * from public.journals where id = $1', [JOURNAL])).rows[0];
		return {paper, table, list, article, journal};
	}

	test('the public record lists them, anyone opens them, and they no longer change', withSite(async (site) => {
		const {paper, table, article} = await published(site);
		assert.deepEqual(article.appendices.map((a) => [a.title, a.checklist, a.extension]),
			[['Full results & <all> tables', null, 'csv'], ['Completed STROBE checklist', 'strobe', 'pdf']]);
		assert.ok(article.appendices.every((a) => a.bytes > 0));
		assert.equal(await opens(site, null, table), true);
		await denied(site.call('editor', 'add_appendix', paper, 'Late', 'pdf', null));
		await denied(site.call('editor', 'remove_appendix', await idOf(site, table)));
	}));

	test('publication is refused while a file has not arrived', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Accepted.');
		await site.call('editor', 'add_appendix', paper, 'Never sent', 'pdf', null);
		await site.addFile('editor', paper, 'published', 'published');
		await assert.rejects(site.call('editor', 'publish', paper, await versionOf(site, paper),
			JSON.stringify({proof_reason: 'Made-up paper.'})), /has not arrived/);
	}));

	test('the website, the XML and the package each carry them', withSite(async (site) => {
		const {article, journal} = await published(site);
		const files = new Map([[article.submission_id, new Uint8Array([37, 80, 68, 70])]]);
		const appendixFiles = new Map([[article.submission_id,
			new Map(numbered(article.appendices).map((a) => [a.file, new Uint8Array([1])]))]]);
		const built = {journal, articles: [article], notices: [], files, appendixFiles};
		const out = buildSite(built, 'https://journal.test/');
		const page = out.get(`${articlePath(article)}index.html`);
		assert.match(page, /<h2 id="appendices">Appendices<\/h2>/);
		assert.match(page, /href="appendix-1\.csv">Appendix 1<\/a>/);
		assert.match(page, /href="checklist-1\.pdf">Checklist 1<\/a>/);
		assert.match(page, /Full results &amp; &lt;all&gt; tables/);
		assert.ok(out.has(`${articlePath(article)}appendix-1.csv`) && out.has(`${articlePath(article)}checklist-1.pdf`));
		assert.throws(() => buildSite({...built, appendixFiles: new Map()}, 'https://journal.test/'), /appendix .* missing/);

		const {xml} = jatsArticle({journal, article});
		const named = supplementsOf(journal, article).map((a) => a.name);
		assert.match(named[0], /-s001\.csv$/);
		assert.match(xml, /<sec sec-type="supplementary-material">/);
		assert.match(xml, /<supplementary-material id="supp-appendix-1" content-type="local-data">/);
		assert.match(xml, /<media mimetype="text" mime-subtype="csv" xlink:href="[^"]+-s001\.csv"/);
		assert.match(xml, /<label>Checklist 1<\/label>/);
		const lacking = pmcCheck(xml, {pdf: true}).map((p) => p.message).join(' ');
		assert.match(lacking, /s001\.csv has not been supplied/);
		const supplements = new Map(named.map((name) => [name, new Uint8Array([1])]));
		const made = pmcPackage({journal, article, xml, supplements});
		assert.ok(named.every((name) => made.files.includes(name)), made.files.join());
		assert.doesNotMatch(made.problems.map((p) => p.message).join(' '), /s00\d\./);
	}));
});
