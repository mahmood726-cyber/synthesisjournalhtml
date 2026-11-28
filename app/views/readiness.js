// What stands between this journal and a PubMed Central application.
import {h} from '../ui.js';
import {readiness} from '../readiness.js';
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
	];
}
