// The policy set, the editorial board and the readiness check.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {policiesOf, adoptedOn, boardOf, ownKey, POLICIES} from '../app/policies.js';
import {readiness} from '../app/readiness.js';
import {buildSite, ABOUT} from '../app/site.js';

const journal = {name: 'Journal <of> Tests', issn: '1234-5679', contact_email: 'desk@example.org',
	review_model: 'double_anonymous', about: {}};
const full = {scope: 'Made-up medicine.', publisher: 'Test Press\nLondon', address: '1 Test Street', fees: 'No charges.',
	licence: 'CC BY 4.0.', frequency: 'Four issues a year.', preservation: 'None joined yet.'};
const build = (about) => buildSite({journal: {...journal, about}, articles: [], notices: [], files: new Map()}, 'https://j.journal-site.org/');

test('every journal has the whole set from the first day, marked as a draft', () => {
	const list = policiesOf(journal);
	assert.equal(list.length, POLICIES.length);
	// What COPE, DOAJ and PubMed Central ask a journal to state
	for (const id of ['peer-review', 'editorial', 'editors-own', 'authorship', 'ai', 'interests', 'funding', 'human', 'consent',
		'animals', 'trials', 'data', 'originality', 'misconduct', 'corrections', 'appeals', 'access', 'fees', 'advertising',
		'preservation', 'ownership', 'ethics'].map((x) => (x === 'editorial' ? 'independence' : x))) {
		assert.ok(list.some((p) => p.id === id), id);
	}
	assert.match(list.find((p) => p.id === 'ethics').text, /follows the guidance of the Committee on Publication Ethics/);
	assert.doesNotMatch(list.map((p) => p.text).join(' '), /member of (COPE|the Committee)|undefined|null/);
	assert.equal(adoptedOn(journal), null);
	const page = build({}).get('policies.html');
	assert.match(page, /Draft policies/);
	assert.ok(build({}).get('index.html').includes('href="policies.html"'));
});

test('what is not known is asked for, never made up', () => {
	const missing = new Set(policiesOf(journal).flatMap((p) => p.missing));
	for (const key of ['scope', 'publisher', 'address', 'licence', 'fees', 'frequency', 'preservation']) {
		assert.ok(missing.has(key), key);
		assert.ok(ABOUT.some(([k]) => k === key) || key === 'x', `${key} can be filled in`);
	}
	assert.deepEqual(policiesOf({...journal, about: full}).flatMap((p) => p.missing), []);
});

test('review wording follows the journal’s model', () => {
	const text = (model) => policiesOf({...journal, review_model: model}).find((p) => p.id === 'peer-review').text;
	assert.match(text('double_anonymous'), /double-anonymous/);
	assert.match(text('single_anonymous'), /single-anonymous/);
	assert.match(text('open'), /Review is open/);
});

test('a journal’s own wording replaces the standard one, escaped, and adoption removes the draft mark', () => {
	const about = {...full, [ownKey('peer-review')]: 'Our <own> way.', policies_adopted: '2026-11-28'};
	const policy = policiesOf({...journal, about}).find((p) => p.id === 'peer-review');
	assert.deepEqual([policy.text, policy.own], ['Our <own> way.', true]);
	const page = build(about).get('policies.html');
	assert.match(page, /Our &lt;own&gt; way\./);
	assert.doesNotMatch(page, /Draft policies|<own>/);
	assert.match(page, /Adopted by the publisher on/);
	assert.equal(adoptedOn({about: {policies_adopted: 'yes'}}), null);
});

test('the editorial board is read line by line, with ORCID where given', () => {
	const about = {board: 'Ada One | Editor-in-chief | Example University | https://orcid.org/0000-0002-1825-0097\n\nBen <Two>, Sample Institute'};
	assert.deepEqual(boardOf({about}), [
		{name: 'Ada One', role: 'Editor-in-chief', affiliation: 'Example University', orcid: '0000-0002-1825-0097'},
		{name: 'Ben <Two>, Sample Institute', role: '', affiliation: '', orcid: ''}]);
	const page = build(about).get('editorial.html');
	assert.match(page, /href="https:\/\/orcid\.org\/0000-0002-1825-0097"/);
	assert.match(page, /Ben &lt;Two&gt;/);
	assert.ok(!build({}).has('editorial.html'));
});

test('readiness says what is missing and claims nothing it cannot see', () => {
	const now = new Date('2026-11-28T00:00:00Z');
	const item = (list, title) => list.find((i) => i.title === title);
	const empty = readiness({journal: {...journal, issn: null}, articles: []}, {now});
	assert.equal(item(empty, 'An ISSN (checksum only)').met, false);
	assert.equal(item(empty, 'At least 25 candidate articles').met, false);
	assert.equal(item(empty, 'Abstract').met, false);
	assert.ok(empty.filter((i) => i.level === 'you').every((i) => i.met === null));
	const articles = Array.from({length: 25}, (_, i) => ({submission_id: `a${i}`, published_at: new Date('2024-01-01'),
		abstract: 'A', licence: 'CC BY 4.0', competing_interests: 'None', funding: 'None', file_extension: 'pdf',
		section: 'Original research', volume: '1', full_text: {sections: [{id: 's1', title: 'Methods', level: 1, blocks: [{type: 'paragraph', content: [{text: 'Words.'}]}]}]}}));
	const board = 'A | Editor | U | 0000-0002-1825-0097';
	const ready = readiness({journal: {...journal, about: {...full, board, policies_adopted: '2026-01-01'}}, articles},
		{address: 'https://j.journal-site.org/', now});
	for (const title of ['An ISSN (checksum only)', 'At least 25 candidate articles', 'About two years of publishing',
		'Policies adopted by the publisher', 'Every policy complete', 'Editorial board with affiliations']) {
		assert.equal(item(ready, title).met, true, title);
	}
	assert.equal(item(ready, 'Full text held for XML').met, true);
	// Without full text, a PDF or a volume an article does not count towards 25
	const bare = readiness({journal, articles: articles.map((a) => ({...a, full_text: null}))}, {now});
	assert.equal(item(bare, 'Full text held for XML').met, false);
	assert.equal(item(bare, 'At least 25 candidate articles').met, false);
	// A retracted article does not count
	const fewer = readiness({journal, articles, notices: [{submission_id: 'a0', kind: 'retraction'}]}, {now});
	assert.equal(item(fewer, 'At least 25 candidate articles').met, false);
});
