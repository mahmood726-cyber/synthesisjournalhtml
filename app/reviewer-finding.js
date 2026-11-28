// Who might review a manuscript. No browser needed: it works from what the
// editor can already read, so it can show nothing the editor could not see.

/** An address without the "+word" some people add to it */
export const sameAddressForm = (email) => String(email ?? '').trim().toLowerCase().replace(/\+[^@]*@/, '@');

const nameForm = (name) => String(name ?? '').normalize('NFKC').toLocaleLowerCase()
	.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether a person the authors named is this person: by address, or by name */
export function isNamed(entry, person) {
	const address = sameAddressForm(entry?.email);
	if (address && address === sameAddressForm(person.email)) return true;
	const name = nameForm(entry?.name);
	return Boolean(name) && name === nameForm(person.name);
}

/** The entry of a list that names this person, or nothing */
export const namedIn = (list, person) => (list ?? []).find((entry) => isNamed(entry, person));

// Addresses at services open to anyone: sharing one says nothing about a tie
const OPEN_MAIL = new Set(['aol.com', 'gmail.com', 'gmx.com', 'gmx.net', 'googlemail.com', 'hotmail.com',
	'icloud.com', 'live.com', 'mail.com', 'mail.ru', 'me.com', 'msn.com', 'outlook.com', 'proton.me',
	'protonmail.com', 'qq.com', 'rediffmail.com', 'yahoo.co.uk', 'yahoo.com', 'yandex.com', 'yandex.ru', 'zoho.com',
	'126.com', '163.com']);

const domainOf = (email) => sameAddressForm(email).split('@')[1] ?? '';
/** One institution's addresses: the same domain, or one inside the other */
const together = (a, b) => Boolean(a && b) && !OPEN_MAIL.has(a) && !OPEN_MAIL.has(b)
	&& (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

const OPEN = ['invited', 'accepted'];
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const dayOf = (value) => new Date(value).toISOString().slice(0, 10);

/** How much a reviewer has in hand, and how earlier reviews arrived */
function record(userId, {assignments, reviews}, today) {
	const mine = assignments.filter((a) => a.reviewer_id === userId);
	const open = mine.filter((a) => OPEN.includes(a.status));
	const sentOn = new Map(reviews.map((r) => [r.assignment_id, r.submitted_at]));
	const sent = mine.filter((a) => a.status === 'submitted' && sentOn.has(a.id));
	return {open: open.length, overdue: open.filter((a) => dayOf(a.due_date) < today).length,
		sent: sent.length, onTime: sent.filter((a) => dayOf(sentOn.get(a.id)) <= dayOf(a.due_date)).length};
}

/**
 * Ranks a journal's reviewers for one manuscript: more of its subject first,
 * then less in hand, then more of earlier reviews on time. Everything it is
 * given is what the editor can read, and the editor decides.
 *
 * @param {object} data
 * @param {object} data.paper  id, round, title, abstract, keywords
 * @param {object[]} data.authors  the manuscript's authors: full_name, email
 * @param {object[]} data.choices  from public.reviewer_choices
 * @param {object[]} data.people  from public.journal_people
 * @param {object[]} data.expertise  public.reviewer_expertise
 * @param {object[]} data.assignments  review requests on manuscripts the editor can open
 * @param {object[]} data.reviews  the reviews sent for them
 * @param {object} [data.notes]  who the authors suggested and opposed
 */
export function suggestReviewers({paper, authors, choices, people, expertise = [], assignments = [], reviews = [],
	notes}, now = new Date()) {
	const subject = (paper.keywords ?? []).map((w) => [nameForm(w), w]).filter(([form]) => form);
	const text = ` ${nameForm(`${paper.title} ${paper.abstract}`)} `;
	const ranked = [];
	const flagged = [];
	const excluded = [];
	for (const choice of choices) {
		const email = people.find((p) => p.user_id === choice.user_id && p.role === 'reviewer')?.email;
		const person = {name: choice.full_name, email};
		const address = sameAddressForm(email);
		const same = address && authors.some((a) => sameAddressForm(a.email) === address);
		if (choice.problem || same) {
			excluded.push({user_id: choice.user_id, name: choice.full_name,
				why: same ? 'has the same e-mail address as an author' : choice.problem});
			continue;
		}
		const known = expertise.find((e) => e.user_id === choice.user_id)?.keywords ?? [];
		const forms = new Map(known.map((w) => [nameForm(w), w]).filter(([form]) => form));
		const matched = subject.filter(([form]) => forms.has(form)).map(([, word]) => word);
		const mentioned = [...forms].filter(([form]) => !subject.some(([k]) => k === form)
			&& text.includes(` ${form} `)).map(([, word]) => word);
		const done = record(choice.user_id, {assignments, reviews}, dayOf(now));
		const declined = assignments.some((a) => a.reviewer_id === choice.user_id && a.submission_id === paper.id
			&& a.round === paper.round && a.status === 'declined');

		const why = [
			matched.length ? `Expertise matches ${plural(matched.length, 'keyword')}: ${matched.join(', ')}.`
				: !forms.size ? 'No expertise is recorded.'
					: subject.length ? 'No keyword of the manuscript is among their expertise.'
						: 'The manuscript has no keywords.',
			mentioned.length && `Their expertise in the title or abstract: ${mentioned.join(', ')}.`,
			done.open ? `${plural(done.open, 'review')} in hand${done.overdue ? `, ${done.overdue} overdue` : ''}.`
				: 'No review in hand.',
			done.sent ? `Sent ${done.onTime} of ${plural(done.sent, 'earlier review')} by the date due.`
				: 'No earlier review here to judge timeliness by.',
			namedIn(notes?.suggested, person) && 'Suggested by the authors.',
			declined && 'Has declined this version.',
		].filter(Boolean).join(' ');

		const warnings = [];
		const against = namedIn(notes?.opposed, person);
		if (against) {
			warnings.push(`The authors ask that this person does not review${against.reason ? `: ${against.reason}` : '.'}`);
		}
		if (authors.some((a) => together(domainOf(a.email), domainOf(email)))) {
			warnings.push(`Shares the e-mail domain ${domainOf(email)} with an author.`);
		}
		if (authors.some((a) => nameForm(a.full_name) === nameForm(person.name))) {
			warnings.push('Has the same name as an author.');
		}
		const entry = {user_id: choice.user_id, name: choice.full_name, why, matched, mentioned, ...done, declined,
			points: 2 * matched.length + mentioned.length,
			// Someone not yet tried stands in the middle
			punctual: done.sent ? done.onTime / done.sent : 0.5};
		if (warnings.length) flagged.push({...entry, warnings});
		else ranked.push(entry);
	}
	const order = (a, b) => a.declined - b.declined || b.points - a.points || a.open - b.open
		|| b.punctual - a.punctual || a.name.localeCompare(b.name);
	return {ranked: ranked.sort(order), flagged: flagged.sort(order),
		excluded: excluded.sort((a, b) => a.name.localeCompare(b.name))};
}
