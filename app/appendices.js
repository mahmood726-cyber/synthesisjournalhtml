// What the files attached beside a manuscript are called, and the reporting
// checklists a section may require. The database holds the same kinds of file and
// the same guidelines (db/migrations/0037_appendices.sql). No browser needed.
//
// No checklist's wording is held here. Authors fill in the guideline's own file,
// from its own website, and attach it.

/** [key, name, what it is for, where the guideline publishes its checklist] */
export const CHECKLISTS = [
	['consort', 'CONSORT', 'randomised trials', 'https://www.consort-spirit.org/'],
	['prisma', 'PRISMA', 'systematic reviews', 'https://www.prisma-statement.org/prisma-2020-checklist'],
	['strobe', 'STROBE', 'observational studies', 'https://www.strobe-statement.org/checklists/'],
	['care', 'CARE', 'case reports', 'https://www.care-statement.org/checklist'],
];
export const checklistOf = (key) => CHECKLISTS.find(([k]) => k === key) ?? null;

export const MOST_APPENDICES = 10;
export const MOST_APPENDIX_BYTES = 5 * 1024 * 1024;

/**
 * A published article's appendices, each with its number and the name its file
 * goes by: appendices and checklists are counted apart.
 * @param {object[]|null|undefined} list  in the order they are published
 * @returns {object[]} each as given, with {kind, number, file}
 */
export function numbered(list) {
	const count = {appendix: 0, checklist: 0};
	return (list ?? []).map((item) => {
		const kind = item.checklist ? 'checklist' : 'appendix';
		count[kind] += 1;
		return {...item, kind, number: count[kind], file: `${kind}-${count[kind]}.${item.extension}`};
	});
}

/** The English name: “Appendix 2”, “Checklist 1” */
export const appendixName = (item) => `${item.kind === 'checklist' ? 'Checklist' : 'Appendix'} ${item.number}`;

/** “12 KB”, “1.4 MB”; nothing where the size is not recorded */
export function sizeOf(bytes) {
	if (!(bytes > 0)) return '';
	return bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
