// A journal's own cover pictures, announcements, calls for papers and special
// collections: who may do what, what readers see, and hostile words and files.
import {test, describe, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, readdir} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {freshSite, submitted, decide, publishPaper, people, denied, JOURNAL, OTHER_JOURNAL} from './harness.mjs';
import {png, jpeg, webp, text, SVG} from './pictures.mjs';
import {readPicture, coverProblem, coverRefusal, coverSlot} from '../app/cover-image.js';
import {isClosed, isCurrent, coverFile, collectionSlug, collectionsOf, readPresence} from '../app/presence.js';
import {buildSite} from '../app/site.js';
import {makeVerbs} from '../app/sql-verbs.js';
import {openStore} from '../app/store.js';
import {JOURNAL as DEMO_JOURNAL, PEOPLE} from '../app/demo-data.js';
import {createHandler} from '../supabase/functions/upload/handler.js';
import {start} from '../server/main.mjs';
import {createServerSite} from '../app/server-store.js';
import {browserStorage} from '../app/hosted-auth.js';

const HOSTILE = '"><script>alert(1)</script><img src=x onerror=alert(2)>&amp;';

describe('what a cover picture must be', () => {
	test('the kind and size are read from the bytes', () => {
		for (const [picture, extension] of [[png(), 'png'], [jpeg(), 'jpg'], [jpeg(600, 800, {marker: 0xc2}), 'jpg'],
			[webp.lossless(), 'webp'], [webp.lossy(), 'webp'], [webp.extended(), 'webp']]) {
			assert.deepEqual(readPicture(picture), {extension, width: 600, height: 800, animated: false});
			assert.equal(coverProblem(picture), null, extension);
		}
		assert.match(coverRefusal(jpeg(), 'png'), /real PNG/);
		assert.equal(coverRefusal(jpeg(), 'jpg'), null);
	});

	test('anything else is refused, with the reason', () => {
		const refused = (picture, words) => assert.match(coverProblem(picture) ?? '', words);
		for (const other of [SVG, text('%PDF-1.7\n'), text('GIF89a'.padEnd(40, 'x')), text('<html>'.padEnd(40, ' ')),
			png().subarray(0, 40), jpeg().subarray(0, 300), webp.lossless().subarray(0, 18),
			// Signatures with nothing, or the wrong thing, behind them
			png(600, 800).subarray(0, 8), new Uint8Array([0xff, 0xd8, 0xff, ...Array(30).fill(0)]),
			text(`RIFF${'\u0000'.repeat(4)}WEBPjunk`.padEnd(40, 'x'))]) {
			refused(other, /not a whole PNG, JPEG or WebP/);
		}
		refused(new Uint8Array(0), /empty/);
		refused(new Uint8Array(5 * 1024 * 1024 + 1), /5 MB/);
		refused(png(399, 600), /at least 400 by 500/);
		refused(png(600, 499), /at least 400 by 500/);
		refused(png(6001, 8000), /at most 6000/);
		refused(png(5000, 5500), /24 million/);
		refused(png(1000, 999), /upright/);
		refused(png(500, 901), /upright/);
		refused(jpeg(65535, 65535), /at most 6000/);
		refused(jpeg(600, 0), /at least/);
		refused(png(600, 800, {extra: [['acTL', new Uint8Array(8)]]}), /still picture/);
		refused(webp.extended(600, 800, [600, 800], 2), /still picture/);
		// A small stated canvas around a huge picture is not believed
		refused(webp.extended(600, 800, [16000, 16000]), /not a whole/);
	});

	test('damaged bytes never break the reader', () => {
		let seed = 7;
		const next = (n) => {
			seed = (seed * 48271) % 2147483647;
			return seed % n;
		};
		for (const whole of [png(450, 600), jpeg(), webp.lossy(), webp.extended()]) {
			for (let i = 0; i < 1500; i += 1) {
				const broken = whole.slice(0, i % 3 ? 16 + next(Math.min(whole.length, 200)) : whole.length);
				for (let k = next(6); k >= 0; k -= 1) broken[next(Math.min(broken.length, 64))] = next(256);
				const found = readPicture(broken);
				assert.ok(found === null || (Number.isInteger(found.width) && Number.isInteger(found.height)));
				coverProblem(broken);
			}
		}
	});

	test('only a cover’s place is called one', () => {
		assert.equal(coverSlot('cover.png'), 'png');
		for (const other of ['png', 'cover.svg', 'cover.png.exe', 'xcover.png', null, undefined]) {
			assert.equal(coverSlot(other), null);
		}
	});
});

