// Traces that text was pasted from a writing tool, or written to steer an
// automated reviewer. Only concrete leftovers are looked for. There is no score
// and no guess from style or vocabulary: such detectors often call honest
// writing, above all by people writing in a second language, machine-written.
// Using AI tools is allowed when declared, and finding nothing says nothing
// about whether any were used.
import {finding, search} from './common.js';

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

/** @param {{declared?: string}} facts  the authors' statement on AI use */
export function writingChecks(doc, {declared = ''} = {}) {
	const title = doc.parts.find((p) => p.label === 'Title')?.text ?? '';
	const aboutAi = /language model|chatbot|ChatGPT|\bLLMs?\b|generative AI|prompt injection/i.test(title);
	const subject = aboutAi ? ' The title shows the paper is about such tools, so it may simply be quoting them.' : '';
	const leftovers = hits(doc.parts, LEFTOVERS);
	const unfinished = hits(doc.parts, UNFINISHED);
	const steering = hits(doc.parts, STEERING);
	return [
		finding({id: 'writing.leftovers', group: 'integrity', title: 'Wording left over from a chatbot',
			result: leftovers.length ? 'review' : doc.read ? 'pass' : 'insufficient', action: 'hold',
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
	];
}
