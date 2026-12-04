// DOIs and Crossref: the publisher's prefix and pattern, DOIs still to be given,
// funders, the deposit file, sending it where this server can, and the DOIs of
// references, each confirmed by a person.
import {h, field, empty, day} from '../ui.js';
import {tabs, save, remember} from './manage.js';
import {crossrefXml, preprintXml} from '../deposit.js';

const AT_ONCE = 50;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const NOTICE = {correction: 'Correction', retraction: 'Retraction', expression_of_concern: 'Expression of concern'};
const SYSTEM = {test: 'test system', live: 'Crossref (live)'};
const OUTCOME = {
	sending: 'No answer has been recorded.',
	received: 'Received by Crossref and waiting in its queue. This is not yet registration.',
	refused: 'Refused.',
	unclear: 'Unclear: it may or may not have arrived.',
};

/** What a deposit left out or lacks */
function remarks(made) {
	return [
		made.left?.length > 0 && [h('p', {}, 'Left out:'),
			h('ul', {}, made.left.map((l) => h('li', {dir: 'auto'}, `${l.title}: ${l.reason}.`)))],
		made.notes?.length > 0 && h('details', {}, h('summary', {}, `What records lack (${made.notes.length})`),
			h('ul', {}, made.notes.map((n) => h('li', {dir: 'auto'}, `${n.title}: ${n.messages.join(' ')}`)))),
	];
}

/** The counts in Crossref's report of a deposit, where it has them */
function counts(report) {
	const count = (name) => new RegExp(`<${name}>\\s*(\\d{1,7})\\s*</${name}>`).exec(report)?.[1];
	const records = count('record_count');
	return records === undefined ? 'Crossref’s report has no counts yet.'
		: `Records: ${records}. Succeeded: ${count('success_count') ?? '?'}. With warnings: ${
			count('warning_count') ?? '?'}. Failed: ${count('failure_count') ?? '?'}.`;
}

function settingsForm(ctx, rules) {
	if (!ctx.roles.includes('manager')) {
		return h('p', {class: 'muted'}, rules?.prefix ? `DOI prefix ${rules.prefix}. Only a manager changes these settings.`
			: 'No DOI prefix is set. A manager sets it.');
	}
	const box = (name, label, hint, more = {}) => field(label,
		h('input', {name, dir: 'ltr', value: rules?.[name] ?? '', ...more}), hint);
	const tick = (name, label) => {
		const input = h('input', {type: 'checkbox', name});
		input.checked = Boolean(rules?.[name]);
		return {input, view: h('label', {class: 'check'}, input, label)};
	};
	const automatic = tick('on_publication', 'Give each article and notice a DOI when it is published');
	const search = tick('lookup_references',
		'Allow searching Crossref for reference DOIs (sends the words of published references to Crossref)');
	let draft;
	const form = h('form', {class: 'group', onsubmit: (event) => {
		event.preventDefault();
		const values = {...Object.fromEntries(new FormData(form)),
			on_publication: automatic.input.checked, lookup_references: search.input.checked};
		ctx.attempt(() => ctx.store.rpc('save_doi_settings',
			{p_journal: ctx.journal.id, p_settings: JSON.stringify(values)}), {done: 'DOI settings saved.', draft});
	}},
		h('h2', {}, 'DOI settings'),
		box('prefix', 'DOI prefix', 'Issued by Crossref to a member, for example 10.12345.', {maxlength: 20}),
		box('suffix_pattern', 'Pattern of the rest of the DOI',
			'Letters, figures and - . _ ; ( ) / with {journal}, {volume}, {issue}, {page}, {year} or {id}. It needs {id} or {page}. DOIs already given never change.',
			{maxlength: 100, value: rules?.suffix_pattern ?? '{journal}.{id}'}),
		automatic.view,
		box('crossmark_policy', 'DOI of your update policy (optional, for Crossmark)',
			'The registered DOI of the page stating how you correct and retract. Without it, Crossref is not told which article a notice changes.',
			{maxlength: 210}),
		box('depositor_name', 'Depositor name', null, {maxlength: 130, dir: 'auto'}),
		box('depositor_email', 'Depositor e-mail', 'Crossref sends the result of each deposit here.',
			{type: 'email', maxlength: 200}),
		box('registrant', 'Registrant', 'The organisation that owns the content.', {maxlength: 255, dir: 'auto'}),
		search.view,
		h('p', {class: 'muted'},
			'The Crossref user name and password are not entered here. Whoever runs the server puts them in its settings file.'),
		h('button', {type: 'submit'}, 'Save DOI settings'));
	draft = ctx.keepDraft(form, 'doi-settings');
	return form;
}

