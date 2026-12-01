// Screens one file, to try the checks on real papers. Prints the report the
// authors would get, the report for editors, and how long each part took.
// Nothing is stored unless --json is given, and nothing is sent anywhere except
// to the model named. See "node scripts/screen.mjs --help".
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {readManuscript} from '../app/screen/read.js';
import {screen} from '../app/screen/report.js';
import {manuscript} from '../app/screen/text.js';
import {decide} from '../app/screen/decide.js';
import {submissionTask} from '../app/screen/model-submission.js';
import {reviewTask, ASPECTS} from '../app/screen/model-review.js';
import {revisionTask, STATUSES} from '../app/screen/model-revision.js';
import {plainText} from '../app/fulltext/model.js';
import {retractionIndex} from '../app/screen/retraction.js';
import {modelClient} from '../server/model.mjs';

const HELP = `node scripts/screen.mjs MANUSCRIPT [options]      (.docx or .txt; PDF text is not read)

The manuscript
  --title TEXT              otherwise the file's name
  --abstract FILE           a text file; needed for Word files, whose abstract is
                            normally kept in the submission record
  --language CODE           two letters (en)
  --author "NAME; AFFILIATION; ORCID"          repeat for each author
  --published FILE          compare with this published article (repeatable)
  --unpublished FILE        compare with this unpublished manuscript (repeatable)
  --retractions FILE        the Retraction Watch CSV

The model (without --model, no model is asked)
  --model URL               for example http://127.0.0.1:8080/v1
  --model-name NAME         as the server knows it (default: local)
  --allow-other-machine     allow an address that is not this machine; the text leaves it
  --timeout-minutes N       for each passage (30)
  --passage-chars N (6000)  --max-passages N (60)
  --plain-output            do not ask the server to hold answers to a shape
  --review                  also draft points for a reviewer
  --old FILE --points FILE  check numbered points ("1. ..." on each line) against
                            the earlier version FILE

What may pass
  --pass-without-model      --pass-without-retraction-file

The model's points are advice and change no outcome, unless
  --model-holds             any point holds the manuscript for an editor
  --model-may-return        points may return it to the authors

  --json FILE               also write everything to this file`;

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const extension = (file) => path.extname(file).slice(1).toLowerCase();
const load = async (file) => readManuscript(new Uint8Array(await readFile(file)), extension(file));

function pointsFrom(text) {
	const points = [];
	for (const line of text.split(/\r?\n/)) {
		const start = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line);
		if (start) points.push({n: Number(start[1]), text: start[2].trim()});
		else if (line.trim() && points.length) points.at(-1).text += ` ${line.trim()}`;
	}
	if (!points.length) throw new Error('no numbered point was found in the points file');
	return points;
}

/** Puts a task's questions one after another, as the server does, but does not wait for a model that is away */
async function askAll(task, client, {note, timings, label}) {
	const answers = {};
	let away = null;
	for (let request = task.next(answers); request; request = task.next(answers)) {
		if (away) {
			answers[request.id] = {failed: away};
			continue;
		}
		let answer;
		for (let attempt = 1; attempt <= client.settings.attempts; attempt += 1) {
			answer = await client.ask(request);
			const {done, of} = task.progress(answers);
			note(`${label}: ${request.title} (${done + 1} of ${of}), ${answer.ok ? 'answered' : answer.why}, ${seconds(answer.ms)}`);
			timings.push({part: `${label}: ${request.title}`, ms: answer.ms, ok: answer.ok});
			if (answer.ok || answer.kind === 'unavailable') break;
		}
		if (answer.kind === 'unavailable') away = answer.why;
		answers[request.id] = answer.ok ? {data: answer.data} : {failed: answer.why};
	}
	return task.result(answers);
}

/**
 * @param {string[]} args
 * @returns {Promise<string>} what to print
 */