describe('who may change a cover, and who may see it', () => {
	let site;
	let paper;
	before(async () => {
		site = await freshSite();
		paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
	});
	after(() => site.close());

	const add = (who, volume = '1', number = '1', extension = 'png', words = 'A painted wave', credit = 'A. Painter') =>
		site.call(who, 'add_issue_cover', JOURNAL, volume, number, extension, words, credit);
	const seen = async (who) => (await site.run(who, 'select storage_path from public.issue_covers'))
		.map((r) => r.storage_path);
	/** What the store would show this person, once a file lies there */
	const inStore = async (who, place) => (await site.run(who,
		`select 1 from storage.objects where bucket_id = 'papers' and name = $1`, [place])).length;
	const arrive = async (who, place, size = 1000) => {
		await site.db.transaction(async (tx) => {
			await tx.exec('set local role service_role');
			await tx.query('select public.store_record_upload($1, $2, $3)', [place, size, 'a'.repeat(64)]);
		});
		await site.db.query(`insert into storage.objects values ('papers', $1) on conflict do nothing`, [place]);
	};
	const removed = async () => (await site.db.query('select path from app.removed_files')).rows.map((r) => r.path);

	test('only a manager of that journal registers or fills one', async () => {
		for (const who of ['editor', 'author', 'reviewer1', 'stranger', 'otherEditor', null]) {
			await denied(add(who));
		}
		await denied(site.call('manager', 'add_issue_cover', OTHER_JOURNAL, '1', '1', 'png', 'x', ''));
		await assert.rejects(add('manager', '1', '1', 'svg'), /PNG, JPEG or WebP/);
		await assert.rejects(add('manager', '1', '1', null), /PNG, JPEG or WebP/);
		await assert.rejects(add('manager', ' ', ''), /volume or the issue/);
		await assert.rejects(add('manager', '1', '1', 'png', '  ‮ '), /describe/);
		await assert.rejects(add('manager', '1', '1', 'png', 'x'.repeat(301)), /longer than 300/);
		await assert.rejects(add('manager', '1', '1', 'png', 'x', 'y'.repeat(201)), /longer than 200/);
		await assert.rejects(add('manager', 'v'.repeat(21)), /check constraint/);
		const place = await add('manager');
		assert.match(place, new RegExp(`^${JOURNAL}/[0-9a-f-]{36}$`));
		assert.equal(await site.call('manager', 'upload_slot', place), 'cover.png');
		for (const who of ['editor', 'author', 'stranger']) {
			assert.equal(await site.call(who, 'upload_slot', place), null, who);
			await assert.rejects(site.upload(who, place), /not allowed/);
		}
		await denied(site.call(null, 'upload_slot', place));
		// Hidden direction changes are taken out of the words
		await add('manager', '9', '9', 'png', 'a‮wave\u0007here', 'b⁦y');
		const [kept] = (await site.db.query(`select description, credit from public.issue_covers where volume = '9'`)).rows;
		assert.deepEqual(kept, {description: 'a wave here', credit: 'b y'});
		// Nobody writes to the tables directly
		await denied(site.run('manager', 'update public.issue_covers set stored = true'));
		await denied(site.run('manager', 'select * from app.cover_uploads'));
	});

	test('an unpublished issue’s cover is for staff only', async () => {
		const place = await add('manager', '1', '1');
		// Not arrived: staff see the record, nobody else does
		assert.ok((await seen('editor')).includes(place));
		assert.deepEqual(await seen(null), []);
		await assert.rejects(arrive('manager', place, 5 * 1024 * 1024 + 1), /at most 5 MB/);
		await arrive('manager', place);
		assert.equal(await site.call('manager', 'upload_slot', place), null, 'filled once');
		for (const who of [null, 'author', 'stranger', 'otherEditor', 'reviewer1']) {
			assert.deepEqual(await seen(who), [], String(who));
			assert.equal(await inStore(who, place), 0, String(who));
		}
		assert.equal(await inStore('editor', place), 1);
		// Publishing something in the issue makes it public
		await publishPaper(site, 'editor', paper, {volume: '1', issue: '1'});
		for (const who of [null, 'stranger']) {
			assert.deepEqual(await seen(who), [place], String(who));
			assert.equal(await inStore(who, place), 1);
		}
	});

	test('a new picture takes the old one’s place only when it has arrived', async () => {
		const [old] = await seen(null);
		const abandoned = await add('manager');
		assert.deepEqual(await seen(null), [old]);
		const next = await add('manager', '1', '1', 'webp', 'Another');
		assert.ok((await removed()).includes(abandoned), 'the unfinished one is dropped');
		await assert.rejects(site.upload('manager', abandoned), /not allowed/);
		assert.deepEqual(await seen(null), [old]);
		await arrive('manager', next);
		assert.deepEqual(await seen(null), [next]);
		assert.ok((await removed()).includes(old));
		assert.equal(await inStore(null, old), 0, 'the old file is no longer readable');
	});

	test('words can be changed, and removal brings the drawn cover back', async () => {
		await denied(site.call('editor', 'describe_issue_cover', JOURNAL, '1', '1', 'x', ''));
		await site.call('manager', 'describe_issue_cover', JOURNAL, '1', '1', 'New words', '');
		const [row] = await site.run(null, 'select description, credit from public.issue_covers');
		assert.deepEqual(row, {description: 'New words', credit: ''});
		await assert.rejects(site.call('manager', 'describe_issue_cover', JOURNAL, '7', '7', 'x', ''), /no picture/);
		const [place] = await seen(null);
		await denied(site.call('editor', 'remove_issue_cover', JOURNAL, '1', '1'));
		await site.call('manager', 'remove_issue_cover', JOURNAL, '1', '1');
		assert.deepEqual(await seen(null), []);
		assert.equal(await inStore(null, place), 0);
		assert.ok((await removed()).includes(place));
	});

	test('a manager who loses the role while uploading is refused', async () => {
		const place = await add('manager', '3', '1');
		await site.db.query(`delete from public.journal_roles where user_id = $1`, [people.manager]);
		assert.equal(await site.call('manager', 'upload_slot', place), null);
		await assert.rejects(arrive('manager', place), /not allowed/);
		await site.db.query(`insert into public.journal_roles values ($1, $2, 'manager')`, [JOURNAL, people.manager]);
		await arrive('manager', place);
	});

	test('manuscripts still upload as before', async () => {
		const draft = await site.call('author', 'create_submission', JOURNAL, 'Draft', '', 'Ada Author');
		const place = await site.call('author', 'add_file', draft, 'manuscript', 'docx');
		assert.equal(await site.call('author', 'upload_slot', place), 'docx');
		await site.upload('author', place);
		assert.equal(await site.call('author', 'upload_slot', place), null);
	});
});

