// NLM's checks over every published article. Here stand-ins take the place of
// xsltproc, xmllint and NLM's files. With PMC_DATA set to a journal data folder in
// which "pmc-tools" has run, the last test uses the real ones (on GitHub).
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, mkdir, writeFile, readFile, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {checkXml, checkPublished, fetchTools, publishedFiles, reported, toolsFolder, toolsFound,
	TOOL_FILES} from '../server/pmc-check.mjs';

const PASSWORD = 'a long made-up password';
let folder;
before(async () => (folder = await mkdtemp(path.join(tmpdir(), 'pj-pmc-test-'))));
after(() => rm(folder, {recursive: true, force: true, maxRetries: 5}));

/** Puts files where the fetched ones would lie */
async function placed(dataDir) {
	const tools = toolsFolder(dataDir);
	await mkdir(path.join(tools, 'style', 'nlm-style-x'), {recursive: true});
	await mkdir(path.join(tools, 'jats', 'JATS-Publishing-1-3-MathML2-DTD'), {recursive: true});
	await writeFile(path.join(tools, 'style', 'nlm-style-x', 'nlm-stylechecker.xsl'), 'stand-in');
	await writeFile(path.join(tools, 'jats', 'JATS-Publishing-1-3-MathML2-DTD', 'JATS-journalpublishing1-3.dtd'), 'stand-in');
}

/** xsltproc and xmllint: what each says about a file is decided by its words */
const programs = (calls = []) => async (program, args) => {
	calls.push([program, ...args]);
	if (args[0] === '--version') return {code: 0, stdout: '', stderr: ''};
	const file = args.at(-1);
	const xml = await readFile(file, 'utf8');
	if (program === 'xmllint') {
		return xml.includes('NOT-VALID') ? {code: 3, stdout: '', stderr: `${file}:3: element article: validity error\n`}
			: {code: 0, stdout: '', stderr: ''};
	}
	if (xml.includes('BREAKS')) return {code: 6, stdout: '', stderr: 'broke'};
	const added = xml.includes('FAULTY')
		? '<error>year check: &lt;year&gt; must be four digits <tlink target="x">(Tagging Guidelines)</tlink></error>'
			+ '<warning>kwd check: &#x201C;few&#8221;</warning>' : '';
	await writeFile(args[args.indexOf('-o') + 1], `<article>${added}</article>`);
	return {code: 0, stdout: '', stderr: ''};
};

describe('the checks', () => {
	test('say what the Style Checker wrote, in plain words', () => {
		assert.deepEqual(reported('<article><error>a check: &lt;x&gt; &amp;&#32;y <tlink target="u">(Guide)</tlink></error>'
			+ '<warning id="1">w</warning></article>'), {errors: ['a check: <x> & y'], warnings: ['w']});
		assert.deepEqual(reported('<article/>'), {errors: [], warnings: []});
	});

	test('judge each file on its own, run without the network, and never pass what did not run', async () => {
		const data = path.join(folder, 'one');
		await placed(data);
		const calls = [];
		const run = programs(calls);
		const tools = await toolsFound(data, {run});
		assert.equal(tools.ready, true, tools.why.join());
		const results = await checkXml([{name: 'good.xml', xml: '<article/>'}, {name: 'bad.xml', xml: '<article>FAULTY NOT-VALID</article>'},
			{name: 'broken.xml', xml: '<article>BREAKS</article>'}], tools, {run});
		const [good, bad, broken] = results;
		assert.deepEqual([good.valid, good.errors, good.failed], [true, [], null]);
		assert.equal(bad.valid, false);
		assert.match(bad.invalid[0], /^bad\.xml:3: element article/);
		assert.deepEqual(bad.errors, ['year check: <year> must be four digits']);
		assert.deepEqual(bad.warnings, ['kwd check: “few”']);
		assert.match(broken.failed, /did not finish/);
		for (const call of calls.filter((c) => c[1] !== '--version')) assert.ok(call.includes('--nonet'), call.join(' '));
		// Nothing is written among the fetched files
		assert.deepEqual(await readdir(tools.dtd), ['JATS-journalpublishing1-3.dtd']);
	});

	test('say what is lacking and what to do', async () => {
		const bare = await toolsFound(path.join(folder, 'nothing'), {run: async () => {
			throw Object.assign(new Error('no'), {code: 'ENOENT'});
		}});
		assert.equal(bare.ready, false);
		assert.match(bare.why.join(' '), /lacks xsltproc and xmllint/);
		assert.match(bare.why.join(' '), /pmc-tools/);
	});

	test('fetch only the expected files, and keep the old ones when a fetch is refused', async () => {
		const data = path.join(folder, 'fetching');
		const bytes = Buffer.from('an archive');
		const files = TOOL_FILES.map((f) => ({...f, sha256: createHash('sha256').update(bytes).digest('hex')}));
		const asked = [];
		const fetch = async (url) => {
			asked.push(url);
			return new Response(bytes);
		};
		const unpack = async (program, args) => {
			await writeFile(path.join(args.at(-1), `${program}.txt`), 'unpacked');
			return {code: 0};
		};
		await fetchTools(data, {fetch, run: unpack, files, log: () => {}});
		assert.ok(asked.every((url) => new URL(url).hostname.endsWith('.nih.gov') && url.startsWith('https://')), asked.join());
		assert.deepEqual((await readdir(toolsFolder(data))).sort(), ['jats', 'style']);
		await assert.rejects(fetchTools(data, {fetch: async () => new Response('something else'), run: unpack, files,
			log: () => {}}), /not the expected file/);
		await assert.rejects(fetchTools(data, {fetch: async () => new Response('', {status: 503}), run: unpack, files,
			log: () => {}}), /answered 503/);
		assert.deepEqual((await readdir(toolsFolder(data))).sort(), ['jats', 'style']);
		assert.deepEqual(await readdir(data), ['pmc-tools']);
		for (const file of TOOL_FILES) assert.match(file.sha256, /^[0-9a-f]{64}$/);
	});
});

