import {test} from 'node:test';
import assert from 'node:assert/strict';
import {linkMentions} from '../app/fulltext/link.js';
import {validateFullText} from '../app/fulltext/model.js';

const base = (content) => ({version: 1, acknowledgements: null,
	references: [{id: 'r1', text: 'First reference, long enough.', doi: null, pmid: null},
		{id: 'r2', text: 'Second reference, long enough.', doi: null, pmid: null},
		{id: 'r3', text: 'Third reference, long enough.', doi: null, pmid: null}],
	sections: [{id: 's1', title: 'Results', level: 1, blocks: [
		{type: 'paragraph', content},
		{type: 'table', id: 't1', label: 'Table 1', caption: [{text: 'A table'}], head: [[{content: [{text: 'a'}], colspan: 1, rowspan: 1}]], body: [], notes: []},
		{type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'A figure'}], alt: 'x', file: null, width: null, height: null}]}]});

test('figures, tables and bracketed numbers become links, and the result is still sound', () => {
	const {fullText, linked} = linkMentions(base([{text: 'As Figure 1 and Table 1 show [1, 3], also [2]–[3] and [1–2].', bold: true}]));
	assert.deepEqual(validateFullText(fullText), []);
	const kinds = fullText.sections[0].blocks[0].content.map((i) => (i.ref ? `ref:${i.ref}` : i.cite ? `cite:${i.cite}` : 'text'));
	assert.deepEqual(kinds, ['text', 'ref:g001', 'text', 'ref:t1', 'text', 'cite:r1,r3', 'text', 'cite:r2', 'text', 'cite:r3', 'text', 'cite:r1,r2', 'text']);
	assert.equal(fullText.sections[0].blocks[0].content[0].bold, true, 'the style is kept');
	assert.deepEqual(linked, {mentions: 2, citations: 4});
});

test('what does not match exactly is left as typed', () => {
	const {fullText, linked} = linkMentions(base([{text: 'Table 10, Figure 12, [9], [1, 9], tables, [0] and Figure 1a.'}]));
	assert.equal(fullText.sections[0].blocks[0].content.length, 1);
	assert.deepEqual(linked, {mentions: 0, citations: 0});
});

test('the original is not changed, and a link in the text is left alone', () => {
	const original = base([{text: 'See Table 1', link: 'https://example.org/'}]);
	const before = JSON.stringify(original);
	const {linked} = linkMentions(original);
	assert.equal(JSON.stringify(original), before);
	assert.equal(linked.mentions, 0);
});
