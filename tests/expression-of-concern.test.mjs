// An expression of concern: the third kind of notice. It tells readers that doubt about an
// article is being looked into. It is not a retraction, so the article is not marked
// retracted and a correction or retraction may still follow. PubMed Central and Crossref
// get it as an article of its own, linked to the one it is about.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {freshSite, submitted, decide, publishPaper, denied} from './harness.mjs';
import {buildSite} from '../app/site.js';
import {jatsNotice} from '../app/xml/jats.js';
import {pmcCheck, readXml} from '../app/xml/check.js';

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

describe('in the database', () => {
	test('it is posted by the paper’s editors only, and does not end the article’s notices', withSite(async (site) => {
		const paper = await accepted(site);
		await denied(site.call('editor', 'post_notice', paper, 'expression_of_concern', 'Too early'));
		await publishPaper(site, 'editor', paper);
		for (const who of ['author', 'otherEditor', 'reviewer1']) {
			await denied(site.call(who, 'post_notice', paper, 'expression_of_concern', 'x'));
		}
		await site.call('editor', 'post_notice', paper, 'expression_of_concern', 'The data are being checked.');
		// Doubt is not a verdict: a correction and then a retraction may still follow
		await site.call('editor', 'post_notice', paper, 'correction', 'A table was wrong.');
		await site.call('editor', 'post_notice', paper, 'retraction', 'The data could not be verified.');
		await assert.rejects(site.call('editor', 'post_notice', paper, 'expression_of_concern', 'y'), /retracted/);
		assert.equal(await site.count(null, 'article_notices'), 3);
		await assert.rejects(site.call('editor', 'post_notice', paper, 'praise', 'z'));
	}));
});

describe('the article of its own', () => {
	const journal = {slug: 'jim', name: 'Journal of Imagined Medicine', issn: '1234-5679', about: {publisher: 'An Invented Society'}};
	const article = {submission_id: '00000000-0000-4000-8000-000000000777', title: 'Walking and glucose', abstract: 'Background: x.',
		authors: ['Ada Lovelace'], author_details: [{name: 'Ada Lovelace', given_names: 'Ada', family_name: 'Lovelace'}],
		volume: '3', issue: '2', first_page: '15', last_page: '24', doi: '10.5555/jim.3.15', licence: 'CC BY 4.0',
		file_extension: 'pdf', published_at: new Date('2026-03-04T10:00:00Z')};
	const concern = {id: '00000000-0000-4000-8000-00000000c003', submission_id: article.submission_id, kind: 'expression_of_concern',
		body: 'The editors are looking into the data.', published_at: new Date('2026-04-03T00:00:00Z'), doi: '10.5555/jim.note.3',
		volume: '3', issue: '3', elocation_id: 'e0003', licence: 'CC BY 4.0', author_details: [article.author_details[0]]};

	test('is marked as one, and linked to the article as its object of concern', () => {
		const {xml} = jatsNotice({journal, article, notice: concern});
		assert.match(xml, /<article\b[^>]*article-type="expression-of-concern"/);
		assert.ok(xml.includes('related-article-type="object-of-concern" ext-link-type="doi" xlink:href="10.5555/jim.3.15"'));
		assert.ok(xml.includes('<article-title>Expression of concern: Walking and glucose</article-title>'));
		assert.ok(xml.includes('Article of concern: '));
		readXml(xml);
	});

	test('passes the checks that PubMed Central asks, and is found wanting when the link is missing', () => {
		const {xml} = jatsNotice({journal, article, notice: concern});
		assert.deepEqual(pmcCheck(xml).filter((p) => p.level === 'must' && /not linked/.test(p.message)), []);
		const unlinked = xml.replace(/<related-article [^>]*\/>/, '');
		assert.ok(pmcCheck(unlinked).some((p) => /not linked to the article/.test(p.message)));
		// A link of the wrong kind does not count
		const wrong = xml.replace('object-of-concern', 'retracted-article');
		assert.ok(pmcCheck(wrong).some((p) => /not linked to the article/.test(p.message)));
	});
});

describe('on the public site', () => {
	const journal = {id: 'j', slug: 'j', name: 'Journal', issn: '2049-3630', review_model: 'double_anonymous', about: {publisher: 'A Society'}};
	const id = '00000000-0000-4000-8000-000000000001';
	const articles = [{submission_id: id, journal_id: 'j', title: 'Article under doubt', abstract: 'Background: x.\nResults: y.',
		authors: ['Ada Author'], author_details: [], published_at: new Date('2026-03-01'), volume: '1', issue: '1',
		elocation_id: 'e0001', licence: 'CC BY 4.0', file_extension: 'pdf', file_path: 'p', keywords: []}];
	const files = new Map([[id, new Uint8Array(1)]]);
	const notices = [{id: 'n1', submission_id: id, kind: 'expression_of_concern', body: 'Questions about the data are being looked into.',
		published_at: new Date('2026-04-03')}];
	const build = (extra = {}) => buildSite({journal, articles, notices, files, ...extra}, 'https://example.org/');
	const pageOf = (pages) => String([...pages].find(([k]) => /^articles\/[^/]+\/index\.html$/.test(k))[1]);

	test('the article page shows the notice, without marking the article retracted', () => {
		const page = pageOf(build());
		assert.match(page, /Expression of concern, /);
		assert.match(page, /class="notice"/);
		assert.doesNotMatch(page, /class="notice retracted"|Retracted:/);
		assert.match(String(build().get('index.html')), /Article under doubt/);
		assert.doesNotMatch(String(build().get('index.html')), /Retracted:/);
	});

	test('the corrections page lists it under its own name', () => {
		const list = String(build().get('corrections.html'));
		assert.match(list, /Expression of concern, /);
		assert.match(list, /Questions about the data/);
		assert.doesNotMatch(list, /class="notice retracted"/);
	});

	test('a retraction after it still marks the article retracted', () => {
		const both = [...notices, {...notices[0], id: 'n2', kind: 'retraction', body: 'Retracted.'}];
		assert.match(pageOf(build({notices: both})), /Retracted:/);
	});
});
