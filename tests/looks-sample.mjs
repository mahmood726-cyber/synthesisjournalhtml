// An invented journal, marked as a sample on every page, large enough to show
// every part of the public website: four issues, a long article with a table and
// a figure, notices, announcements, a collection, a board and a preprint. Used by
// the tests of the website's looks. Nothing in it describes a real study, person
// or journal.
import {png} from './pictures.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A bar chart painted dot by dot, with no words on it */
export function chart(width = 960, height = 540) {
	const bars = [[0.42, 0.40], [0.58, 0.47], [0.71, 0.49], [0.66, 0.41], [0.52, 0.36]];
	const left = 70;
	const base = height - 60;
	const step = (width - left - 40) / bars.length;
	return png(width, height, {paint: (x, y) => {
		if ((x >= left - 2 && x <= left && y >= 30 && y <= base) || (y >= base && y <= base + 2 && x >= left - 2 && x <= width - 30)) return [40, 40, 40];
		if (y < base && y > 30 && x > left && x < width - 30 && (base - y) % 90 === 0) return [222, 222, 222];
		if (y < base && x > left) {
			const at = Math.floor((x - left) / step);
			const into = x - left - at * step;
			const pair = bars[at];
			if (pair) {
				if (into > step * 0.14 && into < step * 0.46 && base - y < pair[0] * (base - 60)) return [31, 66, 112];
				if (into > step * 0.5 && into < step * 0.82 && base - y < pair[1] * (base - 60)) return [199, 127, 44];
			}
		}
		return [255, 255, 255];
	}});
}

const t = (text) => [{text}];
const p = (...parts) => ({type: 'paragraph', content: parts.map((x) => (typeof x === 'string' ? {text: x} : x))});
const cell = (text, colspan = 1, rowspan = 1) => ({content: t(text), colspan, rowspan});

export const FULL_TEXT = {version: 1, acknowledgements: 'We thank the invented volunteers and the staff of two imagined offices. No real person took part.',
	sections: [
		{id: 's1', title: 'Introduction', level: 1, blocks: [
			p('This article is invented to show how a long paper is set. Short walks after a meal are often suggested for people who sit for most of the working day', {cite: ['r1', 'r2']}, ', yet the imagined authors of this sample note that few workplaces plan for them.'),
			p('Our invented question was whether ten minutes of walking after lunch changed glucose in the following two hours, compared with remaining seated', {cite: ['r3']}, '. We also asked whether people kept to the plan once the first week had passed.'),
		]},
		{id: 's2', title: 'Methods', level: 1, blocks: [
			p('One hundred and twenty imagined office workers were assigned by a computer-generated list to walk or to sit. Neither the walkers nor the staff could be blinded; the person analysing the invented results was.'),
			{id: 'x', type: 'list', ordered: false, items: [t('Adults aged 18 to 65 years who worked at a desk'), t('No treatment that lowers blood glucose'), t('Able to walk for ten minutes without help')]},
			p('The primary outcome was the area under the glucose curve over 120 minutes. The trial was not registered because it never took place.'),
		]},
		{id: 's3', title: 'Results', level: 1, blocks: [
			p('Of 134 imagined people screened, 120 were enrolled and 112 completed the four weeks. Baseline measures were similar in the two groups (', {ref: 't001'}, ').'),
			{type: 'table', id: 't001', label: 'Table 1', caption: t('Characteristics and outcomes of the invented participants'),
				head: [[cell('Measure'), cell('Walking (n=60)'), cell('Seated (n=60)'), cell('Difference (95% CI)')]],
				body: [
					[cell('Age, years, mean (SD)'), cell('41.2 (10.4)'), cell('40.8 (11.1)'), cell('0.4 (−3.5 to 4.3)')],
					[cell('Women, n (%)'), cell('33 (55)'), cell('31 (52)'), cell('3 (−15 to 21)')],
					[cell('Glucose area, mmol·h/L, week 1'), cell('13.9 (1.8)'), cell('14.1 (1.9)'), cell('−0.2 (−0.9 to 0.5)')],
					[cell('Glucose area, mmol·h/L, week 4'), cell('12.8 (1.6)'), cell('14.0 (1.8)'), cell('−1.2 (−1.8 to −0.6)')],
					[cell('Walks completed, n of 20 (IQR)'), cell('17 (14–19)'), cell('Not applicable'), cell('')],
				],
				notes: t('Invented values. Figures are mean (SD) unless stated. SD, standard deviation; IQR, interquartile range.')},
			p('The difference widened after the first week (', {ref: 'g001'}, '). No invented participant reported a fall or other harm.'),
			{type: 'figure', id: 'g001', label: 'Figure 1', caption: t('Invented glucose measures at five visits: walking (dark bars) and seated (light bars).'),
				alt: 'A bar chart with five pairs of bars; in every pair the walking group is higher at first and the gap changes over the visits.', file: 'g001.png', width: 960, height: 540},
		]},
		{id: 's4', title: 'Discussion', level: 1, blocks: [
			p('In this invented trial a short walk after lunch was followed by a lower glucose area by the fourth week. The size of the difference is fictional and should guide no one.'),
			{type: 'paragraph', content: [{text: 'A real study would need to report how people were chosen, what they ate and how far they walked', italic: true}, {cite: ['r4', 'r5', 'r6']}, {text: '. It would also need a registry entry before the first participant.'}]},
			p('Limitations of the imagined work include a short follow-up, a single employer and measurement in working hours only.'),
		]},
		{id: 's5', title: 'Conclusion', level: 1, blocks: [p('The sample ends here. Its purpose is to show headings, a table, a figure, citations and references as a reader would meet them.')]},
	],
	references: [
		'Example A, Sample B. An invented review of sitting at work. Sample J Imagined Med. 2024;1:11–19.',
		'Placeholder L. Imagined habits of office workers. Sample J Imagined Med. 2024;1:20–27.',
		'Specimen K, Invented T. A fictional method for timing walks. Imagined Methods. 2023;4:101–108.',
		'Example I. How an imagined trial should be reported. Imagined Methods. 2022;3:7–12.',
		'Sample A, Example B, Placeholder C. Food diaries that nobody kept. Imagined Nutrition. 2021;9:55–61.',
		'Invented T. Steps counted in a story. Imagined Activity. 2020;2:3–9.',
	].map((text, i) => ({id: `r${i + 1}`, text, doi: null, pmid: null})),
};
// A list has no identifier of its own
delete FULL_TEXT.sections[1].blocks[1].id;

