// How the journal is doing, for its editors.
import {h, field, empty} from '../ui.js';
import {tabs, save} from './manage.js';
import {desk} from './editor.js';
import {figures, reviewerFigures, csv} from '../report.js';

const PERIODS = [['', 'All time'], ['365', 'Last 12 months'], ['90', 'Last 90 days']];

const table = (caption, heads, rows) => h('div', {class: 'scroll'}, h('table', {},
	h('caption', {}, caption),
	h('thead', {}, h('tr', {}, heads.map((t) => h('th', {scope: 'col'}, t)))),
	h('tbody', {}, rows.map((row) => h('tr', {}, row.map((value, i) =>
		h(i ? 'td' : 'th', i ? {} : {scope: 'row', dir: 'auto'}, String(value))))))));

const whole = (n) => (n === null ? 'no figure yet' : `${Math.round(n)} ${Math.round(n) === 1 ? 'day' : 'days'}`);

export async function reportsPage(ctx) {
	const papers = await desk(ctx);
	const ids = new Set(papers.map((p) => p.id));
	const [decisions, articles, people] = await Promise.all([
		ctx.store.select('decisions'),
		ctx.store.select('articles', {journal_id: ctx.journal.id}),
		ctx.store.rpc('journal_people', {p_journal: ctx.journal.id}),
	]);
	const assignments = papers.flatMap((p) => p.reviews);
	const reviews = (await ctx.store.select('reviews')).filter((r) => assignments.some((a) => a.id === r.assignment_id));
	const usage = ctx.usage ? await ctx.usage() : null;
	const nameOf = (id) => people.find((p) => p.user_id === id && p.role === 'reviewer')?.name ?? 'No longer listed';

	const result = h('div', {});
	const period = h('select', {onchange: () => show()}, PERIODS.map(([value, label]) => h('option', {value}, label)));
	period.value = ctx.memory.period ?? '';
	function show() {
		ctx.memory.period = period.value;
		const since = period.value ? new Date(Date.now() - Number(period.value) * 86400000) : null;
		const f = figures({submissions: papers, decisions, assignments, articles}, since);
		const stat = (value, label) => h('li', {}, h('div', {}, h('strong', {}, String(value)), h('span', {}, label)));
		const numbers = new Map(papers.map((p) => [p.id, p.manuscript_number]));
		const spreadsheet = () => save(csv([['Title', 'Submitted', 'State', 'Days to first decision',
			'Days to publication', 'Number'],
			...f.rows.map((r) => [r.title, r.submitted, r.status, r.toDecision, r.toPublication, numbers.get(r.id)])]),
		'text/csv', 'manuscripts.csv');
		result.replaceChildren(...[
			h('ul', {class: 'stops figures', 'aria-label': 'Manuscripts'},
				stat(f.received, 'Received'), stat(f.open, 'Still open'), stat(f.accepted, 'Accepted'),
				stat(f.rejected, 'Not accepted'), stat(f.withdrawn, 'Withdrawn'),
				stat(f.acceptance === null ? '–' : `${Math.round(f.acceptance * 100)}%`, 'Accepted, of those decided')),
			h('p', {}, `Usual time to a first decision: ${whole(f.toDecision)}. Usual time to publication: ${whole(f.toPublication)}.`),
			h('p', {}, `Reviews: ${f.reviewsAsked} asked, ${f.reviewsSent} received, ${f.reviewsDeclined} declined, ${f.late} late now.`),
			f.rows.length > 0 && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: spreadsheet},
				'Download manuscripts as a spreadsheet (.csv)')),
		].filter(Boolean));
	}
	show();
	const reviewers = reviewerFigures({assignments, reviews});
	const read = usage && articles.map((a) => ({title: a.title, ...usage.find((u) => u.submission_id === a.submission_id)}))
		.sort((a, b) => (b.views ?? 0) - (a.views ?? 0));

	return [
		h('h1', {}, 'Reports'),
		tabs('#/editor/reports'),
		h('p', {class: 'muted'}, 'These count the manuscripts you can open. Your own, and any you have a conflict with, are left out.'),
		h('div', {class: 'controls'}, field('Manuscripts submitted in', period)),
		result,
		h('h2', {}, 'Reviewers'),
		reviewers.length === 0 ? empty('No reviewer has been asked yet.')
			: table('Reviewers, all time', ['Reviewer', 'Asked', 'Sent', 'Declined', 'Late now', 'Usual days to send'],
				reviewers.map((r) => [nameOf(r.id), r.asked, r.sent, r.declined, r.late,
					r.usually === null ? '–' : Math.round(r.usually)])),
		read && [h('h2', {}, 'Readers'),
			read.length === 0 ? empty('Nothing is published yet.')
				: table('Published articles', ['Article', 'Page views', 'Downloads', 'Views, last 30 days'],
					read.map((a) => [a.title, a.views ?? 0, a.downloads ?? 0, a.recent ?? 0])),
			h('p', {class: 'muted'}, 'Counted by this program on its public pages. Obvious robots are left out; nothing about readers is stored.')],
	];
}
