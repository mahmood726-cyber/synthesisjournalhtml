// Journal settings and people, messages waiting to be sent, and the public site.
import {journalLink, handSent} from '../letters.js';
import {h, field, day, empty, goTo} from '../ui.js';
import {buildSite, zip, missingForIndexing, ABOUT} from '../site.js';
import {readPresence} from '../presence.js';
import {lookFields} from './looks.js';
import {doajXml, crossrefXml} from '../deposit.js';
import {expertiseForm} from './finding.js';
import {commitments} from './automation.js';
import {SITE_LANGUAGES} from '../site-labels.js';
import {languageOf} from '../languages.js';
import {numbered} from '../appendices.js';
import {extraLanguages} from '../site-multilingual.js';
import {thumbnailsFor} from '../thumbnail.js';

const GROUPS = [
	['Daily work', [['#/editor', 'Manuscripts'], ['#/editor/messages', 'Messages'], ['#/editor/people', 'People'],
		['#/editor/announcements', 'Announcements'],
		['#/editor/reports', 'Reports'], ['#/editor/statistics', 'Check statistics']]],
	['Quality and indexing', [['#/editor/policies', 'Policies'], ['#/editor/readiness', 'PMC readiness'],
		['#/editor/indexing', 'Indexing files'], ['#/editor/crossref', 'DOIs and Crossref'],
		['#/editor/trail', 'Decision record']]],
	['Setting up', [['#/editor/journal', 'Journal and website'], ['#/editor/contents', 'Sections and issues'],
		['#/editor/wording', 'Review form and e-mails'], ['#/editor/automation', 'Automatic steps'],
		['#/editor/import', 'Import']]],
];
const tabs = (current) => h('div', {class: 'desk-tabs'}, GROUPS.map(([name, pages]) =>
	h('div', {}, h('strong', {}, name), h('p', {class: 'tabs'}, pages.map(([href, label]) =>
		h('a', {href, 'aria-current': current === href ? 'page' : null}, label))))));
export {tabs};

/** Reads, or with a value writes, a convenience kept in this browser only */
export function remember(key, value) {
	try {
		if (value !== undefined) localStorage.setItem(key, value);
		return localStorage.getItem(key) ?? '';
	} catch {
		return value ?? '';
	}
}

/** Hands the person a file */
export function save(contents, type, name) {
	const url = URL.createObjectURL(new Blob([contents], {type}));
	const link = h('a', {href: url, download: name});
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The switch for automatic sending; only a service that can send offers it */
function mailSwitch(ctx) {
	const on = Boolean(ctx.journal.mail_since);
	const change = () => ctx.attempt(() => ctx.store.rpc('set_automatic_mail',
		{p_journal: ctx.journal.id, p_on: !on}),
	{done: on ? 'Automatic sending is off.' : 'Automatic sending is on.'});
	return h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: on ? change : () => ctx.confirm(
		'Send messages automatically? Those prepared from now on will go by e-mail, reviewers are reminded without being asked, and decisions wait 15 minutes first. Set up the e-mail service before switching this on.',
		'Switch on', change)}, on ? 'Stop sending automatically' : 'Send new messages automatically'));
}

