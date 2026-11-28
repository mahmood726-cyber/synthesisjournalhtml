// What goes into the DOAJ and Crossref files. Checking them against the official
// schemas is a separate step.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {doajXml, crossrefXml} from '../app/deposit.js';

const journal = {name: 'Journal & Co', issn: '1234-5678', about: {publisher: 'A Society\n1 Street'}};
const base = 'https://j.example.org/';
const article = (n, extra = {}) => ({submission_id: `a${n}`, title: `Title <${n}> \u0007`, abstract: 'One.\n\nTwo.',
	authors: ['Ada One', 'Ben Two'], author_details: [
		{name: 'Ada One', affiliation: 'Uni', orcid: '0000-0002-1825-0097'}, {name: 'Ben Two', affiliation: 'Uni'}],
	volume: '2', issue: '1', first_page: '5', last_page: '9', doi: `10.5555/x.${n}`,
	published_at: new Date('2026-03-04T10:00:00Z'), ...extra});
const data = {journal, articles: [article(1), article(2, {doi: null}), article(3)],
	notices: [{submission_id: 'a3', kind: 'retraction'}]};
const depositor = {depositor: 'Desk', email: 'desk@example.org', registrant: 'A Society', batch: 'batch-1'};

test('DOAJ records are escaped, share affiliations and leave out retracted work', async () => {
	const {xml, count, left} = doajXml(data, base);
	assert.equal(count, 2);
	assert.deepEqual(left.map((l) => l.reason), ['it has been retracted']);
	assert.match(xml, /<title language="eng">Title &lt;1&gt; <\/title>/);
	assert.match(xml, /<publisher>A Society<\/publisher>/);
	assert.equal(xml.match(/<affiliationName /g).length, 2);
	assert.match(xml, /<fullTextUrl format="html">https:\/\/j\.example\.org\/articles\/a1\/<\/fullTextUrl>/);
	assert.doesNotMatch(xml, /\u0007/);
	if (process.env.XML_OUT) {
		await mkdir(process.env.XML_OUT, {recursive: true});
		await writeFile(`${process.env.XML_OUT}/doaj.xml`, xml);
	}
});

test('Crossref gets only what has a DOI, and no guessed given names', async () => {
	const {xml, count, left} = crossrefXml(data, base, depositor);
	// The retracted article keeps its record; its notice has no DOI of its own yet
	assert.equal(count, 2);
	assert.deepEqual(left, [{title: article(2).title, reason: 'no DOI has been entered'},
		{title: `Retraction: ${article(3).title}`, reason: 'no DOI has been entered'}]);
	assert.match(xml, /<doi_batch xmlns="http:\/\/www\.crossref\.org\/schema\/5\.5\.0"[^>]* version="5\.5\.0">/);
	assert.match(xml, /<surname>Ada One<\/surname>/);
	assert.doesNotMatch(xml, /given_name/);
	assert.match(xml, /<doi>10\.5555\/x\.1<\/doi><resource>https:\/\/j\.example\.org\/articles\/a1\/<\/resource>/);
	if (process.env.XML_OUT) await writeFile(`${process.env.XML_OUT}/crossref.xml`, xml);
});

test('missing essentials are refused', () => {
	assert.throws(() => doajXml({...data, journal: {name: 'J'}}, base), /ISSN/);
	assert.throws(() => doajXml(data, 'http://insecure.example/'), /https/);
	assert.throws(() => crossrefXml(data, base, {...depositor, email: 'no'}), /e-mail/);
	assert.throws(() => crossrefXml({...data, articles: [article(2, {doi: null})]}, base, depositor), /no article/);
});
