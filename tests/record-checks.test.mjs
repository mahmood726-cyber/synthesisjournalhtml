// Mistakes in the record that a PubMed Central or MEDLINE reviewer would see at once.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jatsArticle} from '../app/xml/jats.js';
import {orcidValid, issnValid} from '../app/xml/common.js';
import {buildSite} from '../app/site.js';
import {sample, BASE} from './looks-sample.mjs';

const base = sample();
const problems = (change, journalChange = () => {}) => {
	const article = structuredClone(base.articles[0]);
	const journal = structuredClone(base.journal);
	change(article);
	journalChange(journal);
	return jatsArticle({journal, article}).problems.join('\n');
};

test('the untouched sample raises none of the record mistakes', () => {
	const found = problems(() => {});
	assert.doesNotMatch(found, /after it was|in the future|check digit|more than once|comes after|not written as/);
});

test('dates out of order, and dates in the future, are named', () => {
	assert.match(problems((a) => { a.received_on = new Date('2026-03-01'); a.accepted_on = new Date('2026-01-01'); }), /received \(2026-03-01\) after it was accepted/);
	assert.match(problems((a) => { a.published_at = new Date('2025-01-01'); }), /accepted \(2026-02-02\) after it was published/);
	assert.match(problems((a) => { a.received_on = new Date('2099-01-01'); }), /received \(2099-01-01\) is in the future/);
});

test('an ISSN or ORCID iD with a wrong check digit is named; a right one is not', () => {
	assert.equal(issnValid('1234-5679'), true);
	assert.equal(orcidValid('0000-0002-1825-0097'), true);
	assert.equal(orcidValid('0000-0002-1825-0098'), false);
	assert.equal(orcidValid('0000-0002-1694-233X'), true);
	assert.match(problems(() => {}, (j) => { j.issn = '1234-5678'; }), /ISSN 1234-5678 has a wrong check digit/);
	assert.match(problems((a) => { a.author_details[0].orcid = '0000-0002-1825-0098'; }), /ORCID iD 0000-0002-1825-0098 .* wrong check digit/);
});

test('the same author or ORCID iD twice, and pages the wrong way round, are named', () => {
	const twice = problems((a) => { a.author_details = [a.author_details[0], {...a.author_details[0]}]; });
	assert.match(twice, /given for more than one author/);
	assert.match(twice, /listed as an author more than once/);
	assert.match(problems((a) => { a.first_page = '20'; a.last_page = '3'; }), /first page \(20\) comes after the last page \(3\)/);
});

test('a DOI written with a prefix is told apart from no DOI at all', () => {
	assert.match(problems((a) => { a.doi = 'doi:10.5555/x.1'; }), /not written as 10\.xxxx\/suffix/);
	assert.match(problems((a) => { a.doi = ''; }), /No DOI is recorded/);
});

test('a lone surrogate in a DOI no longer stops the whole site being built', () => {
	const data = sample();
	data.articles[0].doi = '10.5555/x\ud800';
	assert.doesNotThrow(() => buildSite(data, BASE));
});
