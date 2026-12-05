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
	const many = (n) => indexReadiness({journal, articles: Array.from({length: n}, (_, i) => article(i + 1, {published_at: new Date('2026-06-01')}))}, {now: NOW, address: 'https://j.journal-site.org/'});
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
	assert.ok(items.every((i) => ['medline', 'wos', 'doaj', 'scopus'].includes(i.index) && i.title && i.detail));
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

test('DOAJ: five research articles a year, history, and the 25% cap on board authors', () => {
	const rich = {...journal, about: {...journal.about, access: 'Open.', licence: 'CC BY 4.0', fees: 'None.', review: 'Double anonymous, two reviewers.', guidelines: 'See page.',
		board: ['Ada Example', 'B One', 'C Two', 'D Three', 'E Four'].map((n) => `${n} | Editor | University of Nowhere, Sample Town, Utopia`).join('\n')}};
	const six = Array.from({length: 6}, (_, i) => article(i + 1, {published_at: new Date('2026-06-01'),
		author_details: [{name: i < 2 ? 'Ada Example' : `Other Person${i}`, affiliation: 'X University, Town, Utopia', email: 'a@b.org'}]}));
	const items = indexReadiness({journal: rich, articles: six}, {now: NOW, address: 'https://j.journal-site.org/'});
	assert.equal(find(items, 'doaj', 'At least 5 research').met, true);
	assert.equal(find(items, 'doaj', 'No more than 25%').met, false, '2 of 6 is a third');
	assert.equal(find(items, 'doaj', 'An editorial board of at least 5').met, true);
	assert.equal(find(items, 'doaj', 'Every author charge').met, true);
	const few = indexReadiness({journal: rich, articles: six.slice(0, 4)}, {now: NOW});
	assert.equal(find(few, 'doaj', 'At least 5 research').met, false);
});

test('DOAJ never accepts All rights reserved, and an empty journal is not told it passes', () => {
	const items = indexReadiness({journal: {...journal, about: {...journal.about, licence: 'All rights reserved.'}}, articles: []}, {now: NOW});
	assert.equal(find(items, 'doaj', 'Licence and copyright').met, false);
	assert.equal(find(items, 'doaj', 'At least 5 research').met, false);
	assert.equal(find(items, 'doaj', 'No more than 25%').met, null);
	assert.ok(items.filter((i) => i.index === 'doaj').length >= 15);
});

test('Scopus: history, publication, and the countries of the board and authors are counted', () => {
	const rich = {...journal, about: {...journal.about, review: 'Double anonymous.', guidelines: 'See page.', fees: 'None.', access: 'Open.',
		board: 'Ada Example | Editor | University of Nowhere, Sample Town, Egypt\nB One | Editor | Univ, Town, France'}};
	const items = indexReadiness({journal: rich, articles: [article(1, {published_at: new Date('2024-01-01')})]}, {now: NOW, address: 'https://j.journal-site.org/'});
	assert.equal(find(items, 'scopus', 'A publication history').met, true);
	assert.equal(find(items, 'scopus', 'Samples to send').met, false);
	assert.match(find(items, 'scopus', 'Geographic diversity of editors').detail, /^2 countries/);
	assert.equal(find(items, 'scopus', 'A public description of peer review').met, true);
	const none = indexReadiness({journal: {name: '', about: {}}, articles: []}, {now: NOW});
	assert.equal(find(none, 'scopus', 'An ISSN').met, false);
	assert.ok(none.filter((i) => i.index === 'scopus').length >= 15);
});
