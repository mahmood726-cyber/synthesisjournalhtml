// The model's second task: points a reviewer may want to raise. They are drafts.
// The reviewer keeps, changes or removes each one; nothing is sent as it is.
import {GROUND_RULES} from './model-common.js';
import {pointsTask} from './model-points.js';

export const ASPECTS = {design: 'Design', analysis: 'Analysis', results: 'Results',
	interpretation: 'Interpretation', reporting: 'Reporting'};

export const SYSTEM = `You read one passage of a manuscript and draft points for a peer reviewer, who will keep, change or remove each of them.
${GROUND_RULES}
The JSON is {"state": "read" or "unsure", "points": [...]}. Use "unsure" if you could not follow the passage or cannot judge it.
Give at most 4 points, each {"quote": words copied exactly, letter for letter, from the passage, "aspect": one of ${Object.keys(ASPECTS).join(', ')}, "point": one or two plain sentences asking the authors for a specific change or explanation}.
Prefer few, specific points about the science over many general ones. If there is none, give "points": [].`;

export const SCHEMA = {type: 'object', additionalProperties: false, required: ['state', 'points'], properties: {
	state: {type: 'string', enum: ['read', 'unsure']},
	points: {type: 'array', maxItems: 4, items: {type: 'object', additionalProperties: false,
		required: ['quote', 'aspect', 'point'], properties: {
			quote: {type: 'string', minLength: 12, maxLength: 400},
			aspect: {type: 'string', enum: Object.keys(ASPECTS)},
			point: {type: 'string', minLength: 8, maxLength: 400}}}}}};

const task = (doc, options) => pointsTask(doc,
	{name: 'review', system: SYSTEM, schema: SCHEMA, sort: 'aspect', say: 'point'}, {maxPoints: 20, ...options});

/**
 * As pointsTask, but points that only an editor should see are kept apart: a
 * reviewer is given "points", each marked as coming from a model.
 */
export function reviewTask(doc, options) {
	const made = task(doc, options);
	return {...made, result(answers) {
		const {points, ...rest} = made.result(answers);
		return {...rest, points: points.filter((p) => !p.editorOnly).map(({editorOnly, ...p}) => ({...p, source: 'model'})),
			heldBack: points.filter((p) => p.editorOnly)};
	}};
}
