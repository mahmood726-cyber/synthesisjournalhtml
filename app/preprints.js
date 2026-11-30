// What the preprint screens, the public website and the deposit share: the fixed
// lists (the database keeps the same ones), the badges a preprint page shows and
// the addresses of its pages. No browser needed.

/** The licences an author can choose, as they are recorded */
export const LICENCES = ['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'CC BY-ND 4.0',
	'CC BY-NC-ND 4.0', 'CC0 1.0'];

/** The boxes an author ticks: [key, words]. "names" only where review hides them. */
export const CONSENT = [
	['authors', 'Every author has agreed to post this version as a preprint.'],
	['permanent', 'We understand that a preprint stays public and citable, that copies may be taken by others, and that it can only be withdrawn with a public notice.'],
	['ethics', 'Research with people was approved by an ethics committee or did not need approval, and nothing in the file or its details identifies a patient or participant.'],
	['names', 'We understand that the preprint shows our names while this journal reviews the manuscript without telling reviewers who we are, and that reviewers may find it.'],
];

/** What the releasing editor confirms, every item: [key, words] */
export const SCREENING = [
	['report', 'I have read the latest kept report of the automated checks.'],
	['scope', 'It is scholarly work within the journal’s scope, not advertising or opinion presented as research.'],
	['complete', 'It is a complete manuscript that a reader can follow.'],
	['ethics', 'Where people or animals were studied, approval or the reason none was needed is stated.'],
	['identifiable', 'I looked through the file that will be posted for details that could identify a patient or participant, and saw none.'],
	['harm', 'I see nothing likely to cause harm if it is read before peer review, such as unsupported treatment advice.'],
	['file', 'I opened the file that will be posted, including its document properties, and it is the right one.'],
	['names', 'I understand that posting it names the authors while the review is meant to be anonymous.'],
];

/** The screening items a journal's review model calls for */
export const screeningFor = (model) => SCREENING.filter(([key]) => key !== 'names' || model === 'double_anonymous');

/** The groups of badges, in order; "peer" has no statement to choose */
export const GROUPS = ['authorship', 'ethics', 'integrity', 'open', 'peer'];

/**
 * The only statements a preprint page can carry about what was looked at. Their
 * words are in site-labels.js, under "ppS_" and the key.
 */
export const STATEMENTS = {
	roles: {group: 'authorship', by: 'program', record: 'roles'},
	orcid_format: {group: 'authorship', by: 'program', check: 'orcid'},
	authors_read: {group: 'authorship', by: 'editor'},
	ethics_recorded: {group: 'ethics', by: 'program', record: 'ethics_statement'},
	interests_recorded: {group: 'ethics', by: 'program', record: 'competing_interests'},
	funding_recorded: {group: 'ethics', by: 'program', record: 'funding'},
	ethics_read: {group: 'ethics', by: 'editor'},
	identifiable: {group: 'ethics', by: 'editor'},
	file_read: {group: 'integrity', by: 'editor'},
	registry_opened: {group: 'integrity', by: 'editor'},
	data_recorded: {group: 'open', by: 'program', record: 'data_availability'},
	data_opened: {group: 'open', by: 'editor'},
	code_opened: {group: 'open', by: 'editor'},
};
const SOURCES = ['records', 'file', 'full_text', 'pasted', 'abstract', 'unrecorded'];

/**
 * The editor's statements that say no more than screening items already confirm,
 * and which items those are. Only these are added to a release without a tick of
 * their own.
 */
export const COVERED = {identifiable: ['identifiable'], file_read: ['file', 'complete']};

/**
 * The statements a release starts with: the program's where the record or the
 * kept report shows them, and the editor's that the screening already confirms.
 * The editor can take any of them off.
 */
export const proposed = (content, report) => Object.entries(STATEMENTS)
	.filter(([key, rule]) => (rule.by === 'program' || Object.hasOwn(COVERED, key)) && supported(key, content, report))
	.map(([key]) => key);

/**
 * Whether the database would accept this statement, given what would be posted
 * and the kept report. The database decides; this greys the box out beforehand.
 */
export function supported(key, content, report) {
	const rule = STATEMENTS[key];
	if (!rule) return false;
	if (rule.check) return Boolean(report?.report?.checks?.some((c) => c.id === rule.check && c.result === 'pass'));
	if (rule.record === 'roles') {
		const people = content?.author_details ?? [];
		return people.length > 0 && people.every((a) => a.roles?.length > 0);
	}
	return !rule.record || Boolean(String(content?.[rule.record] ?? '').trim());
}

/**
 * The badges of one version, in their five groups. A group holding nothing is
 * "not checked"; there is no result for a group or for the whole. Only keys this
 * program knows are shown, each under its own group and by whoever the rules say
 * looks at it, whatever else a record might claim.
 * @returns {{group: string, lines: {key: string, by: 'program'|'editor', source: string|null}[]}[]}
 */
export function badgeGroups(badges) {
	const kept = (Array.isArray(badges) ? badges : [])
		.filter((b) => Object.hasOwn(STATEMENTS, b?.key));
	const order = Object.keys(STATEMENTS);
	return GROUPS.filter((group) => group !== 'peer').map((group) => ({group, lines: order
		.filter((key) => STATEMENTS[key].group === group && kept.some((b) => b.key === key))
		.map((key) => {
			const {source} = kept.find((b) => b.key === key);
			return {key, by: STATEMENTS[key].by, source: SOURCES.includes(source) ? source : null};
		})}));
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a preprint lies on the public website: its newest version, or one of them */
export function preprintPath(id, number) {
	if (!ID.test(id) || (number !== undefined && !(Number.isInteger(number) && number > 0))) {
		throw new Error('not a preprint address');
	}
	return number === undefined ? `preprints/${id}/` : `preprints/${id}/v${number}/`;
}

/** The preprints that have a version, newest posting first, each with its versions in order */
export function preprintsWith(preprints, versions) {
	return preprints.map((p) => ({...p,
		versions: versions.filter((v) => v.preprint_id === p.id).sort((a, b) => a.number - b.number)}))
		.filter((p) => p.versions.length)
		.map((p) => ({...p, latest: p.versions.at(-1)}))
		.sort((a, b) => new Date(b.latest.posted_at) - new Date(a.latest.posted_at)
			|| String(a.id).localeCompare(String(b.id)));
}

/**
 * Where one version of a manuscript stands for its preprint.
 * @returns {'none'|'asked'|'waiting'|'released'|'declined'|'appealed'|'reopened'}
 *   "asked": requested, and not yet sent to the journal
 */
export function standing(requests, history, round) {
	const mine = history.filter((d) => d.round === round)
		.sort((a, b) => new Date(a.decided_at) - new Date(b.decided_at)).at(-1);
	const live = requests.find((q) => q.round === round && !q.cancelled_at);
	if (mine?.decision === 'released') return 'released';
	if (mine && mine.appeal?.outcome !== 'reconsider') {
		return mine.appeal && !mine.appeal.outcome ? 'appealed' : 'declined';
	}
	if (!live) return 'none';
	if (!live.content) return 'asked';
	return mine ? 'reopened' : 'waiting';
}
