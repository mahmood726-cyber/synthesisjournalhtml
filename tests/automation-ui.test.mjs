// In a real browser, against the self-contained server: a manager switches the
// automatic steps on; an author sends a manuscript with a promise to review; the
// checks return it; the author answers, corrects it and sends it again; it
// passes and a reviewer finds the invitation; an editor overrules; and the
// browser demo says that it cannot do any of this. The "model" is a stand-in on a
// port of this computer, and every person and manuscript is invented.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server/main.mjs';
import {serve} from '../scripts/serve.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {PLEDGE} from '../app/statements.js';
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
let reviewer;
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
const shot = (page, name) => shots && page.screenshot({path: path.join(shots, `automation-${name}.png`), fullPage: true});
const yes = (page) => page.locator('#yes').click();
const checks = (page) => page.locator('#checks');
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
const stateIs = (wanted) => until(async () => (await rows(`select st.state from public.screening_states st
	join public.submissions s on s.id = st.submission_id and s.round = st.round where s.title = $1`, [TITLE]))[0]?.state === wanted);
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
	folder = await mkdtemp(path.join(tmpdir(), 'pj-automation-ui-'));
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
	running = await start({dataDir: path.join(folder, 'data'), log: (line) => logged.push(line), automationEvery: 200});
	await writeFile(path.join(folder, 'wrong.docx'), word(BODY.replace('(25%)', '(35%)')));
	await writeFile(path.join(folder, 'wrong-blind.docx'), word(`${BODY.replace('(25%)', '(35%)')}\n`));
	await writeFile(path.join(folder, 'right.docx'), word(BODY));
	await writeFile(path.join(folder, 'right-blind.docx'), word(`${BODY}\n`));
	await writeFile(path.join(folder, 'paper.pdf'), '%PDF-1.7 invented');
	// The accounts are made through the interface the screens use
	const site = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};
	const owner = site();
	await owner.auth.setup({journal: 'Journal of Automatic Trials', slug: 'auto', review_model: 'double_anonymous',
		email: 'manager@example.org', password: PASSWORD});
	const [{id: journal}] = await owner.store.select('journals', {slug: 'auto'});
	for (const [name, email, role] of [['Ada', 'ada@ada.example', 'author'], ['Rui Reviewer', 'rui@rui.example', 'reviewer']]) {
		const {link} = await owner.auth.invite(email, {role, name});
		const joined = site();
		await joined.auth.accept(link.split('#/link/')[1], PASSWORD);
		if (role === 'reviewer') {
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

test('the manager switches the automatic steps on, all of which start off', async () => {
	manager = await signIn('manager@example.org');
	await go(manager, '#/editor/automation');
	await heading(manager, 'Automatic steps');
	await manager.getByText('Off. The journal works as it always has.').waitFor();
	assert.equal(await manager.locator('#main input[type="checkbox"]').count(), 0);
	await manager.getByRole('button', {name: 'Switch the automatic steps on'}).click();
	await yes(manager);
	await message(manager, 'Automatic steps are on.');
	const box = (name) => manager.getByRole('checkbox', {name});
	for (const name of [/^Return failing papers/, /^Invite reviewers/, /^Send a rule problem/]) {
		assert.equal(await box(name).isChecked(), false, String(name));
	}
	const points = () => manager.getByLabel('A language model’s points');
	assert.equal(await points().inputValue(), 'advice');
	assert.equal(await box(/^Require a Word/).isChecked(), true);
	await manager.getByText('The checks cannot read the text of a PDF').waitFor();
	await manager.getByText('Automatic e-mail is off').waitFor();
	await box(/^Return failing papers/).check();
	await box(/^Invite reviewers/).check();
	await manager.getByLabel('Reviewers invited for each manuscript').fill('1');
	await points().selectOption('hold');
	await points().selectOption('advice');
	await manager.getByRole('button', {name: 'Save automatic steps'}).click();
	await message(manager, 'Automatic steps saved.');
	assert.deepEqual(await rows('select model_advice, model_returns from public.automation'),
		[{model_advice: true, model_returns: false}]);
	await until(async () => {
		await go(manager, '#/editor/automation');
		await manager.reload();
		await heading(manager, 'Automatic steps');
		return (await manager.getByText('The language model on the server answers.').count()) === 1;
	});
	await shot(manager, '1-switches');
	await fitsPhone(manager, 'switches');
});

test('an author is asked for a Word file and one promise, in the one list to confirm', async () => {
	author = await signIn('ada@ada.example');
	await go(author, '#/author/new');
	await author.getByText('cannot read the text of a PDF').first().waitFor();
	assert.equal(await author.locator('input[name="manuscript"]').getAttribute('accept'), '.docx,.txt');
	const list = author.getByRole('group', {name: 'Please confirm'});
	assert.equal(await list.locator('input[type="checkbox"]').count(), 1);
	await list.getByText(PLEDGE).waitFor();
	await author.getByLabel('Title').fill(TITLE);
	await author.getByLabel('Abstract').fill('Of 200 participants, 25% reached the target and pressure fell by 7.4 mmHg.');
	await author.getByLabel('Keywords (optional)').fill('hypertension, reminders');
	assert.equal(await author.getByLabel('Subjects you can review (optional)').inputValue(), 'hypertension, reminders');
	await author.getByLabel('Your name as it should appear').fill('Ada Author');
	await author.getByLabel('Competing interests').fill('None');
	await fillStatements(author);
	await author.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'paper.pdf'));
	await author.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'wrong-blind.docx'));
	await list.locator('input[type="checkbox"]').check();
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await message(author, 'cannot read a PDF');
	await author.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'wrong.docx'));
	await shot(author, '2-before-sending');
	await fitsPhone(author, 'new submission');
	await author.getByRole('button', {name: 'Check and submit'}).click();
	await yes(author);
	await message(author, 'Submitted.');
});

