// The production stage: author proofs and publication without them, competing
// interests asked by the database, one source for the copyright holder, the
// authors' statements in every form of an article, and the EPUB.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshSite, oldSite, submitted, decide, publishPaper, versionOf, denied, declare, statements, statementsVia,
	people, tomorrow, UNPROOFED, JOURNAL} from './harness.mjs';
import {zip, buildSite} from '../app/site.js';
import {epubFiles, hasEpub, bookDate} from '../app/epub.js';
import {openZip} from '../app/fulltext/unzip.js';
import {parseXml, textIn, below} from '../app/fulltext/xml-read.js';
import {readXml, pmcCheck} from '../app/xml/check.js';
import {validateFullText} from '../app/fulltext/model.js';
import {contentsOf, articleBody} from '../app/fulltext/html.js';
import {printParts} from '../app/fulltext/print.js';
import {jatsArticle, jatsNotice} from '../app/xml/jats.js';
import {declarationsOf} from '../app/statements.js';
import {noticeHolder} from '../app/views/indexing.js';
import {readiness} from '../app/readiness.js';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';
import {png} from './fulltext-docs.mjs';

const HOSTILE = '<script>alert(1)</script> "quoted" & \'single\' ]]> </p><img src=x onerror=alert(2)>';

const text = (words, more = {}) => ({text: words, ...more});
const fullText = (words = 'Made-up results.') => ({version: 1, acknowledgements: 'We thank nobody & everybody.', sections: [
	{id: 's1', title: `Results ${HOSTILE}`, level: 1, blocks: [
		{type: 'paragraph', content: [text(words), {cite: ['r1']}, {ref: 'g001'}, {ref: 't1'},
			text('site', {link: 'https://example.org/a|b?c={d}&e=%zz'})]},
		{type: 'list', ordered: false, items: [[text(HOSTILE)]]},
		{type: 'table', id: 't1', label: 'Table 1', caption: [text(HOSTILE)],
			head: [[{content: [text('A')], colspan: 1, rowspan: 1}]],
			body: [[{content: [text('<b>')], colspan: 1, rowspan: 1}]], notes: [text('Note & more')]},
		{type: 'figure', id: 'g001', label: 'Figure 1', caption: [text('A square')], alt: HOSTILE,
			file: 'g001.png', width: 8, height: 6},
	]},
	// Ids that the page would otherwise use for itself
	{id: 'references', title: 'A section named as the list is', level: 2, blocks: [
		{type: 'paragraph', content: [text('One.')]}]},
	{id: 'acknowledgements', title: 'And as the thanks are', level: 1, blocks: [
		{type: 'paragraph', content: [text('Two.'), {cite: ['r1']}]}]},
	{id: 'c1', title: 'And as a citation is', level: 3, blocks: [{type: 'paragraph', content: [text('Three.')]}]},
], references: [{id: 'r1', text: `Writer. ${HOSTILE}`, doi: '10.5555/a(1)', pmid: '123'}]});

const withSite = (fn) => async () => {
	const site = await freshSite();
	try {
		await fn(site);
	} finally {
		await site.close();
	}
};
const rows = async (site, sql, params = []) => (await site.db.query(sql, params)).rows;
const one = async (site, sql, params = []) => (await rows(site, sql, params))[0];
const accepted = async (site) => {
	const paper = await submitted(site);
	await decide(site, 'editor', paper, 'accept', 'Yes.');
	return paper;
};
const saveText = async (site, paper, body = fullText(), contents = 'picture') => {
	const places = await site.call('editor', 'save_full_text', paper, await versionOf(site, paper),
		body === null ? null : JSON.stringify(body));
	for (const place of Object.values(places ?? {})) await site.upload('editor', place, contents);
	return places;
};
const finalFile = (site, paper, contents) => site.addFile('editor', paper, 'published', contents ?? `final ${paper}`);
const send = async (site, paper, {who = 'editor', due = tomorrow(), note = '', licence = null} = {}) =>
	site.call(who, 'send_proof', paper, await versionOf(site, paper), due, note, licence);
const proofs = (site, paper) => rows(site, 'select * from public.proofs where submission_id = $1 order by number', [paper]);
const latest = async (site, paper) => (await proofs(site, paper)).at(-1);
const answer = async (site, paper, approve, words = '', who = 'author') =>
	site.call(who, 'answer_proof', (await latest(site, paper)).id, approve, words);
const status = (site, paper, who = 'editor') => site.call(who, 'proof_status', paper);
const publishWith = async (site, paper, details = {}) =>
	site.call('editor', 'publish', paper, await versionOf(site, paper), JSON.stringify(details));
const log = async (site, paper) => (await rows(site,
	'select action from public.audit_log where submission_id = $1 order by at', [paper])).map((r) => r.action);
const messages = (site, kind) => rows(site,
	'select * from public.messages where kind = $1 order by created_at, to_email', [kind]);
const published = async (site) => (await one(site, 'select count(*)::int n from public.articles')).n;
/** An accepted paper with full text and a final file, and a proof of it sent */
const proofed = async (site) => {
	const paper = await accepted(site);
	await saveText(site, paper);
	await finalFile(site, paper);
	await send(site, paper);
	return paper;
};
const NEEDS_REASON = /have not approved a proof of the article as it now stands/;

