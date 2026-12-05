// The small things that make a journal site feel finished: an icon of its own in
// the browser tab, the ORCID mark beside an author, the time to read, a way back
// to the top. Plain HTML and CSS: a published site runs no scripts.

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * An icon in the journal's colour with its first letter, as a data address.
 * @param {object} journal  the record: name, and about.colour where one is chosen
 */
export function faviconOf(journal) {
	const first = ([...String(journal.name ?? '').trim()][0] ?? 'J').toUpperCase();
	const letter = /^[\p{L}\p{N}]$/u.test(first) ? first : 'J';
	const colour = /^#[0-9a-f]{6}$/i.test(journal.about?.colour ?? '') ? journal.about.colour : '#0b5963';
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${colour}"/>` +
		`<text x="32" y="45" font-family="Georgia,serif" font-size="40" font-weight="700" text-anchor="middle" fill="#fff">${escape(letter)}</text></svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The ORCID mark, for a link whose words are said only to screen readers */
export const ORCID_MARK = '<svg class="orcid-mark" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><circle cx="128" cy="128" r="128" fill="#a6ce39"/>' +
	'<path fill="#fff" d="M86.3 186.2H70.9V79.1h15.4v107.1zM108.9 79.1h41.6c39.6 0 57 28.3 57 53.6 0 27.5-21.5 53.6-56.8 53.6h-41.8V79.1zm15.4 93.3h24.5c34.9 0 42.9-26.5 42.9-39.7 0-21.5-13.7-39.7-43.7-39.7h-23.7v79.4zM88.7 56.8c0 5.5-4.5 10.1-10.1 10.1s-10.1-4.6-10.1-10.1c0-5.6 4.5-10.1 10.1-10.1s10.1 4.6 10.1 10.1z"/></svg>';

export const DETAIL_CSS = `
.orcid{display:inline-block;margin-inline-start:.05rem;padding:.25rem;margin-block:-.25rem;line-height:0;vertical-align:-.4em;text-decoration:none}
.orcid-mark{width:1.05rem;height:1.05rem}
.ft-full{margin:.35rem 0 0;font:.82rem/1.3 var(--sans);text-align:end}
.readtime{margin-inline-start:.35rem}
.to-top{display:inline-block;margin-block:2rem 0;font:600 .85rem/1 var(--sans);text-decoration:none;border:1px solid var(--rule);border-radius:999px;padding:.55rem .95rem}
.to-top:hover{background:var(--mist);border-color:var(--deep)}
@media print{.to-top,.ft-full,.orcid{display:none}}
`;