describe('announcements and calls for papers', () => {
	let site;
	before(async () => (site = await freshSite()));
	after(() => site.close());

	const save = (who, {id = null, journal = JOURNAL, kind = 'call', title = 'Send us trials', body = 'Words.',
		closes = null, collection = null, published = true} = {}) =>
		site.call(who, 'save_announcement', journal, id, kind, title, body, closes, collection, published);
	const titles = async (who) => (await site.run(who, 'select title from public.announcements order by title'))
		.map((r) => r.title);

	test('managers and editors of the journal write them; nobody else does', async () => {
		for (const who of ['author', 'reviewer1', 'stranger', 'otherEditor', null]) await denied(save(who));
		const made = await save('editor');
		await save('manager', {id: made, title: 'Changed'});
		await denied(save('otherEditor', {id: made, journal: OTHER_JOURNAL, title: 'Taken'}));
		await denied(site.call('otherEditor', 'delete_announcement', made));
		await denied(site.call('author', 'delete_announcement', made));
		await denied(site.run('editor', `update public.announcements set title = 'x'`));
		await denied(site.run('editor', 'delete from public.announcements'));
		assert.deepEqual(await titles(null), ['Changed']);
		await site.call('editor', 'delete_announcement', made);
		assert.deepEqual(await titles(null), []);
	});

	test('drafts are read by the journal’s staff only', async () => {
		const made = await save('editor', {title: 'Draft', published: false});
		for (const who of [null, 'author', 'stranger', 'otherEditor']) assert.deepEqual(await titles(who), []);
		assert.deepEqual(await titles('manager'), ['Draft']);
		await save('editor', {id: made, title: 'Draft', published: true});
		assert.deepEqual(await titles(null), ['Draft']);
		const [first] = await site.run(null, 'select published_at from public.announcements');
		await save('editor', {id: made, title: 'Draft', published: true});
		const [again] = await site.run(null, 'select published_at from public.announcements');
		assert.deepEqual(again.published_at, first.published_at, 'changing it keeps its date');
		await save('editor', {id: made, title: 'Draft', published: false});
		assert.deepEqual(await titles(null), []);
	});

	test('empty, over-long and disguised text is refused', async () => {
		for (const [changes, words] of [[{title: '  '}, /title/], [{title: 'x'.repeat(201)}, /200/],
			[{title: 'a‮b'}, /check constraint/], [{title: 'a\nb'}, /check constraint/],
			[{body: ' \n '}, /write the text/], [{body: 'x'.repeat(10001)}, /10,000/],
			[{body: 'a\u0000b'}, /./], [{body: 'a‮b'}, /check constraint/], [{body: 'a\u000Cb'}, /check constraint/],
			[{kind: 'advert'}, /check constraint/], [{closes: '1999-01-01'}, /check constraint/],
			[{closes: 'soon'}, /date/], [{collection: 'x'.repeat(101)}, /100/]]) {
			await assert.rejects(save('editor', changes), words, JSON.stringify(changes).slice(0, 60));
		}
		await save('editor', {title: HOSTILE, body: `Line one\r\n\r\n${HOSTILE}\ttab`, collection: '  Two\n words  '});
		const [row] = await site.run(null, 'select title, collection from public.announcements');
		assert.deepEqual(row, {title: HOSTILE, collection: 'Two words'});
	});

	test('closed and current are decided by the day, in UTC', () => {
		const now = new Date('2026-06-10T23:30:00Z');
		const item = (more) => ({kind: 'call', published_at: new Date('2026-01-01'), closes_on: null, ...more});
		assert.equal(isClosed(item({closes_on: new Date('2026-06-10')}), now), false, 'open on its last day');
		assert.equal(isClosed(item({closes_on: new Date('2026-06-09')}), now), true);
		assert.equal(isClosed(item({closes_on: '2026-06-09'}), now), true);
		assert.equal(isCurrent(item(), now), true, 'a call without a date stays');
		assert.equal(isCurrent(item({kind: 'announcement'}), now), false, 'an old announcement does not');
		assert.equal(isCurrent(item({kind: 'announcement', published_at: new Date('2026-05-01')}), now), true);
		assert.equal(isCurrent(item({kind: 'announcement', closes_on: new Date('2026-07-01')}), now), true);
		assert.equal(isCurrent(item({closes_on: new Date('2026-06-09')}), now), false);
		assert.equal(isCurrent(item({published_at: null}), now), false);
	});
});