describe('sending a proof', () => {
	test('only an editor of an accepted, unpublished paper, with something to check', withSite(async (site) => {
		const paper = await submitted(site);
		await denied(send(site, paper));
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await assert.rejects(send(site, paper), /save the full text, or upload the PDF/);
		// A file that is not a PDF is nothing to read without full text
		const word = await site.call('editor', 'add_file', paper, 'published', 'docx');
		await site.upload('editor', word, 'word file');
		await assert.rejects(send(site, paper), /save the full text, or upload the PDF/);
		await finalFile(site, paper);
		for (const who of ['author', 'stranger', 'otherEditor', 'editorAuthor', 'emailEditor', 'reviewer1']) {
			await denied(send(site, paper, {who}));
			await denied(site.call(who, 'remind_proof', paper));
			await denied(site.call(who, 'article_preview', paper));
		}
		await denied(site.call(null, 'send_proof', paper, 1, tomorrow(), '', null));
		await assert.rejects(site.call('editor', 'send_proof', paper, 1, tomorrow(), '', null), /reload/);
		await assert.rejects(send(site, paper, {due: '2000-01-01'}), /due date/);
		await assert.rejects(send(site, paper, {note: 'x'.repeat(5001)}), /5,000/);
		await assert.rejects(send(site, paper, {note: 'a‮b'}), /cannot be used/);
		await assert.rejects(send(site, paper, {licence: 'x'.repeat(61)}), /60/);
		assert.equal((await proofs(site, paper)).length, 0);
		// A replaced file that has not arrived
		await site.call('editor', 'add_file', paper, 'published', 'pdf');
		await assert.rejects(send(site, paper), /has not arrived/);
		await finalFile(site, paper, 'second');
		assert.equal(await send(site, paper, {note: HOSTILE}), 1);
		assert.equal(await send(site, paper), 2);
		const [first, second] = await proofs(site, paper);
		assert.equal(first.note, HOSTILE);
		assert.deepEqual([second.number, second.round, second.file_extension], [2, 1, 'pdf']);
		await publishWith(site, paper, {proof_reason: 'Checked by telephone.'});
		await denied(send(site, paper));
	}));

	test('nothing is left behind by building the article to look at it', withSite(async (site) => {
		await site.call('manager', 'save_doi_settings', JOURNAL,
			JSON.stringify({prefix: '10.5555', on_publication: true}));
		const paper = await proofed(site);
		await status(site, paper);
		await site.call('editor', 'article_preview', paper);
		await answer(site, paper, true);
		assert.equal(await published(site), 0);
		assert.equal((await one(site, 'select count(*)::int n from app.dois')).n, 0);
		assert.ok(!(await log(site, paper)).some((a) => /DOI/.test(a)));
		// And publication still assigns its DOI
		await publishWith(site, paper);
		assert.match((await one(site, 'select doi from public.articles')).doi, /^10\.5555\//);
	}));

	test('the authors and the paper’s editors read it; reviewers see nothing of it', withSite(async (site) => {
		const paper = await submitted(site);
		const assignment = await site.call('editor', 'invite_reviewer', paper, people.reviewer1, tomorrow());
		await site.call('reviewer1', 'respond_to_invitation', assignment, true);
		await site.call('reviewer1', 'submit_review', assignment, 'Good.', '', 'accept');
		await site.call('editor', 'invite_reviewer', paper, people.reviewer2, tomorrow());
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		const places = await saveText(site, paper);
		const figure = places['g001.png'];
		await site.db.query(`insert into storage.objects values ('papers', $1)`, [figure]);
		const figures = (who) => site.count(who, 'full_text_figures');
		const stored = async (who) => (await site.run(who, 'select 1 from storage.objects where name = $1', [figure])).length;
		// Before a proof, the pictures are the editors' alone
		assert.deepEqual([await figures('author'), await stored('author')], [0, 0]);
		await send(site, paper);
		for (const who of ['author', 'editorAuthor', 'editor', 'manager']) {
			assert.equal(await site.count(who, 'proofs'), 1, who);
			assert.deepEqual([await figures(who), await stored(who)], [1, 1], who);
			assert.equal((await status(site, paper, who)).number, 1, who);
		}
		const id = (await latest(site, paper)).id;
		for (const who of ['reviewer1', 'reviewer2', 'stranger', 'otherEditor', 'emailEditor']) {
			assert.equal(await site.count(who, 'proofs'), 0, who);
			assert.deepEqual([await figures(who), await stored(who)], [0, 0], who);
			assert.equal(await site.count(who, 'messages'), 0, who);
			await denied(status(site, paper, who));
			await denied(site.call(who, 'answer_proof', id, true, ''));
		}
		await denied(site.count(null, 'proofs'));
		assert.equal(await stored(null), 0);
		for (const change of [`update public.proofs set answer = 'approved', answered_at = now()`,
			'delete from public.proofs']) await denied(site.run('author', change));
		// An editor who declares a conflict loses sight of it
		await site.call('editor', 'declare_conflict', paper);
		assert.equal(await site.count('editor', 'proofs'), 0);
		assert.deepEqual([await figures('editor'), await stored('editor')], [0, 0]);
		await denied(status(site, paper));
		await denied(send(site, paper));
		await denied(site.call('editor', 'publish', paper, await versionOf(site, paper), '{}'));
	}));
});

describe('answering a proof', () => {
	test('only the author who answers, once, and only the newest', withSite(async (site) => {
		const paper = await proofed(site);
		const first = (await latest(site, paper)).id;
		for (const who of ['editorAuthor', 'editor', 'manager', 'reviewer1', 'stranger', 'emailEditor']) {
			await denied(answer(site, paper, true, '', who));
		}
		await denied(site.call(null, 'answer_proof', first, true, ''));
		await denied(site.call('author', 'answer_proof', '00000000-0000-4000-8000-000000000000', true, ''));
		await assert.rejects(site.call('author', 'answer_proof', first, null, ''), /approve the proof or list/);
		await assert.rejects(answer(site, paper, true, 'But change one thing.'), /leave the corrections empty/);
		await assert.rejects(answer(site, paper, false, ' ​ '), /list the corrections/);
		await assert.rejects(answer(site, paper, false, 'x'.repeat(20001)), /20,000/);
		await assert.rejects(answer(site, paper, false, 'a\u0007'), /cannot be used/);
		await send(site, paper);
		await assert.rejects(site.call('author', 'answer_proof', first, true, ''), /newer proof/);
		const version = await versionOf(site, paper);
		await answer(site, paper, false, `  ${HOSTILE}\nPage 2.  `);
		assert.ok((await versionOf(site, paper)) > version, 'a colleague about to act is told to reload');
		await assert.rejects(answer(site, paper, true), /already been answered/);
		const now = await latest(site, paper);
		assert.deepEqual([now.answer, now.corrections], ['corrections', `${HOSTILE}\nPage 2.`]);
		assert.deepEqual(await status(site, paper), {number: 2, current: true, approved: false});
		await assert.rejects(publishWith(site, paper), NEEDS_REASON);
		assert.deepEqual((await log(site, paper)).filter((a) => /proof/.test(a)).map((a) => a.replace(/due .*/, 'due')),
			['proof 1 sent to the authors, answer due', 'proof 2 sent to the authors, answer due',
				'corrections to proof 2 listed by the answering author']);
	}));

	test('the corresponding author answers where an account is linked to that name', withSite(async (site) => {
		const paper = await submitted(site);
		await site.db.query(`update public.declarations set body = jsonb_set(body, '{corresponding}', to_jsonb($2::text))
			where submission_id = $1`, [paper, site.email('editorAuthor')]);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await finalFile(site, paper);
		await send(site, paper);
		await denied(answer(site, paper, true, '', 'author'));
		// Every author reads it
		assert.equal(await site.count('author', 'proofs'), 1);
		await answer(site, paper, true, '', 'editorAuthor');
		assert.deepEqual((await messages(site, 'proof')).map((m) => m.to_email), []);
	}));

	test('a corresponding author without an account is written to; the submitter answers', withSite(async (site) => {
		const paper = await submitted(site);
		await site.db.query(`update public.declarations set body = jsonb_set(body, '{corresponding}', to_jsonb($2::text))
			where submission_id = $1`, [paper, site.email('emailEditor')]);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await finalFile(site, paper);
		await send(site, paper, {note: 'Please look at page 2.'});
		// An address alone gives no right to read or answer
		assert.equal(await site.count('emailEditor', 'proofs'), 0);
		await denied(answer(site, paper, true, '', 'emailEditor'));
		const sent = await messages(site, 'proof');
		assert.deepEqual(sent.map((m) => m.to_email), [site.email('author'), site.email('emailEditor')]);
		assert.match(sent[0].body, /sign in to approve it/);
		assert.match(sent[1].body, /who submitted the manuscript answers/);
		assert.ok(sent.every((m) => m.body.includes('Please look at page 2.')));
		await answer(site, paper, true);
	}));
});

describe('an approval and the article it covers', () => {
	test('what the proof showed is what publication records', withSite(async (site) => {
		const paper = await proofed(site);
		const proof = await latest(site, paper);
		await answer(site, paper, true);
		assert.deepEqual(await status(site, paper), {number: 1, current: true, approved: true});
		assert.deepEqual(await status(site, paper, 'author'), {number: 1, current: true, approved: true});
		await publishWith(site, paper, {volume: '4', issue: '1', first_page: '1'});
		const article = await one(site, 'select * from public.articles');
		for (const [key, value] of Object.entries(proof.content)) {
			if (['file', 'figures'].includes(key)) continue;
			const recorded = key.endsWith('_on') ? article[key].toISOString().slice(0, 10) : article[key];
			assert.deepEqual(recorded, value, key);
		}
		assert.deepEqual(proof.content.full_text, fullText());
		assert.deepEqual(proof.content.corresponding, {name: 'Ada Author'});
		assert.ok(!('doi' in proof.content) && !('volume' in proof.content) && !('published_at' in proof.content));
		assert.equal((await log(site, paper)).at(-1), 'published with the authors’ approval of proof 1');
		assert.ok((await latest(site, paper)).closed_at);
		await assert.rejects(answer(site, paper, false, 'Late.'), /this proof is closed/);
		assert.deepEqual(await status(site, paper), {number: 1, current: false, approved: false});
	}));

	const CHANGES = {
		'the full text': (site, paper) => saveText(site, paper, fullText('Other results.')),
		'a picture': (site, paper) => saveText(site, paper, fullText(), 'another picture'),
		'the removal of the full text': (site, paper) => saveText(site, paper, null),
		'the published file': (site, paper) => finalFile(site, paper, 'another file'),
		'a journal setting that is printed': (site) => site.call('manager', 'update_journal', JOURNAL, 'Pilot Journal',
			'', '', JSON.stringify({copyright_holder: 'The Society'})),
	};
	for (const [name, change] of Object.entries(CHANGES)) {
		test(`${name} changed afterwards ends it`, withSite(async (site) => {
			const paper = await proofed(site);
			await answer(site, paper, true);
			await change(site, paper);
			assert.deepEqual(await status(site, paper), {number: 1, current: false, approved: false});
			await assert.rejects(publishWith(site, paper), NEEDS_REASON);
			assert.equal(await published(site), 0);
		}));

		test(`${name} changed before the answer refuses approval`, withSite(async (site) => {
			const paper = await proofed(site);
			await change(site, paper);
			await assert.rejects(answer(site, paper, true), /has changed since this proof was sent/);
			assert.equal((await latest(site, paper)).answer, null);
			// Corrections can still be sent
			await answer(site, paper, false, 'Please see the table.');
		}));
	}

	test('the same text and file saved again leave it standing', withSite(async (site) => {
		const paper = await proofed(site);
		await answer(site, paper, true);
		await saveText(site, paper);
		await finalFile(site, paper);
		assert.equal((await status(site, paper)).approved, true);
		await publishWith(site, paper);
		assert.match((await log(site, paper)).at(-1), /approval of proof 1/);
	}));

	test('another licence than the proof showed needs a reason', withSite(async (site) => {
		const paper = await proofed(site);
		await answer(site, paper, true);
		await assert.rejects(publishWith(site, paper, {licence: 'CC BY-NC 4.0'}), NEEDS_REASON);
		assert.equal(await published(site), 0);
		await publishWith(site, paper, {licence: 'CC BY-NC 4.0', proof_reason: 'The funder asked.'});
		assert.match((await log(site, paper)).at(-1), /without the authors’ approval.*The funder asked\.$/);
	}));

	test('a PDF alone can be proofed and approved', withSite(async (site) => {
		const paper = await accepted(site);
		await finalFile(site, paper);
		await send(site, paper);
		await answer(site, paper, true);
		await publishWith(site, paper);
		assert.match((await log(site, paper)).at(-1), /approval of proof 1/);
	}));

	test('without approval a typed reason is needed, and it is recorded', withSite(async (site) => {
		const paper = await accepted(site);
		await finalFile(site, paper);
		for (const details of [{}, {proof_reason: ''}, {proof_reason: '  \n\t '}, {proof_reason: '​⁠'},
			{proof_reason: null}]) {
			await assert.rejects(publishWith(site, paper, details), NEEDS_REASON, JSON.stringify(details));
		}
		await denied(site.call('author', 'publish', paper, await versionOf(site, paper),
			JSON.stringify({proof_reason: 'I say so.'})));
		await denied(site.run('editor', 'select app.publish_record($1, 1, $2)', [paper, '{}']));
		assert.equal(await published(site), 0);
		await publishWith(site, paper, {proof_reason: ` The authors\ncannot be reached. ${HOSTILE}‮ `});
		const last = (await log(site, paper)).at(-1);
		assert.ok(last.startsWith('published without the authors’ approval of a proof of the article as published. '
			+ 'Reason given: The authors cannot be reached. <script>'));
		assert.doesNotMatch(last, /[\n‮]/);
		// Only a manager reads the record
		assert.equal(await site.count('author', 'audit_log').catch(() => 0), 0);
	}));

	test('taking the decision back closes the proof for good', withSite(async (site) => {
		const paper = await proofed(site);
		await answer(site, paper, true);
		await send(site, paper);
		await site.call('editor', 'reopen_decision', paper, await versionOf(site, paper));
		assert.ok((await proofs(site, paper)).every((p) => p.closed_at));
		assert.equal((await messages(site, 'proof')).length, 0);
		await assert.rejects(answer(site, paper, true), /closed/);
		await decide(site, 'editor', paper, 'accept', 'Yes again.');
		assert.deepEqual(await status(site, paper), {number: 2, current: false, approved: false});
		await assert.rejects(publishWith(site, paper), NEEDS_REASON);
		assert.equal(await send(site, paper), 3);
		await answer(site, paper, true);
		await publishWith(site, paper);
	}));
});

describe('mail about proofs', () => {
	const asService = (site, sql, params = []) => site.db.transaction(async (tx) => {
		await tx.exec('set local role service_role');
		return (await tx.query(sql, params)).rows;
	});
	const claim = (site) => asService(site, 'select * from public.store_claim_mail(50)');
	const on = (site) => site.call('manager', 'set_automatic_mail', JOURNAL, true);
	const lateBy = (site, days) => site.db.query('update public.proofs set due_date = current_date - $1::int', [days]);
	const weekLater = (site) => site.db.query(`update public.proofs set reminded_at = reminded_at - interval '8 days'`);

	test('the answer goes to the handling editor alone; the wording can be changed', withSite(async (site) => {
		await site.call('manager', 'save_template', JOURNAL, 'proof', '{journal}: your proof',
			'Dear author of {title},\n\n{message}');
		await site.call('manager', 'save_template', JOURNAL, 'proof_reminder', 'Still waiting', '');
		await site.call('manager', 'save_template', JOURNAL, 'proof_answer', 'An answer', '');
		const paper = await accepted(site);
		await site.call('editor', 'assign_editor', paper, people.editor);
		await finalFile(site, paper);
		await send(site, paper);
		const [m, ...more] = await messages(site, 'proof');
		assert.deepEqual([m.to_email, m.subject, more.length], [site.email('author'), 'Pilot Journal: your proof', 0]);
		assert.match(m.body, /^Dear author of A made-up trial,\n\nProof number 1 of "A made-up trial" is ready\. An answer is due on /);
		await send(site, paper);
		assert.equal((await messages(site, 'proof')).length, 1, 'the older request is not sent');
		await answer(site, paper, false, 'Fix the title.');
		assert.equal((await messages(site, 'proof')).length, 0, 'an answered request is not sent');
		const [told] = await messages(site, 'proof_answer');
		assert.deepEqual([told.to_email, told.to_staff, told.subject], [site.email('editor'), true, 'An answer']);
		assert.match(told.body, /listed corrections to proof number 2/);
		assert.doesNotMatch(told.body, /Fix the title/);
		// An editor who steps back is no longer written to
		await on(site);
		await site.db.query('update public.journals set mail_since = $1', ['2000-01-01']);
		await site.call('editor', 'declare_conflict', paper);
		assert.ok(!(await claim(site)).some((c) => c.to_email === site.email('editor')));
	}));

	test('an address no account has confirmed is not told the title', withSite(async (site) => {
		const paper = await submitted(site);
		await site.db.query(`update public.declarations set body = jsonb_set(body, '{corresponding}', to_jsonb($2::text))
			where submission_id = $1`, [paper, site.email('emailEditor')]);
		await site.db.query('update auth.users set email_confirmed_at = null where id = $1', [people.emailEditor]);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await finalFile(site, paper);
		await send(site, paper);
		const other = (await messages(site, 'proof')).find((x) => x.to_email === site.email('emailEditor'));
		assert.match(other.body, /a manuscript that lists you as an author/);
		assert.doesNotMatch(other.body, /made-up trial/);
	}));

	test('late answers are reminded: weekly, four times at most, while the paper is unchanged', withSite(async (site) => {
		await on(site);
		const paper = await proofed(site);
		await claim(site);
		assert.equal((await messages(site, 'proof_reminder')).length, 0, 'nothing before the date');
		await lateBy(site, 1);
		await claim(site);
		await claim(site);
		assert.equal((await messages(site, 'proof_reminder')).length, 1);
		for (let week = 0; week < 6; week++) {
			await weekLater(site);
			await claim(site);
		}
		assert.equal((await messages(site, 'proof_reminder')).length, 4);
		assert.match((await messages(site, 'proof_reminder'))[0].body, /was due on .* has no answer/);
		await send(site, paper);
		await lateBy(site, 1);
		await saveText(site, paper, fullText('Changed.'));
		await claim(site);
		assert.equal((await messages(site, 'proof_reminder')).filter((m) => !m.sent_at).length, 0);
	}));

	test('where mail is sent by hand an editor prepares the reminder', withSite(async (site) => {
		const paper = await proofed(site);
		await assert.rejects(site.call('editor', 'remind_proof', paper), /no late proof/);
		await lateBy(site, 2);
		await asService(site, 'select * from public.store_claim_mail(5)');
		assert.equal((await messages(site, 'proof_reminder')).length, 0, 'nothing by itself while mail is off');
		await site.call('editor', 'remind_proof', paper);
		await assert.rejects(site.call('editor', 'remind_proof', paper), /no late proof/);
		assert.equal((await messages(site, 'proof_reminder')).length, 1);
		assert.equal((await log(site, paper)).at(-1), 'reminder prepared for proof 1');
		await answer(site, paper, true);
		assert.equal((await messages(site, 'proof_reminder')).length, 0);
		await weekLater(site);
		await assert.rejects(site.call('editor', 'remind_proof', paper), /no late proof/);
	}));
});

describe('competing interests', () => {
	const draft = async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'Draft', 'A', 'Ada Author');
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		await site.db.query('update public.submission_authors set family_name = full_name where submission_id = $1', [paper]);
		await site.call('author', 'declare_statements', paper, JSON.stringify(statements([site.email('author')])));
		return paper;
	};
	const say = (site, paper, words) => site.call('author', 'describe_submission', paper, '[]', words, '');
	const stated = async (site, paper) => (await one(site,
		'select competing_interests from public.statements where submission_id = $1', [paper]))?.competing_interests;
	const ASKED = /state the competing interests/;

	test('a new submission is refused without them', withSite(async (site) => {
		const paper = await draft(site);
		const submit = () => site.call('author', 'submit_submission', paper);
		await assert.rejects(submit(), ASKED);
		for (const words of ['', '   ', '\n', '​⁠']) {
			await say(site, paper, words);
			await assert.rejects(submit(), ASKED, JSON.stringify(words));
		}
		assert.equal((await one(site, 'select status from public.submissions where id = $1', [paper])).status, 'draft');
		await say(site, paper, 'None');
		// A draft may be emptied again, and is then refused again
		await say(site, paper, '');
		await assert.rejects(submit(), ASKED);
		await say(site, paper, 'None');
		await submit();
	}));

	test('a revision keeps what was said, and cannot erase it', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'revisions', 'Again.');
		await site.addFile('author', paper, 'manuscript', 'v2');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v2 blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done', '  ', 'No money.');
		assert.equal(await stated(site, paper), 'None.');
		await decide(site, 'editor', paper, 'revisions', 'Once more.');
		await site.addFile('author', paper, 'manuscript', 'v3');
		await site.addFile('author', paper, 'anonymised_manuscript', 'v3 blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done', 'One author holds shares.', '');
		assert.equal(await stated(site, paper), 'One author holds shares.');
	}));

	test('older records stay as they are, and a revision of one must state them', async () => {
		const site = await oldSite('0028');
		try {
			// As it was before: sent, accepted or published without competing interests
			const paper = async (title) => {
				const id = await site.call('author', 'create_submission', JOURNAL, title, 'A', 'Ada Author');
				await site.addFile('author', id, 'manuscript', `${title} 1`);
				await site.addFile('author', id, 'anonymised_manuscript', `${title} 2`);
				await site.db.query('update public.submission_authors set family_name = full_name where submission_id = $1', [id]);
				await site.call('author', 'declare_statements', id, JSON.stringify(statements([site.email('author')])));
				await site.call('author', 'submit_submission', id);
				return id;
			};
			const done = await paper('Published');
			await decide(site, 'editor', done, 'accept', 'Yes.');
			await site.addFile('editor', done, 'published', 'old final');
			await site.call('editor', 'publish', done, await versionOf(site, done), '{}');
			const waiting = await paper('Accepted');
			await decide(site, 'editor', waiting, 'accept', 'Yes.');
			const revising = await paper('Revising');
			await decide(site, 'editor', revising, 'revisions', 'Again.');
			await site.call('manager', 'import_prepare', JOURNAL, '1', null);
			await site.call('manager', 'import_article', JOURNAL, '1', JSON.stringify({title: 'Imported before',
				published: '2020-01-01', authors: [{name: 'Nadia Example'}]}));

			await site.update();

			assert.equal(await published(site), 2);
			await site.call('manager', 'import_prepare', JOURNAL, '2', null);
			await site.call('manager', 'import_article', JOURNAL, '2', JSON.stringify({title: 'Imported after',
				published: '2021-01-01', authors: [{name: 'Nadia Example'}]}));
			assert.equal(await published(site), 3);
			// The accepted one can be proofed, or published with a reason
			await site.addFile('editor', waiting, 'published', 'final');
			await send(site, waiting);
			await answer(site, waiting, true);
			await publishWith(site, waiting);
			assert.equal(await published(site), 4);
			await site.addFile('author', revising, 'manuscript', 'v2');
			await site.addFile('author', revising, 'anonymised_manuscript', 'v2 blind');
			const revise = (words) => site.call('author', 'submit_revision', revising, 'T', 'A', 'Done', words, '');
			await assert.rejects(revise(''), ASKED);
			await revise('None');
			// A correction can still be posted on what was published before
			await site.call('editor', 'post_notice', done, 'correction', 'A table was wrong.');
		} finally {
			await site.close();
		}
	});
});

