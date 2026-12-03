// The website in more than one language: structure, links, alternates, direction, size
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSite} from '../app/site.js';
import {extraLanguages} from '../app/site-multilingual.js';

const ID = '00000000-0000-4000-8000-000000000001';
const BASE = 'https://example.org/';
const about = {publisher: 'A Society', guidelines: 'Be clear.', review: 'Double blind', fees: 'None'};
const article = {submission_id: ID, journal_id: 'j', title: 'Evidence for a thing', abstract: 'Background: x.\nResults: y.',
	authors: ['A One', 'B Two'], author_details: [], published_at: new Date('2026-03-01'), volume: '1', issue: '1',
	elocation_id: 'e0001', licence: 'https://creativecommons.org/licenses/by/4.0', file_extension: 'pdf', file_path: 'p',
	keywords: [], doi: null, received_on: new Date('2026-01-01'), accepted_on: new Date('2026-02-01')};
const PDF = new Uint8Array([1, 2, 3, 4, 5]);
const build = (extra, more = {}) => buildSite({journal: {id: 'j', slug: 'j', name: 'Journal', issn: '2049-3630',
	contact_email: 'desk@example.org', about: {...about, ...extra}}, articles: [article], notices: [],
	files: new Map([[ID, PDF]]), ...more}, BASE);
const text = (out, name) => String(out.get(name));

test('without extra languages the build has no language folders, alternates or list', () => {
	const out = build({});
	assert.ok(![...out.keys()].some((name) => /^(fr|pt|ar)\//.test(name)));
	for (const [name, content] of out) {
		if (!name.endsWith('.html')) continue;
		assert.doesNotMatch(String(content), /hreflang|class="languages"/, name);
	}
	assert.doesNotMatch(text(out, 'sitemap.xml'), /xhtml/);
	assert.deepEqual([...build({site_languages: ''}).keys()], [...out.keys()]);
});

test('the extra languages asked for are read tolerantly and never repeat the main one', () => {
	assert.deepEqual(extraLanguages({about: {site_languages: 'fr, pt ,xx,fr,en'}}), ['fr', 'pt']);
	assert.deepEqual(extraLanguages({about: {site_languages: ['ar', 'en']}}), ['ar']);
	assert.deepEqual(extraLanguages({about: {site_language: 'fr', site_languages: 'fr,en'}}), ['en']);
	assert.deepEqual(extraLanguages({about: {}}), []);
});

const multi = () => build({site_languages: 'fr,ar'});

test('each extra language holds the pages, with its own language and direction, and no binary file', () => {
	const out = multi();
	for (const code of ['fr', 'ar']) {
		for (const page of ['index.html', 'about.html', 'all.html', 'archive.html', 'policies.html', 'guidelines.html',
			`articles/${ID}/index.html`, 'issues/v1-n1.html']) {
			assert.ok(out.has(`${code}/${page}`), `${code}/${page}`);
		}
		const copies = [...out.keys()].filter((name) => name.startsWith(`${code}/`));
		assert.ok(copies.every((name) => name.endsWith('.html')), 'only pages are repeated');
	}
	assert.match(text(out, 'fr/index.html'), /<html lang="fr">/);
	assert.match(text(out, 'ar/index.html'), /<html lang="ar" dir="rtl">/);
	assert.match(text(out, 'index.html'), /<html lang="en">/);
	// What was written stays as written; the labels are in the language
	assert.match(text(out, `fr/articles/${ID}/index.html`), /Evidence for a thing/);
	assert.match(text(out, `fr/articles/${ID}/index.html`), /Résumé/);
	// Nothing that is not a page is held twice
	const files = [...out].filter(([name, content]) => typeof content !== 'string');
	assert.equal(files.filter(([, content]) => content === PDF).length, 1);
	assert.ok(out.has('feed.xml') && !out.has('fr/feed.xml'));
	assert.equal(text(out, 'feed.xml'), text(build({}), 'feed.xml'));
});

/** Every address a page links to, as a file that exists, and every in-page anchor where it is a plain name */
function checkLinks(out) {
	const broken = [];
	const resolve = (from, value) => {
		const parts = from.split('/').slice(0, -1);
		for (const part of value.split('/')) {
			if (part === '..') parts.pop();
			else if (part && part !== '.') parts.push(part);
		}
		return parts.join('/');
	};
	for (const [name, content] of out) {
		if (!name.endsWith('.html') || typeof content !== 'string') continue;
		for (const [, value] of content.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
			if (!value || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) continue;
			const [path, fragment] = value.replaceAll('&amp;', '&').split('#');
			if (!path && fragment !== undefined) {
				if (/^[\w-]+$/.test(fragment) && !content.includes(`id="${fragment}"`)) broken.push(`${name} -> #${fragment}`);
				continue;
			}
			let target = resolve(name, path);
			if (path.endsWith('/') || target === '') target = `${target}${target ? '/' : ''}index.html`;
			if (!out.has(target)) broken.push(`${name} -> ${value}`);
		}
	}
	return broken;
}

test('every relative link and picture in the whole site resolves, in every language', () => {
	assert.deepEqual(checkLinks(multi()), []);
	assert.deepEqual(checkLinks(build({})), []);
});

test('the versions of a page list each other, with the same address both ways', () => {
	const out = multi();
	const alternates = (name) => {
		const head = /<head>[\s\S]*?<\/head>/.exec(text(out, name))[0];
		return new Map([...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]));
	};
	const canonical = (name) => [.../<link rel="canonical" href="([^"]+)">/g.exec(text(out, name)) ?? []][1];
	const fileOf = (url) => {
		const rest = url.slice(BASE.length);
		return rest === '' ? 'index.html' : rest.endsWith('/') ? `${rest}index.html` : rest;
	};
	for (const name of ['index.html', 'about.html', `articles/${ID}/index.html`, 'fr/all.html', 'ar/issues/v1-n1.html']) {
		const own = alternates(name);
		assert.deepEqual([...own.keys()].sort(), ['ar', 'en', 'fr', 'x-default']);
		assert.equal(own.get('x-default'), own.get('en'));
		assert.equal(own.get(name.split('/')[0] === 'fr' || name.startsWith('ar/') ? name.slice(0, 2) : 'en'), canonical(name));
		assert.equal((text(out, name).match(/rel="canonical"/g) ?? []).length, 1, 'one canonical');
		for (const [code, url] of own) {
			if (code === 'x-default') continue;
			const there = fileOf(url);
			assert.ok(out.has(there), `${name} lists ${url}`);
			assert.equal(alternates(there).get(code === 'en' ? 'en' : code), url, 'it lists itself');
			assert.deepEqual(alternates(there), own, 'and the same set');
		}
	}
});

