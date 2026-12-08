// The public website's own design, used where the journal has chosen no other
// look: the head and foot of every page, and the parts of the front page. Every
// statement made here is either the journal's own words or follows from how the
// program behaves with the journal's settings.
import {STYLES, random, PALETTES} from './cover-art.js';
import {checklistOf} from './appendices.js';
import {headingsOf} from './abstract.js';

/** The first sentence of what the journal says it is for, if short enough */
function strapline(journal) {
	const first = String(journal.about?.scope ?? '').trim().split(/(?<=[.!?])\s+|\n/)[0] ?? '';
	return first.length <= 140 ? first : '';
}

/**
 * @param {object} data journal, sections (of the journal, may be empty), app (the
 *   way from the website's top folder to the journal's own screens, or null where
 *   the website stands alone)
 * @param {{escape: Function, paragraphs: Function, voice: object}} tools
 */
export function frontDesign({journal, sections = [], app = null}, {escape, voice: v}) {
	const {say} = v;
	const written = `${v.theirs} dir="auto"`;
	const submitTo = (up) => (app !== null ? `${up}${app}#/author/new`
		: journal.about?.guidelines ? `${up}guidelines.html` : null);
	const submit = (up) => {
		const to = submitTo(up);
		return to ? `<a class="button primary" href="${escape(to)}">${say(app !== null ? 'submitManuscript' : 'forAuthors')}</a>` : '';
	};

	function head({name, nav, up, front = false}) {
		const strap = strapline(journal);
		return `<div class="utility"><div class="wrap"><span>${say('openAccess')}</span>${journal.issn ? `<span>ISSN ${escape(journal.issn)}</span>` : ''}${
			app !== null ? `<a class="end" href="${escape(`${up}${app}#/sign-in`)}">${say('signIn')}</a>` : ''}</div></div>
<header class="mast${front ? '' : ' inner'}"><div class="wrap">${name}${strap ? `<p class="strap"${written}>${escape(strap)}</p>` : ''}${
	// Served with the app, the button is the way in to submit; on its own it would only repeat the For authors link in the navigation
	app !== null ? submit(up) : ''}</div></header>
<div class="navbar"><nav class="wrap" aria-label="${say('journalNav')}">${nav}</nav></div>`;
	}

	function foot({up, links}) {
		const publisher = String(journal.about?.publisher ?? '').trim();
		// The navigation at the head is called Journal; the footer's own lists are named apart from it
		const column = (title, items, name = title) => (items.length
			? `<nav aria-label="${name}"><h2>${title}</h2><ul>${items.map(([to, words]) => `<li><a href="${escape(to)}">${words}</a></li>`).join('')}</ul></nav>` : '');
		const known = new Set(links.map(([to]) => to));
		const pick = (...chosen) => chosen.filter(([to]) => known.has(to)).map(([to, key]) => [up + to, say(key)]);
		const write = pick(['guidelines.html', 'readGuidelines']);
		if (app !== null) write.push([`${up}${app}#/author/new`, say('submitManuscript')], [`${up}${app}#/sign-in`, say('signIn')]);
		return `<footer class="footer"><div class="wrap">
<div><p class="foot-name"${written}>${escape(journal.name)}</p>${publisher ? `<p class="text"${written}>${escape(publisher)}</p>` : ''}${
	journal.contact_email ? `<p>${say('contactLine', {address: escape(journal.contact_email)})}</p>` : ''}</div>
${column(say('footRead'), [[`${up}index.html`, say('navArticles')], ...pick(['archive.html', 'navIssues'], ['feed.xml', 'navFeed'])])}
${column(say('footWrite'), write)}
${column(say('journalNav'), pick(['about.html', 'navAbout'], ['editorial.html', 'board'], ['policies.html', 'policies'], ['corrections.html', 'navCorrections']), say('footAbout'))}
<p class="foot-last">${v.wrote(journal.name)}${journal.issn ? `. ISSN ${escape(journal.issn)}` : ''}</p>
</div></footer>`;
	}

	/** For a chosen look: the ways to sign in and to submit, where the journal has them */
	const signLinks = (up) => (app === null ? '' : `<p><a href="${escape(`${up}${app}#/sign-in`)}">${say('signIn')}</a> <a href="${
		escape(`${up}${app}#/author/new`)}">${say('submitManuscript')}</a></p>`);

	/** A cover for a journal that has no issue yet: its name over drawn shapes */
	function firstCover() {
		const next = random(`${journal.name} first`);
		const palette = PALETTES[1];
		const [ground, ink] = palette;
		const words = String(journal.name).split(/\s+/);
		const lines = [''];
		for (const word of words) {
			if (lines.at(-1) && lines.at(-1).length + word.length > 13) lines.push(word);
			else lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim();
		}
		const shown = lines.slice(0, 4);
		const size = shown.length > 2 || shown.some((l) => l.length > 13) ? 28 : 40;
		return `<svg class="cover art" viewBox="0 0 300 400" role="img" aria-label="${escape(journal.name)}">
<rect width="300" height="400" fill="${ground}"/>
<svg width="300" height="400" viewBox="0 0 300 400">${STYLES[3](next, palette)}</svg>
<rect width="300" height="${26 + shown.length * size * 1.05}" fill="${ground}" opacity=".92"/>
${shown.map((line, i) => `<text class="masthead" x="18" y="${16 + (i + 1) * size}" font-size="${size}" fill="${ink}">${escape(line.length > 20 ? `${line.slice(0, 19)}…` : line)}</text>`).join('')}
</svg>`;
	}

	/** The panel that opens the front page: the newest article, or the journal itself */
	function hero({kind, title, summary, by, actions, cover}) {
		return `<section class="hero"><div class="wrap"><div>
${kind ? `<p class="hero-kind">${kind}</p>` : ''}
${title}
${summary ?? ''}
${by ?? ''}
${actions ? `<p class="hero-actions">${actions}</p>` : ''}
</div><div class="hero-cover">${cover}</div></div></section>`;
	}

	/** What each open section takes, from what the manager has set for it */
	function types() {
		const open = sections.filter((s) => s.open)
			.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
		const asks = (s) => [
			headingsOf(s.abstract_form).length ? say('asksStructured') : '',
			s.abstract_words ? say('asksWords', {words: String(s.abstract_words)}) : '',
			checklistOf(s.checklist) ? say('asksChecklist', {name: checklistOf(s.checklist)[1]}) : '',
		].filter(Boolean);
		// A list of bare names tells an author nothing
		return open.some((s) => String(s.policy ?? '').trim()) ? `<section class="part"><div class="wrap"><h2>${say('whatWePublish')}</h2>
<ul class="types">${open.map((s) => `<li><h3${written}>${escape(s.name)}</h3><p${written}>${escape(s.policy)}</p><ul>${asks(s).map((a) => `<li>${a}</li>`).join('')}</ul></li>`).join('\n')}</ul></div></section>` : '';
	}

	/** The five steps a manuscript takes, as this journal's review model has them */
	function steps() {
		const review = {double_anonymous: 'stepReviewDouble', single_anonymous: 'stepReviewSingle',
			open: 'stepReviewOpen'}[journal.review_model] ?? 'stepReviewSingle';
		const list = [['stepSubmit', 'stepSubmitText'], ['stepAssess', 'stepAssessText'], ['stepReview', review],
			['stepDecision', 'stepDecisionText'], ['stepPublish', 'stepPublishText']];
		return `<section class="part"><div class="wrap"><h2>${say('routeTitle')}</h2>
<ol class="steps">${list.map(([name, text]) => `<li><h3>${say(name)}</h3><p>${say(text)}</p></li>`).join('')}</ol></div></section>`;
	}

	/** What a reader can rely on */
	function standards() {
		const list = [['standardOpen', 'standardOpenText'],
			['standardReview', journal.review_model === 'double_anonymous' ? 'standardReviewDouble'
				: journal.review_model === 'open' ? 'standardReviewOpen' : 'standardReviewSingle'],
			['standardDeclared', 'standardDeclaredText'], ['standardRecord', 'standardRecordText']];
		return `<section class="standards"><div class="wrap">${list.map(([name, text]) =>
			`<div><h2>${say(name)}</h2><p>${say(text)}</p></div>`).join('')}</div></section>`;
	}

	return {head, foot, hero, firstCover, types, steps, standards, submit, signLinks};
}