describe('who holds copyright', () => {
	const imported = async (site) => {
		await site.call('manager', 'import_prepare', JOURNAL, '9', null);
		return site.call('manager', 'import_article', JOURNAL, '9', JSON.stringify({title: 'Old',
			published: '2020-01-01', authors: [{name: 'Nadia Example'}, {name: 'Second Writer'}]}));
	};

	test('an article that records none is given its own, once, by a manager', withSite(async (site) => {
		const id = await imported(site);
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', 'reviewer1']) {
			await denied(site.call(who, 'record_copyright', id, 'Me'));
		}
		await denied(site.call(null, 'record_copyright', id, 'Me'));
		await assert.rejects(site.call('manager', 'record_copyright', id, ' ​ '), /name who holds/);
		await site.call('manager', 'record_copyright', id, `{authors} & <b>Co</b>`);
		const article = await one(site, 'select * from public.articles');
		assert.equal(article.copyright_holder, 'Nadia Example, Second Writer & <b>Co</b>');
		await assert.rejects(site.call('manager', 'record_copyright', id, 'Other'), /already records/);
		assert.match((await log(site, id)).at(-1), /^copyright holder recorded/);
		// The page, the print layout, the XML and the checks all read that record
		assert.ok(declarationsOf(article).some((d) => d.id === 'copyright' && /^© 2020 Nadia/.test(d.lines[0])));
		const journal = {slug: 'p', name: 'P', about: {copyright_holder: 'Somebody Else'}};
		assert.match(jatsArticle({journal, article}).xml, /<copyright-statement>© 2020 Nadia Example, Second Writer &amp; /);
		assert.equal(readiness({journal, articles: [article]}).find((i) => i.title === 'A copyright holder').met, true);
		assert.equal(readiness({journal, articles: [{...article, copyright_holder: null}]})
			.find((i) => i.title === 'A copyright holder').met, false);
		assert.doesNotMatch(jatsArticle({journal, article: {...article, copyright_holder: null}}).xml, /Somebody Else/);
	}));

	test('not for an article that is not published', withSite(async (site) => {
		const paper = await accepted(site);
		await denied(site.call('manager', 'record_copyright', paper, 'The Society'));
	}));

	test('a notice takes the journal’s one setting, naming those who sign it', () => {
		const notice = {id: 'n1', submission_id: 'a1', kind: 'correction', body: 'x', published_at: new Date('2026-01-02'),
			author_details: [{name: 'Ada Author'}, {name: 'Sam Second'}]};
		const journal = (holder) => ({slug: 'p', name: 'P', about: {copyright_holder: holder}});
		assert.equal(noticeHolder(journal('The Society'), notice), 'The Society');
		assert.equal(noticeHolder(journal('{authors}'), notice), 'Ada Author, Sam Second');
		assert.equal(noticeHolder(journal('{authors}'), {...notice, author_details: []}), '');
		assert.equal(noticeHolder({about: {}}, notice), '');
		const made = jatsNotice({journal: {...journal('{authors}'), copyright_holder: noticeHolder(journal('{authors}'), notice)},
			article: {submission_id: 'a1', title: 'T'}, notice});
		assert.match(made.xml, /<copyright-holder>Ada Author, Sam Second<\/copyright-holder>/);
	});
});

