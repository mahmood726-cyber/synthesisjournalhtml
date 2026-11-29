// Everyone and everything here is invented. Papers are created through the same
// functions the screens use, so the demo cannot reach a state the rules forbid.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const JOURNAL = id(100);

export const PEOPLE = [
	{id: id(4), name: 'Ada Author', hint: 'writes papers', email: 'ada@example.org'},
	{id: id(10), name: 'Ben Author', hint: 'writes papers', email: 'ben@example.org'},
	// Reviewers work elsewhere than the authors, so that none looks tied to them
	{id: id(5), name: 'Rui Reviewer', hint: 'reviews', email: 'rui@rui.example', knows: ['nursing', 'sleep']},
	{id: id(6), name: 'Noor Reviewer', hint: 'reviews', email: 'noor@noor.example',
		knows: ['handwashing', 'schools', 'children']},
	{id: id(11), name: 'Li Reviewer', hint: 'reviews', email: 'li@li.example', knows: ['nutrition', 'blood sugar']},
	{id: id(2), name: 'Omar Editor', hint: 'edits', email: 'omar@example.org'},
	{id: id(3), name: 'Eve Editor', hint: 'edits, and co-wrote one paper', email: 'eve@example.org'},
	{id: id(1), name: 'Maryam Manager', hint: 'manages the journal', email: 'maryam@example.org'},
];
const who = Object.fromEntries(PEOPLE.map((p) => [p.name.split(' ')[0].toLowerCase(), p.id]));

export const dayFromNow = (days) =>
	new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

const text = (value) => new TextEncoder().encode(value);

