import {test} from 'node:test';
import assert from 'node:assert/strict';
import {affiliationXml, countryCode, hasCountry} from '../app/xml/affiliation.js';

test('a country at the end is marked up with its code', () => {
	assert.equal(affiliationXml('Department of Medicine, University of Oxford, United Kingdom'),
		'Department of Medicine, University of Oxford, <country country="GB">United Kingdom</country>');
	assert.equal(countryCode('UK'), 'GB');
	assert.equal(countryCode(' USA. '), 'US');
});
test('text without a country is left as written, and escaped', () => {
	assert.equal(affiliationXml('Clinic <A> & Co'), 'Clinic &lt;A&gt; &amp; Co');
	assert.equal(hasCountry('Clinic, Springfield'), false);
	assert.equal(hasCountry('Clinic, Egypt'), true);
});
test('a ROR address becomes an institution identifier and leaves the text', () => {
	const xml = affiliationXml('University of Oxford, Oxford, UK https://ror.org/052gg0110');
	assert.match(xml, /^<institution-wrap><institution-id institution-id-type="ROR">https:\/\/ror\.org\/052gg0110<\/institution-id><\/institution-wrap>/);
	assert.match(xml, /<country country="GB">UK<\/country>$/);
	assert.doesNotMatch(xml.replace(/<institution-wrap>.*?<\/institution-wrap>/, ''), /ror\.org/);
});
