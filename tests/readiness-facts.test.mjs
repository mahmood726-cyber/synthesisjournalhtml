// The readiness checks must not say "met" for what an index's reviewers would not accept.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicAddress, distinctArticles, hasFullText} from '../app/readiness-facts.js';
import {readiness} from '../app/readiness.js';
import {indexReadiness} from '../app/readiness-indexes.js';
import {sample} from './looks-sample.mjs';

const find = (items, start, index) => items.find((i) => i.title.startsWith(start) && (!index || i.index === index));

test('only a real, public HTTPS address counts as a public website', () => {
	for (const ok of ['https://real-journal.org/', 'https://journals.journal-site.org/medicine/', 'https://www.j.co.uk:8443/x']) assert.equal(publicAddress(ok), true, ok);
	for (const no of ['', 'journal.org', 'http://real.org/', 'https://journal.test/', 'https://localhost:8321/journal/', 'https://127.0.0.1/', 'https://192.168.1.5/j/',
		'https://[::1]/', 'https://x.example/', 'https://intranet/', 'https://user:pw@real.org/', 'https://my.local/', 'not a url', null, undefined]) {
		assert.equal(publicAddress(no), false, String(no));
	}
});

test('every index reads the address the same way', () => {
	const data = sample();
	for (const address of ['https://journal.test/', 'https://127.0.0.1/']) {
		assert.equal(find(readiness(data, {address}), 'A public website').met, false);
		const more = indexReadiness(data, {address});
		for (const [index, start] of [['medline', 'Electronic publication'], ['wos', 'Journal URL'], ['doaj', 'Its own web address']]) {
			assert.equal(find(more, start, index).met, false, `${index} ${address}`);
		}
	}
	assert.equal(find(readiness(data, {address: 'https://real-journal.org/'}), 'A public website').met, true);
});

test('one article entered thirty times counts once, and is named', () => {
	const data = sample();
	const art = data.articles.find((a) => a.full_text);
	const many = Array.from({length: 30}, (_, i) => ({...art, submission_id: `dup${i}`}));
	const items = readiness({journal: data.journal, articles: many, notices: []}, {address: 'https://real-journal.org/'});
	assert.equal(find(items, 'At least 25').met, false);
	assert.match(find(items, 'At least 25').detail, /^1 article count/);
	assert.equal(find(items, 'No article entered twice').met, false);
	assert.match(find(items, 'No article entered twice').detail, /^29 records/);
	assert.equal(find(readiness(data, {address: 'https://real-journal.org/'}), 'No article entered twice').met, true);
	const forty = indexReadiness({journal: data.journal, articles: Array.from({length: 45}, (_, i) => ({...art, submission_id: `d${i}`}))}, {address: 'https://real-journal.org/'});
	assert.equal(find(forty, 'At least 40', 'medline').met, false);
});

test('the same title in other capitals and punctuation, or the same DOI, is one article', () => {
	const a = {title: 'Walking, after lunch!', doi: '10.1/a'};
	const {articles, duplicates} = distinctArticles([a, {title: 'walking after   LUNCH', doi: '10.1/b'}, {title: 'Different', doi: '10.1/A'}, {title: 'Other', doi: ''}, {title: 'Another', doi: ''}]);
	assert.equal(duplicates, 2);
	assert.deepEqual(articles.map((x) => x.title), ['Walking, after lunch!', 'Other', 'Another']);
});

test('names kept for examples are not a public journal, and an article dated later is not yet published', () => {
	for (const no of ['https://example.org/', 'https://example.com/x', 'https://sample.example.org/', 'https://foo.localdomain/', 'https://x.onion/']) assert.equal(publicAddress(no), false, no);
	const data = sample();
	const art = data.articles.find((a) => a.full_text);
	const later = Array.from({length: 45}, (_, i) => ({...art, submission_id: `l${i}`, title: `Later ${i}`, doi: `10.1/l${i}`, volume: '1', published_at: new Date('2027-06-01')}));
	const now = new Date('2026-12-01');
	const items = readiness({journal: data.journal, articles: later}, {address: 'https://real-journal.org/', now});
	assert.equal(find(items, 'At least 25').met, false);
	assert.equal(find(indexReadiness({journal: data.journal, articles: later}, {address: 'https://real-journal.org/', now}), 'At least 40', 'medline').met, false);
});

