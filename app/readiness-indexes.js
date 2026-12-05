// How far the journal is from what MEDLINE (the National Library of Medicine's
// selection for indexing) and the Web of Science Core Collection ask, worked out
// from its own records. Sources, read on 2 December 2026:
//   nlm.nih.gov/medline/medline_how_to_include.html, medline_policies.html,
//   medline_journal_selection.html
//   Clarivate, "Web of Science Core Collection: journal evaluation process and
//   selection criteria" (24 quality criteria, 4 impact criteria).
// It can say what is missing from the records. Both are judged by people: NLM by
// external reviewers of about two years of content, Clarivate by its editors, and
// the impact criteria by citation data that is not here. A met item promises
// nothing about acceptance.
import {hasCountry, countryCode} from './xml/affiliation.js';
import {policiesOf, adoptedOn, boardOf} from './policies.js';
import {issnValid, kindOf, abstractParts} from './xml/common.js';
import {pubmedSet} from './xml/pubmed.js';
import {publicAddress, distinctArticles, publishedBy, hasFullText} from './readiness-facts.js';

const DAY = 86400000;
const YEAR = 365.25 * DAY;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const PRIMARY = ['research-article', 'review-article', 'case-report', 'brief-report'];
// A letter that is not Latin: Roman script is required for names, affiliations and references
const NOT_ROMAN = /(?!\p{Script=Latin})\p{L}/u;

const authorsOf = (a) => (a.author_details?.length ? a.author_details : (a.authors ?? []).map((name) => ({name})));

/**
 * @param {object} data journal, articles, notices
 * @param {{address?: string, now?: Date}} facts
 * @returns {{index: 'medline'|'wos', group: string, level: 'must'|'should'|'you', met: boolean|null,
 *   title: string, detail: string}[]}
 */
