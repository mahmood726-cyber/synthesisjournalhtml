// What stands between this journal and a PubMed Central application.
import {h} from '../ui.js';
import {readiness} from '../readiness.js';
import {indexReadiness} from '../readiness-indexes.js';
import {tabs} from './manage.js';

const MARK = {must: 'Required', should: 'Expected', you: 'For you'};

export async function readinessPage(ctx) {
	const {journal} = ctx;
	const [articles, notices] = await Promise.all([
		ctx.store.select('articles', {journal_id: journal.id}), ctx.store.select('article_notices')]);
	let address = '';
	try {
		address = localStorage.getItem(`pj.site.${journal.id}`) ?? '';
	} catch { /* the check then says it is not known */ }
	// A journal served by this program over HTTPS is its own public address
	if (!address && location.protocol === 'https:') address = `${location.origin}/journal/`;
	const items = readiness({journal, articles, notices}, {address});
	const required = items.filter((i) => i.level === 'must' && i.met !== null);
	const met = required.filter((i) => i.met).length;
	const groups = [...new Set(items.map((i) => i.group))];
	const section = (rows) => [...new Set(rows.map((i) => i.group))].map((group) => [h('h3', {}, group), h('ul', {class: 'tasks'}, rows.filter((i) => i.group === group)
		.map((i) => h('li', {class: i.met ? 'ticked' : i.met === false && i.level === 'must' ? 'urgent' : ''},
			h('div', {}, h('p', {class: 'title'}, i.title), h('p', {class: 'muted'}, i.detail)),
			h('span', {class: i.met ? 'status status-accepted' : i.met === false && i.level === 'must'
				? 'status status-revisions_requested' : 'status'},
			i.met ? 'Met' : i.met === false ? `${MARK[i.level]}: not met` : 'Check yourself'))))]);
	const more = indexReadiness({journal, articles, notices}, {address});
	const tally = (rows) => { const must = rows.filter((i) => i.level === 'must' && i.met !== null); return `${must.filter((i) => i.met).length} of ${must.length}`; };

	return [
		h('h1', {}, 'PMC readiness'),
		tabs('#/editor/readiness'),
		h('p', {class: 'lead'}, `${met} of ${required.length} requirements that can be checked here are met.`),
		h('p', {class: 'muted prose'}, 'Based on PubMed Central’s published rules as read on 28 November 2026. Meeting them lets you apply; it does not mean the journal will be accepted.'),
		groups.map((group) => [h('h2', {}, group), h('ul', {class: 'tasks'}, items.filter((i) => i.group === group)
			.map((i) => h('li', {class: i.met ? 'ticked' : i.met === false && i.level === 'must' ? 'urgent' : ''},
				h('div', {}, h('p', {class: 'title'}, i.title), h('p', {class: 'muted'}, i.detail)),
				h('span', {class: i.met ? 'status status-accepted' : i.met === false && i.level === 'must'
					? 'status status-revisions_requested' : 'status'},
				i.met ? 'Met' : i.met === false ? `${MARK[i.level]}: not met` : 'Check yourself'))))]),
		h('h2', {}, 'MEDLINE'),
		h('p', {class: 'muted prose'}, `${tally(more.filter((i) => i.index === 'medline'))} requirements that can be checked here are met. From the National Library of Medicine’s pages on how to apply, its policies and its selection criteria. NLM reads about two years of articles and decides for itself; it also needs the PubMed Central checks above. Selection is narrow: NLM’s own table (read 5 December 2026) shows 225 journals evaluated in fiscal 2026 and 16 passing its scientific quality review, 145 and 11 in 2025, and 269 and 37 in 2024.`),
		section(more.filter((i) => i.index === 'medline')),
		h('h2', {}, 'Web of Science'),
		h('p', {class: 'muted prose'}, `${tally(more.filter((i) => i.index === 'wos'))} requirements that can be checked here are met. From Clarivate’s 24 quality criteria for the Core Collection. New journals are judged on those alone, and enter the Emerging Sources Citation Index.`),
		section(more.filter((i) => i.index === 'wos')),
		h('h2', {}, 'DOAJ'),
		h('p', {class: 'muted prose'}, `${tally(more.filter((i) => i.index === 'doaj'))} requirements that can be checked here are met. From DOAJ’s application guide and its Principles of Transparency and Best Practice. DOAJ listing is not a condition of PubMed Central, MEDLINE or Web of Science, but all of them expect the same Principles.`),
		section(more.filter((i) => i.index === 'doaj')),
		h('h2', {}, 'Scopus'),
		h('p', {class: 'muted prose'}, `${tally(more.filter((i) => i.index === 'scopus'))} requirements that can be checked here are met. From Elsevier’s Content Policy and Selection page and its Scopus journal FAQs. An independent board of subject experts decides, usually over several months; a rejected journal waits from six months to five years.`),
		section(more.filter((i) => i.index === 'scopus')),
	];
}
