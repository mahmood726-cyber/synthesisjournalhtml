// The published peer-review policy must say what the pipeline does, as it is set
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {policiesOf, ownKey} from '../app/policies.js';

const ALL = {checks: true, returns: true, invites: true, external: 1, assessment: true, release: true,
	nominations: true, approval: true};
const said = (pipeline, about = {}, review_model = 'double_anonymous') => policiesOf({name: 'Journal of Inventions',
	review_model, pipeline, about}).find((p) => p.id === 'peer-review').text;

describe('the peer-review policy', () => {
	test('is unchanged where the journal does nothing by itself', () => {
		const text = said({});
		assert.match(text, /An editor first checks/);
		assert.match(text, /at least two reviewers/);
		assert.doesNotMatch(text, /automated|editor-in-chief’s|automatically/i);
	});

	test('says who assesses, who is anonymous and what happens by itself', () => {
		const text = said(ALL);
		assert.match(text, /assessed by the editor-in-chief and by one further reviewer\./);
		assert.match(text, /editor-in-chief knows who the authors are/);
		assert.match(text, /may also decide/);
		assert.match(text, /not anonymous/);
		assert.match(text, /other reviewers are not told who the authors are/);
		assert.match(text, /sent back to the authors by itself/);
		assert.match(text, /no editor has decided yet/);
		assert.match(text, /name four people/);
		assert.match(text, /approves each new reviewer/);
		assert.match(text, /No manuscript is accepted or rejected by an automated system/);
		assert.doesNotMatch(text, /at least two reviewers/);
	});

	test('follows each setting', () => {
		const text = said({checks: true, external: 2, assessment: false, returns: false, invites: false,
			release: false, nominations: false, approval: false});
		assert.match(text, /at least 2 reviewers/);
		assert.match(text, /An editor sees what they find/);
		assert.doesNotMatch(text, /editor-in-chief|sent to the authors automatically|name four|invited automatically/);
		assert.match(text, /No manuscript is accepted or rejected by an automated system/);
		assert.match(said(ALL, {}, 'single_anonymous'), /other reviewers know who the authors are/);
		assert.doesNotMatch(said(ALL, {}, 'open'), /not told who/);
	});

	test('adds what the system does to a journal’s own words, which cannot hide it', () => {
		const text = said(ALL, {[ownKey('peer-review')]: 'Our own invented words.'});
		assert.match(text, /^Our own invented words\./);
		assert.match(text, /assessed by the editor-in-chief/);
		assert.equal(said({}, {[ownKey('peer-review')]: 'Our own invented words.'}), 'Our own invented words.');
	});
});