const ABSTRACT = 'Background: Short walks after meals are often advised, but this sample study is invented and reports nothing real.\n\nMethods: We imagined assigning 120 office workers to ten minutes of walking after lunch or to staying seated for four weeks.\n\nResults: In the invented data, the glucose area at week 4 was 1.2 mmol·h/L lower with walking (95% CI 0.6 to 1.8). No harms were reported.\n\nConclusions: A real trial would be needed before anyone changed what they do after lunch.';

const day = (text) => new Date(`${text}T09:00:00Z`);
// [volume, issue, date, title, description, [section, title, authors, abstract]]
const ISSUES = [
	['2', '1', '2026-03-12', 'Movement in the working day', 'A sample issue. Its articles, names, figures and dates are invented.', [
		['Original research', 'Walking after lunch and afternoon blood glucose in office workers: an invented randomised trial', ['Ada Sample', 'Kofi Specimen', 'Lena Placeholder'], ABSTRACT],
		['Original research', 'Standing meetings and back discomfort among call-centre staff', ['Ines Example', 'Amal Sample'], 'Objective: To imagine whether meetings held standing change reported back discomfort.\n\nResults: Invented scores differed little between the two kinds of meeting over eight weeks.\n\nConclusions: The sample result gives no reason to remove the chairs.'],
		['Review', 'Reminders to move: a sample review of prompts delivered at the desk', ['Tomas Invented'], 'Invented review. Eleven imagined studies of screen prompts were summarised; most were short, small and unblinded, and none followed people beyond three months.'],
		['Brief report', 'Stairs, lifts and the signs between them', ['Lena Placeholder', 'Kofi Specimen'], 'Invented observations at two imagined staircases before and after a sign was placed beside the lift.'],
		['Editorial', 'What a lunch break is for', ['Maryam Example'], 'A sample editorial introducing an invented issue about movement at work.'],
	]],
	['1', '4', '2025-12-04', 'Sleep and shift work', 'A sample issue about people who work outside the usual hours.', [
		['Original research', 'Naps during long night shifts and errors on a dispensing task', ['Tomas Invented', 'Ines Example'], 'Background: Invented text.\n\nResults: In this sample, a twenty-minute nap changed few outcomes.\n\nConclusions: Nothing should be inferred.'],
		['Original research', 'Daylight, sleep length and winter shifts', ['Ines Example'], 'Invented survey of sleep among imagined nurses on three shift patterns during one winter.'],
		['Review', 'Caffeine on the night shift: what an imagined review would ask', ['Amal Sample', 'Ada Sample'], 'Invented narrative review.'],
	]],
	['1', '3', '2025-09-10', 'Clinics close to home', 'A sample issue.', [
		['Original research', 'Opening a clinic on market day and missed appointments', ['Amal Sample'], 'Invented cohort comparing attendance before and after a market-day clinic opened.'],
		['Original research', 'What people remember one week after a visit', ['Tomas Invented', 'Amal Sample'], 'Invented interviews about advice given at the end of a consultation.'],
		['Brief report', 'A waiting room with a clock', ['Lena Placeholder'], 'An invented before-and-after note on estimates of waiting time.'],
	]],
	['1', '2', '2025-06-05', 'Food at school', 'A sample issue.', [
		['Original research', 'Fruit at the end of the school day', ['Kofi Specimen'], 'Invented study of fruit offered at the gate.'],
		['Review', 'Water within reach: drinking at school', ['Maryam Example', 'Kofi Specimen'], 'Invented review of where taps are placed.'],
		['Editorial', 'Small changes and honest measurement', ['Maryam Example'], 'A sample editorial.'],
	]],
];