describe('a journal on the server', () => {
	let running;
	let manager;
	let author;
	let journal;

	const visitor = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};

	before(async () => {
		running = await start({dataDir: process.env.PMC_DATA || path.join(folder, 'journal'), port: 0, log: () => {}});
		manager = visitor();
		await manager.auth.setup({journal: 'Checked Journal', slug: 'checked', review_model: 'open',
			email: 'manager@example.org', password: PASSWORD});
		[journal] = await manager.store.select('journals', {slug: 'checked'});
		const {link} = await manager.auth.invite('author@example.org');
		author = visitor();
		await author.auth.accept(link.split('#/link/')[1], PASSWORD);
		for (const [source, title] of [['one', 'A first made-up article'], ['two', 'A second made-up article']]) {
			await manager.store.rpc('import_prepare', {p_journal: journal.id, p_source_id: source, p_extension: null});
			await manager.store.rpc('import_article', {p_journal: journal.id, p_source_id: source,
				p_details: JSON.stringify({title, abstract: 'Made up.', published: '2025-03-01', volume: '1', first_page: '1',
					authors: [{name: 'Ada Author'}]})});
		}
	});
	after(() => running.close());

	test('only its managers and editors may run the check', async () => {
		for (const person of [author, visitor()]) {
			await assert.rejects(person.auth.pmc.check(), /not allowed|sign in/);
			await assert.rejects(person.auth.pmc.status(), /not allowed|sign in/);
		}
		await assert.rejects(manager.auth.pmc.check({language: 'EN; rm'}), /not understood/);
		const status = await manager.auth.pmc.status();
		if (!process.env.PMC_DATA) {
			assert.equal(status.ready, false);
			assert.equal((await manager.auth.pmc.check()).ready, false);
		}
	});

	test('every published article is made into its file and checked', async () => {
		const made = await publishedFiles(running.data);
		assert.deepEqual(made.map((f) => f.title), ['A first made-up article', 'A second made-up article']);
		assert.ok(made.every((f) => f.xml.includes('<article') && f.name.endsWith('.xml')));
		// An article without full text lacks what PubMed Central requires, and is not called clean
		assert.match(made[0].missing.join(' '), /no full text/);
		if (process.env.PMC_DATA) return;
		await placed(running.data.dataDir);
		const found = await checkPublished(running.data, {run: programs()});
		assert.equal(found.ready, true);
		assert.deepEqual([found.files.length, found.clean], [2, 0]);
		assert.ok(found.files.every((f) => !f.xml && f.valid && !f.errorCount && f.missing.length));
	});

	test('the real programs pass a complete sample and name the faults of a faulty one',
		{skip: !(process.env.PMC_DATA && process.env.PMC_SAMPLES)}, async () => {
			const tools = await toolsFound(running.data.dataDir);
			const sample = async (name) => ({name, xml: await readFile(path.join(process.env.PMC_SAMPLES, name), 'utf8')});
			const [full, faulty] = await checkXml([await sample('jats-full.xml'), await sample('jats-names.xml')], tools);
			assert.deepEqual([full.failed, full.valid, full.errors], [null, true, []], full.invalid.join());
			assert.equal(faulty.failed, null);
			assert.ok(faulty.errors.some((e) => /contrib content check/.test(e)), faulty.errors.join('\n'));
		});

	test('the real programs read every file', {skip: !process.env.PMC_DATA}, async () => {
		const found = await checkPublished(running.data);
		assert.equal(found.ready, true, found.why?.join());
		assert.equal(found.files.length, 2);
		for (const file of found.files) {
			assert.equal(file.failed, null, file.name);
			console.log(file.name, {valid: file.valid, errors: file.errors, invalid: file.invalid, warnings: file.warnings});
		}
	});
});
