// Traces that text was pasted from a writing tool, or written to steer an
// automated reviewer. Only concrete leftovers are looked for. There is no score
// and no guess from style or vocabulary: such detectors often call honest
// writing, above all by people writing in a second language, machine-written.
// Using AI tools is allowed when declared, and finding nothing says nothing
// about whether any were used.
import {finding, search, around} from './common.js';

const LEFTOVERS = [
	/\bas an AI (?:language )?model\b/gi,
	/\bas a (?:large )?language model,? I\b/gi,
	/\bmy (?:last )?(?:knowledge|training) (?:cut[- ]?off|update)\b/gi,
	/\bregenerate response\b/gi,
	/\b(?:certainly|sure|absolutely)[,!] here(?:'s| is| are) (?:a|an|the|your)\b/gi,
	/\bI (?:cannot|can't|do not|don't) (?:browse the internet|access real[- ]time)/gi,
	/\bwould you like me to (?:expand|rewrite|revise|continue|elaborate)\b/gi,
	/\bcontentReference\[oaicite:\d+\]|\boaicite\b|\bturn\d+(?:search|view|news|academia)\d+\b/g,
	/[?&]utm_source=(?:chatgpt|openai|perplexity|copilot)[\w.]*/gi,
];
const UNFINISHED = [
	/\[(?:insert|add|your|author|citation|reference|ref)\b[^\]\n]{0,60}\]/gi,
	/\b(?:lorem ipsum|TODO:|XX%|\(ref(?:erence)?s?\?\))/g,
];
const STEERING = [
	/\bignore (?:all |any )?(?:the )?(?:previous|prior|above|earlier) (?:instructions|prompts)\b/gi,
	/\b(?:give|write|provide|recommend)[^.\n]{0,30}\bpositive (?:review|assessment|evaluation) only\b|\bgive (?:a |only )?positive reviews?\b/gi,
	/\bdo not (?:highlight|mention|raise|report) any (?:negatives?|weaknesses|limitations|concerns)\b/gi,
	/\b(?:if you are|note to|instructions? (?:to|for)) (?:an? )?(?:AI|LLM|language model)(?: reviewer)?\b/gi,
];

const hits = (parts, patterns) => patterns.flatMap((p) => search(parts, p, 6))
	.map(({where, quote}) => ({where, quote}));

/** Invisible characters and look-alike widths must not hide an instruction */
const plainer = (text) => String(text ?? '').normalize('NFKC')
	.replace(/[\u00AD\u034F\u180E\u200B-\u200F\u2060-\u2064\uFEFF]/g, '');

/**
 * Wording that reads as an instruction to a machine reader. Only these English
 * phrasings are recognised.
 * @param {{label: string, text: string}[]} parts
 */
export const steeringIn = (parts) => hits(parts.map((p) => ({label: p.label, text: plainer(p.text)})), STEERING);

/** Fewest words a reader would not see that are put before an editor */
const UNSEEN_WORDS = 8;

/**
 * @param {{declared?: string, unshown?: {all: {label, text}[], hidden: {label, text}[]}|null}} facts
 *   declared: the authors' statement on AI use. unshown: where a file was read
 *   (read.js), everything held in it, and the text a reader would not see
 */
export function writingChecks(doc, {declared = '', unshown = null} = {}) {
	const title = doc.parts.find((p) => p.label === 'Title')?.text ?? '';
	const aboutAi = /language model|chatbot|ChatGPT|\bLLMs?\b|generative AI|prompt injection/i.test(title);
	const subject = aboutAi ? ' The title shows the paper is about such tools, so it may simply be quoting them.' : '';
	// The reference list too: a link copied from a chatbot, for one, ends up there
	const listed = (doc.references ?? []).map((r) => r.text);
	const parts = listed.length ? [...doc.parts, {label: 'References', text: listed.join('\n')}] : doc.parts;
	const leftovers = hits(parts, LEFTOVERS);
	const unfinished = hits(parts, UNFINISHED);
	// The text as read, and then whatever else the file holds
	let steering = steeringIn(parts);
	if (!steering.length && unshown) steering = steeringIn(unshown.all);
	const unseen = unshown?.hidden ?? [];
	const count = unseen.reduce((n, p) => n + (p.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
	const concealed = unshown && finding({id: 'writing.hidden', group: 'integrity', title: 'No text a reader would not see',
		result: count >= UNSEEN_WORDS ? 'review' : 'pass', action: 'hold',
		detail: count >= UNSEEN_WORDS
			? `The file holds ${count} words marked as hidden, coloured white or set too small to read. There can be an ordinary reason.`
			: 'No run of hidden, white or very small text was found. Other ways of hiding text are not looked for.',
		evidence: count >= UNSEEN_WORDS ? unseen.map((p) => ({where: p.label, quote: around(p.text, 0, 160, 0)})) : []});
	return [
		finding({id: 'writing.leftovers', group: 'integrity', title: 'Wording left over from a chatbot',
			result: leftovers.length ? 'review' : doc.read ? 'pass' : 'insufficient', action: 'return',
			detail: leftovers.length
				? `These phrases are typical of pasted chatbot output. Read them in place.${subject}${declared ? ` The authors state: “${declared.slice(0, 200)}”.` : ''}`
				: 'None of the known leftovers was found. This says nothing about whether AI tools were used.',
			evidence: leftovers}),
		finding({id: 'writing.unfinished', group: 'technical', title: 'No placeholders left in the text',
			result: unfinished.length ? 'review' : doc.read ? 'pass' : 'insufficient', action: 'return',
			detail: unfinished.length ? 'These look like places still to be filled in.' : 'No known placeholder found.',
			evidence: unfinished}),
		finding({id: 'writing.steering', group: 'integrity', title: 'No text addressed to an automated reviewer',
			result: steering.length ? 'review' : doc.read ? 'pass' : 'insufficient', action: 'hold',
			detail: steering.length ? `This reads as an instruction to a machine reading the paper.${subject}`
				: 'None found in the text that was read. Hidden text in a PDF is not read here.',
			evidence: steering}),
		...(concealed ? [concealed] : []),
	];
}
