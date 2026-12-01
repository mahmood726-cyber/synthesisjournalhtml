// Which kind of study a manuscript says it is, and whether the things its
// reporting guideline asks for are mentioned at all. The items are short
// descriptions in this program's own words, a small selection from each
// guideline, not the guideline's checklist. Finding words about an item does not
// show that it is reported well; not finding them may only mean other words.
import {finding, search, around} from './common.js';

const item = (id, title, cue) => ({id, title, cue});
const ETHICS = item('ethics', 'Ethics approval or consent', /ethic|institutional review board|\bIRB\b|informed consent|consented|waived/i);
const FUNDING = item('funding', 'Funding', /fund(?:ed|ing|er)|grant|financial support|sponsor/i);
const LIMITS = item('limitations', 'Limitations', /limitation/i);
const MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december'
	+ '|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?';
/** “between March and June 2025”, “from January 2025 to June 2025”, “2019–2023” */
const DATES = new RegExp(`\\b${MONTH}(?: \\d{4})? ?(?:and|to|until|through|[-–]) ?${MONTH} \\d{4}`
	+ '|between \\w+ \\d{4}|from \\w+ \\d{4}|from \\d{4} (?:to|until)|between \\d{4} and \\d{4}'
	+ '|(?:19|20)\\d\\d ?[-–] ?(?:19|20)\\d\\d', 'i');
const MISSING = item('missing', 'Missing data',
	/missing (?:data|values|information)|(?:data|values) (?:were |was |are )?missing|no missing|missingness|imput(?:ed|ation)|complete[- ]case/i);

/** In the order tried: the narrower kind first */
export const DESIGNS = [
	{key: 'nma', name: 'Network meta-analysis', guide: 'PRISMA extension for network meta-analyses',
		title: /network meta-?analys[ie]s|multiple[- ]treatments? comparison/i,
		items: [item('search', 'Search of named databases with dates', /(?:PubMed|MEDLINE|Embase|Cochrane|CENTRAL|Scopus|Web of Science)/i),
			item('network', 'The network of comparisons', /network (?:plot|graph|diagram|geometry)|geometry of the network/i),
			item('transitivity', 'Transitivity', /transitivity|effect modifiers?|similarity assumption/i),
			item('consistency', 'Consistency of direct and indirect evidence', /(?:in)?consistency|node[- ]splitting|design[- ]by[- ]treatment/i),
			item('bias', 'Risk of bias', /risk of bias|RoB ?2|quality assessment/i), FUNDING]},
	{key: 'review', name: 'Systematic review or meta-analysis', guide: 'PRISMA 2020',
		title: /systematic review|meta-?analys[ie]s|scoping review|umbrella review/i,
		items: [item('protocol', 'Protocol or registration', /PROSPERO|CRD42\d+|protocol (?:was )?(?:registered|published)|not registered/i),
			item('search', 'Search of named databases with dates', /(?:PubMed|MEDLINE|Embase|Cochrane|CENTRAL|Scopus|Web of Science)/i),
			item('eligibility', 'Which studies were eligible', /(?:inclusion|exclusion|eligibility) criteria|were eligible/i),
			item('selection', 'Who selected and extracted', /(?:two|2) (?:independent )?(?:reviewers|authors|investigators)|independently (?:screened|extracted|reviewed)/i),
			item('bias', 'Risk of bias', /risk of bias|RoB ?2|ROBINS|quality assessment|Newcastle/i),
			item('flow', 'Numbers of records at each step', /flow (?:diagram|chart)|records? (?:identified|screened)/i),
			item('heterogeneity', 'Heterogeneity', /heterogeneity|I ?²|I\^?2\b|tau/i), LIMITS, FUNDING]},
	{key: 'case', name: 'Case report', guide: 'CARE', title: /case report|a case of|case series/i,
		items: [item('consent', 'The patient’s consent to publish', /consent/i),
			item('history', 'History and findings', /history|presented with|examination/i),
			item('timeline', 'Course over time and outcome', /follow[- ]up|outcome|discharg|months later|weeks later/i),
			item('lesson', 'What the case teaches', /learning points?|conclusion|highlights|should (?:consider|be aware)/i)]},
	{key: 'prediction', name: 'Prediction model study', guide: 'TRIPOD+AI',
		title: /(?:prediction|prognostic|risk) (?:model|score|tool)|nomogram/i,
		abstract: /(?:develop(?:ed|ment)|validat(?:ed|ion)) (?:of )?(?:a |the )?(?:\w+ ){0,3}(?:prediction|prognostic|risk) (?:model|score)/i,
		items: [item('data', 'Where the data came from', /cohort|registry|database|participants were/i),
			item('outcome', 'The outcome predicted', /outcome/i),
			item('size', 'Sample size or events', /sample size|events per (?:variable|predictor|parameter)|number of events/i),
			MISSING,
			item('discrimination', 'Discrimination', /c[- ]statistic|C[- ]index|area under|AUC|discrimination/i),
			item('calibration', 'Calibration', /calibrat/i),
			item('validation', 'Validation', /validation|bootstrap/i), ETHICS, FUNDING]},
	{key: 'diagnostic', name: 'Diagnostic accuracy study', guide: 'STARD 2015',
		title: /diagnostic (?:accuracy|performance|value)|sensitivity and specificity/i,
		abstract: /sensitivity (?:and|of)[^.]{0,80}specificity|diagnostic accuracy/i,
		items: [item('index', 'The test studied', /index test|the test/i),
			item('reference', 'The reference standard', /reference standard|gold standard/i),
			item('blind', 'Reading without the other result', /blind|masked|unaware of/i),
			item('threshold', 'The cut-off used', /cut[- ]?off|threshold/i),
			item('flow', 'Who was left out and why', /excluded|flow (?:diagram|chart)/i),
			item('precision', 'Uncertainty of the estimates', /confidence interval|95 ?% ?CI/i), ETHICS, FUNDING]},
	{key: 'trial', name: 'Randomised trial', guide: 'CONSORT 2025',
		title: /randomi[sz]ed|\bRCT\b/i,
		abstract: /(?:were|was) randomi[sz]ed|randomly (?:assigned|allocated)|randomi[sz]ed,? (?:controlled )?(?:clinical )?trial/i,
		items: [item('registration', 'Registration', /NCT\d{8}|ISRCTN|PACTR|CTRI|ChiCTR|ACTRN|DRKS|EudraCT|trial registr|registered (?:at|with|in)/i),
			item('protocol', 'Protocol or analysis plan', /protocol|statistical analysis plan/i),
			item('sequence', 'How the random sequence was made', /(?:random(?:isation|ization)|allocation) (?:sequence|list|schedule)|computer[- ]generated|block randomi|minimi[sz]ation/i),
			item('concealment', 'Concealment of allocation', /conceal|opaque|central randomi|interactive (?:web|voice)/i),
			item('blinding', 'Blinding', /blind|masked|masking|open[- ]label/i),
			item('size', 'How the sample size was chosen', /sample size|power(?:ed)? (?:calculation|of|to)/i),
			item('outcome', 'The primary outcome', /primary (?:outcome|end[- ]?point)/i),
			item('flow', 'Numbers through the trial', /CONSORT|flow (?:diagram|chart)|lost to follow[- ]up/i),
			item('harms', 'Harms', /adverse (?:events?|effects?|reactions?)|harms?|safety/i), ETHICS, FUNDING]},
	{key: 'observational', name: 'Observational study', guide: 'STROBE',
		title: /cohort|case[- ]control|cross[- ]sectional|observational|registry[- ]based|retrospective|prospective study|prevalence/i,
		abstract: /cohort study|case[- ]control|cross[- ]sectional|retrospective(?:ly)? (?:study|review|analys)|observational study/i,
		items: [item('setting', 'Setting and dates', DATES),
			item('eligibility', 'Who was eligible', /(?:inclusion|exclusion|eligibility) criteria|were eligible|were included/i),
			item('bias', 'Efforts against bias', /bias|confound|adjusted for/i),
			item('size', 'How the study size arose', /sample size|power|all eligible|consecutive/i),
			MISSING, LIMITS, ETHICS, FUNDING]},
];

