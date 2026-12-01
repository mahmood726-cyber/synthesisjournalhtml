// What PubMed Central would still need of an article, said before it is published
// for good. Everything here is invented.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publishingGaps} from '../app/xml/check.js';
import {SAY} from '../app/xml/common.js';
import {licenceOf} from '../app/xml/common.js';

const journal = {slug: 'sample', name: 'Invented Journal', issn: '1234-5679', language: 'en',
	copyright_holder: 'Invented Society', about: {publisher: 'Invented Society'}};
const full = {submission_id: '00000000-0000-4000-8000-000000000777', title: 'An invented study',
	abstract: ['Background', 'Methods', 'Results', 'Conclusions'].map((h) => `${h}: Invented.`).join(String.fromCharCode(10)),
	authors: ['Ada Author'], author_details: [{name: 'Ada Author', given_names: 'Ada', family_name: 'Author'}],
	section: 'Original research', keywords: ['invented'], volume: '1', issue: '1', first_page: '1', last_page: '4',
	licence: 'CC BY 4.0', received_on: new Date('2025-10-01'), accepted_on: new Date('2025-12-01'),
	competing_interests: 'None.', funding: 'None.', copyright_holder: 'Invented Society',
	full_text: {version: 1, acknowledgements: null, references: [{id: 'r1', text: 'An invented reference.', doi: null, pmid: null}],
		sections: [{id: 's1', title: 'Introduction', level: 1,
			blocks: [{type: 'paragraph', content: [{text: 'Words '}, {cite: ['r1']}]},
				{type: 'figure', id: 'g1', label: 'Figure 1', caption: [{text: 'A figure.'}], alt: 'An invented figure.',
					file: 'g1.png', width: 10, height: 10}]}]}};

test('an article with everything PubMed Central requires has nothing to add', () => {
	assert.deepEqual(publishingGaps({journal, article: full, hasPdf: true}), []);
});

test('each thing that cannot be added afterwards is named while there is time', () => {
	const said = (changes) => publishingGaps({journal, article: {...full, ...changes}, hasPdf: true});
	assert.ok(said({full_text: null}).includes(SAY.noText));
	assert.ok(said({volume: null}).includes(SAY.noVolume));
	assert.ok(said({first_page: null, last_page: null}).includes(SAY.noPages));
	assert.ok(publishingGaps({journal: {...journal, copyright_holder: null}, article: {...full, copyright_holder: null}, hasPdf: true})
		.includes(SAY.noCopyright));
	assert.ok(said({licence: 'CC BY'}).includes(SAY.noLicenceAddress));
	assert.ok(said({licence: null}).includes(SAY.noLicence));
	assert.ok(said({section: null}).includes(SAY.noHeading));
	// Something advised but not required is not said here
	assert.deepEqual(said({issue: null, doi: null}), []);
	// A missing PDF is advised, not required
	assert.deepEqual(publishingGaps({journal, article: full, hasPdf: false}), []);
});

test('a licence named without its version has no address, so it is not enough', () => {
	assert.equal(licenceOf('CC BY').url, null);
	assert.ok(licenceOf('CC BY 4.0').url);
});

test('an article with no text at all, as one published too early would be, gives a plain list', () => {
	const gaps = publishingGaps({journal, article: {submission_id: full.submission_id, title: 'Bare', authors: [], abstract: '', licence: 'CC BY'}});
	assert.ok(gaps.length >= 5);
	assert.ok(gaps.every((g) => typeof g === 'string' && g.length > 10));
});
