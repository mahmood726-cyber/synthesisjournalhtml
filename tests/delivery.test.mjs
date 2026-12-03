import {test} from 'node:test';
import assert from 'node:assert/strict';
import {delivery, deliveryText} from '../app/xml/delivery.js';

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
