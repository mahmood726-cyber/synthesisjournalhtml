// In a real browser, against the self-contained server: a manager switches the
// whole pipeline on, an author names four reviewers, the editor-in-chief assesses
// without seeing the other report first, the program prepares the article and one
// click publishes it. Everything here is invented; a stand-in plays the model and
// the converters.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {docx, p, h} from './fulltext-docs.mjs';
import {fillStatements} from './ui-statements.mjs';

const PASSWORD = 'a long made-up password';
const TITLE = 'A randomised trial of invented reminders';
const BODY = `Introduction
Blood pressure is often poorly controlled in the invented district studied here [1]. Earlier invented work from the same district suggested that written reminders handed out at the pharmacy counter might help, although that work had no comparison group and followed people for a short while only. We therefore set out to compare reminders sent by telephone message with the usual advice given at the end of a clinic visit.
Methods
Adults were randomly assigned using a computer-generated sequence with opaque envelopes. The trial was registered with ClinicalTrials.gov (NCT00000000). The ethics committee approved the protocol and participants gave informed consent. The primary outcome was systolic pressure after six months. The sample size was calculated for 90% power. The study was open-label. A statistical analysis plan was written. Funding came from an invented grant. Nurses who measured pressure used one validated cuff at every visit and recorded the reading twice after a period of seated rest. Participants who missed a visit were telephoned once and then visited at home by a community worker. Records were kept on paper and entered into a spreadsheet by two clerks who worked apart from one another and compared their entries at the end of each week.
Results
Of 200 participants, 50 of 200 (25%) reached the target. Adverse events were uncommon. The CONSORT flow diagram is shown. The mean fall was 7.4 mmHg [2]. Most missed visits happened during the harvest, when many households were away from town for several weeks, and nearly all of those people returned later in the year.
Discussion
A limitation is the single site. Another is that the clerks knew which group each person was in. The findings may not apply to larger towns, where telephone coverage and pharmacy access differ a good deal from what we found here, and a further trial in several districts would be needed before any programme is changed.
Data availability
Data are available on reasonable request.
Competing interests
The authors declare no competing interests.
References
1. First invented reference. https://doi.org/10.5555/one
2. Second invented reference. https://doi.org/10.5555/two`;
const HEADINGS = /^(Introduction|Methods|Results|Discussion|Data availability|Competing interests|References)$/;
const word = (text) => docx({body: text.split('\n').map((line) => (HEADINGS.test(line) ? h(1, line) : p(line))).join('')});

let folder;
let running;
let model;
let browser;
let manager;
let author;
let rui;
let nina;
const problems = [];
const logged = [];
const shots = process.env.SHOTS_DIR;

