// What the journal holds about one version of a manuscript, and about everything
// it is compared with. Read with the server's own rights and changes nothing, so
// what comes of it must be shown only to those the journal's rules allow.
import {createHash} from 'node:crypto';
import path from 'node:path';
import {statementsSummary} from '../app/statements.js';

const PLACE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const READABLE = ['docx', 'txt'];

const stored = (data, row) => (row && PLACE.test(row.storage_path ?? '')
	? {path: path.join(data.dataDir, 'files', ...row.storage_path.split('/')), extension: row.extension} : null);

/**
 * One version: what the rules and the model are given about the manuscript itself.
 * @param {{own: Function, dataDir: string}} data  from openDatabase
 */
export async function versionRecord(data, submissionId, round = null) {
	const [paper] = await data.own(`select s.title, s.abstract, s.keywords, s.round, s.status, s.journal_id,
		j.review_model from public.submissions s join public.journals j on j.id = s.journal_id where s.id = $1`, [submissionId]);
	if (!paper) throw new Error('there is no such manuscript');
	if (['draft', 'withdrawn'].includes(paper.status)) throw new Error(`a ${paper.status} manuscript is not screened`);
	const wanted = round ?? paper.round;
	if (!Number.isInteger(wanted) || wanted < 1 || wanted > paper.round) throw new Error('that version has not been sent');
	const at = [submissionId, wanted];
	const [sent] = await data.own('select title, abstract from public.rounds where submission_id = $1 and round = $2', at);
	const authors = await data.own(`select full_name, affiliation, orcid, email from public.submission_authors
		where submission_id = $1 order by position`, [submissionId]);
	const [declared] = await data.own(`select body from public.declarations where submission_id = $1 and round <= $2
		order by round desc limit 1`, at);
	const [kept] = await data.own('select competing_interests, funding from public.statements where submission_id = $1',
		[submissionId]);
	const [language] = await data.own(
		'select language from public.manuscript_languages where submission_id = $1 and round = $2', at);
	const files = await data.own(`select f.kind, f.extension, f.storage_path, u.sha256 from public.files f
		join app.uploads u on u.file_id = f.id
		where f.submission_id = $1 and f.round = $2 and f.kind in ('manuscript', 'anonymised_manuscript')
		and u.stored_at is not null order by f.kind`, at);
	const [full] = await data.own('select body from public.full_texts where submission_id = $1 and round = $2', at);
	const stated = [...statementsSummary(declared?.body, authors),
		...[['Competing interests', kept?.competing_interests], ['Funding', kept?.funding]]
			.filter(([, text]) => text?.trim()).map(([title, text]) => ({title, text}))];
	const record = {
		title: sent?.title ?? paper.title,
		abstract: sent?.abstract ?? paper.abstract,
		keywords: paper.keywords ?? [],
		language: language?.language ?? 'en',
		authors: authors.map(({full_name, affiliation, orcid}) => ({full_name, affiliation, orcid})),
		statements: stated,
		files: {manuscript: stored(data, files.find((f) => f.kind === 'manuscript')),
			anonymised: stored(data, files.find((f) => f.kind === 'anonymised_manuscript'))},
		savedFullText: full?.body ?? null,
		anonymousReview: paper.review_model === 'double_anonymous',
	};
	// Changes when anything screened changes, so that an old result is not taken for a new one
	const fingerprint = createHash('sha256').update(JSON.stringify([record.title, record.abstract, record.keywords,
		record.language, record.authors, record.statements, files.map((f) => [f.kind, f.extension, f.sha256]),
		record.savedFullText])).digest('hex');
	return {journalId: paper.journal_id, round: wanted, record, fingerprint};
}

/** The journal's other manuscripts and its articles, to compare wording with */
export async function corpus(data, journalId, submissionId) {
	const at = [journalId, submissionId];
	// The newest readable manuscript that has actually been sent, for each paper
	const files = await data.own(`select distinct on (f.submission_id) f.submission_id, f.extension, f.storage_path
		from public.files f join app.uploads u on u.file_id = f.id join public.submissions s on s.id = f.submission_id
		where s.journal_id = $1 and s.id <> $2 and f.kind = 'manuscript' and f.round <= s.round
		and f.extension in ('docx', 'txt') and u.stored_at is not null
		order by f.submission_id, f.round desc`, at);
	const sent = new Map(files.map((f) => [f.submission_id, stored(data, f)]));
	const articles = await data.own(`select submission_id, title, abstract, full_text, file_path, file_extension
		from public.articles where journal_id = $1 and submission_id <> $2`, at);
	const unpublished = await data.own(`select s.id, coalesce(r.title, s.title) as title,
		coalesce(r.abstract, s.abstract) as abstract, t.body as full_text
		from public.submissions s
		left join public.rounds r on r.submission_id = s.id and r.round = s.round
		left join public.full_texts t on t.submission_id = s.id
		where s.journal_id = $1 and s.id <> $2 and s.status <> 'draft'
		and not exists (select 1 from public.articles a where a.submission_id = s.id)`, at);
	return [
		...articles.map((a) => ({id: a.submission_id, kind: 'published', title: a.title, abstract: a.abstract,
			fullText: a.full_text,
			file: (READABLE.includes(a.file_extension)
				? stored(data, {storage_path: a.file_path, extension: a.file_extension}) : null)
				?? sent.get(a.submission_id) ?? null})),
		...unpublished.map((s) => ({id: s.id, kind: 'unpublished', title: s.title, abstract: s.abstract,
			fullText: s.full_text, file: sent.get(s.id) ?? null})),
	];
}
