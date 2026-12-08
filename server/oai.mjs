// OAI-PMH 2.0 (http://www.openarchives.org/OAI/openarchivesprotocol.html): how
// libraries and indexes collect a journal's article records. Built from what a
// visitor may read.
import {makeVerbs} from '../app/sql-verbs.js';
import {languageOf, translationsOf} from '../app/languages.js';

const PAGE = 100;
const DATE = /^\d{4}-\d\d-\d\d$/;

const escape = (value) => String(value ?? '')
	// Characters XML does not allow at all
	.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
	.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]);
const element = (name, value, language) => (value
	? `<${name}${language ? ` xml:lang="${language}"` : ''}>${escape(value)}</${name}>` : '');
const day = (value) => new Date(value).toISOString().slice(0, 10);

class Problem extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

// Which arguments each request takes: needed ones, then optional ones
const VERBS = {
	Identify: [[], []],
	ListMetadataFormats: [[], ['identifier']],
	ListSets: [[], ['resumptionToken']],
	GetRecord: [['identifier', 'metadataPrefix'], []],
	ListIdentifiers: [['metadataPrefix'], ['from', 'until', 'set', 'resumptionToken']],
	ListRecords: [['metadataPrefix'], ['from', 'until', 'set', 'resumptionToken']],
};

function read(parameters) {
	const names = [...parameters.keys()];
	if (new Set(names).size !== names.length) throw new Problem('badArgument', 'an argument is repeated');
	const asked = Object.fromEntries(parameters);
	const {verb} = asked;
	if (!Object.hasOwn(VERBS, verb ?? '')) throw new Problem('badVerb', 'give a known verb');
	const [needed, optional] = VERBS[verb];
	const rest = Object.keys(asked).filter((n) => n !== 'verb');
	if (rest.includes('resumptionToken') && optional.includes('resumptionToken')) {
		if (rest.length > 1) throw new Problem('badArgument', 'a resumption token comes alone');
		return asked;
	}
	for (const name of rest) {
		if (![...needed, ...optional].includes(name)) throw new Problem('badArgument', `${name} is not taken here`);
	}
	for (const name of needed) {
		if (!asked[name]) throw new Problem('badArgument', `${name} is needed`);
	}
	return asked;
}