export function indexReadiness({journal, articles, notices = []}, {address = '', now = new Date()} = {}) {
	const out = [];
	const about = journal.about ?? {};
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	const published = distinctArticles(articles.filter((a) => !retracted.has(a.submission_id) && publishedBy(a, now))).articles;
	const primary = published.filter((a) => PRIMARY.includes(kindOf(a).jats));
	const lastYear = published.filter((a) => now.getTime() - new Date(a.published_at).getTime() <= YEAR);
	const oldest = published.length ? Math.min(...published.map((a) => new Date(a.published_at).getTime())) : null;
	const age = oldest === null ? 0 : (now.getTime() - oldest) / YEAR;
	const board = boardOf(journal);
	const policies = policiesOf(journal);
	const missing = [...new Set(policies.flatMap((p) => p.missing))];

	const add = (index, group, level, met, title, detail) => out.push({index, group, level, met, title, detail});
	/** An item that holds for every published article */
	const every = (index, group, level, title, test, advice, among = published) => {
		const good = among.filter(test).length;
		add(index, group, level, among.length > 0 && good === among.length, title,
			among.length ? `${good} of ${among.length}. ${good < among.length ? advice : ''}`.trim() : 'Nothing published yet.');
	};

	// ---------- MEDLINE
	const before = 'Before applying to MEDLINE';
	add('medline', before, 'must', issnValid(journal.issn), 'A registered ISSN',
		issnValid(journal.issn) ? `${journal.issn}. It must also appear in the ISSN International Centre Register, which cannot be checked here.` : 'Enter a valid ISSN.');
	add('medline', before, 'must', primary.length >= 40, 'At least 40 primary, peer-reviewed articles in final form',
		`${plural(primary.length, 'research, review, case or brief report')} published. If the publisher changed, 20 must have appeared since.`);
	add('medline', before, 'must', age >= 1, 'Published for at least 12 months',
		oldest === null ? 'Nothing published yet.' : `The first article is ${age.toFixed(1)} years old. NLM expects about two years of quality publishing.`);
	const recent = lastYear.filter((a) => PRIMARY.includes(kindOf(a).jats));
	every('medline', before, 'must', 'An abstract with every peer-reviewed article of the past 12 months',
		(a) => Boolean(a.abstract?.trim()), 'Add the missing abstracts.', recent);
	add('medline', before, 'must', null, 'English titles and abstracts', 'Every primary article of the past 12 months needs an English title and abstract. Confirm this yourself.');
	add('medline', before, 'must', null, 'Biomedical or life sciences scope',
		'NLM looks at the subject matter of the last two years, mainly human health and medicine.');
	add('medline', before, 'must', Boolean(about.scope?.trim()), 'Aims and scope stated', about.scope?.trim() ? 'Stated.' : 'Write them under “Journal and website”.');
	add('medline', before, 'must', publicAddress(address), 'Electronic publication with open access to the content',
		address ? 'Immediate full text without registration is what the published site gives.' : 'Enter the web address under “Journal and website”.');

	const policy = 'What NLM reads in the policies';
	add('medline', policy, 'must', Boolean(adoptedOn(journal)) && missing.length === 0, 'Editorial, ethics and peer review policies adopted and complete',
		missing.length ? 'Fill in the missing parts on the Policies page.' : adoptedOn(journal) ? `Adopted on ${adoptedOn(journal)}.` : 'Adopt them on the Policies page.');
	add('medline', policy, 'must', board.length > 0 && board.every((m) => m.affiliation), 'Editors and board with full names, affiliations and roles',
		`${plural(board.length, 'member')}, ${board.filter((m) => m.affiliation).length} with an affiliation.`);
	add('medline', policy, 'must', Boolean(about.preservation?.trim()), 'A preservation arrangement',
		'Portico, CLOCKSS, or PubMed Central (full participation). Say which under “Journal and website”.');
	add('medline', policy, 'must', Boolean(about.frequency?.trim()), 'A posted publication schedule', about.frequency?.trim() ? `“${about.frequency.trim()}”. It must be kept.` : 'Say how often the journal publishes.');
	add('medline', policy, 'you', null, 'A policy for articles by editors and board members', 'The Policies page has one; make sure it is followed.');
	add('medline', policy, 'you', null, 'Adherence to ICMJE, COPE and the Principles of Transparency', 'The policies are written to the same ideas; the practice must match.');

	const content = 'The articles NLM reads';
	every('medline', content, 'must', 'Competing interests disclosed', (a) => Boolean(a.competing_interests?.trim()), 'Each article states them, or that there are none.');
	every('medline', content, 'must', 'Funding stated', (a) => Boolean(a.funding?.trim()), 'Each article names its funding, or says there was none.');
	every('medline', content, 'should', 'Ethics approval and consent stated', (a) => Boolean(a.ethics_statement?.trim()), 'Imported articles and older submissions may lack it.');
	every('medline', content, 'should', 'A data availability statement', (a) => Boolean(a.data_availability?.trim()), 'NLM asks whether policies support data sharing.');
	every('medline', content, 'should', 'Structured abstracts for research and reviews',
		(a) => abstractParts(a.abstract).filter((p) => p.label).length >= 3, 'Original research, systematic reviews and meta-analyses need labelled parts.',
		published.filter((a) => ['research-article', 'review-article'].includes(kindOf(a).jats)));
	every('medline', content, 'should', 'Authors with affiliations and correspondence',
		(a) => authorsOf(a).length > 0 && authorsOf(a).every((x) => x.affiliation) && Boolean(a.corresponding?.email || authorsOf(a).some((x) => x.email)),
		'List each author’s affiliation and a corresponding address.');
	every('medline', content, 'should', 'Each affiliation ends with its country',
		(a) => authorsOf(a).length > 0 && authorsOf(a).every((x) => hasCountry(x.affiliation)),
		'Write the country last, after a comma; it is then marked up for PubMed Central and Web of Science.');
	every('medline', content, 'should', 'Full text held', hasFullText, 'Needed for the XML, and for the figures and tables NLM judges.');
	add('medline', content, 'you', null, 'Reporting guidelines followed', 'CONSORT, PRISMA, CARE, ARRIVE, SPIRIT and others, as they apply. Reviewers compare the articles with them.');
	add('medline', content, 'you', null, 'No systematic concern at the first screening', 'NLM rejects a journal without further review if there are systematic concerns with scientific rigor, editorial quality (including the writing and the quality of figures and tables), editorial policies, authorship, or the enforcement of the ethics policy.');
	add('medline', content, 'you', null, 'Scientific and editorial quality', 'At least two outside consultants read about two years of articles. Figures, tables and writing count.');

	const technical = 'PubMed data';
	let left = null;
	try {
		left = pubmedSet({journal, articles, notices}).left;
	} catch {
		left = null;
	}
	add('medline', technical, 'must', left !== null && left.length === 0 && published.length > 0, 'Every article can be put in the PubMed file',
		left === null ? 'The PubMed file could not be made.' : left.length ? `${plural(left.length, 'article')} left out: ${left.slice(0, 2).map((l) => `${l.title} (${l.reason})`).join('; ')}.` : 'Each one is in.');
	add('medline', before, 'you', null, 'Not rejected by PubMed Central for scope or quality in the past 2 years', 'NLM does not accept a MEDLINE application from such a journal. After a failed MEDLINE screening or first review the wait is 24 months (36 after a second), and 20 new primary articles are needed.');
	add('medline', policy, 'you', null, 'Pages to link in the MEDLINE Publisher Portal', 'Editorial board, editorial policies, peer review, conflicts of interest, human and animal rights, and consent. The Policies page covers each; copy their addresses.');
	add('medline', technical, 'you', null, 'The PubMed Technical Evaluation', 'Within six months of NLM’s notice a new XML provider sends a sample; citations then follow within six months of publication.');

	// ---------- Web of Science
	const triage = 'Initial triage';
	add('wos', triage, 'must', issnValid(journal.issn), 'ISSN', issnValid(journal.issn) ? `${journal.issn}, shown the same everywhere. Give print and electronic ISSNs where both exist.` : 'Enter a valid ISSN.');
	add('wos', triage, 'must', Boolean(journal.name?.trim()), 'A distinct journal title', 'It must match the ISSN and be shown the same on every page.');
	add('wos', triage, 'must', Boolean(about.publisher?.trim() && about.address?.trim()), 'Publisher with a physical address', 'A street address, not a P.O. box.');
	add('wos', triage, 'must', publicAddress(address), 'Journal URL and open access to content', address ? `${address}` : 'Enter the web address under “Journal and website”.');
	add('wos', triage, 'must', Boolean(adoptedOn(journal)), 'A peer review policy anyone can read', adoptedOn(journal) ? 'On the published Policies page.' : 'Adopt the policies.');
	add('wos', triage, 'must', Boolean(journal.contact_email && about.address), 'Contact details for editorial and production roles', 'An e-mail address and the office address.');

	const editorial = 'Editorial triage';
	const share = published.length ? primary.length / published.length : 0;
	add('wos', editorial, 'must', published.length > 0 && share >= 0.7, 'Mostly original scholarly content',
		`${primary.length} of ${published.length} published items are research, review, case or brief reports.`);
	add('wos', editorial, 'must', null, 'English titles and abstracts', 'Accurate English for every title and abstract. Confirm this yourself.');
	const names = published.flatMap((a) => [...authorsOf(a).flatMap((x) => [x.name, x.affiliation]), ...(a.full_text?.references ?? []).map((r) => r.text)]).filter(Boolean);
	const nonRoman = names.filter((t) => NOT_ROMAN.test(t)).length;
	add('wos', editorial, 'must', published.length > 0 && nonRoman === 0, 'Names, affiliations and references in Roman script',
		nonRoman ? `${plural(nonRoman, 'name, affiliation or reference')} use other scripts; add a Roman form of each.` : 'None in other scripts.');
	add('wos', editorial, 'you', null, 'Clear language for a global readership', 'Reviewers read for clarity.');
	add('wos', editorial, 'should', Boolean(about.frequency?.trim()) && lastYear.length >= 1, 'A schedule that is kept, with enough content',
		`${plural(lastYear.length, 'article')} in the past 12 months. State the schedule and follow it.`);
	add('wos', editorial, 'you', null, 'A working, navigable website', 'The published site has no scripts and plain links; check it on a phone as well.');
	add('wos', editorial, 'must', missing.length === 0 && Boolean(adoptedOn(journal)), 'Ethics statements, with COPE and similar guidance linked',
		'The Policies page covers ethics, misconduct, corrections and complaints; link any outside guidelines you rely on.');
	const placed = board.filter((m) => (m.affiliation ?? '').split(',').filter((x) => x.trim()).length >= 2);
	add('wos', editorial, 'must', board.length > 0 && placed.length === board.length, 'Editors with name, institution and country',
		board.length ? `${placed.length} of ${board.length} affiliations name more than an institution. End each with the country.` : 'List the board under “Journal and website”.');
	every('wos', editorial, 'must', 'Authors with name, institution and country; a corresponding e-mail',
		(a) => authorsOf(a).length > 0 && authorsOf(a).every((x) => /,/.test(x.affiliation ?? '')) && Boolean(a.corresponding?.email || authorsOf(a).some((x) => x.email)),
		'Give each affiliation as institution, city, country, and one corresponding address.');

	const quality = 'Editorial evaluation';
	add('wos', quality, 'you', null, 'A board of suitable composition and geography', 'Reviewers look at the board’s publication records and spread.');
	add('wos', quality, 'you', null, 'Published content follows the stated policies', 'Policies and practice must agree; statements must be up to date.');
	add('wos', quality, 'you', null, 'Adequate and effective peer review', 'Clarivate looks for evidence in the published content.');
	add('wos', quality, 'must', Boolean(about.scope?.trim()), 'A well-defined scope', about.scope?.trim() ? 'Stated.' : 'Write it under “Journal and website”.');
	every('wos', quality, 'should', 'Funding acknowledged', (a) => Boolean(a.funding?.trim()), 'Name each article’s funding, or say there was none.');
	add('wos', quality, 'you', null, 'Community standards', 'Policies in line with COPE and the field’s reporting guidelines.');
	add('wos', quality, 'you', null, 'Author distribution', 'Authors’ affiliations, geography and records should fit the scope.');
	const cited = published.filter((a) => a.full_text?.references?.length > 0);
	add('wos', quality, 'should', published.length > 0 && cited.length === published.length, 'Articles cite the surrounding literature',
		published.length ? `${cited.length} of ${published.length} carry a reference list.` : 'Nothing published yet.');
	add('wos', editorial, 'you', null, 'The journal site and the publisher site link to each other', 'Clarivate’s website criterion asks for links both ways, and for the board, author instructions, peer review and access model to be shown.');
	add('wos', editorial, 'you', null, 'Preprints kept apart from peer-reviewed articles', 'Clarivate indexes cover to cover only peer-validated articles. A site that also posts unreviewed work is indexed in ESCI only, in part, with no metrics, unless it supplies a feed of the peer-validated articles alone. This system keeps preprints under their own address, outside every list of articles, the issue pages, the OAI feed and the journal citation tags, each marked as not peer reviewed. Do not link them from the article lists.');
	add('wos', quality, 'you', null, 'A failed criterion means removal and a wait', 'Failing editorial triage twice brings a one-year wait; failing the quality evaluation, or later removal, at least two years. Corrective action after rejection is not considered, so apply when every criterion is met.');
	add('wos', 'Impact (judged by Clarivate)', 'you', null, 'Citation analyses and content significance', 'Journal, author and board citation records in Web of Science. Not visible from here. All new journals enter as ESCI on the quality criteria alone.');
	doajReadiness({add, every, journal, about, board, missing, published, primary, lastYear, age, oldest, address});
	scopusReadiness({add, journal, about, board, missing, published, primary, lastYear, age, authorsOf, address});
	return out;
}

