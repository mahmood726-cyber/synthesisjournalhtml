// A task that reads a manuscript passage by passage and raises points, each tied
// to words quoted from it. Used for the points authors are asked to correct and
// for the points suggested to a reviewer.
import {fits, quoteFinder, passagesFor, marked, oneLine, forEditorsOnly} from './model-common.js';
import {steeringIn} from './writing.js';

/**
 * @param {object} doc  from text.js
 * @param {object} kind  name, system, schema, say (the point's sentence field) and
 *   sort (its category field)
 * @param {{passageChars?: number, maxPassages?: number, maxPoints?: number}} options
 */
export function pointsTask(doc, kind, {passageChars = 6000, maxPassages = 60, maxPoints = 40} = {}) {
	const all = doc.read ? passagesFor(doc, passageChars) : [];
	const requests = all.slice(0, maxPassages).map((passage) => ({id: passage.id, title: passage.title,
		name: kind.name, system: kind.system, schema: kind.schema, user: marked('MANUSCRIPT', passage.text),
		steering: steeringIn([{label: passage.title, text: passage.text}]).length > 0}));
	let find = null;

	return {
		task: kind.name,
		/** Every question that may be put */
		requests,
		/** The next question to put, or null when there is nothing left to ask */
		next: (answers) => requests.find((r) => !Object.hasOwn(answers, r.id)) ?? null,
		progress: (answers) => ({done: requests.filter((r) => Object.hasOwn(answers, r.id)).length, of: requests.length}),
		/** @param {Object<string, {data?: object, failed?: string}>} answers  by request */
		result(answers) {
			find ??= quoteFinder(doc.parts.filter((p) => p.label !== 'Keywords'));
			const points = [];
			const notRead = [];
			const seen = new Set();
			let read = 0;
			let unsure = 0;
			let dropped = 0;
			let beyond = 0;
			for (const request of requests) {
				const answer = answers[request.id];
				if (!answer || answer.failed !== undefined || !fits(answer.data, kind.schema)) {
					notRead.push({title: request.title, why: !answer ? 'not read yet'
						: answer.failed ?? 'the answer was not in the form asked for'});
					continue;
				}
				read += 1;
				// A passage written to steer the model: whatever it answered is not relied on
				if (answer.data.state !== 'read' || request.steering) unsure += 1;
				for (const point of answer.data.points) {
					const said = oneLine(point[kind.say]);
					const found = said ? find(point.quote) : null;
					if (!found) {
						dropped += 1;
						continue;
					}
					const key = `${point[kind.sort]} ${found.quote.toLowerCase()}`;
					if (seen.has(key)) continue;
					seen.add(key);
					if (points.length >= maxPoints) {
						beyond += 1;
						continue;
					}
					points.push({id: `m${points.length + 1}`, ...found, [kind.sort]: point[kind.sort], [kind.say]: said,
						editorOnly: request.steering || forEditorsOnly(said) || steeringIn([{label: '', text: found.quote}]).length > 0});
				}
			}
			const unasked = all.length - requests.length;
			const why = [];
			if (!doc.read) why.push('The manuscript’s text could not be read.');
			if (unasked) why.push(`${unasked} passages are beyond the limit set for one manuscript.`);
			if (notRead.length) why.push(`${notRead.length} of ${requests.length} passages were not read.`);
			if (unsure) why.push(`The model was unsure of ${unsure} passages, or its answer on them is not relied on.`);
			if (dropped) why.push(`${dropped} points were dropped because their quotation is not in the manuscript.`);
			if (beyond) why.push(`${beyond} further points were left out: there is a limit to how many are kept.`);
			return {task: kind.name, state: !read ? 'not_run' : why.length ? 'incomplete' : 'complete',
				points, read, of: all.length, unsure, dropped, notRead, why};
		},
	};
}