function lacking(ctx, rules, articles, notices) {
	const things = [
		...articles.filter((a) => !a.doi).map((a) => ({title: a.title, paper: a.submission_id, notice: null})),
		...notices.filter((n) => !n.doi).flatMap((n) => {
			const article = articles.find((a) => a.submission_id === n.submission_id);
			return article ? [{title: `${NOTICE[n.kind]}: ${article.title}`, paper: n.submission_id, notice: n.id}] : [];
		}),
	];
	const may = ctx.roles.includes('manager') && rules?.prefix;
	return [
		h('h2', {}, `Without a DOI: ${things.length}`),
		things.length === 0 && empty('Every published article and notice has a DOI.'),
		things.length > 0 && !rules?.prefix && h('p', {class: 'muted'}, 'Set the DOI prefix before giving DOIs.'),
		h('ul', {class: 'rows'}, things.slice(0, AT_ONCE).map((t) => h('li', {dir: 'auto'}, `${t.title} `,
			may && h('button', {type: 'button', class: 'quiet', 'aria-label': `Assign DOI: ${t.title}`,
				onclick: () => ctx.confirm(
					`Give “${t.title}” a DOI under ${rules.prefix}? A DOI is permanent: it cannot be changed or taken away.`,
					'Assign DOI', () => ctx.attempt(() => ctx.store.rpc('assign_doi',
						{p_submission: t.paper, p_notice: t.notice}), {done: 'DOI assigned.'}))}, 'Assign DOI')))),
		things.length > AT_ONCE && h('p', {class: 'muted'}, `The first ${AT_ONCE} are shown.`),
	];
}

function deposit(ctx, data, server, status) {
	const {articles, rules} = data;
	const ready = articles.filter((a) => a.doi || data.notices.some((n) => n.doi && n.submission_id === a.submission_id));
	const which = h('select', {onchange: () => (ctx.memory.depositArticle = which.value)},
		h('option', {value: ''}, 'All articles and notices with a DOI'),
		ready.map((a) => h('option', {value: a.submission_id}, a.title)));
	which.value = ready.some((a) => a.submission_id === ctx.memory.depositArticle) ? ctx.memory.depositArticle : '';
	const key = `pj.site.${ctx.journal.id}`;
	const site = h('input', {type: 'text', value: status?.site ?? remember(key), placeholder: 'https://your-journal.org/'});
	const result = h('div', {});
	const download = () => ctx.attempt(async () => {
		let base = site.value.trim();
		if (!base) throw new Error('type the web address of your public pages');
		if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
		if (!base.endsWith('/')) base += '/';
		site.value = base;
		if (!status?.site) remember(key, base);
		const chosen = which.value ? articles.filter((a) => a.submission_id === which.value) : articles;
		const made = crossrefXml({journal: ctx.journal, articles: chosen, notices: data.notices, settings: rules,
			funders: data.funders, referenceDois: data.saved, preprints: data.preprints,
			preprintVersions: data.versions}, base,
		{depositor: rules?.depositor_name, email: rules?.depositor_email, registrant: rules?.registrant});
		save(made.xml, 'application/xml', 'crossref-deposit.xml');
		result.replaceChildren(...[h('p', {}, `${plural(made.count, 'record')} in the file.`), remarks(made)]
			.flat(Infinity).filter(Boolean));
	}, {stay: true, done: 'File created. Nothing has been sent.'});

	const send = (system) => ctx.confirm(
		system === 'live' ? 'Send to Crossref? This registers or updates these DOIs publicly.'
			: 'Send to Crossref’s test system? Nothing there is public or permanent.',
		'Send', () => ctx.attempt(async () => {
			ctx.memory.deposit = null;
			ctx.memory.deposit = await server.send(system, which.value || null);
		}, {done: 'The attempt is recorded; its result is below.'}));
	const sending = () => {
		if (!server || !status) return h('p', {class: 'muted'}, 'This site cannot send to Crossref. Upload the file in Crossref’s administration tool.');
		if (!ctx.roles.includes('manager')) return h('p', {class: 'muted'}, 'Only a manager sends deposits.');
		if (!status.test && !status.live) {
			return h('p', {class: 'muted'}, 'To send from here, whoever runs the server adds the Crossref account to its settings file (docs/crossref.md).');
		}
		return [
			h('p', {class: 'muted'}, status.site ? `Sent files point readers to ${status.site}`
				: 'The server has no public address yet: “crossref.site” must be set in its settings file.'),
			h('div', {class: 'actions'},
				status.test && h('button', {type: 'button', class: 'quiet', onclick: () => send('test')}, 'Send to the test system'),
				status.live && h('button', {type: 'button', onclick: () => send('live')}, 'Send to Crossref')),
		];
	};
	const last = ctx.memory.deposit;
	return [
		h('h2', {}, 'Deposit'),
		field('What to include', which),
		field('Web address of the public pages (for the downloaded file)', site),
		h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: download}, 'Check and download the deposit file')),
		result,
		sending(),
		last && h('div', {class: last.outcome === 'received' ? 'note' : 'alert'},
			h('p', {}, `${plural(last.count, 'record')}. ${OUTCOME[last.outcome]}`),
			h('p', {class: 'prose', dir: 'auto'}, last.answer), remarks(last)),
	];
}