export const designNamed = (key) => DESIGNS.find((d) => d.key === key) ?? null;

/** @returns {{key: string, evidence: {where, quote}} | null} */
export function detectDesign(doc) {
	for (const [label, field] of [['Title', 'title'], ['Abstract', 'abstract']]) {
		const part = doc.parts.find((p) => p.label === label);
		if (!part) continue;
		for (const design of DESIGNS) {
			const match = design[field]?.exec(part.text);
			if (match) {
				return {key: design.key,
					evidence: {where: label, quote: around(part.text, match.index, match[0].length)}};
			}
		}
	}
	return null;
}

export function reportingChecks(doc, key) {
	const design = designNamed(key);
	if (!design) {
		return [finding({id: 'design', group: 'reporting', title: 'Kind of study', result: 'insufficient',
			detail: 'The title and abstract do not name a kind of study these checks know. Choose one, if one fits.'})];
	}
	if (!doc.read) {
		return [finding({id: 'design', group: 'reporting', title: `${design.name}: items of ${design.guide}`,
			result: 'insufficient', detail: 'The manuscript’s text could not be read, so no item was looked for.'})];
	}
	const places = doc.parts.filter((p) => p.label !== 'Title' && p.label !== 'Keywords');
	return design.items.map((it) => {
		let [hit] = search(places, new RegExp(it.cue.source, `${it.cue.flags.replace('g', '')}g`), 1);
		// A section headed “Limitations” says so without using the word again
		const headed = !hit && places.find((p) => p.heading && it.cue.test(p.label));
		if (headed) hit = {where: headed.label, quote: `Heading: ${headed.label}`};
		return finding({id: `report.${design.key}.${it.id}`, group: 'reporting',
			title: hit ? `${it.title} is mentioned` : `${it.title}: no mention found`, result: hit ? 'pass' : 'review',
			detail: hit ? 'Words about this were found. Whether it is reported fully was not judged.'
				: `No mention found (${design.guide}). It may be worded in another way.`,
			evidence: hit ? [{where: hit.where, quote: hit.quote}] : []});
	});
}
