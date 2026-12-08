// The layouts of the website's looks. site.js builds the same pieces for every
// website; where a journal has chosen a look, this file arranges them. Every look
// keeps every piece: it moves them, lists them differently and styles them.
import {lookOf} from './looks.js';
import {picture} from './cover-looks.js';
import {random} from './cover-art.js';
import {lookCss} from './look-styles.js';
import {FIGURE_FILE} from './fulltext/model.js';
import {SPEC_BY_ID} from './look-specs.js';
import {ORDERS} from './look-kit.js';

// The labels of a structured abstract whose first sentence a list may show
const SHOWN = [/^(Objectives?|Aims?|Purpose)[.:]\s*/i, /^(Results?|Findings)[.:]\s*/i, /^(Conclusions?|Interpretation)[.:]\s*/i];
// Full stops that do not end a sentence
const SHORT = /\b(vs|e\.g|i\.e|cf|approx|ca|al|Fig|Dr|Prof|St|No)\.$/;

export function sentences(text) {
	const found = [];
	let from = 0;
	for (const end of text.matchAll(/[.!?؟](?=\s+\p{Lu}|\s*$)/gu)) {
		const sentence = text.slice(from, end.index + 1);
		if (SHORT.test(sentence)) continue;
		found.push(sentence.trim());
		from = end.index + 1;
	}
	if (text.slice(from).trim()) found.push(text.slice(from).trim());
	return found;
}
const firstSentence = (text) => sentences(text)[0] ?? '';

// A result worth setting apart: a number of its own (not the one in "COVID-19") with an effect or an interval
const NUMBER = /(?<![\p{L}\p{N}-])\d/u;
const EFFECT = /%|\b(?:confidence interval|credible interval|prediction interval|interquartile|(?:risk|odds|hazard|rate|prevalence) ratios?|(?:risk|mean) differences?|prevalence|proportion|pooled|sensitivity|specificity|increas\w*|decreas\w*|reduc\w*)\b|\d-fold\b/i;
const SHORT_EFFECT = /\b(?:CI|CrI|IQR|a?[ORH]R|IRR|SMD|WMD|MD|AUC)\b/;
const measured = (sentence) => NUMBER.test(sentence) && (EFFECT.test(sentence) || SHORT_EFFECT.test(sentence));

/**
 * The first sentence of the aim, the results and the conclusions of an abstract
 * whose authors labelled them. Their own words and labels; nothing is written for
 * them, and an abstract without these labels gives nothing.
 * @param {object} [options]
 * @param {boolean} [options.measured]  give nothing unless a sentence of the results
 *   carries a number with an effect or an interval, and show that sentence
 * @returns {{label: string, text: string}[]}
 */
export function digest(abstract, options = {}) {
	const parts = String(abstract ?? '').split(/\n\s*\n/).map((part) => part.trim().replace(/\s+/g, ' '));
	const result = parts.find((p) => SHOWN[1].test(p));
	const figure = result && sentences(result.replace(SHOWN[1], '')).find(measured);
	if (options.measured && !figure) return [];
	return SHOWN.flatMap((kind) => {
		const part = parts.find((p) => kind.test(p));
		if (!part) return [];
		const [found] = kind.exec(part);
		const text = options.measured && kind === SHOWN[1] ? figure : firstSentence(part.slice(found.length));
		return text ? [{label: found.trim(),
			text: text.length > 240 ? `${text.slice(0, 240).replace(/\s+\S*$/, '')}…` : text}] : [];
	});
}

/**
 * @param {object} journal
 * @param {object} tools site.js's own: escape, voice, and `folio`: [address, the
 *   current issue's name, its month] as safe words, or null
 * @returns the chosen look's layouts, or null for the standard website
 */