/** A published record with every statement, each marked so that it can be found */
const RECORD = {
	submission_id: '00000000-0000-4000-8000-00000000abcd', title: `A title ${HOSTILE}`,
	abstract: `Background: ${HOSTILE}\n\nResults: None.`, keywords: ['one & two', '<three>'],
	authors: ['Ada <Author>', 'Sam Second'],
	author_details: [{name: 'Ada <Author>', affiliation: 'Institute of "Quotes" & Co', orcid: '0000-0002-1825-0097',
		roles: ['conceptualization'], corresponding: true},
	{name: 'Sam Second', affiliation: 'Elsewhere', roles: ['supervision']}],
	section: 'Research <article>', licence: 'CC BY 4.0', volume: '3', issue: '1', first_page: '1', last_page: '4',
	doi: '10.5555/x.1', published_at: new Date('2026-03-04T10:00:00Z'), received_on: '2026-01-02',
	accepted_on: '2026-02-03', copyright_holder: 'Holder <& Sons>',
	ethics_statement: `MARK-ETHICS ${HOSTILE}`, trial: {registry: 'ClinicalTrials.gov', number: 'NCT01234567'},
	data_availability: 'MARK-DATA in a repository.', funding: 'MARK-FUNDING grant 1.',
	competing_interests: 'MARK-INTERESTS\u0001 none\n\nSecond line.', ai_use: 'MARK-AI none.',
	acknowledgements: 'MARK-RECORD-THANKS', corresponding: {name: 'Ada <Author>', email: 'ada@example.org'},
	full_text: fullText(), figure_places: {'g001.png': 'x/y'},
};
const JOURNAL_RECORD = {slug: 'j', name: 'Journal <of> "Tests" & more', issn: '1234-5679',
	about: {publisher: 'Invented <Press>\nSomewhere'}};