/** A separate browser profile, as a separate person's computer */
async function person(base) {
	const context = await browser.newContext({viewport: {width: 1280, height: 900}});
	const page = await context.newPage();
	page.setDefaultTimeout(30000);
	page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	page.on('dialog', (d) => problems.push(`dialog: ${d.message()}`));
	page.on('request', (r) => {
		if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) problems.push(`outside request: ${r.url()}`);
	});
	return page;
}
const heading = (page, name) => page.getByRole('heading', {level: 1, name}).waitFor();
const message = (page, text) => page.locator('#message', {hasText: text}).waitFor();
const shot = (page, name) => shots && page.screenshot({path: path.join(shots, `pipeline-${name}.png`), fullPage: true});
const yes = (page) => page.locator('#yes').click();
const go = async (page, route) => {
	await page.goto(`${running.address}${route}`);
	await page.getByRole('heading', {level: 1}).waitFor();
};
const until = async (what) => {
	for (let i = 0; i < 600; i += 1) {
		if (await what()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`it did not happen\n${logged.join('\n')}`);
};
const rows = (sql, params) => running.data.own(sql, params);
/** Whether nothing reaches past the right edge of a phone */
async function fitsPhone(page, name) {
	await page.setViewportSize({width: 360, height: 800});
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name);
	await page.setViewportSize({width: 1280, height: 900});
}
async function signIn(email) {
	const page = await person(running.address);
	await page.goto(`${running.address}#/sign-in`);
	await page.getByLabel('E-mail address').fill(email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', {name: 'Sign in', exact: true}).click();
	await heading(page, 'To do');
	return page;
}

before(async () => {
	folder = await mkdtemp(path.join(tmpdir(), 'pj-pipeline-ui-'));
	model = createServer((request, response) => {
		request.resume();
		request.on('end', () => {
			response.writeHead(200, {'content-type': 'application/json'});
			response.end(JSON.stringify(request.method === 'GET' ? {data: []} : {choices: [{finish_reason: 'stop',
				message: {content: JSON.stringify({state: 'read', points: []})}}]}));
		});
	});
	await new Promise((resolve) => model.listen(0, '127.0.0.1', resolve));
	await mkdir(path.join(folder, 'data'));
	await writeFile(path.join(folder, 'data', 'rw.csv'), 'Record ID,Title,Author,OriginalPaperDOI,RetractionNature\n'
		+ '1,Unrelated invented work,Some Person,10.5555/zzz,Retraction\n');
	await writeFile(path.join(folder, 'data', 'settings.json'), JSON.stringify({port: 0, screening: {
		retractionWatch: 'rw.csv', model: {url: `http://127.0.0.1:${model.address().port}/v1`, model: 'invented'}}}));
	const pdf = new TextEncoder().encode('%PDF-1.7\nAn invented article\n');
	running = await start({dataDir: path.join(folder, 'data'), log: (line) => logged.push(line), automationEvery: 200,
		converting: {convert: async () => ({bytes: pdf, notes: []}),
			found: async () => ({ghostscript: 'stand-in', libreoffice: 'stand-in'})}});
	await writeFile(path.join(folder, 'right.docx'), word(BODY));
	await writeFile(path.join(folder, 'right-blind.docx'), word(`${BODY}\n`));
	const site = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};
	const owner = site();
	await owner.auth.setup({journal: 'Journal of Invented Pipelines', slug: 'pipe', review_model: 'double_anonymous',
		email: 'manager@example.org', password: PASSWORD});
	const [{id: journal}] = await owner.store.select('journals', {slug: 'pipe'});
	for (const [name, email, role] of [['Ada', 'ada@ada.example', 'author'], ['Rui Reviewer', 'rui@rui.example', 'reviewer'],
		['Nina Named', 'nina@nina.example', 'author']]) {
		const {link} = await owner.auth.invite(email, {role, name});
		const joined = site();
		await joined.auth.accept(link.split('#/link/')[1], PASSWORD);
		if (role === 'reviewer') {
			rui = joined;
			await joined.store.rpc('set_expertise', {p_journal: journal, p_user: joined.auth.user().id,
				p_keywords: ['hypertension']});
		}
	}
	browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL ?? 'msedge'});
	if (shots) await mkdir(shots, {recursive: true});
});
after(async () => {
	await browser?.close();
	await running?.close();
	model?.closeAllConnections();
	model?.close();
	if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
});

test('one action switches the pipeline on, and what is missing is listed', async () => {
	manager = await signIn('manager@example.org');
	await go(manager, '#/editor/automation');
	await manager.getByRole('button', {name: 'Switch the whole pipeline on'}).click();
	await yes(manager);
	await message(manager, 'Switched on.');
	await manager.getByText('Outgoing e-mail is not set up').waitFor();
	await manager.getByText('No editor-in-chief is named').waitFor();
	await manager.getByLabel('Editor-in-chief who assesses every manuscript').selectOption({index: 1});
	await manager.getByLabel('Licence for published articles').fill('CC BY 4.0');
	await manager.getByLabel('Year of the first volume').fill('2024');
	await manager.getByRole('button', {name: 'Save automatic steps'}).click();
	await message(manager, 'Automatic steps saved.');
	assert.equal(await manager.getByText('No editor-in-chief is named').count(), 0);
	await shot(manager, '1-switches');
	await fitsPhone(manager, 'switches');
});

