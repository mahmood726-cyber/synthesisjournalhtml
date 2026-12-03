// What an article states about itself: the words of the choices authors make, and
// how the published statements are shown. No browser needed.

/** The fourteen CRediT roles; the database keeps the same list */
export const CREDIT = [
	['conceptualization', 'Conceptualization'], ['data-curation', 'Data curation'],
	['formal-analysis', 'Formal analysis'], ['funding-acquisition', 'Funding acquisition'],
	['investigation', 'Investigation'], ['methodology', 'Methodology'],
	['project-administration', 'Project administration'], ['resources', 'Resources'], ['software', 'Software'],
	['supervision', 'Supervision'], ['validation', 'Validation'], ['visualization', 'Visualization'],
	['writing-original-draft', 'Writing – original draft'],
	['writing-review-editing', 'Writing – review & editing'],
];
/**
 * Sets of roles an author can start from, as [key, words, roles]. A set fills the
 * roles only when somebody picks it, and each can then be changed.
 */
export const ROLE_SETS = [
	['led', 'Led the work',
		['conceptualization', 'methodology', 'writing-original-draft', 'writing-review-editing']],
	['research', 'Did research and revised the text', ['investigation', 'writing-review-editing']],
	['supervised', 'Supervised the work', ['supervision']],
	['funded', 'Obtained the funding', ['funding-acquisition']],
];
/** The set these roles are exactly, "each" for any other choice, "" for none */
export function roleSetOf(roles) {
	if (!roles.length) return '';
	const same = ([, , set]) => set.length === roles.length && set.every((role) => roles.includes(role));
	return ROLE_SETS.find(same)?.[0] ?? 'each';
}

export const CREDIT_VOCABULARY = 'https://credit.niso.org/';
export const creditAddress = (role) => `${CREDIT_VOCABULARY}contributor-roles/${role}/`;
/** The roles a record lists, in the standard order, as [key, term] */
export const rolesOf = (roles) => (Array.isArray(roles) ? CREDIT.filter(([key]) => roles.includes(key)) : []);

/** The choices offered for each statement */
export const CHOICES = {
	ethics: [['approved', 'An ethics committee approved the work'], ['not_required', 'Not applicable: approval was not needed']],
	data: [['in_article', 'All data are in the article and its supplementary files'],
		['repository', 'The data are in a repository'], ['on_request', 'The data are available on request'],
		['not_shared', 'The data cannot be shared'], ['no_data', 'Not applicable: no new data were created or analysed']],
	ai: [['none', 'No AI tools were used'], ['used', 'AI tools were used']],
	trial: [['not_a_trial', 'Not applicable: this is not a clinical trial'], ['registered', 'A registered clinical trial'],
		['not_registered', 'A clinical trial that was not registered']],
	funding: [['none', 'No specific funding'], ['funded', 'The work was funded']],
};

/** What an author may write as key points: the most points, and the most characters in each */
export const KEY_POINTS = {most: 5, length: 200};

/**
 * The key points as typed, one to a line: trimmed, without empty lines. What is wrong with them, or null:
 * the database holds the same limits.
 * @param {string} text
 */
export function keyPointsFrom(text) {
	return String(text ?? '').split(/\r\n|[\r\n\u2028\u2029]/).map((line) => line.trim()).filter(Boolean);
}
export function keyPointsProblem(points) {
	if (points.length > KEY_POINTS.most) return `Write at most ${KEY_POINTS.most} key points, one to a line.`;
	const long = points.findIndex((point) => [...point].length > KEY_POINTS.length);
	if (long >= 0) return `Key point ${long + 1} is longer than ${KEY_POINTS.length} characters.`;
	if (points.some((point) => /<[A-Za-z/!?]/.test(point))) return 'Key points are plain text: leave out tags and markup.';
	return null;
}

/** What an author may write as a plain-language summary; the database holds the same limits */
export const SUMMARY = {length: 2000, paragraphs: 6};