describe('special collections', () => {
	let site;
	let paper;
	before(async () => {
		site = await freshSite();
		paper = await submitted(site);
		await decide(site, 'editor', paper, 'accept', 'Yes.');
	});
	after(() => site.close());
	const set = (who, ids, name) => site.call(who, 'set_collection', ids, name);
	const rows = () => site.run(null, 'select submission_id, name from public.article_collections');

	test('only published articles, and only by someone who may edit them', async () => {
		await denied(set('editor', [paper], 'Early'));
		await publishPaper(site, 'editor', paper);
		// editorAuthor wrote it; emailEditor is listed on it by address
		for (const who of ['editorAuthor', 'emailEditor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(set(who, [paper], 'Mine'));
		}
		await assert.rejects(set('editor', [], 'x'), /between 1 and 200/);
		await assert.rejects(set('editor', [paper], 'x'.repeat(101)), /100/);
		// All or none
		await denied(set('editor', [paper, '00000000-0000-4000-8000-999999999999'], 'Half'));
		assert.deepEqual(await rows(), []);
		await set('editor', [paper], '  Sleep‮ and   work ');
		assert.deepEqual(await rows(), [{submission_id: paper, name: 'Sleep and work'}]);
		await set('manager', [paper], 'Another');
		assert.deepEqual((await rows()).map((r) => r.name), ['Another']);
		await denied(site.run('editor', 'delete from public.article_collections'));
		await set('editor', [paper], '   ');
		assert.deepEqual(await rows(), []);
	});

	test('addresses are made of plain characters, and differ for differing names', () => {
		const names = ['../../etc/passwd', 'A/B', 'A B', 'a b', '<script>', 'Éducation', 'التعليم', '.', 'x'.repeat(300)];
		const slugs = names.map(collectionSlug);
		for (const slug of slugs) assert.match(slug, /^[a-z0-9-]{1,60}$/);
		assert.equal(new Set(slugs).size, names.length);
		assert.match(collectionSlug('Éducation'), /^education-/);
		assert.deepEqual(collectionsOf([{submission_id: 'a'}], [{submission_id: 'gone', name: 'N'}]), []);
		for (const bad of ['../x', 'a/b', `${JOURNAL}/../../x`, '']) {
			assert.throws(() => coverFile({storage_path: bad, extension: 'png'}), /not a cover place/);
		}
		assert.throws(() => coverFile({storage_path: `${JOURNAL}/${JOURNAL}`, extension: 'svg'}), /not a cover place/);
	});
});

const article = (n, more = {}) => ({submission_id: `00000000-0000-4000-8000-0000000000${n}`, title: `Article ${n}`,
	abstract: 'About it.', authors: ['Ada Author'], author_details: [], published_at: new Date(Date.UTC(2026, 0, n)),
	volume: '1', issue: '1', first_page: null, last_page: null, doi: null, licence: 'CC BY 4.0',
	file_extension: null, section: null, keywords: [], ...more});
const PLACE = `${JOURNAL}/00000000-0000-4000-8000-0000000000aa`;

describe('the public website', () => {
	const now = new Date('2026-06-10T12:00:00Z');
	const journal = {name: 'The <Journal>', issn: null, contact_email: 'j@example.org', about: {}};
	const note = (id, more = {}) => ({id, kind: 'call', title: `Call ${id}`, body: 'Words.', closes_on: null,
		collection: null, published_at: new Date('2026-06-01'), updated_at: new Date('2026-06-02'), ...more});
	const cover = (more = {}) => ({storage_path: PLACE, journal_id: JOURNAL, volume: '1', number: '1',
		extension: 'png', description: 'A wave', credit: 'A. Painter', stored: true, ...more});
	const articles = [article(11), article(12, {volume: '1', issue: '2'})];
	const build = (more = {}) => buildSite({journal, articles, notices: [], files: new Map(), now, ...more},
		'https://j.example.net/');
	const pagesOf = (site) => [...site].filter(([name]) => /\.(html|xml)$/.test(name));

	test('without announcements, covers or collections nothing of theirs appears', () => {
		const site = build();
		assert.ok(!site.has('announcements.html'));
		assert.doesNotMatch(site.get('index.html'), /class="news"|announcements\.html|<img/);
		assert.match(site.get('index.html'), /<svg class="cover/);
	});

	test('a cover of the journal’s own replaces the drawn one everywhere, with words beside it', () => {
		const own = cover();
		const picture = png();
		const site = build({covers: [own], coverFiles: new Map([[PLACE, picture]])});
		assert.equal(site.get('covers/00000000-0000-4000-8000-0000000000aa.png'), picture);
		const shows = (name, up) => {
			const page = site.get(name);
			assert.match(page, new RegExp(`<img class="cover own" src="${up}covers/00000000-0000-4000-8000-0000000000aa\\.png" alt="A wave"`), name);
			assert.match(page, /Cover: A\. Painter/, name);
		};
		shows('archive.html', '');
		shows('issues/v1-n1.html', '../');
		assert.match(site.get('issues/v1-n1.html'), /<p class="meta journal-line" dir="auto">The &lt;Journal&gt;<\/p><h1 dir="auto">Volume 1, issue 1/);
		// The other issue keeps its drawn cover
		assert.doesNotMatch(site.get('issues/v1-n2.html'), /<img class="cover own"/);
		assert.match(site.get('issues/v1-n2.html'), /<svg class="cover/);
		// On the front page when it is the current issue
		const front = build({covers: [cover({number: '2'})], coverFiles: new Map([[PLACE, picture]])}).get('index.html');
		assert.match(front, /<div class="current-cover"><figure class="cover-box"><img class="cover own"/);
		assert.match(front, /class="meta journal-line"/);
		// Removed again
		assert.doesNotMatch(build({covers: []}).get('issues/v1-n1.html'), /<img/);
		assert.throws(() => build({covers: [own]}), /cover is missing/);
	});

	test('a cover still arriving, or of an issue with nothing published, is not written', () => {
		const waiting = [cover({stored: false}), cover({number: '7', description: 'SECRET'})];
		const site = build({covers: waiting, coverFiles: new Map([[PLACE, png()]])});
		for (const [name, content] of site) {
			assert.ok(!name.startsWith('covers/'), name);
			if (typeof content === 'string') assert.doesNotMatch(content, /SECRET/, name);
		}
	});

	test('current calls head the front page; closed ones are marked; drafts never appear', () => {
		const site = build({announcements: [note('open', {closes_on: new Date('2026-06-10')}),
			note('shut', {closes_on: new Date('2026-06-09')}), note('hidden', {title: 'DRAFTWORDS', body: 'DRAFTWORDS', published_at: null})]});
		const front = site.get('index.html');
		assert.match(front, /class="news"/);
		assert.match(front, /Call open/);
		assert.doesNotMatch(front, /Call shut/);
		assert.ok(front.indexOf('class="news"') < front.indexOf('class="current"'));
		assert.match(front, /href="announcements\.html">Announcements<\/a>/);
		const page = site.get('announcements.html');
		assert.match(page, /id="a-shut">\s*<p class="news-kind">Call for papers <strong class="mark">Closed<\/strong>/);
		assert.match(page, /Closed on <time datetime="2026-06-09">9 June 2026/);
		assert.doesNotMatch(page.split('id="a-open"')[1].split('</article>')[0], /class="mark"/);
		assert.match(site.get('feed.xml'), /<title>Call for papers: Call open<\/title>/);
		assert.match(site.get('feed.xml'), /<title>Call for papers \(Closed\): Call shut<\/title>/);
		assert.match(site.get('feed.xml'), /<title>Article 12<\/title>/);
		assert.match(site.get('sitemap.xml'), /announcements\.html<\/loc><lastmod>2026-06-02/);
		for (const [name, content] of pagesOf(site)) assert.doesNotMatch(content, /DRAFTWORDS|[#"]a-hidden/, name);
		// Nothing current: no strip, but the page remains
		const quiet = build({announcements: [note('shut', {closes_on: new Date('2026-06-09')})]});
		assert.doesNotMatch(quiet.get('index.html'), /class="news"/);
		assert.ok(quiet.has('announcements.html'));
		assert.ok(!build({announcements: [note('hidden', {published_at: null})]}).has('announcements.html'));
	});

	test('a collection has a page, linked from its articles and its call', () => {
		const slug = collectionSlug('Sleep');
		const site = build({memberships: [{submission_id: articles[0].submission_id, name: 'Sleep'}],
			announcements: [note('c', {collection: 'Sleep'}), note('d', {collection: 'Nothing yet'})]});
		const page = site.get(`collections/${slug}.html`);
		assert.match(page, /Article 11/);
		assert.doesNotMatch(page, /Article 12/);
		assert.match(page, /href="\.\.\/announcements\.html#a-c"/);
		assert.match(site.get(`articles/${articles[0].submission_id}/index.html`),
			new RegExp(`href="\\.\\./\\.\\./collections/${slug}\\.html">Sleep`));
		assert.match(site.get('announcements.html'), new RegExp(`collections/${slug}\\.html`));
		assert.match(site.get('announcements.html'), /Special collection: Nothing yet/);
		assert.match(site.get('archive.html'), new RegExp(slug));
		assert.match(site.get('sitemap.xml'), new RegExp(`collections/${slug}\\.html`));
		assert.equal([...site.keys()].filter((n) => n.startsWith('collections/')).length, 1);
	});

	test('hostile words stay words on every page, in the feed and the sitemap', () => {
		const site = build({covers: [cover({description: HOSTILE, credit: HOSTILE})], coverFiles: new Map([[PLACE, png()]]),
			memberships: [{submission_id: articles[0].submission_id, name: HOSTILE}],
			announcements: [note('x"><b>', {title: HOSTILE, body: `${HOSTILE}\u0002\n\n${HOSTILE}`, collection: HOSTILE})]});
		for (const [name, content] of pagesOf(site)) {
			assert.doesNotMatch(content, /<script(?! type="application\/ld\+json">)|<img src=x|<b>|\u0002/, name);
			// Every picture is one of the journal's own covers
			for (const [, from] of content.matchAll(/<img[^>]*?src="([^"]*)"/g)) assert.match(from, /covers\/[0-9a-f-]{36}\.png$/);
		}
		assert.match(site.get('announcements.html'), /&lt;script&gt;/);
		for (const name of site.keys()) assert.match(name, /^[A-Za-z0-9/._-]+$/);
	});
});

describe('the browser demo', () => {
	let opened;
	before(async () => {
		const root = new URL('../', import.meta.url);
		opened = await openStore({PGlite, loadText: async (file) => (file === 'db/migrations.json'
			? JSON.stringify((await readdir(new URL('db/migrations/', root))).filter((n) => n.endsWith('.sql')).sort())
			: readFile(new URL(file, root), 'utf8'))});
	});
	after(() => opened.close());

	test('a visitor finds several sample issues, announcements and a collection, and no draft', async () => {
		const visitor = opened.session(null);
		const where = {journal_id: DEMO_JOURNAL};
		const [articles, issues, own, [journal]] = await Promise.all([visitor.select('articles', where),
			visitor.select('issues', where), readPresence(visitor.select, DEMO_JOURNAL), visitor.select('journals')]);
		const site = buildSite({journal, articles: articles.map((a) => ({...a, file_extension: null, figure_places: {}})),
			notices: [], files: new Map(), issues, ...own}, 'https://demo.example.net/');
		assert.equal([...site.keys()].filter((n) => n.startsWith('issues/')).length, 4);
		assert.match(site.get('issues/v1-n2.html'), /rel="prev"/);
		assert.match(site.get('issues/v1-n2.html'), /rel="next"/);
		assert.match(site.get('index.html'), /Sample call: sleep and working hours/);
		assert.doesNotMatch(site.get('index.html'), /Sample call: school health/);
		assert.ok(own.announcements.every((a) => /^Sample /.test(a.title) && a.published_at));
		assert.ok(issues.every((i) => /\(sample\)$/.test(i.title)));
		assert.equal([...site.keys()].filter((n) => n.startsWith('collections/')).length, 1);
		const manager = opened.session(PEOPLE.find((p) => p.name.startsWith('Maryam')).id);
		assert.ok((await manager.select('announcements', where)).some((a) => !a.published_at));
	});

	test('a cover uploaded in the demo is shown to visitors, and a pending one is not', async () => {
		const manager = opened.session(PEOPLE.find((p) => p.name.startsWith('Maryam')).id);
		const visitor = opened.session(null);
		const args = {p_journal: DEMO_JOURNAL, p_volume: '1', p_number: '4', p_extension: 'png',
			p_description: 'Stripes', p_credit: ''};
		const place = await manager.rpc('add_issue_cover', args);
		await assert.rejects(visitor.download(place), /not allowed/);
		await manager.upload(place, png(400, 500));
		assert.deepEqual(await visitor.download(place), png(400, 500));
		const coming = await manager.rpc('add_issue_cover', {...args, p_volume: '8'});
		await manager.upload(coming, png(400, 500));
		await assert.rejects(visitor.download(coming), /not allowed/);
		assert.ok(await manager.download(coming));
	});
});

describe('the hosted upload function', () => {
	const URL_ = 'https://x.supabase.co';
	const AT = `${JOURNAL}/00000000-0000-4000-8000-0000000000aa`;
	const send = async (slot, bytes) => {
		const asked = [];
		const handler = createHandler({url: URL_, secretKey: 'secret', log: () => {}, fetch: async (url, options = {}) => {
			asked.push({url: String(url), ...options});
			if (String(url).endsWith('/rpc/upload_slot')) return new Response(JSON.stringify(slot));
			if (String(url).endsWith('/rpc/store_removed')) return new Response('[]');
			return new Response('{}');
		}});
		const answer = await handler(new Request(`${URL_}/functions/v1/upload?path=${AT}`,
			{method: 'POST', headers: {authorization: 'Bearer person'}, body: bytes}));
		return {status: answer.status, message: (await answer.json()).message ?? '',
			stored: asked.find((r) => r.url.includes('/storage/v1/object/papers/'))};
	};

	test('holds a cover’s place to the limits for covers', async () => {
		for (const [picture, words] of [[SVG, /not a whole/], [png(100, 100), /at least/], [png(900, 600), /upright/],
			[jpeg(), /real PNG/], [text('%PDF-1.7 x'.padEnd(50)), /not a whole/],
			[new Uint8Array(5 * 1024 * 1024 + 1), /5 MB/]]) {
			const refused = await send('cover.png', picture);
			assert.equal(refused.status, 400);
			assert.match(refused.message, words);
			assert.equal(refused.stored, undefined);
		}
		for (const [slot, picture, type] of [['cover.png', png(), 'image/png'], ['cover.jpg', jpeg(), 'image/jpeg'],
			['cover.webp', webp.lossless(), 'image/webp']]) {
			const taken = await send(slot, picture);
			assert.equal(taken.status, 200, taken.message);
			assert.equal(taken.stored.headers['Content-Type'], type);
		}
		assert.equal((await send('cover.svg', SVG)).status, 400);
	});
});

describe('the self-contained server', () => {
	const PASSWORD = 'a long made-up password';
	let folder;
	let running;
	let manager;
	let journal;
	before(async () => {
		folder = await mkdtemp(path.join(tmpdir(), 'pj-presence-'));
		running = await start({dataDir: folder, port: 0, log: () => {}});
		const kept = new Map();
		manager = createServerSite({base: running.address.replace(/\/$/, ''), storage: browserStorage(() => ({
			getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k)}))});
		await manager.auth.setup({journal: 'Server Journal', slug: 'server', review_model: 'open',
			email: 'm@example.org', password: PASSWORD});
		[journal] = await manager.store.select('journals');
		// An imported article is the shortest way to a published issue
		await manager.store.rpc('import_prepare', {p_journal: journal.id, p_source_id: 'one', p_extension: null});
		await manager.store.rpc('import_article', {p_journal: journal.id, p_source_id: 'one', p_details: JSON.stringify(
			{title: 'First', published: '2026-01-02', volume: '1', issue: '1', authors: [{name: 'Ada'}]})});
	});
	after(async () => {
		await running?.close();
		if (folder) await rm(folder, {recursive: true, force: true, maxRetries: 5});
	});

	const get = (route) => new Promise((resolve, reject) => {
		const url = new URL(route, running.address);
		httpRequest(url, {agent: false}, (response) => {
			const parts = [];
			response.on('data', (part) => parts.push(part));
			response.on('end', () => resolve({status: response.statusCode, headers: response.headers,
				body: Buffer.concat(parts)}));
		}).on('error', reject).end();
	});
	const html = async (route) => String((await get(route)).body);
	const add = (volume, extension = 'png') => manager.store.rpc('add_issue_cover', {p_journal: journal.id,
		p_volume: volume, p_number: '1', p_extension: extension, p_description: HOSTILE, p_credit: 'Studio'});

	test('refuses hostile pictures and keeps nothing of them', async () => {
		assert.match(await html('journal/issues/v1-n1.html'), /<svg class="cover/);
		for (const [picture, words] of [[SVG, /not a whole/], [png(100, 100), /at least/], [png(6001, 8000), /at most 6000/],
			[png(900, 600), /upright/], [jpeg(), /real PNG/], [png().subarray(0, 60), /not a whole/],
			[text('<!doctype html><script>alert(1)</script>'), /not a whole/],
			[new Uint8Array(5 * 1024 * 1024 + 1), /5 MB/]]) {
			const place = await add('1');
			await assert.rejects(manager.store.upload(place, picture), words);
		}
		assert.match(await html('journal/issues/v1-n1.html'), /<svg class="cover/);
		assert.deepEqual(await readdir(path.join(folder, 'arriving')), []);
		assert.deepEqual((await running.data.own('select 1 from public.issue_covers where stored')), []);
	});

	test('shows an accepted cover to readers at once, and removes it again', async () => {
		const place = await add('1');
		const picture = png();
		await manager.store.upload(place, picture);
		const page = await html('journal/issues/v1-n1.html');
		const address = /<img class="cover own" src="\.\.\/(covers\/[0-9a-f-]{36}\.png)"/.exec(page)?.[1];
		assert.ok(address, 'the page shows the picture');
		assert.doesNotMatch(page, /<script(?! type="application\/ld\+json">)|<img src=x/);
		const file = await get(`journal/${address}`);
		assert.equal(file.status, 200);
		assert.equal(file.headers['content-type'], 'image/png');
		assert.equal(file.headers['x-content-type-options'], 'nosniff');
		assert.match(file.headers['content-security-policy'], /default-src 'none'/);
		assert.deepEqual(new Uint8Array(file.body), picture);
		assert.equal((await get(`api/file?path=${place}`)).status, 200);
		await manager.store.rpc('remove_issue_cover', {p_journal: journal.id, p_volume: '1', p_number: '1'});
		assert.equal((await get(`journal/${address}`)).status, 404);
		assert.equal((await get(`api/file?path=${place}`)).status, 403);
		assert.match(await html('journal/issues/v1-n1.html'), /<svg class="cover/);
	});

	test('keeps a coming issue’s cover and a draft from visitors', async () => {
		const place = await add('2', 'webp');
		await manager.store.upload(place, webp.lossless());
		assert.equal((await get(`api/file?path=${place}`)).status, 403);
		assert.equal((await get(`journal/covers/${place.split('/')[1]}.webp`)).status, 404);
		await manager.store.rpc('save_announcement', {p_journal: journal.id, p_announcement: null, p_kind: 'call',
			p_title: 'NOT-YET', p_body: 'Draft.', p_closes_on: null, p_collection: null, p_published: false});
		assert.equal((await get('journal/announcements.html')).status, 404);
		assert.doesNotMatch(await html('journal/feed.xml'), /NOT-YET/);
		await manager.store.rpc('save_announcement', {p_journal: journal.id, p_announcement: null, p_kind: 'call',
			p_title: 'NOW-OPEN', p_body: 'Send work.', p_closes_on: '2199-01-01', p_collection: null, p_published: true});
		assert.match(await html('journal/'), /NOW-OPEN/);
		const listed = await html('journal/announcements.html');
		assert.match(listed, /NOW-OPEN/);
		assert.doesNotMatch(listed, /NOT-YET/);
		const [item] = (await manager.store.select('announcements')).filter((a) => a.title === 'NOW-OPEN');
		assert.ok(item.closes_on instanceof Date && item.updated_at instanceof Date);
	});
});
