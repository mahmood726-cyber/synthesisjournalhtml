// A test file that is not named correctly in package.json is silently not run. This keeps every name real,
// every name once, and every test file on disk named in some script.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync} from 'node:fs';

const root = new URL('../', import.meta.url);
const scripts = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).scripts;
const named = (script) => String(script).split(/\s+/).filter((token) => /^tests\//.test(token));

test('every test named in a script exists, and is named once in it', () => {
	for (const [name, script] of Object.entries(scripts)) {
		const files = named(script);
		for (const file of files) assert.ok(existsSync(new URL(file, root)), `${name} names ${file}, which does not exist`);
		const twice = files.filter((file, i) => files.indexOf(file) !== i);
		assert.deepEqual(twice, [], `${name} names a test twice`);
	}
});

test('no name has been run into the next one, and every test file on disk is in a script', () => {
	for (const script of Object.values(scripts)) {
		assert.doesNotMatch(String(script), /\.mjstests\//, 'two test names are joined');
	}
	const all = Object.values(scripts).join(' ');
	const missing = readdirSync(new URL('tests/', root)).filter((f) => /\.test\.mjs$/.test(f)).filter((f) => !all.includes(`tests/${f}`));
	assert.deepEqual(missing, [], 'these test files are in no script, so they never run');
});
