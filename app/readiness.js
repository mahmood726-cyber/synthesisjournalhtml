// How far the journal is from what PubMed Central asks, worked out from its own
// records (docs/pmc-requirements.md, read on 28 November 2026). It can say what
// is missing. It cannot say that a journal will be accepted: reviewers judge
// quality, and several requirements cannot be seen from here.
import {policiesOf, adoptedOn, boardOf, NEEDED} from './policies.js';
import {licenceOf, issnValid, kindOf} from './xml/common.js';
import {publicAddress, distinctArticles, publishedBy, hasFullText} from './readiness-facts.js';

const YEAR = 365.25 * 86400000;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * @param {object} data journal, articles, notices
 * @param {{address?: string, now?: Date}} facts  the public web address, if known
 * @returns {{group: string, level: 'must'|'should'|'you', met: boolean|null,
 *   title: string, detail: string}[]}  "you" marks what only a person can confirm
 */
export function readiness({journal, articles, notices = []}, {address = '', now = new Date()} = {}) {
	const out = [];
	const add = (group, level, met, title, detail) => out.push({group, level, met, title, detail});
	const about = journal.about ?? {};
	const retracted = new Set(notices.filter((n) => n.kind === 'retraction').map((n) => n.submission_id));
	const {articles: published, duplicates} = distinctArticles(articles.filter((a) => !retracted.has(a.submission_id) && publishedBy(a, now)));

	const group1 = 'Before applying';
	add(group1, 'must', issnValid(journal.issn), 'An ISSN (checksum only)', !journal.issn ? 'Apply to your national ISSN centre, then enter it.'
		: issnValid(journal.issn) ? `${journal.issn}. Check that it appears in the ISSN Register, which cannot be done from here.`
			: `${journal.issn} is not a valid ISSN: its last character does not fit the others. Check it against the ISSN Register.`);
	// Only primary, peer-reviewed articles count, each in its final form
	const primary = published.filter((a) => ['research-article', 'review-article', 'case-report', 'brief-report']
		.includes(kindOf(a).jats) && hasFullText(a) && a.file_extension === 'pdf' && a.volume);
	add(group1, 'must', primary.length >= 25, 'At least 25 candidate articles',
		`${plural(primary.length, 'article')} count as candidates: research, review, case or brief reports with full text, a PDF and a volume, of ${plural(published.length, 'published article')}. Peer review and final publication are not verified by this count.`);
	const oldest = published.length ? Math.min(...published.map((a) => new Date(a.published_at).getTime())) : null;
	const years = oldest === null ? 0 : (now.getTime() - oldest) / YEAR;
	add(group1, 'should', years >= 2, 'About two years of publishing',
		oldest === null ? 'Nothing published yet.' : `The first article is ${years.toFixed(1)} years old.`);
	add(group1, 'must', null, 'Mostly in English (or Spanish)', 'Confirm this yourself.');
	add(group1, 'must', publicAddress(address), 'A public website address over HTTPS (syntax only)',
		!address ? 'Enter the web address under “Journal and website”.'
			: publicAddress(address) ? `Given as ${address}. This is a syntactic check; public access has not been tested.`
				: `${address} is not a public address: it must start https://, be a real domain name (not localhost, an IP number, or a name ending .test, .local or similar), and have no password in it.`);

	const group2 = 'What the website states';
	const policies = policiesOf(journal);
	const missing = [...new Set(policies.flatMap((p) => p.missing))];
	add(group2, 'must', Boolean(adoptedOn(journal)), 'Policies adopted by the publisher',
		adoptedOn(journal) ? `Adopted on ${adoptedOn(journal)}.` : 'Read and adopt them on the Policies page.');
	add(group2, 'must', missing.length === 0, 'Every policy complete',
		missing.length ? `Fill in: ${missing.map((key) => NEEDED[key]).join(', ')}.` : 'Nothing is missing.');
	const board = boardOf(journal);
	const placed = board.filter((m) => m.affiliation);
	add(group2, 'must', board.length > 0 && placed.length === board.length, 'Editorial board with affiliations',
		board.length ? `${plural(board.length, 'person').replace('persons', 'people')}; ${placed.length} with an affiliation.`
			: 'List the board under “Journal and website”.');
	add(group2, 'should', board.length > 0 && board.every((m) => m.orcid), 'ORCID for board members',
		`${board.filter((m) => m.orcid).length} of ${board.length} have one.`);
	add(group2, 'must', Boolean(journal.contact_email && about.address), 'Contact address, including a postal address',
		'Both an e-mail address and the editorial office’s full address.');

	const group3 = 'The articles';
	add(group3, 'must', duplicates === 0, 'No article entered twice',
		duplicates ? `${plural(duplicates, 'record')} match another record by title or DOI and are not counted. Reconcile them before applying; do not delete records without checking.`
			: 'No two records share a normalized title or DOI.');
	const share = (title, level, test, advice) => {
		const good = published.filter(test).length;
		add(group3, level, published.length > 0 && good === published.length, title,
			published.length ? `${good} of ${published.length}. ${good < published.length ? advice : ''}`.trim() : 'Nothing published yet.');
	};
	share('Full text held for XML', 'must', hasFullText,
		'PubMed Central needs each article’s full text. Add it from the manuscript’s page before publishing: a published article cannot be given it afterwards.');
	share('A PDF', 'must', (a) => a.file_extension === 'pdf', 'The sample sent for technical evaluation needs a PDF with each article.');
	share('Abstract', 'should', (a) => Boolean(a.abstract?.trim()), 'Add the missing abstracts.');
	share('A licence with a version and an address', 'must', (a) => Boolean(licenceOf(a.licence).url),
		'Each article states its licence in full, such as CC BY 4.0, so that its address is known.');
	share('A Creative Commons licence', 'should', (a) => licenceOf(a.licence).creative,
		'A bare web address, such as a terms page, counts as an address but does not tell readers what they may do. Name the licence, such as CC BY 4.0.');
	share('Competing interests statement', 'must', (a) => Boolean(a.competing_interests?.trim()),
		'Each article states them, or that there are none.');
	share('Funding statement', 'must', (a) => Boolean(a.funding?.trim()),
		'Each article names its funding, or says there was none.');
	share('Ethics approval and consent statement', 'should', (a) => Boolean(a.ethics_statement?.trim()),
		'Articles sent in before this was asked, and imported ones, lack it.');
	share('Data availability statement', 'should', (a) => Boolean(a.data_availability?.trim()),
		'Articles sent in before this was asked, and imported ones, lack it.');
	// Only what an article's own record holds reaches its page and files
	share('A copyright holder', 'must', (a) => Boolean(a.copyright_holder?.trim()),
		'Set the copyright holder under “Journal and website” before publishing. For articles that record none, a manager records one under “Indexing files”.');
	share('Received and accepted dates', 'should', (a) => Boolean(a.received_on && a.accepted_on),
		'Imported articles may lack them.');
	share('DOI', 'should', (a) => Boolean(a.doi), 'Register DOIs with Crossref and enter them.');
	share('Volume and pages or an article number', 'should', (a) => Boolean(a.volume && (a.first_page || a.elocation_id)), 'Add them where the journal uses them.');
	share('Authors’ family names recorded', 'should',
		(a) => (a.author_details?.length ? a.author_details : []).every((x) => x.family_name) && a.author_details?.length > 0,
		'Needed for PubMed XML; the system does not guess which part of a name is which.');

	const group4 = 'Only you can confirm';
	for (const [title, detail] of [
		['ISSN registered with the ISSN Register', 'Verify the journal title and ISSN in the ISSN Register. A valid checksum is not evidence of registration.'],
		['Website publicly accessible', 'Check the public journal and sample articles signed out, on a separate device. A valid HTTPS address is not evidence of accessible content.'],
		['At least 25 articles independently peer reviewed', 'Confirm that at least 25 distinct candidate articles really underwent peer review and are final versions; this cannot be established by the automatic count. Reviewers will compare them with your stated process.'],
		['Scientific and editorial quality', 'Two reviewers read about two years of articles.'],
		['Figures at print resolution', 'TIFF or EPS originals, not screen images.'],
		['A kept schedule', 'Publish when you said you would.'],
		['Technical sample', 'PubMed Central asks for about 25 recent articles as XML packages and checks that each one’s rendered form is an accurate, error-free representation of the version of record. After three rounds of evaluation without every reported error put right, the application is rejected.'],
		['A PubMed Central agreement', 'Full Participation (every article, and NLM’s scientific and technical quality standards), NIH Portfolio (only for a journal already indexed in MEDLINE) or Selective Deposit. Choose which one you are applying for.'],
		['Technical Evaluation Checklist', 'PubMed Central sends it, and it must be returned before PubMed Central starts any work.'],
		['Participation Agreement and banner', 'Needed for pre-production: the signed agreement, and a banner image of 75 by 500 pixels (PNG or JPEG).'],
	]) add(group4, 'you', null, title, detail);
	return out;
}