/** The paragraphs of a summary as typed: separated by blank lines, trimmed, none empty */
export const summaryParagraphs = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
	.map((part) => part.trim()).filter(Boolean);

/** What is wrong with a summary as typed, or null */
export function summaryProblem(text) {
	const parts = summaryParagraphs(text);
	if (!parts.length) return null;
	if ([...parts.join('\n\n')].length > SUMMARY.length) return `The plain-language summary is longer than ${SUMMARY.length} characters.`;
	if (parts.length > SUMMARY.paragraphs) return `Write at most ${SUMMARY.paragraphs} paragraphs, separated by blank lines.`;
	if (parts.some((part) => /<[A-Za-z/!?]/.test(part))) return 'The plain-language summary is plain text: leave out tags and markup.';
	return null;
}

/** Registries offered while typing; any other can be written */
export const REGISTRIES = ['ClinicalTrials.gov', 'ISRCTN', 'EU Clinical Trials Register',
	'Pan African Clinical Trials Registry', 'Clinical Trials Registry – India', 'Chinese Clinical Trial Registry',
	'Australian New Zealand Clinical Trials Registry', 'Iranian Registry of Clinical Trials',
	'Brazilian Clinical Trials Registry', 'UMIN Clinical Trials Registry'];

export const CHECKLIST = {
	original: 'This work has not been published and is not being considered elsewhere.',
	approved: 'Every author has read this version, approves it and agrees to be listed.',
	anonymised: 'The second file has no names, affiliations or other details that identify the authors, in its text or its properties.',
};
export const checklistFor = (model) => (model === 'double_anonymous' ? ['original', 'approved', 'anonymised']
	: ['original', 'approved']);

/**
 * What the sending author promises where reviewers are invited automatically. The
 * database holds the same words (app.pledge_wording) and records them with the
 * date.
 */
export const PLEDGE = 'I agree to review at least four other manuscripts for this journal and to join its '
	+ 'reviewer list. I may decline one I should not review, and I can pause or leave the list on my own page.';

const tidy = (value) => String(value ?? '').trim();
const wordsOf = (kind, choice) => CHOICES[kind].find(([key]) => key === choice)?.[1] ?? '';

/** The web page of a registration, only where the registry and number settle it */
export function trialAddress(trial) {
	const number = tidy(trial?.number);
	return /^(www\.)?clinicaltrials\.gov$/i.test(tidy(trial?.registry)) && /^NCT\d{8}$/i.test(number)
		? `https://clinicaltrials.gov/study/${number.toUpperCase()}` : null;
}

/** "grant A" or "grants A, B", or nothing */
const grantsOf = (grants) => {
	const list = (grants ?? []).map(tidy).filter(Boolean);
	return list.length ? ` (${list.length === 1 ? 'grant' : 'grants'} ${list.join(', ')})` : '';
};

const contributionLines = (authors) => authors.map((a) => [a.name, rolesOf(a.roles).map(([, term]) => term)])
	.filter(([, terms]) => terms.length).map(([name, terms]) => `${name}: ${terms.join(', ')}.`);

/**
 * The declarations of a published article, in the order they are shown. Only
 * what the record holds: nothing is made up for what was never stated.
 * @param {object} article  the public record
 * @returns {{id: string, title: string, lines: string[], link?: {address: string, text: string},
 *   email?: string}[]}
 */