const countriesIn = (affiliations) => new Set(affiliations.map((text) => {
	const last = String(text ?? '').split(',').pop();
	return countryCode(last);
}).filter(Boolean));

// ---------- Scopus (Elsevier "Content Policy and Selection" and the Nov 2023 Scopus journal FAQs, read 4 December 2026)
function scopusReadiness({add, journal, about, board, missing, published, primary, lastYear, age, authorsOf, address}) {
	const has = (key) => Boolean(String(about[key] ?? '').trim());
	const minimum = 'Minimum criteria, all needed before review';
	add('scopus', minimum, 'must', issnValid(journal.issn), 'An ISSN registered with the ISSN International Centre', issnValid(journal.issn) ? `${journal.issn}.` : 'Enter a valid ISSN.');
	add('scopus', minimum, 'must', has('review'), 'A public description of peer review', has('review') ? 'Stated.' : 'Describe the type and process under “Journal and website”.');
	add('scopus', minimum, 'must', Boolean(adoptedOn(journal)) && missing.length === 0, 'A public publication ethics and malpractice statement',
		missing.length ? 'Fill in the missing parts on the Policies page.' : adoptedOn(journal) ? `Adopted on ${adoptedOn(journal)}.` : 'Adopt the policies.');
	add('scopus', minimum, 'must', has('frequency') && lastYear.length >= 1, 'Regular publication', `${plural(lastYear.length, 'article')} in the past 12 months. State the schedule and keep to it.`);
	add('scopus', minimum, 'must', null, 'English article titles and abstracts, and English keywords', 'Full text may be in any language. Confirm this yourself.');
	add('scopus', minimum, 'should', age >= 2, 'A publication history to review',
		published.length ? `The first article is ${age.toFixed(1)} years old. Elsevier’s 2023 FAQ says two years; its current page asks only for a history.` : 'Nothing published yet.');
	add('scopus', minimum, 'should', published.length >= 9, 'Samples to send: the three latest issues, or nine articles with a table of contents', `${plural(published.length, 'article')} published.`);
	add('scopus', minimum, 'you', null, 'A unique, descriptive journal title', 'Check that no other title is too like it.');
	add('scopus', minimum, 'you', null, 'Up to three handling editors, each with a link to a CV or institutional page', 'The suggestion form asks for them. Editors must be real, active and have agreed to be named.');

	const site = 'What reviewers look at on the website';
	add('scopus', site, 'must', has('scope') && publicAddress(address), 'A dedicated, English-language home page with aims and scope', address ? 'The published site is its own address.' : 'Enter the web address under “Journal and website”.');
	add('scopus', site, 'must', board.length > 0 && board.every((m) => m.affiliation), 'Editors and board named, with affiliations', `${plural(board.length, 'member')}.`);
	add('scopus', site, 'must', has('guidelines'), 'Author guidelines', has('guidelines') ? 'Stated.' : 'Write them under “Journal and website”.');
	add('scopus', site, 'must', has('fees') && has('access'), 'Open access terms and any costs', 'Say how readers get the full text, and what authors pay.');
	add('scopus', site, 'should', has('publisher'), 'The publisher’s role and information', has('publisher') ? 'Stated.' : 'Name the publisher.');

	const review = 'What the review panel weighs (judged by people)';
	const editorCountries = countriesIn(board.map((m) => m.affiliation));
	const authorCountries = countriesIn(published.flatMap((a) => authorsOf(a).map((x) => x.affiliation)));
	add('scopus', review, 'you', null, 'Geographic diversity of editors', `${`${editorCountries.size} ${editorCountries.size === 1 ? 'country' : 'countries'}`} among the board. “International” in a title implies an international board, content and authors.`);
	add('scopus', review, 'you', null, 'Geographic diversity of authors', `${`${authorCountries.size} ${authorCountries.size === 1 ? 'country' : 'countries'}`} among the authors of published articles.`);
	add('scopus', review, 'you', null, 'Academic contribution, clarity of abstracts, readability and fit with the stated scope', 'Reviewers read the articles.');
	add('scopus', review, 'you', null, 'Standing: how often the journal’s articles are cited in Scopus, and the standing of its editors', 'Not visible from here. It cannot be built before there are published articles.');
	add('scopus', review, 'you', null, 'A policy on generative AI use, with disclosure', 'Scopus recommends one; check the Policies page covers it.');
	add('scopus', review, 'you', null, 'If a title, ISSN, owner or editorial leadership changes', 'A significant change makes the journal a new title; coverage is then not guaranteed.');
	add('scopus', review, 'you', null, 'Preprints do not count', 'Preprints are not counted towards citations or metrics for a journal; keep them separate, as this system does.');
	void primary;
}