export async function messagesPage(ctx) {
	const [all, papers] = await Promise.all([ctx.store.select('messages'), ctx.store.select('submissions')]);
	const messages = all.sort((a, b) => b.created_at - a.created_at);
	const waiting = messages.filter((m) => !m.sent_at);
	const sent = messages.filter((m) => m.sent_at);
	const about = (m) => papers.find((p) => p.id === m.submission_id)?.title ?? '';
	const link = journalLink({address: ctx.address, served: Boolean(ctx.accounts) || ctx.mail, here: location,
		site: remember(`pj.site.${ctx.journal.id}`)});
	const words = (m) => handSent(m.body, ctx.journal.name, link);
	const mail = (m) => `mailto:${encodeURIComponent(m.to_email)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(words(m))}`;
	const since = ctx.mail ? ctx.journal.mail_since : null;
	// The same test the mail function uses; the rest are for a person to send
	const automatic = (m) => Boolean(since) && m.created_at >= since && !m.failed;
	const minutes = (m) => Math.ceil((m.send_after - Date.now()) / 60000);
	const overdue = waiting.some((m) => automatic(m) && minutes(m) < -60);

	const byHand = (m) => h('div', {class: 'actions'},
		// Some mail programs cut long links short, so those are copied instead
		mail(m).length < 1900 && h('a', {class: 'button', href: mail(m)}, 'Open in e-mail'),
		h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
			() => navigator.clipboard.writeText(`To: ${m.to_email}\nSubject: ${m.subject}\n\n${words(m)}`),
			{stay: true, done: 'Copied.'})}, 'Copy text'),
		h('button', {type: 'button', class: 'quiet', 'aria-label': `Mark sent: ${m.subject} to ${m.to_email}`,
			onclick: () => ctx.attempt(() => ctx.store.rpc('mark_sent', {p_message: m.id}), {done: 'Marked as sent.'})},
		'Mark sent'),
		m.failed && since && h('button', {type: 'button', class: 'quiet',
			'aria-label': `Try again: ${m.subject} to ${m.to_email}`,
			onclick: () => ctx.attempt(() => ctx.store.rpc('retry_message', {p_message: m.id}),
				{done: 'It will be tried again.'})}, 'Try again'));

	return [
		h('h1', {}, 'Messages'),
		tabs('#/editor/messages'),
		h('p', {class: 'muted'}, since
			? 'New messages are sent by e-mail automatically. Any marked as not sent are for you to deal with.'
			: 'Nothing is sent automatically. Open each message in your e-mail program, send it, then mark it sent.'),
		ctx.mail && ctx.roles.includes('manager') && mailSwitch(ctx),
		overdue && h('p', {class: 'alert'},
			'Some messages are more than an hour late. Ask whoever runs the site to check the e-mail set-up.'),
		h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => {
			let made = 0;
			ctx.attempt(async () => {
				made = await ctx.store.rpc('queue_reminders', {p_journal: ctx.journal.id});
				if (!made) throw new Error('no late review needs a new reminder');
			}, {done: 'Reminders prepared.'});
		}}, 'Prepare reminders for late reviews')),
		h('h2', {}, `Waiting to be sent: ${waiting.length}`),
		waiting.length === 0 && empty('No messages are waiting.'),
		h('ul', {class: 'rows'}, waiting.map((m) => h('li', {},
			h('strong', {}, m.subject), h('p', {class: 'muted', dir: 'auto'},
				`${about(m)}. To ${m.to_email}. Prepared ${day(m.created_at)}.`),
			h('details', {}, h('summary', {}, 'Read the message'), h('p', {class: 'prose', dir: 'auto'}, m.body)),
			m.failed && h('p', {class: 'late'}, `Not sent: ${m.problem}.`),
			automatic(m) ? [
				h('p', {}, minutes(m) > 0 ? `Will be sent in about ${minutes(m)} min.` : 'Will be sent shortly.'),
				m.problem && h('p', {class: 'muted'}, `Last attempt: ${m.problem}.`),
			] : byHand(m)))),
		sent.length > 0 && h('details', {}, h('summary', {}, `Sent: ${sent.length}`),
			h('ul', {class: 'rows'}, sent.map((m) => h('li', {dir: 'auto'},
				`${m.subject}. ${about(m)}. To ${m.to_email}, ${day(m.sent_at)}.`)))),
	];
}

const ROLES = {author: 'Write and submit', reviewer: 'Review manuscripts', editor: 'Edit the journal',
	manager: 'Manage the journal'};

/** What came of the last person added, kept so that a link can be copied */
function invited(ctx) {
	const last = ctx.memory.invited;
	if (!last) return null;
	if (last.added) return h('p', {class: 'note', dir: 'auto'}, `${last.to} already had an account and has been added.`);
	if (!last.link) return h('p', {class: 'note', dir: 'auto'}, `A link has been e-mailed to ${last.to}.`);
	return h('div', {class: 'note'},
		h('p', {dir: 'auto'}, `Send this link to ${last.to} yourself. It works once, for seven days. Anyone who has it can make that account.`),
		h('p', {class: 'prose link', dir: 'ltr'}, last.link),
		h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(
			() => navigator.clipboard.writeText(last.link), {stay: true, done: 'Copied.'})}, 'Copy link'));
}

