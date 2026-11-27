// Articles grouped into issues by the volume and issue numbers they carry. Used
// by the journal's pages in the app and by the plain public website.

/** Sorts "10" after "9", and copes with numbers such as "3-4" */
const order = new Intl.Collator('en', {numeric: true}).compare;

export function issueName({volume, number, title}) {
	const numbers = [volume && `Volume ${volume}`, number && `issue ${number}`].filter(Boolean).join(', ')
		.replace(/^issue/, 'Issue');
	return [numbers, title].filter(Boolean).join(': ');
}

/**
 * @returns {{volume: string, number: string, title: string, description: string,
 *   articles: object[]}[]} newest issue first; articles without numbers are left out
 */
export function issuesOf(articles, notes = []) {
	const found = new Map();
	for (const article of articles) {
		const volume = article.volume ?? '';
		const number = article.issue ?? '';
		if (!volume && !number) continue;
		const key = JSON.stringify([volume, number]);
		if (!found.has(key)) {
			const note = notes.find((n) => n.volume === volume && n.number === number);
			found.set(key, {volume, number, title: note?.title ?? '', description: note?.description ?? '', articles: []});
		}
		found.get(key).articles.push(article);
	}
	for (const issue of found.values()) {
		// In page order where there are pages, otherwise by date
		issue.articles.sort((a, b) => order(a.first_page ?? '', b.first_page ?? '') || a.published_at - b.published_at);
	}
	return [...found.values()].sort((a, b) => order(b.volume, a.volume) || order(b.number, a.number));
}

/** A part of a web address for one issue */
export const issueSlug = ({volume, number}) => [volume && `v${volume}`, number && `n${number}`]
	.filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'issue';