const NOTICE = {id: 'n', submission_id: RECORD.submission_id, kind: 'correction', body: `Corrected ${HOSTILE}`,
	published_at: new Date('2026-04-05T09:00:00Z')};

/** The files of a book, opened from its bytes */
const opened = async (bytes) => {
	const archive = openZip(bytes);
	return async (name) => new TextDecoder('utf-8', {fatal: true}).decode(await archive.read(name));
};
/** Well formed by two readers, with no forbidden character; returns the tree */
function sound(source, name) {
	assert.doesNotMatch(source, /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/u, name);
	readXml(source);
	return parseXml(source);
}
const every = (node, found = []) => {
	found.push(node);
	for (const child of node.children) if (typeof child !== 'string') every(child, found);
	return found;
};

describe('the EPUB', () => {
	const make = (article = RECORD, notices = [NOTICE]) => zip(epubFiles({journal: JOURNAL_RECORD, article, notices,
		files: new Map([['g001.png', png()]])}), bookDate(article, notices));

	test('begins with the media type, stored and with nothing in front', () => {
		const bytes = make();
		const view = new DataView(bytes.buffer);
		assert.equal(view.getUint32(0, true), 0x04034b50);
		assert.equal(view.getUint16(8, true), 0, 'not compressed');
		assert.equal(view.getUint16(6, true) & 1, 0, 'not encrypted');
		assert.equal(view.getUint16(26, true), 8, 'the name’s length');
		assert.equal(view.getUint16(28, true), 0, 'no extra field');
		assert.equal(new TextDecoder().decode(bytes.subarray(30, 58)), 'mimetypeapplication/epub+zip');
		// The same record gives the same bytes
		assert.deepEqual(make(), bytes);
	});

	test('every part is well-formed XML, whatever was typed', async () => {
		assert.deepEqual(validateFullText(RECORD.full_text), []);
		const read = await opened(make());
		for (const name of ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/article.xhtml']) {
			const root = sound(await read(name), name);
			assert.ok(root, name);
		}
		const page = await read('OEBPS/article.xhtml');
		assert.doesNotMatch(page, /<script|<img src=x|onerror=alert\(2\)>|<br>|\u0001/);
		const tags = every(parseXml(page));
		assert.ok(tags.every((t) => t.name !== 'script' && !Object.keys(t.attrs).some((a) => a.startsWith('on'))));
		assert.ok(textIn(parseXml(page)).includes('<script>alert(1)</script> "quoted" & \'single\' ]]>'));
	});

	test('its identifiers are used once, and every link inside it leads somewhere', async () => {
		const read = await opened(make());
		const page = every(parseXml(await read('OEBPS/article.xhtml')));
		const ids = page.map((t) => t.attrs.id).filter(Boolean);
		assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
		const inside = page.map((t) => t.attrs.href).filter((href) => href?.startsWith('#'));
		assert.ok(inside.length > 3);
		for (const href of inside) assert.ok(ids.includes(href.slice(1)), href);
		const nav = parseXml(await read('OEBPS/nav.xhtml'));
		const lines = [...below(nav, 'a')];
		assert.ok(lines.length > 5);
		for (const line of lines) {
			assert.ok(textIn(line).trim());
			assert.ok(ids.includes(line.attrs.href.replace('article.xhtml#', '')), line.attrs.href);
		}
		assert.equal([...below(nav, 'nav')][0].attrs['epub:type'], 'toc');
		// What an address cannot hold is coded
		assert.ok(page.some((t) => t.attrs.href === 'https://example.org/a%7Cb?c=%7Bd%7D&e=%25zz'));
		// The web page keeps its own anchors apart in the same way
		const web = [...articleBody(RECORD.full_text).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
		assert.equal(new Set(web).size, web.length);
		for (const [id] of contentsOf(RECORD.full_text)) assert.ok(web.includes(id), id);
	});

	test('the package lists what is inside, and the figures are there', async () => {
		const bytes = make();
		const read = await opened(bytes);
		const container = parseXml(await read('META-INF/container.xml'));
		assert.equal([...below(container, 'rootfile')][0].attrs['full-path'], 'OEBPS/content.opf');
		const opf = parseXml(await read('OEBPS/content.opf'));
		assert.equal(opf.attrs.version, '3.0');
		const items = [...below(opf, 'item')];
		assert.deepEqual(items.map((i) => i.attrs.href).sort(),
			['article.xhtml', 'images/g001.png', 'nav.xhtml', 'style.css']);
		assert.equal(items.find((i) => i.attrs.properties === 'nav').attrs.href, 'nav.xhtml');
		assert.equal(items.find((i) => i.attrs.href.endsWith('.png')).attrs['media-type'], 'image/png');
		const spine = [...below(opf, 'itemref')].map((i) => items.find((x) => x.attrs.id === i.attrs.idref)?.attrs.href);
		assert.deepEqual(spine, ['article.xhtml']);
		const archive = openZip(bytes);
		for (const item of items) assert.ok(archive.has(`OEBPS/${item.attrs.href}`), item.attrs.href);
		assert.deepEqual(await archive.read('OEBPS/images/g001.png'), png());
		const source = await read('OEBPS/content.opf');
		for (const part of ['<dc:identifier id="book-id">urn:uuid:00000000', '<dc:language>en</dc:language>',
			'<dc:creator>Ada &lt;Author&gt;</dc:creator>', 'property="dcterms:modified">2026-04-05T09:00:00Z<',
			'© 2026 Holder &lt;&amp; Sons&gt;', 'Retracted']) {
			assert.equal(source.includes(part), part !== 'Retracted', part);
		}
		assert.match(await read('OEBPS/article.xhtml'), /<img src="images\/g001\.png" alt="&lt;script&gt;[^"]*" width="8" height="6"\/>/);
	});

	test('only from full text, and never with a picture missing', () => {
		assert.equal(hasEpub({full_text: null}), false);
		assert.equal(hasEpub({full_text: {version: 1}}), false);
		// A record that does not say where a picture is gets no book, and breaks no page
		assert.equal(hasEpub({...RECORD, figure_places: {}}), false);
		const site = buildSite({journal: JOURNAL_RECORD, articles: [{...RECORD, figure_places: {}}], notices: [],
			files: new Map()}, 'https://j.example.org/');
		assert.ok(!site.has(`articles/${RECORD.submission_id}/article.epub`));
		assert.throws(() => epubFiles({journal: JOURNAL_RECORD, article: {...RECORD, full_text: null}}), /no full text/);
		assert.throws(() => epubFiles({journal: JOURNAL_RECORD, article: RECORD}), /picture .* is missing/);
		const bare = epubFiles({journal: {name: 'J'}, article: {submission_id: 'x', title: 'T', authors: [],
			full_text: {version: 1, acknowledgements: null, references: [],
				sections: [{id: 's1', title: '   x', level: 1, blocks: []}]}}});
		for (const [name, content] of bare) if (/\.(xml|opf|xhtml)$/.test(name)) sound(content, name);
		assert.doesNotMatch([...bare.values()].join(''), /undefined|null|Invalid Date/);
	});

	test('is offered on the public article page, beside the page', async () => {
		const other = {...RECORD, submission_id: '00000000-0000-4000-8000-00000000beef', full_text: null, figure_places: {}};
		const built = buildSite({journal: JOURNAL_RECORD, articles: [RECORD, other], notices: [NOTICE], files: new Map(),
			figures: new Map([[RECORD.submission_id, new Map([['g001.png', png()]])]])}, 'https://j.example.org/');
		const at = `articles/${RECORD.submission_id}/`;
		assert.match(built.get(`${at}index.html`), /<a href="article\.epub">Download as EPUB<\/a>/);
		assert.deepEqual(built.get(`${at}article.epub`), make());
		assert.doesNotMatch(built.get(`articles/${other.submission_id}/index.html`), /article\.epub|as EPUB/);
		assert.ok(!built.has(`articles/${other.submission_id}/article.epub`));
	});
});

describe('the authors’ statements in every form of the article', () => {
	const unescape = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'').replace(/&amp;/g, '&').replace(/\u0001/g, '')
		.replace(/\s+/g, ' ');

	test('web page, print layout and EPUB list the same ones in the same order', async () => {
		const article = RECORD;
		const built = buildSite({journal: JOURNAL_RECORD, articles: [article], notices: [], files: new Map(),
			figures: new Map([[article.submission_id, new Map([['g001.png', png()]])]])}, 'https://j.example.org/');
		const web = built.get(`articles/${article.submission_id}/index.html`);
		const print = printParts({journal: JOURNAL_RECORD, article, fullText: article.full_text}).body;
		const book = new TextDecoder().decode(new TextEncoder().encode(epubFiles({journal: JOURNAL_RECORD, article,
			files: new Map([['g001.png', png()]])}).get('OEBPS/article.xhtml')));
		const listed = (html) => /<dl[^>]*>([\s\S]*?)<\/dl>/.exec(html)[1].replace(/<br\/>/g, '<br>').replace(/\u0001/g, '');
		assert.equal(listed(print), listed(web));
		assert.equal(listed(book), listed(web));
		const titles = [...listed(web).matchAll(/<dt>([^<]*)<\/dt>/g)].map((m) => m[1]);
		assert.deepEqual(titles, ['Ethics approval and consent', 'Trial registration', 'Data availability',
			'Author contributions', 'Funding', 'Competing interests', 'Use of artificial intelligence', 'Corresponding author',
			'Copyright']);
		// The thanks the full text ends with are not repeated
		for (const html of [web, print, book]) assert.doesNotMatch(html, /MARK-RECORD-THANKS|<script>alert/);
		// And the XML for indexes says the same
		const xml = unescape(jatsArticle({journal: JOURNAL_RECORD, article}).xml);
		for (const words of ['MARK-ETHICS', 'MARK-DATA in a repository.', 'MARK-FUNDING grant 1.', 'MARK-INTERESTS',
			'MARK-AI none.', 'NCT01234567', 'ada@example.org', 'Holder <& Sons>', 'Conceptualization', 'Supervision']) {
			assert.ok(xml.includes(words), `XML: ${words}`);
			assert.ok(unescape(listed(web)).includes(words), `web: ${words}`);
		}
	});

	test('an editor’s layout before publication carries them, from the database', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
		await saveText(site, paper);
		const record = await site.call('editor', 'article_preview', paper);
		const {body} = printParts({journal: {name: 'J', about: {}}, article: {...record, published_at: null},
			fullText: record.full_text});
		for (const words of ['Ethics approval and consent', 'Ethics approval was not required.', 'Data availability',
			'Author contributions', 'Writing – original draft', 'Competing interests', 'None.', 'This work received no specific funding.',
			'Corresponding author']) assert.ok(body.includes(words), words);
		assert.doesNotMatch(body, /Published<|undefined|null/);
	}));
});

