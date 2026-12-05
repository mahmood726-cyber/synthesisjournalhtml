// Crawlers read robots.txt and sitemap.xml at the root of the address: the server must answer there.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../server/main.mjs';

let running;
let folder;
before(async () => {
	folder = await mkdtemp(path.join(tmpdir(), 'pj-disc-'));
	running = await start({dataDir: folder, port: 0, log: () => {}});
});
after(async () => {
	await running.close();
	await rm(folder, {recursive: true, force: true, maxRetries: 5});
});
const get = (route) => new Promise((resolve, reject) => {
	const url = new URL(running.address);
	httpRequest({host: url.hostname, port: url.port, path: route, method: 'GET', headers: {host: url.host}}, (res) => {
		let text = '';
		res.on('data', (part) => (text += part));
		res.on('end', () => resolve({status: res.statusCode, headers: res.headers, text}));
	}).on('error', reject).end();
});

test('robots.txt at the root lets crawlers into the journal, keeps them out of the API and names the sitemap', async () => {
	const {status, text, headers} = await get('/robots.txt');
	assert.equal(status, 200);
	assert.match(headers['content-type'], /text\/plain/);
	assert.match(text, /^User-agent: \*$/m);
	assert.match(text, /^Allow: \/journal\/$/m);
	assert.match(text, /^Disallow: \/api\/$/m);
	assert.match(text, /^Sitemap: https?:\/\/[^\s]+\/journal\/sitemap\.xml$/m);
});

test('sitemap.xml at the root sends crawlers to the journal’s sitemap with a permanent redirect', async () => {
	const {status, headers} = await get('/sitemap.xml');
	assert.equal(status, 301);
	assert.equal(headers.location, '/journal/sitemap.xml');
});