test('an empty full-text shell is not full text', () => {
	const data = sample();
	const art = data.articles.find((a) => a.full_text);
	const shell = Array.from({length: 3}, (_, i) => ({...art, submission_id: `s${i}`, title: `Shell ${i}`, full_text: {version: 1, sections: []}}));
	assert.equal(find(readiness({journal: data.journal, articles: shell}, {address: 'https://real-journal.org/'}), 'Full text held').met, false);
});

test('the readiness page states what PMC and NLM say of their own evaluation, and claims no result', () => {
	const data = sample();
	const you = readiness(data, {address: 'https://real-journal.org/'}).filter((i) => i.level === 'you');
	const technical = you.find((i) => i.title === 'Technical sample');
	assert.match(technical.detail, /three rounds/);
	assert.match(technical.detail, /version of record/);
	assert.match(you.find((i) => i.title === 'A PubMed Central agreement').detail, /Full Participation.*NIH Portfolio.*Selective Deposit/);
	const first = indexReadiness(data, {address: 'https://real-journal.org/'}).find((i) => i.title === 'No systematic concern at the first screening');
	assert.equal(first.met, null);
	assert.match(first.detail, /authorship/);
	assert.ok(you.every((i) => i.met === null), 'nothing a person must judge is reported as met');
});

test('resolver URLs and DOI prefixes count once even with different titles', () => {
    const list = [{title: 'First', doi: '10.1234/ABC'}, {title: 'Second', doi: 'https://doi.org/10.1234/abc'},
        {title: 'Third', doi: 'DOI: 10.1234/abc'}, {title: 'Fourth', doi: 'https://dx.doi.org/10.1234%2Fabc'}];
    assert.equal(distinctArticles(list).duplicates, 3);
});

test('a late bridge joins earlier title and DOI matches regardless of record order', () => {
    const list = [{title: 'First', doi: '10.1234/a'}, {title: 'Second', doi: '10.1234/b'},
        {title: 'First', doi: '10.1234/b'}, {title: 'Distinct', doi: '10.1234/c'}];
    for (const order of [list, [...list].reverse(), [list[2], list[1], list[3], list[0]]]) {
        assert.equal(distinctArticles(order).articles.length, 2);
        assert.equal(distinctArticles(order).duplicates, 2);
    }
});

test('blank body placeholders and invisible text cannot qualify for the PMC count', () => {
    const art = (blocks) => ({full_text: {sections: [{blocks}]}});
    for (const blocks of [[], [{}], [{type: 'paragraph', content: [{text: '  \u200b '}] }], [{type: 'list', items: []}]]) {
        assert.equal(hasFullText(art(blocks)), false);
    }
    assert.equal(hasFullText(art([{type: 'paragraph', content: [{text: 'Methods and results.'}]}])), true);
});

test('candidate count never certifies real peer review', () => {
    const data = sample();
    const art = data.articles.find(a => a.full_text);
    const list = Array.from({length: 25}, (_, i) => ({...art, title: 'Trial ' + i, doi: '10.1234/' + i, submission_id: 'p' + i, volume: '1', file_extension: 'pdf'}));
    const rows = readiness({...data, articles: list});
    const check = find(rows, 'At least 25 articles independently');
    assert.equal(check.met, null);
    assert.match(find(rows, 'At least 25 candidate').detail, /Peer review and final publication are not verified/);
});

test('a valid checksum or plausible address never proves ISSN registration or public access', () => {
    const data = sample();
    const rows = readiness({...data, journal: {...data.journal, issn: '1234-5679'}},
        {address: 'https://real-journal.org/private/'});
    assert.equal(find(rows, 'An ISSN').met, true);
    assert.equal(find(rows, 'ISSN registered').met, null);
    assert.equal(find(rows, 'A public website').met, true);
    assert.equal(find(rows, 'Website publicly accessible').met, null);
});