export async function seed({db, session}) {
	for (const p of PEOPLE) {
		await db.query('insert into auth.users (id, email) values ($1, $2)', [p.id, p.email]);
	}
	await db.query(
		`insert into public.journals (id, slug, name, review_model)
		 values ($1, 'demo', 'Journal of Imagined Medicine', 'double_anonymous')`, [JOURNAL]);
	await db.query(
		`insert into public.journal_roles (journal_id, user_id, role)
		 values ($1, $2, 'manager'), ($1, $3, 'editor'), ($1, $4, 'editor')`,
		[JOURNAL, who.maryam, who.omar, who.eve]);
	for (const p of PEOPLE.filter((p) => p.hint === 'reviews')) {
		await db.query('insert into public.reviewer_pool values ($1, $2, $3)', [JOURNAL, p.id, p.name]);
		await session(p.id).rpc('set_expertise', {p_journal: JOURNAL, p_user: p.id, p_keywords: p.knows});
	}

	const editor = session(who.omar);
	const version = async (paper) =>
		(await editor.select('submissions', {id: paper}))[0].version;

	/** Made-up statements, enough to send a made-up paper */
	const statements = (emails, more = {}) => JSON.stringify({
		ethics: {choice: 'not_required', text: 'Invented study; nobody took part.'}, data: {choice: 'no_data'},
		ai: {choice: 'none'}, trial: {choice: 'not_a_trial'}, funding: {choice: 'none'},
		corresponding: emails[0], publish_email: true,
		contributions: Object.fromEntries(emails.map((email, i) => [email,
			i ? ['writing-review-editing'] : ['conceptualization', 'writing-original-draft']])),
		checklist: ['original', 'approved', 'anonymised'], ...more});

	async function paper(authorKey, title, abstract, {coauthors = [], submit = true, stated} = {}) {
		const author = session(who[authorKey]);
		const person = PEOPLE.find((p) => p.id === who[authorKey]);
		const submission = await author.rpc('create_submission', {
			p_journal: JOURNAL, p_title: title, p_abstract: abstract, p_author_name: person.name,
			p_coauthors: JSON.stringify(coauthors.map(([name, email]) => ({name, email})))});
		if (!submit) return submission;
		for (const [kind, label] of [['manuscript', 'with names'], ['anonymised_manuscript', 'names removed']]) {
			const path = await author.rpc('add_file',
				{p_submission: submission, p_kind: kind, p_extension: 'txt'});
			await author.upload(path, text(`${title}\n(${label}; invented demonstration text)\n\n${abstract}\n`));
		}
		// The first word as the given name suits these invented names only
		const everyone = [[person.name, person.email], ...coauthors];
		await author.rpc('describe_submission', {p_submission: submission, p_competing: 'None.', p_funding: '',
			p_authors: JSON.stringify(everyone.map(([name, email]) => {
				const [given, ...rest] = name.split(' ');
				return {email, given_names: given, family_name: rest.join(' ')};
			}))});
		await author.rpc('declare_statements', {p_submission: submission,
			p_statements: statements([person.email, ...coauthors.map(([, email]) => email)], stated)});
		await author.rpc('submit_submission', {p_submission: submission});
		return submission;
	}
	const invite = (submission, reviewer, days) => editor.rpc('invite_reviewer',
		{p_submission: submission, p_reviewer: who[reviewer], p_due: dayFromNow(days)});
	const accept = (assignment, reviewer) => session(who[reviewer]).rpc('respond_to_invitation',
		{p_assignment: assignment, p_accept: true});
	const review = (assignment, reviewer, toAuthor, toEditor, recommendation) =>
		session(who[reviewer]).rpc('submit_review', {p_assignment: assignment,
			p_to_author: toAuthor, p_to_editor: toEditor, p_recommendation: recommendation});
	const decide = async (submission, decision, letter) => editor.rpc('record_decision', {
		p_submission: submission, p_expected_version: await version(submission),
		p_decision: decision, p_letter: letter,
		p_reviews_seen: await seen(submission, ['submitted']),
		p_requests_seen: await seen(submission, ['invited', 'accepted'])});
	const seen = async (submission, statuses) => {
		const assignments = await editor.select('review_assignments', {submission_id: submission});
		return assignments.filter((a) => statuses.includes(a.status)).map((a) => a.id);
	};

	await paper('ada', 'Walking after lunch and afternoon blood sugar',
		'An invented trial of 120 office workers who walked for ten minutes after lunch or stayed seated.');

	const reminders = await paper('ben', 'Text reminders and clinic attendance',
		'An invented cohort comparing missed appointments before and after text reminders began.',
		{coauthors: [['Eve Editor', 'eve@example.org']]});
	await accept(await invite(reminders, 'rui', 12), 'rui');

	const sleep = await paper('ada', 'Sleep length among night-shift nurses',
		'An invented survey of sleep duration across three shift patterns.',
		{coauthors: [['Sam Colleague', 'sam@example.org']]});
	await invite(sleep, 'rui', 9);
	const noor = await invite(sleep, 'noor', 5);
	await accept(noor, 'noor');
	await review(noor, 'noor', 'Please report how many nurses declined to take part.',
		'The sample may be unrepresentative.', 'minor_revisions');
	const li = await invite(sleep, 'li', 1);
	await accept(li, 'li');
	// Only the demo does this: it makes one review late
	await db.query('update public.review_assignments set due_date = $1 where id = $2', [dayFromNow(-6), li]);

	const salt = await paper('ben', 'Salt substitutes in village kitchens',
		'An invented pilot of a lower-sodium salt in 40 households.');
	const saltReview = await invite(salt, 'li', 14);
	await accept(saltReview, 'li');
	await review(saltReview, 'li', 'State the main outcome before the results.', '', 'major_revisions');
	await decide(salt, 'revisions', 'Please address the reviewer’s point about the main outcome.');

	const posters = await paper('ada', 'Handwashing posters in primary schools',
		'An invented study of soap use before and after posters were placed by school sinks.',
		{coauthors: [['Mina Teacher', 'mina@example.org']], stated: {
			data: {choice: 'on_request', text: 'Write to the corresponding author.'},
			funding: {choice: 'funded', funders: [{name: 'Imagined Schools Trust', grants: ['IST-7']}]},
			acknowledgements: 'We thank the invented head teachers.'}});
	const postersReview = await invite(posters, 'noor', 14);
	await accept(postersReview, 'noor');
	await review(postersReview, 'noor', 'A clear and useful report.', '', 'accept');
	await decide(posters, 'accept', 'We are pleased to accept your article.');
	const printed = await editor.rpc('add_file', {p_submission: posters, p_kind: 'published', p_extension: 'pdf'});
	await editor.upload(printed, text('%PDF-1.4\n% Invented demonstration file\n%%EOF\n'));
	await editor.rpc('publish', {p_submission: posters, p_expected_version: await version(posters),
		p_details: JSON.stringify({volume: '1', issue: '4',
			proof_reason: 'Invented demonstration article; no proof was sent.'})});
	await session(who.maryam).rpc('update_journal', {p_journal: JOURNAL, p_name: 'Journal of Imagined Medicine',
		p_issn: '', p_contact: 'desk@example.org', p_about: JSON.stringify({
			review: 'Double-anonymous peer review. This journal is invented.',
			licence: 'Articles are published under CC BY 4.0; authors keep copyright.',
			fees: 'There are no charges to authors or readers.'})});

	await paper('ada', 'Notes towards a study of stair use', '', {submit: false});
	await samples(session(who.maryam), editor);
}

