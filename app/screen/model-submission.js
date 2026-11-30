// The model's first task: at submission, points the authors may need to correct.
// By default these never send a manuscript back by themselves (decide.js).
import {KINDS} from './ai.js';
import {GROUND_RULES} from './model-common.js';
import {pointsTask} from './model-points.js';

export {KINDS};

export const SYSTEM = `You read one passage of a manuscript sent to a journal and note anything its authors may need to correct before review.
${GROUND_RULES}
The JSON is {"state": "read" or "unsure", "points": [...]}. Use "unsure" if you could not follow the passage or cannot judge it.
Give at most 4 points, each {"quote": words copied exactly, letter for letter, from the passage, "kind": one of ${Object.keys(KINDS).join(', ')}, "concern": one plain sentence saying what to correct or explain}.
Raise a point only when the quoted words themselves show the problem. If there is none, give "points": [].`;

export const SCHEMA = {type: 'object', additionalProperties: false, required: ['state', 'points'], properties: {
	state: {type: 'string', enum: ['read', 'unsure']},
	points: {type: 'array', maxItems: 4, items: {type: 'object', additionalProperties: false,
		required: ['quote', 'kind', 'concern'], properties: {
			quote: {type: 'string', minLength: 12, maxLength: 400},
			kind: {type: 'string', enum: Object.keys(KINDS)},
			concern: {type: 'string', minLength: 8, maxLength: 300}}}}}};

export const submissionTask = (doc, options) => pointsTask(doc,
	{name: 'submission', system: SYSTEM, schema: SCHEMA, sort: 'kind', say: 'concern'}, options);
