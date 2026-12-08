// Small things of everyday use
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {journalLink, handSent} from '../app/letters.js';

const at = (url) => new URL(url);

test('a message sent by hand carries the journal’s address', () => {
	const here = at('https://journal.example/app/?a=1#/manage');
	// The address the server was set up with comes first
	assert.equal(journalLink({address: 'https://public.example/j', served: true, here, site: 'https://site.example/'}),
		'https://public.example/j/#/todo');
	assert.equal(journalLink({served: true, here, site: 'https://site.example/'}), 'https://journal.example/app/#/todo');
	// An address only this computer can open is no use to anybody else
	for (const own of ['http://localhost:9000/', 'http://127.0.0.1:9000/', 'http://[::1]:9000/']) {
		assert.equal(journalLink({served: true, here: at(own), site: 'https://site.example/'}), 'https://site.example/');
		assert.equal(journalLink({served: true, here: at(own), site: null}), '');
	}
	// The browser demonstration has no accounts to sign in to
	assert.equal(journalLink({served: false, here, site: null}), '');
	assert.equal(handSent('Please review.', 'Test Journal', 'https://x.example/#/todo'),
		'Please review.\n\nTest Journal\nhttps://x.example/#/todo\n');
	assert.equal(handSent('Please review.', 'Test Journal', ''), 'Please review.\n\nTest Journal\n');
});