test('the checks return it, with the passages, and nothing is rejected', async () => {
	await stateIs('returned');
	await go(author, '#/author');
	await author.reload();
	await author.getByText('Returned for correction').first().waitFor();
	await author.getByRole('link', {name: TITLE}).click();
	await checks(author).getByText('Nothing has been rejected').first().waitFor();
	await checks(author).getByRole('listitem').filter({hasText: '35%'}).first().waitFor();
	assert.equal(await checks(author).getByRole('button', {name: 'Send to an editor without a new version'}).count(), 1);
	await shot(author, '3-returned');
	await fitsPhone(author, 'returned');
	// Saying nothing under any point sends nothing
	await checks(author).getByRole('button', {name: 'Send to an editor without a new version'}).click();
	await message(author, 'why it does not apply');
});

test('corrected and sent again, it passes and the reviewer is invited', async () => {
	await author.locator('input[name="manuscript"]').setInputFiles(path.join(folder, 'right.docx'));
	await author.locator('input[name="anonymised"]').setInputFiles(path.join(folder, 'right-blind.docx'));
	// After an automatic return only the files are asked for; the rest is folded, the reply optional
	const reply = author.getByLabel('Your reply to the editor and reviewers (optional)');
	assert.equal(await reply.isVisible(), false);
	assert.equal(await author.locator('#revise textarea[name="title"]').isVisible(), false);
	assert.equal(await author.getByRole('heading', {name: 'Decision and reviewer comments'}).count(), 0);
	await author.getByRole('button', {name: 'Check and send revision'}).click();
	await yes(author);
	await message(author, 'Revised version sent.');
	await stateIs('passed');
	await until(async () => (await rows('select 1 from public.review_assignments')).length === 1);
	await author.reload();
	await checks(author).getByText('found nothing that must be put right').waitFor();
	await shot(author, '4-passed');
	assert.deepEqual(await rows('select response from public.revisions'),
		[{response: 'No reply was written. This version was sent to correct points raised by the automated checks.'}]);

	reviewer = await signIn('rui@rui.example');
	await reviewer.getByRole('link', {name: `Answer: ${TITLE}`}).click();
	await reviewer.getByRole('button', {name: `Accept: ${TITLE}`}).waitFor();
	const text = await reviewer.locator('#main').innerText();
	assert.doesNotMatch(text, /Ada Author|Automated checks|invited by the journal/i);
	await go(reviewer, '#/reviews');
	await reviewer.getByRole('heading', {name: 'Your place on the reviewer list'}).waitFor();
	await reviewer.getByText('Reviews sent: 0. Open now: 1.').waitFor();
	await reviewer.getByRole('button', {name: 'Pause invitations'}).click();
	await message(reviewer, 'Paused.');
	await reviewer.getByText('Nobody can invite you').waitFor();
	await shot(reviewer, '5-place');
	await fitsPhone(reviewer, 'reviews');
});

test('the author’s own place shows the promise, in the words and with the date', async () => {
	await go(author, '#/reviews');
	await author.getByText(`you agreed: “${PLEDGE}”`).waitFor();
	await author.getByText('Promised: 4.').waitFor();
});

test('the editor reads the report and overrules in one step, with the record', async () => {
	await go(manager, '#/editor');
	await manager.reload();
	await manager.getByRole('link', {name: TITLE}).click();
	await checks(manager).getByText('Passed the automated checks').waitFor();
	await manager.getByText('Invited by the journal.').waitFor();
	await shot(manager, '6-editor');
	await fitsPhone(manager, 'editor');
	await checks(manager).getByRole('button', {name: 'Hold it'}).click();
	await message(manager, 'Held');
	await checks(manager).getByText('Set by an editor.').waitFor();
	await checks(manager).getByRole('button', {name: 'Pass it for review'}).click();
	await message(manager, 'Passed for review.');
	await go(manager, '#/editor/trail');
	await manager.getByRole('cell', {name: /automatic: version 1 returned/}).waitFor();
	await manager.getByRole('cell', {name: 'The journal, automatically'}).first().waitFor();
	await manager.getByRole('cell', {name: /overruled by an editor/}).first().waitFor();
	await go(manager, '#/editor/people');
	await manager.getByText('Promised: 4.').waitFor();
	await manager.getByText('Paused.').waitFor();
});

test('no script errors, warnings or requests to other places', () => {
	assert.deepEqual(problems, []);
	assert.deepEqual(logged.filter((line) => /could not|failed/i.test(line)), []);
});

test('the browser demo says that it cannot do this, and works as before', async () => {
	const server = await serve(0);
	const base = `http://127.0.0.1:${server.address().port}/`;
	try {
		const page = await person(base);
		await page.goto(base);
		await page.getByRole('heading', {level: 1}).waitFor({timeout: 90000});
		const option = await page.locator('#person option', {hasText: 'Maryam Manager'}).getAttribute('value');
		await page.locator('#person').selectOption(option);
		await page.waitForFunction(() => document.body.dataset.ready);
		await page.goto(`${base}#/editor/automation`);
		await page.getByRole('heading', {level: 1, name: 'Automatic steps'}).waitFor();
		await page.getByText('only in the self-contained server edition').waitFor();
		assert.equal(await page.locator('#main input, #main button').count(), 0);
		assert.deepEqual(problems, []);
	} finally {
		server.closeAllConnections();
		server.close();
	}
});
