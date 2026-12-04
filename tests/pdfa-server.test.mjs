// The PDF/A route of the running journal: only staff may use it, it works on the journal's own stored files,
// and what it cannot convert comes back as a reason, never as a file. The real conversion runs only where
// Ghostscript is installed.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../server/main.mjs';
import {converters} from '../server/pdfa.mjs';
import {runProgram} from '../server/pmc-check.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const PASSWORD = 'a long made-up password';
const quiet = () => {};
let folder;
let running;
let manager;
let place;
const visitor = (address) => {
	const kept = new Map();
	const storage = browserStorage(() => ({getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}));
	return createServerSite({base: address.replace(/\/$/, ''), storage});
};
const tools = await converters({run: runProgram}).catch(() => ({}));

async function realPdf(words) {
	const dir = await mkdtemp(path.join(tmpdir(), 'pdfa-srv-'));
	try {
		await writeFile(path.join(dir, 't.ps'), `%!PS\n/Helvetica findfont 24 scalefont setfont 72 700 moveto (${words}) show showpage\n`);
		await runProgram('gs', ['-q', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pdfwrite', `-sOutputFile=${path.join(dir, 'in.pdf')}`, path.join(dir, 't.ps')]);
		return new Uint8Array(await readFile(path.join(dir, 'in.pdf')));
	} finally {
		await rm(dir, {recursive: true, force: true});
	}
}
async function stored(bytes) {
	const [journal] = await manager.store.select('journals', {slug: 'test'});
	const paper = await manager.store.rpc('create_submission', {p_journal: journal.id, p_title: 'A paper', p_abstract: 'Abstract',
		p_author_name: 'Ada Author', p_coauthors: '[]'});
	const at = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'});
	await manager.store.upload(at, bytes);
	return at;
}

describe('PDF/A on the running journal', () => {
	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-pdfa-'));
		running = await start({dataDir: path.join(folder, 'main'), port: 0, log: quiet});
		manager = visitor(running.address);
		await manager.auth.setup({journal: 'Test Journal', slug: 'test', review_model: 'double_anonymous',
			email: 'manager@example.org', password: PASSWORD});
		place = await stored(new TextEncoder().encode('%PDF-1.7\nnot really a document\n'));
	});
	after(async () => {
		await running.close();
		await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});

	test('a stranger cannot ask for the status or a conversion', async () => {
		const stranger = visitor(running.address);
		await assert.rejects(stranger.auth.pdfa.status(), /sign in|not allowed/i);
		await assert.rejects(stranger.auth.pdfa.convert(place), /sign in|not allowed/i);
	});

	test('staff are told which converters the server has', async () => {
		const found = await manager.auth.pdfa.status();
		assert.equal(typeof found.ready, 'boolean');
		assert.equal(typeof found.word, 'boolean');
		assert.equal(typeof found.validator, 'boolean');
	});

	test('a file that is not a good PDF comes back as a reason, not a file', async () => {
		const answer = await manager.auth.pdfa.convert(place);
		assert.equal(answer.ok, false);
		assert.ok(answer.message.length > 5);
		assert.equal(answer.bytes, undefined);
	});

	test('a path that is not a stored file, or is far too long, is refused', async () => {
		await assert.rejects(manager.auth.pdfa.convert('nobody/nothing.pdf'), /not allowed|missing|not a file place/);
		await assert.rejects(manager.auth.pdfa.convert('x'.repeat(400)), /not understood/);
		await assert.rejects(manager.auth.pdfa.convert(''), /not understood/);
	});

	test('a real PDF comes back as PDF/A', {skip: tools.ghostscript ? false : 'Ghostscript is not installed here'}, async () => {
		const good = await stored(await realPdf('Served words'));
		const answer = await manager.auth.pdfa.convert(good);
		assert.equal(answer.ok, true, answer.message);
		const text = new TextDecoder('latin1').decode(answer.bytes);
		assert.match(text, /pdfaid:part=['"]2['"]/);
		assert.match(text, /GTS_PDFA/);
		if (tools.verapdf) assert.equal(answer.validated, true);
	});
});