test('an author cannot send without naming four people', async () => {
	author = await signIn('ada@ada.example');
	await go(author, '#/author/new');
	await author.getByLabel('Title').fill(TITLE);
	await author.getByLabel('Abstract').fill('Of 200 participants, 25% reached the target and pressure fell by 7.4 mmHg.');
	await author.getByLabel('Keywords (optional)').fill('hypertension');
	await author.getByLabel('Your name as it should appear').fill('Ada Author');
	await author.getByLabel('Competing interests').fill('None');
	await fillStatements(author);
	await author.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'right.docx'));
	await author.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'right-blind.docx'));
	await author.getByRole('group', {name: 'Please confirm'}).locator('input[type="checkbox"]').check();
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await message(author, 'name four people');
	for (const [i, who] of ['nina', 'omar', 'pia', 'quin'].entries()) {
		await author.getByLabel(`Name of reviewer ${i + 1}`).fill(`Dr ${who}`);
		await author.getByLabel(`E-mail of reviewer ${i + 1}`).fill(`${who}@${who}.example`);
	}
	await shot(author, '2-nominees');
	await fitsPhone(author, 'nominees');
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await yes(author);
	await message(author, 'Submitted.');
});

test('a person who was named joins by their own choice', async () => {
	nina = await signIn('nina@nina.example');
	await nina.getByRole('button', {name: 'Join the reviewers'}).click();
	await message(nina, 'You are on the reviewer list.');
	assert.equal(await nina.getByRole('button', {name: 'Join the reviewers'}).count(), 0);
});

test('the editor-in-chief assesses before seeing the other report', async () => {
	await until(async () => (await rows('select 1 from public.review_assignments')).length === 1);
	const [{id: assignment, reviewer_id: who}] = await rows('select id, reviewer_id from public.review_assignments');
	assert.equal(who, rui.auth.user().id);
	await rui.store.rpc('respond_to_invitation', {p_assignment: assignment, p_accept: true});
	await rui.store.rpc('submit_review', {p_assignment: assignment, p_to_author: 'A sound invented study.',
		p_to_editor: '', p_recommendation: 'accept'});
	await go(manager, '#/editor');
	await manager.reload();
	await manager.getByRole('link', {name: TITLE}).click();
	await manager.getByText('hidden from you until you save your assessment').waitFor();
	assert.equal(await manager.getByText('A sound invented study.').count(), 0);
	await manager.getByLabel('Your recommendation').selectOption('accept');
	await manager.getByLabel('Your comments for the authors').fill('The invented trial is clearly reported.');
	await shot(manager, '3-assessment');
	await manager.getByRole('button', {name: 'Save assessment'}).click();
	await yes(manager);
	await message(manager, 'Assessment saved.');
	// Said to be ready to publish only once there is a file for readers
	await manager.getByRole('heading', {name: /^(Every report is content|Ready to publish)$/}).waitFor();
});

test('the program prepares the article, the author is asked about the proof, and one click publishes', async () => {
	await until(async () => (await rows('select 1 from public.preparations')).length === 1);
	await go(author, '#/author');
	await author.reload();
	await author.getByRole('link', {name: TITLE}).click();
	await author.getByRole('link', {name: 'Open the proof'}).waitFor();
	await author.getByRole('link', {name: 'Open the proof'}).click();
	await author.getByRole('heading', {level: 1, name: 'Proof 1'}).waitFor();
	await author.getByRole('button', {name: /approve/i}).first().waitFor();
	await manager.reload();
	const ready = manager.locator('#ready');
	await ready.getByLabel('Reason for publishing without').fill('The invented authors agreed by telephone.');
	assert.equal(await ready.getByLabel('Licence').inputValue(), 'CC BY 4.0');
	await shot(manager, '4-ready');
	await fitsPhone(manager, 'ready');
	await ready.getByRole('button', {name: 'Accept and publish'}).click();
	await yes(manager);
	await message(manager, 'Published.');
	const [article] = await rows('select elocation_id, volume, licence from public.articles');
	assert.ok(article.elocation_id.startsWith('e'));
});

test('no script errors, warnings or requests to other places', () => {
	assert.deepEqual(problems, []);
	assert.deepEqual(logged.filter((line) => /could not|failed/i.test(line)), []);
});