function history(ctx, deposits, server) {
	if (!ctx.roles.includes('manager') || !deposits.length) return null;
	const sorted = [...deposits].sort((a, b) => b.sent_at - a.sent_at);
	return [h('h2', {}, `Sent from here: ${sorted.length}`),
		h('ul', {class: 'rows'}, sorted.slice(0, AT_ONCE).map((d) => h('li', {},
			h('p', {}, h('strong', {}, `${day(d.sent_at)}, ${SYSTEM[d.system]}: `), OUTCOME[d.outcome]),
			h('p', {class: 'muted'}, `${plural(d.items.length, 'record')}. Batch ${d.batch_id}.`),
			d.answer && h('details', {}, h('summary', {}, 'Crossref’s first answer'),
				h('p', {class: 'prose', dir: 'auto'}, d.answer)),
			d.report && [h('p', {}, counts(d.report)), h('details', {},
				h('summary', {}, `Crossref’s report, asked ${day(d.checked_at)}`),
				h('p', {class: 'prose', dir: 'ltr'}, d.report))],
			server && h('button', {type: 'button', class: 'quiet', 'aria-label': `Ask for the result of ${d.batch_id}`,
				onclick: () => ctx.attempt(() => server.check(d.id), {done: 'Crossref’s report is shown below the deposit.'})},
			'Ask Crossref for the result'))))];
}

/** Preprints: their DOIs, and a deposit file of their own */
function preprintPart(ctx, data, server, status) {
	const {preprints, versions, links, rules} = data;
	if (!versions.length) return null;
	const without = versions.filter((v) => !v.doi);
	const may = ctx.roles.includes('manager') && rules?.prefix;
	const key = `pj.site.${ctx.journal.id}`;
	const site = h('input', {type: 'text', value: status?.site ?? remember(key), placeholder: 'https://your-journal.org/'});
	const result = h('div', {});
	const download = () => ctx.attempt(async () => {
		let base = site.value.trim();
		if (!base) throw new Error('type the web address of your public pages');
		if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
		if (!base.endsWith('/')) base += '/';
		site.value = base;
		if (!status?.site) remember(key, base);
		const made = preprintXml({journal: ctx.journal, preprints, versions, articles: data.articles, settings: rules},
			base, {depositor: rules?.depositor_name, email: rules?.depositor_email, registrant: rules?.registrant});
		save(made.xml, 'application/xml', 'crossref-preprints.xml');
		result.replaceChildren(...[h('p', {}, `${plural(made.count, 'record')} in the file.`), remarks(made)]
			.flat(Infinity).filter(Boolean));
	}, {stay: true, done: 'File created. Nothing has been sent.'});
	const send = (system) => ctx.confirm(
		system === 'live' ? 'Send the preprints to Crossref? This registers or updates these DOIs publicly.'
			: 'Send the preprints to Crossref’s test system? Nothing there is public or permanent.',
		'Send', () => ctx.attempt(async () => {
			ctx.memory.deposit = null;
			ctx.memory.deposit = await server.send(system, null, 'preprints');
		}, {done: 'The attempt is recorded; its result is shown on this page.'}));
	return [h('h2', {}, 'Preprints'),
		h('p', {class: 'muted'}, 'Crossref takes preprints apart from journal articles. Send them again after a withdrawal, and after the article is published and has a DOI, so that Crossref is told.'),
		without.length > 0 && [h('p', {}, `Preprint versions without a DOI: ${without.length}`),
			h('ul', {class: 'rows'}, without.slice(0, AT_ONCE).map((v) => {
				const link = links.find((l) => l.preprint_id === v.preprint_id);
				const title = `${v.title}, preprint version ${v.number}`;
				return h('li', {dir: 'auto'}, `${title} `, may && link && h('button', {type: 'button', class: 'quiet',
					'aria-label': `Assign DOI: ${title}`, onclick: () => ctx.confirm(
						`Give “${title}” a DOI under ${rules.prefix}? A DOI is permanent: it cannot be changed or taken away.`,
						'Assign DOI', () => ctx.attempt(() => ctx.store.rpc('assign_preprint_doi',
							{p_submission: link.submission_id, p_number: v.number}), {done: 'DOI assigned.'}))}, 'Assign DOI'));
			}))],
		field('Web address of the public pages (for the preprint file)', site),
		h('p', {}, h('button', {type: 'button', class: 'quiet', onclick: download},
			'Check and download the preprint deposit file')),
		result,
		server && status && ctx.roles.includes('manager') && h('div', {class: 'actions'},
			status.test && h('button', {type: 'button', class: 'quiet', onclick: () => send('test')},
				'Send preprints to the test system'),
			status.live && h('button', {type: 'button', class: 'quiet', onclick: () => send('live')},
				'Send preprints to Crossref'))];
}