export function siteLook(journal, {escape, voice: v, folio}) {
	const id = lookOf(journal);
	if (!id) return null;
	const {say} = v;

	/** The nameplate and navigation; the front page also says which issue is out */
	function masthead({name, nav, front, issn}) {
		const issue = front && folio ? `<p class="folio"><a href="${folio[0]}">${folio[1]}</a>${folio[2] ? ` <span>${folio[2]}</span>` : ''}${
			issn ? ` <span>ISSN ${escape(issn)}</span>` : ''}</p>` : '';
		return `<div class="band"><header class="top${front ? ' front' : ''}">${name}${issue ? `\n${issue}\n` : ''}<nav aria-label="${say('journalNav')}">${nav}</nav></header></div>`;
	}

	/** The picture of shapes that goes with one article, wherever it is listed */
	const drawn = (article, size) => picture(`${article.title} ${article.submission_id}`,
		Math.floor(random(String(article.submission_id))() * 24), size);

	/**
	 * The article's own figure where it has one, otherwise a picture of shapes. A
	 * retracted article's figure is not held up in a list.
	 */
	function thumb({article, at, retracted}) {
		const figure = !retracted && Object.keys(article.figure_places ?? {}).find((name) => FIGURE_FILE.test(name));
		const inside = figure ? `<img src="${at}${figure}" alt="" loading="lazy">` : drawn(article);
		// A second way to the same page, left out for the keyboard and screen readers
		return `<a class="thumb${figure ? ' figure' : ''}" href="${at}index.html" tabindex="-1" aria-hidden="true">${inside}</a>`;
	}

	/** One article in a list, its pieces in the order this look reads them */
	function entry(item) {
		const {article, title, by, summary, meta} = item;
		// A look made of parts says in which order its entry reads
		const spec = SPEC_BY_ID[id];
		if (spec) {
			const pages = article.first_page ? `<p class="at-page">${say('pages', {pages: v.range(`${escape(article.first_page)}${
				article.last_page ? `–${escape(article.last_page)}` : ''}`)})}</p>` : '';
			const pieces = {title, by, summary, meta, pages, thumb: thumb(item)};
			return ORDERS[spec.list].map((piece) => pieces[piece]);
		}
		if (id === 'weekly') {
			const pages = article.first_page ? `<p class="at-page">${say('pages', {pages: v.range(`${escape(article.first_page)}${
				article.last_page ? `–${escape(article.last_page)}` : ''}`)})}</p>` : '';
			return [title, by, summary, meta, pages];
		}
		if (id === 'ledger') {
			const pages = article.first_page ? `<p class="at-page">${say('pages', {pages: v.range(`${escape(article.first_page)}${
				article.last_page ? `–${escape(article.last_page)}` : ''}`)})}</p>` : '';
			return [pages, title, by, summary, meta];
		}
		if (id === 'stream' || id === 'notebook') return [meta, title, by, summary];
		if (id === 'atlas') return [by, title, summary, meta];
		if (id === 'poster' || id === 'digest' || id === 'rail') return [title, by, summary, meta];
		if (id === 'lecture') return [title, summary, by, meta];
		if (id === 'blocks') return [title, summary, by, meta];
		if (id === 'magazine') return [thumb(item), title, summary, by, meta];
		// Nor are the results of a retracted article set apart under its title
		const lines = item.retracted ? [] : digest(article.abstract);
		const marks = item.marks;
		return [title, by, lines.length ? `<div class="digest"${marks}>${lines.map((l) =>
			`<p><b>${escape(l.label)}</b> ${escape(l.text)}</p>`).join('')}</div>` : summary, meta];
	}

	const list = (items, {lead}) => `<ul class="list">${items.map((item, i) =>
		`<li${lead && i === 0 ? ' class="lead"' : ''}>${entry(item).filter(Boolean).join('\n')}</li>`).join('\n')}</ul>`;

	/** The head of an article's page: what it is, its title, who wrote it */
	function head(inside, actions, {article, retracted}) {
		if (id === 'blocks' || id === 'summary') return `<div class="head">\n${inside}\n${actions}\n</div>`;
		if (id === 'magazine') {
			const opener = retracted ? '' : `\n<div class="opener">${drawn(article, {wide: 900, high: 300})}</div>`;
			return `<div class="head">\n${inside}\n</div>${opener}\n${actions}`;
		}
		return `<div class="head">\n${inside}\n</div>\n${actions}`;
	}

	/**
	 * The front page, where it is arranged differently from the standard one;
	 * otherwise null, and the style sheet alone arranges it
	 */
	function home(p) {
		const all = p.count ? `<p class="all-link"><a href="all.html">${v.number('allCount', p.count)}</a></p>` : '';
		const side = p.facts ? `<aside class="facts" aria-label="${say('publishingHere')}">${p.facts}</aside>` : '';
		const latest = (chosen, lead) => (p.count && !chosen.length ? ''
			: `<h2>${say(p.count ? 'latestArticles' : 'articles')}</h2>\n${p.count ? p.list(chosen, '', lead) : `<p>${say('nothingYet')}</p>`}`);
		if (id === 'summary') {
			return `<main id="content">
${p.strip}
<div class="sm-home">
${p.current}
<div class="sm-main">${latest(p.latest, false)}
${all}</div>
${side}
</div>
${p.shelf}
</main>`;
		}
		if (id !== 'weekly') return null;
		const c = p.issue;
		// The issue's contents by kind; what is listed there is not listed twice
		const contents = c ? `<section class="current wk-current" aria-label="${say('currentIssue')}">
<div class="wk-issue">${c.cover}
<div><h2>${say('currentIssue')}</h2>
${c.named}
<p class="issue-name" dir="auto">${c.name}</p>
<p class="meta">${c.facts}</p>
${c.description}
${c.sections}
${c.actions}</div></div>
<div class="wk-contents">${c.parts.map((part) => `<h2 class="wk-kind" dir="auto">${part.html}</h2>\n${p.list(part.chosen, '', false)}`).join('\n')}</div>
</section>` : '';
		const rest = p.latest.filter((a) => !c?.articles.includes(a));
		return `<main id="content">
${p.strip}
<div class="wk-home">
<div class="wk-main">${contents}
${latest(c ? rest : p.latest, !c)}
${all}</div>
${side}
</div>
${p.shelf}
</main>`;
	}

	return {
		id,
		css: lookCss(id),
		body: (front) => ` class="look look-${id}${front ? ' front' : ''}"`,
		masthead, list, head, home,
		/** Every issue again at the foot of an issue's page, for going straight to another */
		more: (shelf) => `<section class="more-issues"><h2>${say('browseIssues')}</h2>\n${shelf}</section>`,
	};
}
