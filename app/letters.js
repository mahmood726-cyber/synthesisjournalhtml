// Decision letters: the standard wording, the journal's own, and filling in the
// manuscript's number. No browser needed.
//
// A title is never filled in. The letter is e-mailed to every address the
// submitter listed, and until an address is confirmed it must be sent nothing the
// submitter wrote (see docs/security-review-2026-11-28.md).

export const STANDARD_LETTERS = {
	accept: `Dear authors,

We are pleased to accept your manuscript {number} for publication in {journal}.

We will be in touch if anything is needed to prepare it. Please do not submit it elsewhere.

With thanks for choosing {journal},
The editors`,
	revisions: `Dear authors,

Thank you for sending your manuscript {number} to {journal}. We would like to consider a revised version.

In your reply, please answer each of the reviewers’ comments and the points that follow: say what you changed, or why you did not.

[Editor’s points]

A request for revisions is not a promise of acceptance.

The editors`,
	reject: `Dear authors,

Thank you for sending your manuscript {number} to {journal}. We are sorry that we cannot publish it.

[Main reasons]

We hope the comments are useful, and wish you well with the work.

The editors`,
};

export const LETTER_NAMES = {accept: 'Letter accepting a manuscript', revisions: 'Letter asking for revisions',
	reject: 'Letter declining a manuscript'};

/** The journal's wording for a decision, or the standard one */
export const wordingFor = (templates, decision) =>
	templates.find((t) => t.decision === decision)?.body ?? STANDARD_LETTERS[decision] ?? '';

/** Fills in {number} and {journal}; anything else is left as written */
export function fillLetter(template, {number, journal}) {
	const known = {number: number ?? '(not numbered)', journal};
	return String(template ?? '').replace(/\{(number|journal)\}/g, (whole, key) => String(known[key] ?? ''));
}

/** Words left in square brackets for the editor to replace */
/**
 * Where the reader of a message sent by hand can act on it: the address the server
 * was set up with, the address this app is served from where others can reach it,
 * or the website address typed on the settings page. '' where none is known.
 */
export function journalLink({address, served, here, site}) {
	const app = (base) => `${base.replace(/\/?$/, '/')}#/todo`;
	if (address) return app(address);
	// A service others sign in to, reached by a name that is not this computer's own
	if (served && /^https?:$/.test(here.protocol) && !/^(localhost|127\.|\[::1\])/.test(here.hostname)) {
		return `${here.origin}${here.pathname}#/todo`;
	}
	return site ?? '';
}

/** A message as a person sends it, signed off as the automatic sending signs it */
export const handSent = (body, journal, link) => `${body}\n\n${journal}${link ? `\n${link}` : ''}\n`;

export const unfinished = (letter) => String(letter ?? '').match(/\[(Editor’s points|Main reasons)\]/)?.[0] ?? null;