export function declarationsOf(article) {
	const out = [];
	const add = (id, title, text, more = {}) => {
		const lines = [text].flat().map(tidy).filter(Boolean);
		if (lines.length || more.link || more.email) out.push({id, title, lines, ...more});
	};
	add('ethics', 'Ethics approval and consent', article.ethics_statement);
	const trial = article.trial;
	if (trial) {
		const address = trialAddress(trial);
		if (trial.statement) add('trial', 'Trial registration', trial.statement);
		else if (address) add('trial', 'Trial registration', [], {link: {address, text: `${trial.registry} ${trial.number}`}});
		else add('trial', 'Trial registration', [tidy(trial.registry), tidy(trial.number)].filter(Boolean).join(': '));
	}
	add('data', 'Data availability', article.data_availability);
	add('contributions', 'Author contributions', contributionLines(article.author_details ?? []));
	add('funding', 'Funding', article.funding);
	add('interests', 'Competing interests', article.competing_interests);
	add('ai', 'Use of artificial intelligence', article.ai_use);
	// Those in the full text are already shown at the end of the article
	if (!tidy(article.full_text?.acknowledgements)) add('thanks', 'Acknowledgements', article.acknowledgements);
	if (article.corresponding?.name) {
		add('corresponding', 'Corresponding author', article.corresponding.name,
			{email: tidy(article.corresponding.email)});
	}
	const year = article.published_at ? new Date(article.published_at).getUTCFullYear() : null;
	if (article.copyright_holder) {
		add('copyright', 'Copyright', `© ${year ? `${year} ` : ''}${article.copyright_holder}`);
	}
	return out;
}

const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
	(c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

/**
 * The same as safe HTML: pairs of <dt> and <dd> for a <dl>. Everything from the
 * record is escaped here, and the only links are to a trial registry and to the
 * corresponding author's address.
 * @param {object} [options]
 * @param {(id: string, title: string) => string} [options.heading]  the heading, in another language
 * @param {string} [options.attributes]  of each <dd>
 * @param {string} [options.br]  "<br/>" where the page must also be XML
 */
export function declarationsHtml(article, {heading = (id, title) => title, attributes = ' dir="auto"',
	br = '<br>'} = {}) {
	return declarationsOf(article).map(({id, title, lines, link, email}) => {
		const parts = lines.flatMap((line) => line.split('\n')).filter((line) => line.trim()).map(escape);
		if (link) parts.push(`<a href="${escape(link.address)}">${escape(link.text)}</a>`);
		if (email) parts.push(`<a href="mailto:${encodeURIComponent(email).replace('%40', '@')}">${escape(email)}</a>`);
		return `<dt>${escape(heading(id, title))}</dt><dd${attributes}>${parts.join(br)}</dd>`;
	}).join('');
}

/**
 * What the authors stated for one version, in words, for the authors and editors.
 * @param {object} body  as saved (public.declarations.body)
 * @param {object[]} authors  the manuscript's authors, with full_name and email
 */
export function statementsSummary(body, authors) {
	if (!body) return [];
	const answer = (kind, value, extra = []) => [wordsOf(kind, value?.choice), ...extra, tidy(value?.text)]
		.filter(Boolean).join('. ').replace(/([.:;])\. /g, '$1 ');
	const trial = body.trial ?? {};
	const funders = (body.funding?.funders ?? []).filter((f) => tidy(f.name))
		.map((f) => `${tidy(f.name)}${grantsOf(f.grants)}`);
	const writer = authors.find((a) => a.email === body.corresponding);
	return [
		['Ethics approval and consent', answer('ethics', body.ethics)],
		['Data availability', answer('data', body.data)],
		['Use of AI tools', answer('ai', body.ai)],
		['Trial registration', answer('trial', trial, trial.choice === 'registered'
			? [[tidy(trial.registry), tidy(trial.number)].filter(Boolean).join(' ')] : [])],
		['Funders', body.funding?.choice === 'funded' ? funders.join('; ') : wordsOf('funding', body.funding?.choice)],
		['Acknowledgements', tidy(body.acknowledgements) || 'None'],
		['Key points', (body.key_points ?? []).map(tidy).filter(Boolean).join(' ') || 'None'],
		['Plain-language summary', summaryParagraphs(body.plain_language_summary).join('\n\n') || 'None'],
		['Corresponding author', writer ? `${writer.full_name} (${writer.email}). The address is ${
			body.publish_email ? '' : 'not '}printed with the article` : ''],
		['Contributions', authors.map((a) => `${a.full_name}: ${
			rolesOf(body.contributions?.[a.email]).map(([, term]) => term).join(', ') || 'not stated'}`).join('. ')],
	].map(([title, text]) => ({title, text: text || 'Not stated'}));
}