/** One funder a line: name | ROR or Funder Registry address | award numbers */
export const readFunders = (text) => text.split('\n').map((line) => line.split('|').map((x) => x.trim()))
	.filter((parts) => parts.some(Boolean))
	.map(([name, id = '', awards = '']) => {
		const numbers = awards.split(';').map((x) => x.trim()).filter(Boolean);
		return {name, ...(id && {id}), ...(numbers.length && {awards: numbers})};
	});
const writeFunders = (list) => list.map((f) => [f.name, f.id ?? '', (f.awards ?? []).join('; ')]
	.join(' | ').replace(/( \| )+$/, '')).join('\n');

/** A list of articles with the boxes for the one chosen */
function chooser(ctx, label, memory, articles, view) {
	const holder = h('div', {});
	const select = h('select', {onchange: () => {
		ctx.memory[memory] = select.value;
		draw();
	}}, h('option', {value: ''}, 'Choose an article'),
	articles.map((a) => h('option', {value: a.submission_id}, a.title)));
	const draw = () => {
		const article = articles.find((a) => a.submission_id === select.value);
		holder.replaceChildren(...article ? [view(article)].flat(Infinity).filter(Boolean) : []);
	};
	select.value = articles.some((a) => a.submission_id === ctx.memory[memory]) ? ctx.memory[memory] : '';
	draw();
	return [field(label, select), holder];
}

function fundersPart(ctx, data) {
	return [h('h2', {}, 'Funders for the deposit'),
		h('p', {class: 'muted'}, 'Crossref takes funders by name. They are recorded here from what the article states; the published funding statement is not changed.'),
		chooser(ctx, 'Article whose funders to record', 'fundersArticle', data.articles, (article) => {
			const kept = data.funders.find((f) => f.submission_id === article.submission_id)?.funders ?? [];
			const box = h('textarea', {name: 'funders', rows: 4, maxlength: 12000, dir: 'auto', value: writeFunders(kept)});
			const form = h('form', {onsubmit: (event) => {
				event.preventDefault();
				ctx.attempt(() => ctx.store.rpc('save_funders', {p_submission: article.submission_id,
					p_funders: JSON.stringify(readFunders(box.value))}), {done: 'Funders saved.'});
			}},
				h('p', {class: 'prose', dir: 'auto'}, `Funding statement: ${article.funding || 'none recorded'}`),
				field('Funders', box,
					'One a line: name | ROR or Funder Registry address | award numbers, separated by semicolons. Only the name is needed. Empty removes them.'),
				h('button', {type: 'submit', class: 'quiet'}, 'Save funders'));
			return form;
		})];
}