test('the foot of a page names the languages in their own scripts, linking to the same page', () => {
	const out = multi();
	const html = text(out, `fr/articles/${ID}/index.html`);
	const list = /<nav class="languages" aria-label="Langues">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
	assert.match(list, /<a href="\.\.\/\.\.\/\.\.\/articles\/[^"]+\/index\.html" hreflang="en" lang="en" dir="ltr" rel="alternate">English<\/a>/);
	assert.match(list, /<span lang="fr" dir="ltr" aria-current="true">Français<\/span>/);
	assert.match(list, /hreflang="ar" lang="ar" dir="rtl" rel="alternate">العربية<\/a>/);
	assert.ok(html.indexOf('class="languages"') > html.indexOf('<footer'));
	assert.ok(html.indexOf('class="languages"') < html.indexOf('</footer>'));
});

test('the sitemap lists every version of a page and says where the others are; the feed is only at the top', () => {
	const sitemap = text(multi(), 'sitemap.xml');
	assert.match(sitemap, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
	for (const loc of [BASE, `${BASE}fr/`, `${BASE}ar/`, `${BASE}fr/about.html`, `${BASE}ar/articles/${ID}/`]) {
		assert.ok(sitemap.includes(`<loc>${loc}</loc>`), loc);
	}
	assert.match(sitemap, /<xhtml:link rel="alternate" hreflang="ar" href="https:\/\/example\.org\/ar\/about\.html"\/>/);
	assert.match(sitemap, /hreflang="x-default" href="https:\/\/example\.org\/about\.html"/);
	assert.doesNotMatch(sitemap, /feed/);
});

test('a journal whose own language is French can offer English, and its top folder stays French', () => {
	const out = build({site_language: 'fr', site_languages: 'en'});
	assert.match(text(out, 'index.html'), /<html lang="fr">/);
	assert.match(text(out, 'en/index.html'), /<html lang="en">/);
	assert.match(text(out, 'index.html'), /hreflang="x-default" href="https:\/\/example\.org\/"/);
});