// ---------- DOAJ (doaj.org/apply/guide and /apply/transparency, read 4 December 2026)
function doajReadiness({add, every, journal, about, board, missing, published, primary, lastYear, age, oldest, address}) {
	const entry = 'Before applying to DOAJ';
	add('doaj', entry, 'must', issnValid(journal.issn), 'A registered ISSN', issnValid(journal.issn)
		? `${journal.issn}. The journal name must match the ISSN record at issn.org exactly; that cannot be checked here.` : 'Enter a valid ISSN.');
	const research = lastYear.filter((a) => PRIMARY.includes(kindOf(a).jats));
	add('doaj', entry, 'must', research.length >= 5, 'At least 5 research articles a year',
		`${plural(research.length, 'research, review, case or brief report')} in the past 12 months.`);
	add('doaj', entry, 'must', age > 1 || primary.length >= 10, 'More than a year of publishing, or at least 10 open access research articles',
		oldest === null ? 'Nothing published yet.' : `The first article is ${age.toFixed(1)} years old; ${plural(primary.length, 'research article')} so far.`);
	add('doaj', entry, 'must', publicAddress(address), 'Its own web address, with all full text free and immediate',
		address ? 'The published site has no embargo or registration.' : 'Enter the web address under “Journal and website”.');
	// Endogeny: papers by editors, board members or reviewers, at most 25% in the past year
	const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
		.replace(/\b(prof|dr|mr|mrs|ms)\.?\s/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
	const editors = new Set(board.map((m) => norm(m.name)).filter(Boolean));
	const byEditors = lastYear.filter((a) => authorsOf(a).some((x) => editors.has(norm(x.name))));
	add('doaj', entry, 'must', lastYear.length === 0 ? null : byEditors.length / lastYear.length <= 0.25, 'No more than 25% of articles by editors or board members',
		lastYear.length ? `${byEditors.length} of ${lastYear.length} in the past 12 months have an author on the board. Reviewers are not recorded here, so count them yourself.` : 'Nothing published in the past 12 months.');
	add('doaj', entry, 'you', null, 'At least two independent reviewers for each article', 'DOAJ requires it, and reads your description of review for the type, the number and the turnaround.');
	add('doaj', entry, 'you', null, 'The publisher is registered in the country you declare', 'DOAJ rejects an application whose publisher country differs from where it is registered and operates.');

	const site = 'What the website must show';
	const has = (key) => Boolean(String(about[key] ?? '').trim());
	const stated = (key, title, no) => add('doaj', site, 'must', has(key), title, has(key) ? 'Stated.' : no);
	stated('scope', 'Aims and scope', 'Write them under “Journal and website”.');
	stated('access', 'An open access statement', 'Add one under “Journal and website”.');
	const rights = String(about.licence ?? '');
	add('doaj', site, 'must', Boolean(rights.trim()) && !/all rights reserved/i.test(rights), 'Licence and copyright terms, never “All rights reserved”',
		!rights.trim() ? 'Add the licence and copyright terms.' : /all rights reserved/i.test(rights)
			? 'DOAJ never accepts “All rights reserved” for open access content.' : 'Stated. Show the licence on the HTML and PDF of each article.');
	stated('fees', 'Every author charge, or an explicit statement that there are none', 'Say what authors pay, or that they pay nothing.');
	stated('review', 'A description of peer review', 'Give the type, who reviews, how many reviews and how long it takes.');
	add('doaj', site, 'must', board.length >= 5 && board.every((m) => m.affiliation), 'An editorial board of at least 5, each with an institution',
		`${plural(board.length, 'member')}, ${board.filter((m) => m.affiliation).length} with an affiliation. DOAJ recommends at least 5 qualified editors from different institutions.`);
	add('doaj', site, 'must', Boolean(has('publisher') && has('address') && journal.contact_email), 'Publisher, full address and a contact e-mail', 'All three must be easy to reach from the home page.');
	stated('guidelines', 'Instructions for authors', 'Write them under “Journal and website”.');
	add('doaj', site, 'must', Boolean(adoptedOn(journal)) && missing.length === 0, 'Ethics, misconduct, corrections, complaints, data and funding policies',
		missing.length ? 'Fill in the missing parts on the Policies page.' : adoptedOn(journal) ? `Adopted on ${adoptedOn(journal)}.` : 'Adopt them on the Policies page.');
	add('doaj', site, 'must', has('preservation') || has('archiving'), 'A preservation plan', 'Name the service, for example CLOCKSS, Portico or PubMed Central.');
	add('doaj', site, 'must', has('frequency'), 'A publishing schedule', has('frequency') ? 'Stated.' : 'Say how often the journal publishes.');
	add('doaj', site, 'you', null, 'No intrusive advertising, and every fee findable before submission', 'DOAJ checks the site as a reader sees it.');

	const per = 'Each article';
	every('doaj', per, 'must', 'Its own page with full text', hasFullText, 'Each article needs its own page and full text.');
	every('doaj', per, 'should', 'Dates of publication', (a) => Boolean(a.published_at), 'Every article shows when it was published.');
	every('doaj', per, 'should', 'Competing interests, funding and data sharing stated',
		(a) => Boolean(a.competing_interests?.trim() && a.funding?.trim() && a.data_availability?.trim()), 'The Principles of Transparency ask for each.');
	every('doaj', per, 'must', 'A consent statement, for case reports', (a) => Boolean(a.ethics_statement?.trim()),
		'Clinical case reports need a consent statement and an anonymisation policy.', published.filter((a) => kindOf(a).jats === 'case-report'));
	add('doaj', per, 'you', null, 'DOIs, and article details sent to DOAJ', 'Recommended. Use the DOAJ file under “Journal and website”; DOIs and supplied metadata also count toward the DOAJ Seal.');
}