describe('the self-contained server', () => {
	const PASSWORD = 'a long made-up password';
	let folder;
	let running;
	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-production-'));
		await mkdir(path.join(folder, 'data'));
		await writeFile(path.join(folder, 'data', 'settings.json'), '{"port": 0}');
		running = await start({dataDir: path.join(folder, 'data'), log: () => {}});
	});
	after(async () => {
		await running.close();
		await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});
	const visitor = () => {
		const kept = new Map();
		return createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
	};

	test('an author opens and approves a proof; readers then download the EPUB', async () => {
		const manager = visitor();
		await manager.auth.setup({journal: 'Proofs', slug: 'proofs', review_model: 'open',
			email: 'manager@example.org', password: PASSWORD});
		const [journal] = await manager.store.select('journals');
		const join = async (email) => {
			const {link} = await manager.auth.invite(email);
			const person = visitor();
			await person.auth.accept(link.split('#/link/')[1], PASSWORD);
			return person;
		};
		const author = await join('author@example.org');
		const stranger = await join('stranger@example.org');
		const pdf = (words) => new TextEncoder().encode(`%PDF-1.7 ${words}`);
		const paper = await author.store.rpc('create_submission', {p_journal: journal.id, p_title: 'With a proof',
			p_abstract: 'Made up.', p_author_name: 'Ada'});
		const place = await author.store.rpc('add_file', {p_submission: paper, p_kind: 'manuscript', p_extension: 'pdf'});
		await author.store.upload(place, pdf('m'));
		await statementsVia(author.store, paper);
		await author.store.rpc('submit_submission', {p_submission: paper});
		const version = async () => (await manager.store.select('submissions', {id: paper}))[0].version;
		await manager.store.rpc('record_decision', {p_submission: paper, p_expected_version: await version(),
			p_decision: 'accept', p_letter: 'Yes', p_reviews_seen: [], p_requests_seen: []});
		const places = await manager.store.rpc('save_full_text', {p_submission: paper,
			p_expected_version: await version(), p_full_text: JSON.stringify(fullText())});
		await manager.store.upload(places['g001.png'], png());
		const final = await manager.store.rpc('add_file', {p_submission: paper, p_kind: 'published', p_extension: 'pdf'});
		await manager.store.upload(final, pdf('final'));
		assert.equal(await manager.store.rpc('send_proof', {p_submission: paper, p_expected_version: await version(),
			p_due: tomorrow(), p_note: '', p_licence: null}), 1);

		const [proof] = await author.store.select('proofs', {submission_id: paper});
		assert.ok(proof.sent_at instanceof Date && proof.due_date instanceof Date);
		assert.deepEqual(await author.store.download(proof.figures['g001.png']), png());
		assert.deepEqual(await author.store.download(proof.file_path), pdf('final'));
		for (const outsider of [stranger, visitor()]) {
			await assert.rejects(outsider.store.download(proof.figures['g001.png']));
			await assert.rejects(outsider.store.download(proof.file_path));
		}
		assert.deepEqual(await stranger.store.select('proofs'), []);
		const address = `${running.address}journal/articles/${paper}/article.epub`;
		assert.equal((await fetch(address)).status, 404);
		await author.store.rpc('answer_proof', {p_proof: proof.id, p_approve: true, p_corrections: ''});
		assert.deepEqual(await manager.store.rpc('proof_status', {p_submission: paper}),
			{number: 1, current: true, approved: true});
		await manager.store.rpc('publish', {p_submission: paper, p_expected_version: await version(), p_details: '{}'});

		assert.match(await (await fetch(`${running.address}journal/articles/${paper}/`)).text(), /href="article\.epub"/);
		const [first, second] = await Promise.all([fetch(address), fetch(address)]);
		assert.equal(first.status, 200);
		assert.equal(first.headers.get('content-type'), 'application/epub+zip');
		assert.equal(first.headers.get('content-disposition'), 'attachment');
		assert.match(first.headers.get('content-security-policy'), /default-src 'none'/);
		const bytes = new Uint8Array(await first.arrayBuffer());
		assert.deepEqual(new Uint8Array(await second.arrayBuffer()), bytes);
		const archive = openZip(bytes);
		assert.deepEqual(await archive.read('OEBPS/images/g001.png'), png());
		sound(new TextDecoder().decode(await archive.read('OEBPS/article.xhtml')), 'article.xhtml');
		assert.equal((await fetch(`${running.address}journal/articles/${paper}/other.epub`)).status, 404);
	});
});
