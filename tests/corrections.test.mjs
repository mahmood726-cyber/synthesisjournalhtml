// Technical corrections to a published article: who may make one, what may change,
// what is kept, and what a correction can never do. Everything here is invented.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, submitted, decide, publishPaper, versionOf, denied} from './harness.mjs';
import {packageName} from '../app/xml/common.js';

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};

const body = (words) => ({version: 1, acknowledgements: null, references: [], sections: [
	{id: 's1', title: 'Results', level: 1, blocks: [{type: 'paragraph', content: [{text: words}]}]}]});

const published = async (site) => {
	const paper = await submitted(site);
	await decide(site, 'editor', paper, 'accept', 'Yes.');
	await site.call('editor', 'save_full_text', paper, await versionOf(site, paper), JSON.stringify(body('First words.')));
	await publishPaper(site, 'editor', paper);
	return paper;
};
const row = async (site, sql) => (await site.db.query(sql)).rows[0];

describe('technical corrections', () => {
	test('an editor corrects the details, and the old values are kept', withSite(async (site) => {
		const id = await published(site);
		const n = await site.call('editor', 'correct_published', id, 'The volume was mistyped.',
			JSON.stringify({volume: '7', first_page: '12', last_page: '19', keywords: [' one ', 'two', '']}));
		assert.equal(n, 1);
		const article = await row(site, 'select * from public.articles');
		assert.equal(article.volume, '7');
		assert.deepEqual(article.keywords, ['one', 'two']);
		assert.equal(article.revision, 1);
		const log = await row(site, 'select * from public.technical_corrections');
		assert.equal(log.revision, 1);
		assert.deepEqual(log.fields.sort(), ['first_page', 'keywords', 'last_page', 'volume']);
		assert.equal(log.reason, 'The volume was mistyped.');
		const second = await site.call('manager', 'correct_published', id, 'Pages moved.', JSON.stringify({last_page: '20'}));
		assert.equal(second, 2);
		assert.equal((await row(site, 'select before from public.technical_corrections where revision = 2')).before.last_page, '19');
	}));

	test('the full text is replaced if it is sound and keeps to the stored pictures', withSite(async (site) => {
		const id = await published(site);
		await site.call('editor', 'correct_published', id, 'A word was wrong.', JSON.stringify({full_text: body('Second words.')}));
		assert.equal((await row(site, 'select full_text from public.articles')).full_text.sections[0].blocks[0].content[0].text, 'Second words.');
		assert.equal((await row(site, 'select before from public.technical_corrections')).before.full_text.sections[0].blocks[0].content[0].text,
			'First words.');
		const withPicture = body('Pictures.');
		withPicture.sections[0].blocks.push({type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'A square'}],
			alt: 'A square', file: 'g001.png', width: 8, height: 6});
		await assert.rejects(site.call('editor', 'correct_published', id, 'Add one.', JSON.stringify({full_text: withPicture})),
			/cannot be added afterwards/);
		await assert.rejects(site.call('editor', 'correct_published', id, 'Bad.', JSON.stringify({full_text: {version: 1}})), /./);
	}));

	test('the title, authors, abstract and DOI are not for a technical correction', withSite(async (site) => {
		const id = await published(site);
		for (const key of ['title', 'authors', 'abstract', 'doi', 'published_at', 'revision']) {
			await assert.rejects(site.call('editor', 'correct_published', id, 'Why.', JSON.stringify({[key]: 'x'})),
				/cannot change/, key);
		}
		await assert.rejects(site.call('editor', 'correct_published', id, '  ', JSON.stringify({volume: '1'})), /say why/);
		await assert.rejects(site.call('editor', 'correct_published', id, 'Why.', JSON.stringify({})), /nothing is given/);
		await assert.rejects(site.call('editor', 'correct_published', id, 'Why.', JSON.stringify({licence: ''})), /keeps a licence/);
		await site.call('editor', 'correct_published', id, 'Same.', JSON.stringify({volume: '3'}));
		await assert.rejects(site.call('editor', 'correct_published', id, 'Again.', JSON.stringify({volume: '3'})), /nothing differs/);
	}));

	test('only an editor of this journal; not for an unpublished paper; the log is not public', withSite(async (site) => {
		const id = await published(site);
		for (const who of ['author', 'stranger', 'otherEditor', 'reviewer1']) {
			await denied(site.call(who, 'correct_published', id, 'Why.', JSON.stringify({volume: '9'})));
		}
		await denied(site.call(null, 'correct_published', id, 'Why.', JSON.stringify({volume: '9'})));
		const draft = await submitted(site);
		await denied(site.call('editor', 'correct_published', draft, 'Why.', JSON.stringify({volume: '9'})));
		await site.call('editor', 'correct_published', id, 'Why.', JSON.stringify({volume: '9'}));
		assert.equal(await site.count('author', 'technical_corrections'), 0);
		assert.equal(await site.count('stranger', 'technical_corrections'), 0);
		assert.equal(await site.count('editor', 'technical_corrections'), 1);
	}));
});

describe('corrections of numbers and names', () => {
	test('an article has pages or an article number, and either can be put right', withSite(async (site) => {
		const id = await published(site);
		const correct = (changes) => site.call('editor', 'correct_published', id, 'Put right.', JSON.stringify(changes));
		await correct({elocation_id: 'e0106'});
		await assert.rejects(correct({first_page: '15', last_page: '20'}), /not both/);
		await correct({elocation_id: '', first_page: '15', last_page: '20'});
		const article = await row(site, 'select * from public.articles');
		assert.equal(article.elocation_id, null);
		assert.equal(article.first_page, '15');
	}));

	test('a corrected volume keeps the first file name, and the change is dated', withSite(async (site) => {
		const id = await published(site);
		const before = await row(site, 'select * from public.articles');
		assert.equal(before.corrected_at, null);
		await site.call('editor', 'correct_published', id, 'Volume.', JSON.stringify({volume: '7'}));
		await site.call('editor', 'correct_published', id, 'Again.', JSON.stringify({volume: '8'}));
		const after = await row(site, 'select * from public.articles');
		assert.ok(after.corrected_at);
		const journal = {slug: 'testj'};
		assert.equal(packageName(journal, after), packageName(journal, before));
	}));
});
