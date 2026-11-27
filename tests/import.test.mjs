// Bringing published articles in from another system.
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, people, JOURNAL, denied} from './harness.mjs';

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const details = (extra = {}) => ({
	title: 'An old article', abstract: 'Text', published: '2021-03-04', volume: '2', issue: '1',
	first_page: '5', last_page: '9', doi: '10.5555/old.1', licence: 'https://creativecommons.org/licenses/by/4.0',
	old_addresses: ['index.php/jim/article/view/12', 'article/view/12'],
	authors: [{name: 'Old Author', email: 'old@example.org', affiliation: 'A University', orcid: '0000-0002-1825-0097'},
		{name: 'No Address', email: ''}], ...extra});

const prepare = (site, who, id = '12', extension = 'pdf') =>
	site.call(who, 'import_prepare', JOURNAL, id, extension);
const finish = (site, who, extra, id = '12') =>
	site.call(who, 'import_article', JOURNAL, id, JSON.stringify(details(extra)));
const bring = async (site, extra, id = '12') => {
	await site.upload('manager', await prepare(site, 'manager', id), `file ${id}`);
	return finish(site, 'manager', extra, id);
};

describe('importing published articles', () => {
	test('an imported article is public, marked, and keeps what the export said', withSite(async (site) => {
		const id = await bring(site);
		const [a] = await site.run(null, 'select * from public.articles where submission_id = $1', [id]);
		assert.equal(a.imported, true);
		assert.deepEqual(a.authors, ['Old Author', 'No Address']);
		assert.equal(a.published_at.toISOString().slice(0, 10), '2021-03-04');
		assert.deepEqual([a.volume, a.issue, a.first_page, a.last_page, a.doi],
			['2', '1', '5', '9', '10.5555/old.1']);
		assert.equal(a.licence, 'https://creativecommons.org/licenses/by/4.0');
		assert.deepEqual(a.old_addresses, details().old_addresses);
		assert.equal(a.author_details[0].orcid, '0000-0002-1825-0097');
		assert.match(a.file_path, new RegExp(`^${id}/`));
		// Addresses stay private
		await denied(site.run(null, 'select * from public.submission_authors'));
	}));

	test('missing facts stay missing', withSite(async (site) => {
		await prepare(site, 'manager', '13', null);
		const id = await finish(site, 'manager', {licence: '', doi: '', volume: '', old_addresses: []}, '13');
		const [a] = await site.run(null, 'select * from public.articles where submission_id = $1', [id]);
		assert.deepEqual([a.licence, a.doi, a.volume, a.file_path, a.accepted_on], [null, null, null, null, null]);
		const {rows} = await site.db.query(
			'select email from public.submission_authors where submission_id = $1 order by position', [id]);
		assert.deepEqual(rows.map((r) => r.email), ['old@example.org', null]);
	}));

	test('only a manager can import', withSite(async (site) => {
		for (const who of ['editor', 'author', 'reviewer1', 'otherEditor']) {
			await denied(prepare(site, who));
			await denied(finish(site, who));
			await denied(site.run(who, 'select * from public.imported_articles($1)', [JOURNAL]));
		}
		await denied(prepare(site, null));
	}));

	test('only the manager who started can supply the file and finish', withSite(async (site) => {
		await site.call('manager', 'grant_role', JOURNAL, people.stranger, 'manager');
		const path = await prepare(site, 'manager');
		for (const who of ['stranger', 'editor', 'author']) {
			await assert.rejects(site.upload(who, path), /not allowed/, who);
		}
		await assert.rejects(finish(site, 'manager'), /has not arrived/);
		await site.upload('manager', path);
		await denied(finish(site, 'stranger'));
		await finish(site, 'manager');
		await assert.rejects(site.upload('manager', path), /not allowed/);
	}));

	test('nothing is public until the article is complete', withSite(async (site) => {
		await site.upload('manager', await prepare(site, 'manager'));
		assert.equal(await site.count(null, 'articles'), 0);
		assert.equal(await site.count('editor', 'submissions'), 0);
	}));

	test('a second run imports nothing twice and a stopped one can restart', withSite(async (site) => {
		const first = await prepare(site, 'manager');
		const second = await prepare(site, 'manager');
		assert.notEqual(first, second);
		await assert.rejects(site.upload('manager', first), /not allowed/);
		await site.upload('manager', second);
		await finish(site, 'manager');
		await assert.rejects(prepare(site, 'manager'), /already been imported/);
		await assert.rejects(finish(site, 'manager'), /already been imported/);
		assert.deepEqual(await site.run('manager', 'select * from public.imported_articles($1)', [JOURNAL]),
			[{source_id: '12', title: 'An old article'}]);
	}));

	test('a refused article leaves nothing behind', withSite(async (site) => {
		await site.upload('manager', await prepare(site, 'manager'));
		for (const [extra, reason] of [
			[{published: '2999-01-01'}, /publication date/],
			[{published: null}, /publication date/],
			[{authors: []}, /authors/],
			[{title: '  '}, /title/],
			[{title: 'x'.repeat(501)}, /title/],
			[{abstract: 'x'.repeat(10001)}, /10,000/],
			[{old_addresses: ['../about']}, /old address/],
			[{old_addresses: ['index.html']}, /old address/],
			[{old_addresses: ['article/view/..']}, /old address/],
			[{doi: 'not a doi'}, /doi/],
		]) {
			await assert.rejects(finish(site, 'manager', extra), reason, JSON.stringify(extra).slice(0, 60));
		}
		assert.equal(await site.count(null, 'articles'), 0);
		await finish(site, 'manager');
		assert.equal(await site.count(null, 'articles'), 1);
	}));

	test('hidden characters are removed from names and titles', withSite(async (site) => {
		const id = await bring(site, {title: 'Two\nlines\u202E here',
			authors: [{name: 'A\u202EB\tC', email: 'a,b@example.org'}]});
		const [a] = await site.run(null, 'select title, authors from public.articles where submission_id = $1', [id]);
		assert.equal(a.title, 'Two lines here');
		assert.deepEqual(a.authors, ['A B C']);
	}));

	test('an author of an imported article cannot manage its record', withSite(async (site) => {
		const id = await bring(site, {authors: [{name: 'Eli', email: site.email('editor')}]});
		await denied(site.call('editor', 'post_notice', id, 'correction', 'Mine'));
		await site.call('manager', 'post_notice', id, 'correction', 'A fixed number.');
		assert.equal(await site.count(null, 'article_notices'), 1);
	}));

	test('submissions made here still need every address', withSite(async (site) => {
		await assert.rejects(site.call('author', 'create_submission', JOURNAL, 'T', '', 'Ada',
			JSON.stringify([{name: 'No Address'}])), /e-mail address/);
		const id = await bring(site);
		await assert.rejects(site.db.query(
			`insert into public.submission_authors (submission_id, position, full_name)
			 select gen_random_uuid(), 9, 'x' from public.submissions where id = $1`, [id]), /e-mail address/);
	}));
});
