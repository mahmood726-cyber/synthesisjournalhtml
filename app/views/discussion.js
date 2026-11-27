// Messages between a manuscript's authors and its editors. Neither side sees the
// other's reviewers, and authors are not told which editor wrote.
import {h, field, day, empty} from '../ui.js';

/** @param {'authors'|'editors'} side  who is looking */
export async function discussion(ctx, submission, side) {
	const messages = await ctx.store.rpc('discussion', {p_submission: submission});
	const other = side === 'authors' ? 'editors' : 'authors';
	const who = (m) => (m.mine ? 'You' : m.from_side === side
		? (side === 'authors' ? 'A co-author' : 'Another editor')
		: (m.from_side === 'authors' ? 'The authors' : 'The editors'));
	const text = h('textarea', {name: 'body', rows: 3, required: true, maxlength: 10000, dir: 'auto'});
	let draft;
	const form = h('form', {onsubmit: (event) => {
		event.preventDefault();
		ctx.attempt(() => ctx.store.rpc('post_message', {p_submission: submission, p_body: text.value}),
			{done: 'Message sent.', draft});
	}},
		field(`Write to the ${other}`, text),
		h('button', {type: 'submit', class: 'quiet'}, 'Send message'));
	draft = ctx.keepDraft(form, `message.${submission}`);
	return h('section', {}, h('h2', {}, `Messages with the ${other}`),
		messages.length === 0 && empty('No messages yet.'),
		messages.length > 0 && h('ul', {class: 'rows'}, messages.map((m) => h('li', {},
			h('p', {class: 'muted'}, `${who(m)}, ${day(m.created_at)}`),
			h('p', {class: 'prose', dir: 'auto'}, m.body)))),
		form);
}
