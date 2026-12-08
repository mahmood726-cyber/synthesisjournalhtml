import {test} from 'node:test';
import assert from 'node:assert/strict';
import {delivery, deliveryText, toDeliver, overdueText} from '../app/xml/delivery.js';

const now = new Date('2026-12-03T10:00:00Z');

test('the deadline is four weeks after publication, in UTC days', () => {
	assert.equal(delivery('2026-11-05T23:59:00Z', '', now).due, '2026-12-03');
	assert.equal(delivery('2026-11-05T23:59:00Z', '', now).state, 'due-soon');
	assert.equal(delivery('2026-11-05T23:59:00Z', '', now).days, 0);
});
test('open, due soon, overdue', () => {
	assert.equal(delivery('2026-11-25', '', now).state, 'open');
	assert.equal(delivery('2026-11-10', '', now).state, 'due-soon');
	const late = delivery('2026-10-01', '', now);
	assert.equal(late.state, 'overdue');
	assert.match(deliveryText(late), /^Overdue by 35 days; was due 2026-10-29/);
});
test('a recorded delivery settles it, on time or late', () => {
	assert.equal(delivery('2026-10-01', '2026-10-29', now).state, 'sent');
	const late = delivery('2026-10-01', '2026-11-02', now);
	assert.equal(late.state, 'sent-late');
	assert.equal(late.days, 4);
	assert.match(deliveryText(late), /4 days after/);
});
test('a bad sent date is ignored; a bad publication date gives nothing', () => {
	assert.equal(delivery('2026-10-01', 'tomorrow', now).state, 'overdue');
	assert.equal(delivery('not a date', '', now), null);
	assert.equal(deliveryText(null), 'No publication date.');
});
test('notices are owed to PubMed Central as the articles are, and are counted apart', () => {
	const articles = [{submission_id: 'a1', published_at: '2026-09-01'}, {submission_id: 'a2', published_at: '2026-11-30'}];
	const notices = [{id: 'n1', submission_id: 'a1', kind: 'correction', published_at: '2026-10-01'},
		{id: 'n2', submission_id: 'a2', kind: 'retraction', published_at: '2026-12-01'},
		{id: 'n3', submission_id: 'elsewhere', kind: 'correction', published_at: '2026-01-01'}];
	const items = toDeliver(articles, notices);
	assert.deepEqual(items.map((i) => i.key), ['a1', 'notice.n1', 'a2', 'notice.n2']);
	assert.equal(overdueText(items, () => '', now).text, '1 article and 1 notice past the four-week delivery deadline with no delivery recorded.');
	assert.equal(overdueText(items, (i) => (i.notice ? '2026-10-02' : ''), now).text,
		'1 article past the four-week delivery deadline with no delivery recorded.');
	assert.equal(overdueText(items, () => '2026-10-02', now).late, 0);
});