/** Where the site keeps its own accounts, a manager adds anyone in one step */
function addPerson(ctx) {
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const to = data.get('email').trim();
		const role = data.get('role');
		const add = () => ctx.attempt(async () => {
			ctx.memory.invited = null;
			ctx.memory.invited = {to, ...await ctx.accounts.invite(to, {role, name: data.get('name').trim()})};
		}, {done: 'Done.'});
		if (role === 'editor' || role === 'manager') {
			ctx.confirm(`Make ${to} ${role === 'manager' ? 'a manager' : 'an editor'}? They will be able to read manuscripts and reviews.`,
				'Appoint', add);
		} else add();
	}},
	h('div', {class: 'pair'},
		field('Name', h('input', {name: 'name', required: true, maxlength: 200, dir: 'auto'})),
		field('E-mail address of the person', h('input', {type: 'email', name: 'email', required: true, maxlength: 254}))),
	field('What they will do', h('select', {name: 'role'},
		Object.entries(ROLES).map(([value, label]) => h('option', {value}, label)))),
	h('button', {type: 'submit'}, 'Add this person'));
	return [h('h2', {}, 'Add a person'), form, invited(ctx)];
}

export async function peoplePage(ctx) {
	const people = await ctx.store.rpc('journal_people', {p_journal: ctx.journal.id});
	const manager = ctx.roles.includes('manager');
	const staff = people.filter((p) => p.role !== 'reviewer');
	const reviewers = people.filter((p) => p.role === 'reviewer');
	const expertise = new Map((await ctx.store.select('reviewer_expertise', {journal_id: ctx.journal.id}))
		.map((e) => [e.user_id, e.keywords]));
	const promised = await commitments(ctx);
	const knows = (p) => {
		const words = expertise.get(p.user_id) ?? [];
		return h('details', {class: 'expertise'},
			h('summary', {dir: 'auto'}, words.length ? `Expertise: ${words.join(', ')}` : 'Add expertise'),
			expertiseForm(ctx, p.user_id, words, `Expertise of ${p.name}`));
	};

	const reviewer = h('form', {class: 'inline', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(reviewer);
		ctx.attempt(() => ctx.store.rpc('add_reviewer',
			{p_journal: ctx.journal.id, p_email: data.get('email'), p_name: data.get('name')}), {done: 'Reviewer added.'});
	}},
		field('Reviewer name', h('input', {name: 'name', required: true, maxlength: 200, dir: 'auto'})),
		field('Reviewer e-mail', h('input', {name: 'email', type: 'email', required: true})),
		h('button', {type: 'submit'}, 'Add reviewer'));

	const appoint = h('form', {class: 'inline', onsubmit: (event) => {
		event.preventDefault();
		const data = new FormData(appoint);
		ctx.confirm(`Make ${data.get('email')} ${data.get('role') === 'manager' ? 'a manager' : 'an editor'}? They will be able to read manuscripts and reviews.`,
			'Appoint', () => ctx.attempt(() => ctx.store.rpc('appoint',
				{p_journal: ctx.journal.id, p_email: data.get('email'), p_role: data.get('role')}), {done: 'Appointed.'}));
	}},
		field('Staff e-mail', h('input', {name: 'email', type: 'email', required: true})),
		field('Role', h('select', {name: 'role'}, h('option', {value: 'editor'}, 'Editor'),
			h('option', {value: 'manager'}, 'Manager'))),
		h('button', {type: 'submit'}, 'Appoint'));

	return [
		h('h1', {}, 'People'),
		tabs('#/editor/people'),
		manager && ctx.accounts
			? addPerson(ctx)
			: h('p', {class: 'muted'}, 'A person needs an account before they can be added.'),
		h('h2', {}, 'Editors and managers'),
		h('ul', {class: 'rows people'}, staff.map((p) => h('li', {},
			h('span', {dir: 'auto'}, p.name ?? p.email), ` (${p.role}) `,
			manager && h('button', {type: 'button', class: 'quiet', 'aria-label': `Remove ${p.role} role from ${p.email}`,
				onclick: () => ctx.confirm(`Remove the ${p.role} role from ${p.email}?`, 'Remove role',
					() => ctx.attempt(() => ctx.store.rpc('revoke_role',
						{p_journal: ctx.journal.id, p_user: p.user_id, p_role: p.role}), {done: 'Role removed.'}))}, 'Remove')))),
		manager && !ctx.accounts && appoint,
		h('h2', {}, `Reviewers: ${reviewers.length}`),
		promised && h('p', {class: 'muted'}, 'What each promised, sent and has open counts only manuscripts you may open.'),
		!(manager && ctx.accounts) && reviewer,
		h('ul', {class: 'rows people'}, reviewers.map((p) => h('li', {},
			h('span', {dir: 'auto'}, p.name), ` (${p.email}) `,
			manager && h('button', {type: 'button', class: 'quiet', 'aria-label': `Remove reviewer ${p.name}`,
				onclick: () => ctx.confirm(`Remove ${p.name} from the reviewer list? Existing review requests stay.`, 'Remove reviewer',
					() => ctx.attempt(() => ctx.store.rpc('remove_reviewer',
						{p_journal: ctx.journal.id, p_user: p.user_id}), {done: 'Reviewer removed.'}))}, 'Remove'),
			promised?.(p.user_id),
			knows(p)))),
	];
}

