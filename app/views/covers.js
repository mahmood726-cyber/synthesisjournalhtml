// A manager's own cover pictures for issues, in place of the drawn ones.
import {h, field, empty} from '../ui.js';
import {issueName} from '../issues.js';
import {coverProblem, readPicture, COVER_ADVICE} from '../cover-image.js';
import {coverFor} from '../presence.js';
import {face} from './public-presence.js';

const ACCEPT = '.png,.jpg,.jpeg,.webp';

/** Refuses a picture before anything is saved; the kind comes from its bytes */
async function readCover(file) {
	if (!file?.name) throw new Error('choose a picture first');
	if (file.size > 5 * 1024 * 1024) throw new Error('a cover picture may be at most 5 MB');
	const bytes = new Uint8Array(await file.arrayBuffer());
	const why = coverProblem(bytes);
	if (why) throw new Error(why);
	const {extension} = readPicture(bytes);
	// The server reads only the headers; here the browser opens the whole picture
	await createImageBitmap(file).then((opened) => opened.close(), () => {
		throw new Error('this picture could not be opened; it may be damaged');
	});
	return {bytes, extension};
}

const inputs = (name, own) => ({
	picture: h('input', {type: 'file', accept: ACCEPT}),
	description: h('input', {maxlength: 300, dir: 'auto', value: own?.description ?? ''}),
	credit: h('input', {maxlength: 200, dir: 'auto', value: own?.credit ?? ''}),
	fields() {
		return [
			field(`${own ? 'Another picture' : 'Picture'} for ${name}`, this.picture, COVER_ADVICE),
			field(`What the picture for ${name} shows`, this.description,
				'Read out to people who cannot see it.'),
			field(`Credit for the picture for ${name} (optional)`, this.credit,
				'Who made it, and its licence. Use only pictures you may publish.')];
	},
});

async function send(ctx, issue, boxes) {
	const {bytes, extension} = await readCover(boxes.picture.files[0]);
	if (!boxes.description.value.trim()) throw new Error('describe the picture in a few words');
	const path = await ctx.store.rpc('add_issue_cover', {p_journal: ctx.journal.id, p_volume: issue.volume,
		p_number: issue.number, p_extension: extension, p_description: boxes.description.value,
		p_credit: boxes.credit.value});
	await ctx.store.upload(path, bytes);
}

const remove = (ctx, issue, name) => h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
	`Remove your picture for ${name}? The drawn cover comes back.`, 'Remove picture',
	() => ctx.attempt(() => ctx.store.rpc('remove_issue_cover',
		{p_journal: ctx.journal.id, p_volume: issue.volume, p_number: issue.number}),
	{done: 'Picture removed.'}))}, `Remove the picture for ${name}`);

async function issueCover(ctx, issue, covers) {
	const name = issueName({volume: issue.volume, number: issue.number});
	const own = coverFor(issue, covers);
	const boxes = inputs(name, own);
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(() => send(ctx, issue, boxes), {done: 'Cover saved.'});
	}},
	h('h3', {}, `Cover of ${name}`),
	h('p', {class: 'muted'}, own ? 'This issue shows your picture.' : 'This issue shows the drawn cover.'),
	h('div', {class: 'cover-preview'}, await face(ctx, issue, covers)),
	boxes.fields(),
	h('div', {class: 'actions'},
		h('button', {type: 'submit', class: 'quiet'}, `Use this picture for ${name}`),
		own && h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
			() => ctx.store.rpc('describe_issue_cover', {p_journal: ctx.journal.id, p_volume: issue.volume,
				p_number: issue.number, p_description: boxes.description.value, p_credit: boxes.credit.value}),
			{done: 'Words saved.'})}, `Save only the words for ${name}`),
		covers.some((c) => c.volume === issue.volume && c.number === issue.number) && remove(ctx, issue, name)));
	return form;
}

/** A picture made ready before anything is published in the issue */
function ahead(ctx) {
	const volume = h('input', {maxlength: 20});
	const number = h('input', {maxlength: 20});
	const boxes = inputs('the coming issue', null);
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(() => send(ctx, {volume: volume.value.trim(), number: number.value.trim()}, boxes),
			{done: 'Cover saved. Readers see it once something is published in that issue.'});
	}},
	h('h3', {}, 'A cover for a coming issue'),
	h('div', {class: 'pair'}, field('Volume of the coming issue', volume),
		field('Issue number of the coming issue', number)),
	boxes.fields(),
	h('button', {type: 'submit', class: 'quiet'}, 'Save the picture for the coming issue'));
	return form;
}

export async function coverSection(ctx, issues) {
	const covers = await ctx.store.select('issue_covers', {journal_id: ctx.journal.id});
	const manager = ctx.roles.includes('manager');
	const waiting = covers.filter((c) => !issues.some((i) => i.volume === c.volume && i.number === c.number));
	const coming = [...new Map(waiting.map((c) => [JSON.stringify([c.volume, c.number]), c])).values()];
	return [
		h('h2', {}, 'Issue covers'),
		h('p', {class: 'muted prose'}, 'Each issue has a drawn cover. A manager can put the journal’s own picture in its place. The journal’s name and the issue stay beside it in words. Whatever the file carries inside, such as a camera’s notes on place and time, is published with it.'),
		!manager && empty('Only a manager can change covers.'),
		manager && [
			await Promise.all(issues.map((issue) => issueCover(ctx, issue, covers))),
			coming.map((c) => {
				const name = issueName({volume: c.volume, number: c.number});
				const here = waiting.filter((w) => w.volume === c.volume && w.number === c.number);
				return h('div', {class: 'group'}, h('p', {dir: 'auto'},
					`${name}: ${here.some((w) => w.stored) ? 'a picture is ready' : 'a picture did not arrive'}. Nothing is published in this issue yet, so readers cannot see it.`),
				remove(ctx, c, name));
			}),
			ahead(ctx)],
	];
}
