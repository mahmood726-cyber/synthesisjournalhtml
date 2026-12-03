// What the journal's records can say about MEDLINE and Web of Science.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexReadiness} from '../app/readiness-indexes.js';

const NOW = new Date('2026-12-02T00:00:00Z');
const journal = {name: 'Journal of Invented Medicine', issn: '1234-5679', contact_email: 'desk@example.org', slug: 'jim',
	about: {scope: 'Clinical research.', publisher: 'Invented Society', address: '1 Made-up Street, Sample Town, Utopia', frequency: 'Four issues a year.',
		preservation: 'CLOCKSS', board: 'Ada Example | Editor in chief | University of Nowhere, Sample Town, Utopia'}};
const article = (n, extra = {}) => ({submission_id: `a${n}`, title: `Article ${n}`, section: 'Original research', published_at: new Date(`2025-0${1 + (n % 9)}-10`),
	abstract: 'Background: x.\nMethods: y.\nResults: z.\nConclusions: w.', competing_interests: 'None.', funding: 'None.', ethics_statement: 'Approved.',
	data_availability: 'On request.', full_text: {references: [{id: 'r1', text: 'A reference.'}], sections: []},
	author_details: [{name: 'Ada Example', family_name: 'Example', affiliation: 'University of Nowhere, Sample Town, Utopia', email: 'ada@example.org'}],
	corresponding: {name: 'Ada Example', email: 'ada@example.org'}, ...extra});
const find = (items, index, title) => items.find((i) => i.index === index && i.title.startsWith(title));

test('forty primary articles over twelve months meet the MEDLINE counts, thirty-nine do not', () => {
	const many = (n) => indexReadiness({journal, articles: Array.from({length: n}, (_, i) => article(i + 1, {published_at: new Date('2026-06-01')}))}, {now: NOW, address: 'https://j.example.org/'});
	assert.equal(find(many(40), 'medline', 'At least 40').met, true);
	assert.equal(find(many(39), 'medline', 'At least 40').met, false);
	assert.equal(find(many(40), 'medline', 'Published for at least 12 months').met, false, 'the oldest is under a year old');
	assert.equal(find(indexReadiness({journal, articles: [article(1, {published_at: new Date('2024-01-01')})]}, {now: NOW}), 'medline', 'Published for at least 12 months').met, true);
});

test('an article of the past year without an abstract is named, and reports are not counted as primary', () => {
	const items = indexReadiness({journal, articles: [article(1), article(2, {abstract: ''}), article(3, {section: 'Editorials'})]}, {now: NOW});
	assert.equal(find(items, 'medline', 'An abstract with every').met, false);
	assert.match(find(items, 'medline', 'At least 40').detail, /^2 /);
});

test('names and affiliations in other scripts fail Roman script, and plain ones pass', () => {
	const plain = indexReadiness({journal, articles: [article(1)]}, {now: NOW});
	assert.equal(find(plain, 'wos', 'Names, affiliations and references in Roman').met, true);
	const other = indexReadiness({journal, articles: [article(1, {author_details: [{name: 'محمد الأحمد', affiliation: 'جامعة القاهرة, Cairo, Egypt'}]})]}, {now: NOW});
	assert.equal(find(other, 'wos', 'Names, affiliations and references in Roman').met, false);
});

test('affiliations without a country, and a board without one, are caught', () => {
	const items = indexReadiness({journal: {...journal, about: {...journal.about, board: 'Ada Example | Editor | University of Nowhere'}},
		articles: [article(1, {author_details: [{name: 'Ada Example', family_name: 'Example', affiliation: 'University of Nowhere', email: 'a@b.org'}]})]}, {now: NOW});
	assert.equal(find(items, 'wos', 'Editors with name').met, false);
	assert.equal(find(items, 'wos', 'Authors with name').met, false);
	const good = indexReadiness({journal, articles: [article(1)]}, {now: NOW});
	assert.equal(find(good, 'wos', 'Editors with name').met, true);
	assert.equal(find(good, 'wos', 'Authors with name').met, true);
});

test('what only a person can judge is left to them, and nothing claims acceptance', () => {
	const items = indexReadiness({journal, articles: []}, {now: NOW});
	assert.ok(items.filter((i) => i.met === null).length >= 10);
	assert.ok(items.every((i) => ['medline', 'wos'].includes(i.index) && i.title && i.detail));
	// Nothing published: nothing is reported as met that needs articles
	assert.equal(find(items, 'medline', 'At least 40').met, false);
	assert.equal(find(items, 'wos', 'Mostly original').met, false);
});

test('an unset journal reports what is missing without failing', () => {
	const items = indexReadiness({journal: {name: '', about: {}}, articles: []}, {now: NOW});
	assert.equal(find(items, 'medline', 'A registered ISSN').met, false);
	assert.equal(find(items, 'wos', 'Publisher with a physical address').met, false);
	assert.equal(find(items, 'medline', 'Aims and scope').met, false);
});