export async function journalPage(ctx) {
	const {journal} = ctx;
	const manager = ctx.roles.includes('manager');
	const missing = missingForIndexing(journal);
	/** Saves what one part of the page holds; everything else stays as it is */
	const update = (changes, {name = journal.name, issn = journal.issn ?? '', contact = journal.contact_email ?? ''} = {}) =>
		ctx.store.rpc('update_journal', {p_journal: journal.id, p_name: name, p_issn: issn, p_contact: contact,
			// What other screens keep here, such as adopted policies, stays
			p_about: JSON.stringify(Object.fromEntries(Object.entries({...journal.about, ...changes})
				.filter(([, value]) => value)))});
	const typed = (data, keys) => Object.fromEntries(keys.map((key) => [key, data.get(key).trim()]));
	/** One part of the settings, with its own Save and its own unsent text */
	const part = ({id, title, key, button, done, send}, fields) => {
		let draft;
		const form = h('form', {onsubmit: (event) => {
			event.preventDefault();
			const data = new FormData(form);
			ctx.attempt(() => send(data), {done, draft});
		}}, fields(() => form), h('button', {type: 'submit'}, button));
		if (manager) draft = ctx.keepDraft(form, key);
		return {id, title, view: h('section', {id}, h('h2', {}, title), form)};
	};
	let identity;
	const parts = [
		part({id: 'details', title: 'Journal details', key: 'journal', button: 'Save journal details',
			done: 'Journal details saved.', send: async (data) => {
				await ctx.store.rpc('set_issns', {p_journal: journal.id, p_print: data.get('issn_print'),
					p_linking: data.get('issn_linking')});
				await update(typed(data, ['copyright_holder', 'abbreviation', 'nlm_ta']),
					{name: data.get('name'), issn: data.get('issn'), contact: data.get('contact')});
			}}, () => [
			field('Journal name', h('input', {name: 'name', required: true, maxlength: 200, value: journal.name})),
			field('ISSN (electronic)', h('input', {name: 'issn', value: journal.issn ?? '', placeholder: '1234-5678'}), 'Leave empty until one is issued. The ISSN of the on-line journal; most journals have only this one.'),
			field('Print ISSN (if there is a printed edition)', h('input', {name: 'issn_print', value: journal.issn_print ?? '', placeholder: '1234-5678'}), 'Leave empty if the journal is not printed.'),
			field('Linking ISSN (ISSN-L)', h('input', {name: 'issn_linking', value: journal.issn_linking ?? '', placeholder: '1234-5678'}), 'Usually the same as the first ISSN issued. Leave empty if unsure.'),
			field('Contact e-mail', h('input', {name: 'contact', type: 'email', value: journal.contact_email ?? ''})),
			field('NLM title abbreviation (given by the National Library of Medicine once it has accepted the journal; leave empty before)',
				h('input', {name: 'nlm_ta', maxlength: 80, value: journal.about?.nlm_ta ?? ''})),
			field('Abbreviation for manuscript numbers', h('input', {name: 'abbreviation', maxlength: 12,
				value: journal.about?.abbreviation ?? '', placeholder: journal.slug.toUpperCase()}),
				'Letters and figures. It starts the number given to each manuscript sent in from now on, such as JIM-2026-0007.'),
			field('Copyright holder', h('input', {name: 'copyright_holder', maxlength: 300, dir: 'auto',
				value: journal.about?.copyright_holder ?? '', placeholder: '{authors}'}),
				'Recorded on each article published from now on, as “© year holder”. Write {authors} to name each article’s authors, or the name of the publisher or society. Say the same in your licence terms.'),
		]),
		part({id: 'look', title: 'Look of the website', key: 'journal.look', button: 'Save the look',
			done: 'Look saved.', send: (data) => update(typed(data, ['look', 'colour', 'cover']))},
		(form) => lookFields(ctx, form, () => identity)),
		part({id: 'languages', title: 'Languages of the website', key: 'journal.languages', button: 'Save languages',
			done: 'Languages saved.', send: (data) => update({...typed(data, ['site_language']),
				// The further languages of the website, as a list of codes
				site_languages: data.getAll('site_languages').join(',')})}, () => [
			field('Language of the public website’s own labels', h('select', {name: 'site_language'},
				SITE_LANGUAGES.map(([value, own]) => h('option',
					{value, selected: value === (journal.about?.site_language || 'en')},
					value === 'en' ? own : `${languageOf(value)?.name} (${own})`))),
				'Headings and buttons only. What you and your authors wrote, the built-in policies and the words drawn on covers are not translated. The French, Portuguese and Arabic wording was written by an AI system and no speaker has checked it.'),
			h('fieldset', {class: 'site-languages'}, h('legend', {}, 'More languages for the public website'),
				h('small', {class: 'muted'}, 'Each one you tick is the whole website again in that language, in its own folder (for example fr/), with a list of the languages in every page’s footer. The French, Portuguese and Arabic wording was written by an AI system and no speaker has checked it. What you and your authors wrote, the built-in policies and the words drawn on covers are not translated. Articles’ files and pictures are kept once.'),
				SITE_LANGUAGES.map(([value, own]) => {
					const box = h('input', {type: 'checkbox', name: 'site_languages', value});
					box.checked = extraLanguages(journal).includes(value);
					return h('label', {class: 'check'}, box, value === 'en' ? own : `${languageOf(value)?.name} (${own})`);
				})),
		]),
		part({id: 'statements', title: 'What the website says', key: 'journal.statements', button: 'Save website statements',
			done: 'Website statements saved.', send: (data) => update(typed(data, ABOUT.map(([key]) => key)))}, () => [
			ABOUT.map(([key, label]) => field(label,
				h('textarea', {name: key, rows: ['board', 'guidelines'].includes(key) ? 6 : 3,
					maxlength: key === 'guidelines' ? 20000 : 5000, dir: 'auto', value: journal.about?.[key] ?? ''}),
				key === 'board' ? 'One person per line, for example: Name | Editor-in-chief | University, country | 0000-0002-1825-0097' : null))
		]),
	];
	identity = parts[0].view.querySelector('form');

	const saved = `pj.site.${journal.id}`;
	const base = h('input', {type: 'text', value: remember(saved), placeholder: 'https://your-journal.org/'});
	/** Accepts the address however it was typed */
	const address = () => {
		let value = base.value.trim();
		if (!value) throw new Error('type the web address your site will have');
		if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
		if (!value.endsWith('/')) value += '/';
		if (/\/\/([^/]*\.)?example\.(org|com|net)\//i.test(value)) {
			throw new Error('that is an example address; give your own');
		}
		base.value = value;
		remember(saved, value);
		return value;
	};
	const build = () => ctx.attempt(async () => {
		const [articles, notices, issues] = await Promise.all([
			ctx.store.select('articles', {journal_id: journal.id}), ctx.store.select('article_notices'),
			ctx.store.select('issues', {journal_id: journal.id})]);
		const files = new Map();
		for (const a of articles) {
			if (a.file_path) files.set(a.submission_id, await ctx.store.download(a.file_path));
		}
		const figures = new Map();
		for (const a of articles) {
			const own = new Map();
			for (const [name, place] of Object.entries(a.figure_places ?? {})) own.set(name, await ctx.store.download(place));
			figures.set(a.submission_id, own);
		}
		const appendixFiles = new Map();
		for (const a of articles) {
			const found = new Map();
			for (const x of numbered(a.appendices)) found.set(x.file, await ctx.store.download(x.place));
			appendixFiles.set(a.submission_id, found);
		}
		const own = await readPresence(ctx.store.select, journal.id);
		const coverFiles = new Map();
		for (const c of own.covers.filter((c) => c.stored)) {
			coverFiles.set(c.storage_path, await ctx.store.download(c.storage_path));
		}
		const [preprints, preprintVersions] = await Promise.all([
			ctx.store.select('preprints', {journal_id: journal.id}), ctx.store.select('preprint_versions')]);
		const preprintFiles = new Map();
		for (const v of preprintVersions.filter((v) => v.file_path)) {
			preprintFiles.set(v.id, await ctx.store.download(v.file_path));
		}
		const archive = zip(buildSite({journal, articles, notices, issues, files, figures, appendixFiles,
			sections: await ctx.store.select('sections', {journal_id: journal.id}),
			coverFiles, preprints,
			thumbnails: await thumbnailsFor(articles, async (a, name) => figures.get(a.submission_id)?.get(name) ?? null),
			preprintVersions, preprintFiles, ...own}, address()));
		save(archive, 'application/zip', 'journal-website.zip');
	}, {stay: true, done: 'Website file created.'});

	// Details the Crossref file needs: as typed before in this browser, or as saved
	// under "DOIs and Crossref"
	const [doiRules] = await ctx.store.select('doi_settings', {journal_id: journal.id});
	const SAVED = {depositor: 'depositor_name', email: 'depositor_email', registrant: 'registrant'};
	const crossref = ['depositor', 'email', 'registrant'].map((name) => h('input',
		{name, type: name === 'email' ? 'email' : 'text',
			value: remember(`pj.crossref.${journal.id}.${name}`) || doiRules?.[SAVED[name]] || ''}));
	const left = h('div', {});
	const deposit = (make, name) => ctx.attempt(async () => {
		const [articles, notices] = await Promise.all([
			ctx.store.select('articles', {journal_id: journal.id}), ctx.store.select('article_notices')]);
		const made = await make({journal, articles, notices});
		save(made.xml, 'application/xml', name);
		const what = made.items ? 'record' : 'article';
		left.replaceChildren(h('p', {}, `${made.count} ${made.count === 1 ? what : `${what}s`} in the file.`),
			...made.left.length ? [h('p', {}, 'Left out:'),
				h('ul', {}, made.left.map((l) => h('li', {dir: 'auto'}, `${l.title}: ${l.reason}.`)))] : [],
			...made.notes?.length ? [h('details', {}, h('summary', {}, `What records lack (${made.notes.length})`),
				h('ul', {}, made.notes.map((n) => h('li', {dir: 'auto'}, `${n.title}: ${n.messages.join(' ')}`))))] : []);
	}, {stay: true, done: 'File created. Nothing has been sent.'});
	const doaj = () => deposit((data) => doajXml(data, address()), 'doaj-articles.xml');
	const doi = () => deposit(async (data) => {
		const [depositor, email, registrant] = crossref.map((box) =>
			remember(`pj.crossref.${journal.id}.${box.name}`, box.value.trim()));
		const [funders, referenceDois, preprints, preprintVersions] = await Promise.all(
			[ctx.store.select('deposit_funders'), ctx.store.select('reference_dois'),
				ctx.store.select('preprints', {journal_id: journal.id}), ctx.store.select('preprint_versions')]);
		return crossrefXml({...data, settings: doiRules, funders, referenceDois, preprints, preprintVersions}, address(),
			{depositor, email, registrant});
	}, 'crossref-deposit.xml');

	const stream = [h('h2', {}, 'Preprint stream'),
		h('p', {}, journal.preprints
			? (journal.preprints_auto
				? 'On, and automatic. Authors may ask for a version to be posted as a preprint. A version they asked for and confirmed is posted at once, by the program, when the automated checks have passed it; no editor reads it first. An editor can still withdraw a preprint by publishing the reason.'
				: 'On. Authors may ask for a version to be posted as a preprint; an editor releases or declines each one.')
			: 'Off. Preprints already posted stay public.'),
		journal.review_model === 'double_anonymous' && h('p', {class: 'note'}, 'This journal reviews double-anonymously, and a preprint names its authors. While the stream is on, or the journal holds a preprint or a request for one, reviewers must undertake not to look for public versions before they accept or send a review. No program can tell whether they keep to it.'),
		h('p', {class: 'muted'}, 'Preprints are listed apart from articles, and are in no issue and no index file of the journal. Read the policy on preprints under Policies before switching this on.'),
		manager && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			journal.preprints
				? 'Switch the preprint stream off? No new requests or releases. What is posted stays public.'
				: 'Switch the preprint stream on? Authors can then ask for public posting before peer review. Nothing is posted without an editor.',
			journal.preprints ? 'Switch off' : 'Switch on',
			() => ctx.attempt(() => ctx.store.rpc('set_preprints', {p_journal: journal.id, p_on: !journal.preprints}),
				{done: journal.preprints ? 'The preprint stream is off.' : 'The preprint stream is on.'}))},
		journal.preprints ? 'Switch the preprint stream off' : 'Switch the preprint stream on')),
		manager && journal.preprints && h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.confirm(
			journal.preprints_auto
				? 'Switch automatic posting off? Requests then wait for an editor again. What is posted stays public.'
				: 'Switch automatic posting on? A version that authors asked to post and confirmed will then go public at once, with no person reading it, once the automated checks pass it. Authors answer for what they post. A preprint stays public and citable, and can be withdrawn only with a public notice. Read the policy on preprints first.',
			journal.preprints_auto ? 'Switch off' : 'Switch on',
			() => ctx.attempt(() => ctx.store.rpc('set_preprints_automatic', {p_journal: journal.id, p_on: !journal.preprints_auto}),
				{done: journal.preprints_auto ? 'Automatic posting is off.' : 'Automatic posting is on.'}))},
		journal.preprints_auto ? 'Switch automatic posting off' : 'Switch automatic posting on'))];

	return [
		h('h1', {}, 'Journal and website'),
		tabs('#/editor/journal'),
		manager && h('p', {class: 'jumps'}, 'Go to: ', parts.map(({id, title}) =>
			h('button', {type: 'button', class: 'quiet', onclick: () => goTo(id)}, title))),
		h('h2', {}, 'Public website'),
		h('p', {}, 'Download the journal as plain web pages, ready for any web host, with the citation tags Google Scholar reads. Scholar reads HTML and PDF files only: a PDF needs searchable text and must be 5 MB or less.'),
		field('Web address the site will have', base),
		h('p', {}, h('button', {type: 'button', onclick: build}, 'Download public website (.zip)')),
		h('h2', {}, 'Article details for DOAJ and Crossref'),
		h('p', {}, 'These files use the web address above, which must start https://. Upload them yourself: DOAJ under the publisher dashboard’s XML upload; Crossref in its administration tool. ',
			h('a', {href: '#/editor/crossref'}, 'DOI settings and sending to Crossref')),
		h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: doaj}, 'Download DOAJ file')),
		h('div', {class: 'pair'}, field('Crossref depositor name', crossref[0]),
			field('Crossref contact e-mail', crossref[1]), field('Crossref registrant', crossref[2])),
		h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: doi}, 'Download Crossref file')),
		left,
		h('h2', {}, 'Before applying to DOAJ'),
		missing.length === 0
			? h('p', {}, 'The website statements are filled in. DOAJ also sets conditions on publishing history and authorship that this page does not check.')
			: [h('p', {}, 'Still missing from the website:'), h('ul', {}, missing.map((m) => h('li', {}, m)))],
		stream,
		manager ? parts.map((one) => one.view)
			: [h('h2', {}, 'Journal details'), empty('Only a manager can change these.')],
	];
}