export async function main(args, {note = (line) => console.error(line), log = (line) => console.error(line)} = {}) {
	const flag = {type: 'boolean'};
	const one = {type: 'string'};
	const many = {type: 'string', multiple: true};
	const {values, positionals} = parseArgs({args, allowPositionals: true, options: {help: flag, title: one,
		abstract: one, language: one, author: many, published: many, unpublished: many, retractions: one, model: one,
		'model-name': one, 'allow-other-machine': flag, 'timeout-minutes': one, 'passage-chars': one,
		'max-passages': one, 'plain-output': flag, review: flag, old: one, points: one, 'pass-without-model': flag,
		'pass-without-retraction-file': flag, 'model-may-return': flag, 'model-holds': flag, json: one}});
	if (values.help || positionals.length !== 1) return HELP;
	if (Boolean(values.old) !== Boolean(values.points)) throw new Error('--old and --points are given together');
	const number = (name) => (values[name] === undefined ? undefined : Number(values[name]));
	const given = (object) => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined));
	// Checked before anything is read, so that a refused address stops at once
	const client = values.model ? modelClient(given({url: values.model, model: values['model-name'] ?? 'local',
		allowOtherMachine: values['allow-other-machine'], timeoutMinutes: number('timeout-minutes'),
		passageChars: number('passage-chars'), maxPassages: number('max-passages'),
		structuredOutput: values['plain-output'] ? false : undefined}), {log}) : null;
	const timings = [];
	const timed = async (part, work) => {
		const from = Date.now();
		const made = await work();
		timings.push({part, ms: Date.now() - from});
		note(`${part}: ${seconds(timings.at(-1).ms)}`);
		return made;
	};

	const file = positionals[0];
	const title = values.title ?? path.basename(file, path.extname(file));
	const abstract = values.abstract ? await readFile(values.abstract, 'utf8') : '';
	const read = await timed('Reading the manuscript', () => load(file));
	const others = await timed('Reading what it is compared with', async () => {
		const out = [];
		for (const kind of ['published', 'unpublished']) {
			for (const other of values[kind] ?? []) {
				const found = await load(other);
				const text = found.fullText ? plainText(found.fullText) : found.pasted;
				if (!text) throw new Error(`${other}: ${found.note}`);
				out.push({id: other, kind, title: path.basename(other), label: `${kind === 'published' ? 'Published' : 'Manuscript'} “${path.basename(other)}”`, text});
			}
		}
		return out;
	});
	const retractions = values.retractions
		? await timed('Reading the Retraction Watch file', async () => retractionIndex(await readFile(values.retractions, 'utf8')))
		: null;
	const authors = (values.author ?? []).map((line) => {
		const [full_name = '', affiliation = '', orcid = ''] = line.split(';').map((s) => s.trim());
		return {full_name, affiliation, orcid};
	});
	const {doc, checks, report} = await timed('Running the rules', () => screen({title, abstract,
		fullText: read.fullText, pasted: read.pasted, unshown: read.unshown, authors, language: values.language,
		others, retractions}));
	const limits = client ? {passageChars: client.settings.passageChars, maxPassages: client.settings.maxPassages} : {};
	const asking = {note, timings};
	const model = client ? await askAll(submissionTask(doc, limits), client, {...asking, label: 'Points to correct'}) : null;
	const decision = decide({checks, report, references: doc.references, gaps: read.gaps, model, title,
		notes: [read.note, 'Screened from the command line: no statements from a submission form were given.'],
		policy: given({passWithoutModel: values['pass-without-model'],
			passWithoutRetractionFile: values['pass-without-retraction-file'], modelMayReturn: values['model-may-return'],
			modelAdvice: values['model-holds'] ? false : undefined})});

	const out = ['=== For the authors ===', decision.author.text, '', '=== For editors ===', decision.editor.text];
	let review = null;
	if (values.review) {
		if (!client) out.push('', '=== Suggested review points ===', 'No model was named, so none were drafted.');
		else {
			review = await askAll(reviewTask(doc, limits), client, {...asking, label: 'Review points'});
			out.push('', `=== Suggested review points (${review.state}; drafts from a model, for a reviewer to judge) ===`,
				...review.points.flatMap((p, i) => [`${i + 1}. ${ASPECTS[p.aspect]}: ${p.point}`, `   ${p.where}: ${p.quote}`]),
				...review.why, ...(review.heldBack.length ? [`${review.heldBack.length} held back for an editor.`] : []));
		}
	}
	let revision = null;
	if (values.old) {
		const before = await load(values.old);
		const task = revisionTask({oldDoc: manuscript({title, fullText: before.fullText, pasted: before.pasted}),
			newDoc: doc, points: pointsFrom(await readFile(values.points, 'utf8')),
			alsoOld: (before.unshown?.all ?? []).map((p) => p.text),
			unreadable: before.gaps.length || read.gaps.length ? 'Part of one version could not be read.' : null,
			tainted: checks.some((c) => /^writing\.(steering|hidden)$/.test(c.id) && c.result === 'review')
				? 'The new version holds hidden text or wording written to steer a machine reader.' : null},
		client ? {passageChars: client.settings.passageChars} : {});
		if (client) revision = await askAll(task, client, {...asking, label: 'Revision'});
		else {
			let answers = {};
			for (let r = task.next(answers); r; r = task.next(answers)) answers = {...answers, [r.id]: {failed: 'no model was named'}};
			revision = task.result(answers);
		}
		out.push('', `=== Revision check (${revision.allAddressed ? 'every point shown as addressed' : 'an editor should look'}) ===`,
			...revision.points.flatMap((p) => [`${p.n}. ${STATUSES[p.status]}: ${p.text}`, `   ${p.why}`,
				...(p.quote ? [`   ${p.where}: ${p.quote}`] : [])]));
	}
	const asked = timings.filter((t) => 'ok' in t);
	out.push('', '=== Timings ===', ...timings.filter((t) => !('ok' in t)).map((t) => `${t.part}: ${seconds(t.ms)}`),
		client ? `Model: ${asked.length} questions, ${asked.filter((t) => !t.ok).length} without a usable answer, ${
			seconds(asked.reduce((n, t) => n + t.ms, 0))} in all, longest ${seconds(Math.max(0, ...asked.map((t) => t.ms)))}`
			: 'No model was asked.',
		`Words read: ${report.words_read}.`);
	if (values.json) {
		await writeFile(values.json, JSON.stringify({decision, model, review, revision, timings}, null, '\t'), {mode: 0o600});
	}
	return out.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	main(process.argv.slice(2)).then((text) => console.log(text), (error) => {
		console.error(`This could not be screened: ${error.message}`);
		process.exit(1);
	});
}