export function oai({data, base}) {
	/** @returns {Promise<string|null>} the answer, or null when the journal cannot offer it yet */
	return async function answer(parameters, now = new Date()) {
		const {select} = makeVerbs((sql, params) => data.asUser(null, sql, params));
		const [journal] = await select('journals');
		// The protocol requires an address to write to, and none is invented
		if (!journal?.contact_email) return null;
		const home = base();
		const host = new URL(home).hostname;
		const address = `${home}oai`;
		const identifier = (article) => `oai:${host}:article/${article.submission_id}`;
		const notices = await select('article_notices');
		const changed = (article) => Math.max(+article.published_at, +new Date(article.corrected_at ?? 0),
			...notices.filter((n) => n.submission_id === article.submission_id).map((n) => +n.published_at));
		const articles = async () => (await select('articles', {journal_id: journal.id}))
			.sort((a, b) => changed(a) - changed(b) || a.submission_id.localeCompare(b.submission_id));

		const header = (article) => `<header><identifier>${escape(identifier(article))}</identifier>`
			+ `<datestamp>${day(changed(article))}</datestamp></header>`;
		const record = (article) => {
			const retracted = notices.some((n) => n.submission_id === article.submission_id && n.kind === 'retraction');
			const where = [journal.name, article.volume && `vol. ${article.volume}`, article.issue && `no. ${article.issue}`,
				article.first_page ? `pp. ${article.first_page}${article.last_page ? `-${article.last_page}` : ''}` : article.elocation_id]
				.filter(Boolean).join(', ');
			const main = languageOf(article.language)?.code;
			const added = translationsOf(article);
			/** The same words in each further language, each saying which */
			const also = (name, key) => added.map((t) => [t[key]].flat()
				.map((value) => element(name, value, t.language.code)).join('')).join('');
			return `<record>${header(article)}<metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai_dc/ http://www.openarchives.org/OAI/2.0/oai_dc.xsd">`
				+ element('dc:title', retracted ? `Retracted: ${article.title}` : article.title, main)
				// A retracted article's other titles are left out, so that none reads as in good standing
				+ (retracted ? '' : also('dc:title', 'title'))
				+ article.authors.map((a) => element('dc:creator', a)).join('')
				+ (article.keywords ?? []).map((k) => element('dc:subject', k, main)).join('')
				+ also('dc:subject', 'keywords')
				+ element('dc:description', article.abstract, main) + also('dc:description', 'abstract')
				// ISO 639-3, as repository guidelines ask
				+ element('dc:language', languageOf(article.language)?.t)
				+ element('dc:publisher', journal.about?.publisher?.split('\n')[0])
				+ element('dc:date', day(article.published_at))
				+ element('dc:type', 'info:eu-repo/semantics/article')
				+ element('dc:format', article.file_extension === 'pdf' ? 'application/pdf' : '')
				+ element('dc:identifier', `${home}journal/articles/${article.submission_id}/`)
				+ element('dc:identifier', article.doi && `https://doi.org/${article.doi}`)
				+ element('dc:source', where) + element('dc:source', journal.issn)
				+ element('dc:rights', article.licence)
				+ '</oai_dc:dc></metadata></record>';
		};
		const find = async (wanted) => {
			const found = (await articles()).find((a) => identifier(a) === wanted);
			if (!found) throw new Problem('idDoesNotExist', 'there is no record with that identifier');
			return found;
		};
		const wantDublinCore = (prefix) => {
			if (prefix !== 'oai_dc') throw new Problem('cannotDisseminateFormat', 'only oai_dc is offered');
		};

		let request = '';
		let body;
		try {
			const asked = read(parameters);
			request = Object.entries(asked).map(([k, v]) => ` ${k}="${escape(v)}"`).join('');
			const {verb} = asked;
			if (verb === 'Identify') {
				const first = (await articles())[0];
				body = `<Identify><repositoryName>${escape(journal.name)}</repositoryName><baseURL>${escape(address)}</baseURL>`
					+ `<protocolVersion>2.0</protocolVersion><adminEmail>${escape(journal.contact_email)}</adminEmail>`
					+ `<earliestDatestamp>${day(first ? changed(first) : now)}</earliestDatestamp>`
					+ '<deletedRecord>no</deletedRecord><granularity>YYYY-MM-DD</granularity></Identify>';
			} else if (verb === 'ListMetadataFormats') {
				if (asked.identifier) await find(asked.identifier);
				body = '<ListMetadataFormats><metadataFormat><metadataPrefix>oai_dc</metadataPrefix>'
					+ '<schema>http://www.openarchives.org/OAI/2.0/oai_dc.xsd</schema>'
					+ '<metadataNamespace>http://www.openarchives.org/OAI/2.0/oai_dc/</metadataNamespace>'
					+ '</metadataFormat></ListMetadataFormats>';
			} else if (verb === 'ListSets') {
				throw new Problem('noSetHierarchy', 'this journal is not divided into sets');
			} else if (verb === 'GetRecord') {
				wantDublinCore(asked.metadataPrefix);
				body = `<GetRecord>${record(await find(asked.identifier))}</GetRecord>`;
			} else {
				let {from = '', until = '', metadataPrefix} = asked;
				let start = 0;
				if (asked.resumptionToken) {
					const parts = /^(\d{1,7})!([\d-]*)!([\d-]*)$/.exec(asked.resumptionToken);
					if (!parts) throw new Problem('badResumptionToken', 'that token is not one of ours');
					[start, from, until] = [Number(parts[1]), parts[2], parts[3]];
					metadataPrefix = 'oai_dc';
				}
				wantDublinCore(metadataPrefix);
				if (asked.set) throw new Problem('noSetHierarchy', 'this journal is not divided into sets');
				// A date that is not on the calendar (2026-02-30, month 13) is as wrong as one in another form
				const real = (d) => DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
					&& new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
				if ([from, until].some((d) => d && !real(d))) throw new Problem('badArgument', 'give dates as YYYY-MM-DD, on the calendar');
				if (from && until && from > until) throw new Problem('badArgument', 'from is later than until');
				const chosen = (await articles()).filter((a) => {
					const at = day(changed(a));
					return (!from || at >= from) && (!until || at <= until);
				});
				if (asked.resumptionToken && start >= chosen.length) {
					throw new Problem('badResumptionToken', 'that token has run out');
				}
				if (!chosen.length) throw new Problem('noRecordsMatch', 'no record matches');
				const part = chosen.slice(start, start + PAGE);
				const more = start + part.length < chosen.length;
				const token = chosen.length > PAGE
					? `<resumptionToken completeListSize="${chosen.length}" cursor="${start}">${
						more ? `${start + part.length}!${from}!${until}` : ''}</resumptionToken>` : '';
				body = `<${verb}>${part.map(verb === 'ListRecords' ? record : header).join('')}${token}</${verb}>`;
			}
		} catch (error) {
			if (!(error instanceof Problem)) throw error;
			// A request that was not understood is not echoed back
			if (['badVerb', 'badArgument'].includes(error.code)) request = '';
			body = `<error code="${error.code}">${escape(error.message)}</error>`;
		}
		return `<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/ http://www.openarchives.org/OAI/2.0/OAI-PMH.xsd">
<responseDate>${now.toISOString().replace(/\.\d+Z$/, 'Z')}</responseDate>
<request${request}>${escape(address)}</request>
${body}
</OAI-PMH>
`;
	};
}