function referencePart(ctx, data, server) {
	if (!data.rules?.lookup_references) return null;
	const top = [h('h2', {}, 'Reference DOIs')];
	const without = (article) => {
		const saved = new Set(data.saved.filter((r) => r.submission_id === article.submission_id).map((r) => r.reference_id));
		return (article.full_text?.references ?? []).filter((r) => !r.doi && !saved.has(r.id)).length;
	};
	const listed = data.articles.filter((a) => a.full_text?.references?.length);
	if (!listed.length) return [...top, empty('No published article has a reference list.')];
	return [...top,
		h('p', {class: 'muted'}, 'A search sends the words of the references that have no DOI to Crossref, ten at a time. Suggestions can be wrong: open each one and compare before saving it. Saved DOIs go into the deposit; the published article is not changed.'),
		chooser(ctx, 'Article whose references to search', 'lookupArticle', listed, (article) => {
			const id = article.submission_id;
			const saved = data.saved.filter((r) => r.submission_id === id);
			const search = ctx.memory.search?.id === id ? ctx.memory.search : null;
			const run = (from) => ctx.attempt(async () => {
				ctx.memory.search = {id, ...await server.lookup(id, from)};
			}, {done: 'Search finished. Nothing has been saved.'});
			const text = (reference) => article.full_text.references.find((r) => r.id === reference)?.text ?? reference;
			const open = (search?.found ?? []).filter((f) => !saved.some((r) => r.reference_id === f.reference));
			return [
				h('p', {}, `${plural(without(article), 'reference')} without a DOI.`),
				server ? h('button', {type: 'button', class: 'quiet', disabled: !without(article), onclick: () => run(0)},
					'Search Crossref') : h('p', {class: 'muted'}, 'Searching needs the journal’s own server.'),
				search?.problem && h('p', {class: 'late'}, search.problem),
				h('ul', {class: 'rows'}, open.map((f) => h('li', {},
					h('p', {class: 'prose', dir: 'auto'}, f.text),
					f.candidates.length === 0 && h('p', {class: 'muted'}, 'Nothing was suggested.'),
					h('ul', {}, f.candidates.map((c) => h('li', {dir: 'auto'},
						`${[c.authors, c.title, c.journal, c.year].filter(Boolean).join('. ')}. `,
						h('a', {href: `https://doi.org/${c.doi}`, target: '_blank', rel: 'noopener noreferrer'}, c.doi), ' ',
						h('button', {type: 'button', class: 'quiet', 'aria-label': `Save DOI ${c.doi} for reference ${f.reference}`,
							onclick: () => ctx.confirm(
								`Save ${c.doi} as the DOI of this reference? “${text(f.reference)}”`, 'Save DOI',
								() => ctx.attempt(() => ctx.store.rpc('confirm_reference_doi',
									{p_submission: id, p_reference: f.reference, p_doi: c.doi}), {done: 'DOI saved.'}))},
						'Save this DOI'))))))),
				search?.next !== null && search?.next !== undefined && h('button', {type: 'button', class: 'quiet',
					// Saved references leave the list, so the next ones start earlier
					onclick: () => run(Math.max(0, search.next - saved.filter((r) => search.found.some((f) => f.reference === r.reference_id)).length))},
				'Search the next references'),
				saved.length > 0 && [h('h3', {}, 'Confirmed'), h('ul', {class: 'rows'}, saved.map((r) => h('li', {dir: 'auto'},
					`${text(r.reference_id)} ${r.doi} `,
					h('button', {type: 'button', class: 'quiet', 'aria-label': `Remove DOI of reference ${r.reference_id}`,
						onclick: () => ctx.attempt(() => ctx.store.rpc('confirm_reference_doi',
							{p_submission: id, p_reference: r.reference_id, p_doi: null}), {done: 'DOI removed.'})}, 'Remove'))))],
			];
		})];
}

export async function crossrefPage(ctx) {
	const {journal} = ctx;
	const [articles, notices, [rules], funders, saved, deposits, preprints, versions, links] = await Promise.all([
		ctx.store.select('articles', {journal_id: journal.id}), ctx.store.select('article_notices'),
		ctx.store.select('doi_settings', {journal_id: journal.id}), ctx.store.select('deposit_funders'),
		ctx.store.select('reference_dois'),
		ctx.roles.includes('manager') ? ctx.store.select('crossref_deposits', {journal_id: journal.id}) : [],
		ctx.store.select('preprints', {journal_id: journal.id}), ctx.store.select('preprint_versions'),
		ctx.store.select('preprint_links')]);
	articles.sort((a, b) => b.published_at - a.published_at);
	notices.sort((a, b) => a.published_at - b.published_at);
	const server = ctx.accounts?.crossref;
	// The rest of the page works if the server cannot say what it can send
	const status = server ? await server.status().catch(() => null) : null;
	const data = {articles, notices, rules, funders, saved, preprints, versions, links};
	const top = [h('h1', {}, 'DOIs and Crossref'), tabs('#/editor/crossref'), settingsForm(ctx, rules)];
	if (!articles.length) {
		return [...top, empty('DOIs and deposits of articles appear here once an article is published.'),
			preprintPart(ctx, data, server, status), history(ctx, deposits, server)];
	}
	return [...top, lacking(ctx, rules, articles, notices), deposit(ctx, data, server, status),
		preprintPart(ctx, data, server, status), history(ctx, deposits, server), fundersPart(ctx, data),
		referencePart(ctx, data, server)];
}