const BOARD = ['Maryam Example | Editor-in-chief | Imagined University',
	'Ada Sample | Deputy editor | Sample Institute of Health | 0000-0002-1825-0097',
	'Kofi Specimen | Statistics editor | Imagined University',
	'Lena Placeholder | Patient and public editor | Sample City'].join('\n');

/**
 * @param {object} [about]  added to the journal's details, such as {look: 'weekly'}
 * @returns the data buildSite takes
 */
export function sample(about = {}, {figure = chart(), name = 'Sample Journal of Imagined Medicine'} = {}) {
	const articles = [];
	let n = 200;
	for (const [volume, issue, date, , , list] of ISSUES) {
		let page = 1;
		for (const [section, title, authors, abstract] of list) {
			n += 1;
			const long = n === 201;
			const pages = long ? 9 : section === 'Editorial' ? 2 : 6;
			articles.push({submission_id: id(n), title, abstract, authors,
				author_details: authors.map((who, i) => ({name: who, affiliation: i % 2 ? 'Sample Institute of Health' : 'Imagined University',
					orcid: long && i === 0 ? '0000-0002-1825-0097' : null})),
				section, keywords: long ? ['walking', 'glucose', 'workplace', 'invented data'] : [],
				volume, issue, first_page: String(page), last_page: String(page + pages - 1),
				doi: `10.5555/sample.${n}`, licence: 'CC BY 4.0', file_extension: 'pdf', language: 'en', translations: [],
				full_text: long ? FULL_TEXT : null, figure_places: long ? {'g001.png': `${id(n)}/g001`} : {},
				received_on: long ? day('2025-11-18') : null, accepted_on: long ? day('2026-02-02') : null,
				published_at: new Date(day(date).getTime() - (page * 60000)),
				competing_interests: 'None.', funding: long ? 'No specific funding.' : ''});
			page += pages;
		}
	}
	const notices = [
		{submission_id: id(202), kind: 'correction', body: 'Invented correction: the affiliation of the second author was given wrongly and has been put right.', published_at: day('2026-03-20'), doi: null},
		{submission_id: id(207), kind: 'retraction', body: 'Invented retraction, shown as a sample: the authors reported that the imagined survey data could not be traced.', published_at: day('2026-01-15'), doi: null},
	];
	const collection = 'Sample collection: sleep and work';
	const announcements = [
		{id: 'call-sleep', kind: 'call', title: 'Sample call for papers: sleep and working hours', body: 'An invented call.\n\nSend sample studies of sleep among people who work outside the usual hours.', closes_on: day('2026-06-30'), collection, published_at: day('2026-02-01'), updated_at: day('2026-02-01')},
		{id: 'notice-review', kind: 'announcement', title: 'Sample notice: how this imagined journal reviews', body: 'This journal is invented, and so is everything it announces.', closes_on: null, collection: null, published_at: day('2026-03-02'), updated_at: day('2026-03-02')},
	];
	const preprintId = id(900);
	const versionId = id(901);
	return {
		journal: {name, issn: '1234-5679', contact_email: 'desk@example.org', preprints: true, about: {
			publisher: 'Sample Publisher of Imagined Journals\nSample City', board: BOARD,
			review: 'Double-anonymous peer review. This journal is a sample and reviews nothing.',
			licence: 'Articles are published under CC BY 4.0; authors keep copyright.',
			fees: 'There are no charges to authors or readers.', access: 'All sample articles are free to read.',
			archiving: 'None: the site is a sample.', scope: 'Invented research on health in everyday places.',
			news: 'This is a sample site. Every article, name, number and date on it is invented.',
			guidelines: 'Sample guidelines for authors.\n\nWrite plainly and state what was invented.', ...about}},
		articles, notices,
		issues: ISSUES.map(([volume, number, , title, description]) => ({volume, number, title, description})),
		files: new Map(articles.map((a) => [a.submission_id, new TextEncoder().encode('%PDF-1.4\n% Invented sample file\n%%EOF\n')])),
		figures: new Map([[id(201), new Map([['g001.png', figure]])]]),
		announcements, covers: [], coverFiles: new Map(),
		memberships: [201, 206, 207, 208].slice(1).map((m) => ({submission_id: id(m), name: collection})),
		preprints: [{id: preprintId, article_id: null, withdrawn_at: null, withdrawal_reason: null}],
		preprintVersions: [{preprint_id: preprintId, number: 1, id: versionId, title: 'Sample preprint: cycling to a night shift', abstract: 'An invented manuscript posted before review.', authors: ['Tomas Invented'], author_details: [{name: 'Tomas Invented'}], language: 'en', translations: [], keywords: ['cycling'], licence: 'CC BY 4.0', funding: 'No specific funding.', file_path: 'x', posted_at: day('2026-02-20'), badges: [{key: 'authors_read', source: null}], funders: []}],
		preprintFiles: new Map([[versionId, new TextEncoder().encode('%PDF-1.4\n%%EOF\n')]]),
		now: day('2026-03-15'),
	};
}

export const BASE = 'https://sample.example.org/';
export const LONG_ARTICLE = `articles/${id(201)}/index.html`;
export const ISSUE = 'issues/v2-n1.html';