// Earlier issues, announcements and a special collection, so that there is
// something to browse. All of it is invented and says that it is a sample.
const SAMPLE_ISSUES = [
	['1', 270, 'Sleep and shift work (sample)', [
		['Sample: naps during long night shifts', 'Tomas Sample', 'Ines Example'],
		['Sample: daylight and sleep in winter', 'Ines Example']]],
	['2', 180, 'Food and walking (sample)', [
		['Sample: fruit at the end of the school day', 'Kofi Specimen'],
		['Sample: stairs, lifts and signs between them', 'Lena Placeholder', 'Kofi Specimen']]],
	['3', 90, 'Clinics close to home (sample)', [
		['Sample: opening a clinic on market day', 'Amal Sample'],
		['Sample: what people remember after a visit', 'Tomas Sample', 'Amal Sample'],
		['Sample: a waiting room with a clock', 'Lena Placeholder']]],
	['4', 8, 'Small changes at school and work (sample)', [
		['Sample: a quiet room for staff who work late', 'Ines Example', 'Amal Sample']]],
];

async function samples(manager, editor) {
	const collected = [];
	for (const [number, ago, title, articles] of SAMPLE_ISSUES) {
		for (const [i, [heading, ...authors]] of articles.entries()) {
			const source = `sample-1-${number}-${i + 1}`;
			await manager.rpc('import_prepare', {p_journal: JOURNAL, p_source_id: source, p_extension: null});
			const made = await manager.rpc('import_article', {p_journal: JOURNAL, p_source_id: source,
				p_details: JSON.stringify({title: heading, published: dayFromNow(-ago), volume: '1', issue: number,
					first_page: String(1 + i * 8), last_page: String(7 + i * 8), licence: 'CC BY 4.0',
					abstract: 'Sample text, invented for this demo. No study was done and nobody took part.',
					authors: authors.map((name) => ({name}))})});
			if (/sleep|night|late/i.test(heading)) collected.push(made);
		}
		await editor.rpc('save_issue', {p_journal: JOURNAL, p_volume: '1', p_number: number, p_title: title,
			p_description: 'A sample issue. Its articles, names and dates are invented.'});
	}
	const collection = 'Sample collection: sleep and work';
	await editor.rpc('set_collection', {p_articles: collected, p_name: collection});
	const announce = (kind, title, body, more = {}) => editor.rpc('save_announcement', {p_journal: JOURNAL,
		p_announcement: null, p_kind: kind, p_title: title, p_body: body, p_closes_on: null,
		p_collection: null, p_published: true, ...more});
	await announce('call', 'Sample call: school health', 'A sample call for papers that has closed.',
		{p_closes_on: dayFromNow(-20)});
	await announce('announcement', 'Sample notice: how this demo journal reviews',
		'A sample announcement. This journal is invented, and so is everything it announces.');
	await announce('call', 'Sample call: sleep and working hours',
		'A sample call for papers, invented for this demo.\n\nSend studies of sleep among people who work outside the usual hours.',
		{p_closes_on: dayFromNow(60), p_collection: collection});
	await announce('announcement', 'Sample draft: thanks to reviewers', 'A sample draft that visitors cannot read.',
		{p_published: false});
}
