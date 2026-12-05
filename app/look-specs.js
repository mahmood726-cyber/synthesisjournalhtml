// Twenty-eight looks for medical journals, each a different combination of the parts in
// look-kit.js and a cover with its own motif. Nothing here describes any article: the
// covers are drawn from shapes and the journal's own name, volume, number and month.

const MAST_WORDS = {
	bar: 'a small nameplate with the menu beside it', stack: 'a large nameplate over a ruled menu', centred: 'a centred title-page head',
	banner: 'the journal’s colour as a banner', slab: 'a tall slab of colour with the menu in two columns', poster: 'a nameplate too large to miss', split: 'the name on one side and the issue and menu on the other',
	tabs: 'the menu as folder tabs', ticker: 'a slim bar of colour', board: 'the menu as a board of squares', pills: 'a quiet name over a row of pills',
	rail: 'the name and menu in a column at the left', 'rail-end': 'the name and menu in a column at the right',
};
const LIST_WORDS = {
	rows: 'contents in plain rows', table: 'contents as the rows of a table with pages in a column', timeline: 'articles set down a line of dates',
	authors: 'each entry with its authors on the left', essay: 'unhurried entries parted by short rules', columns: 'close-set columns of short entries',
	tabs: 'entries marked by a thick tab at the edge', thumbs: 'a picture beside each entry', index: 'a dense index of titles',
	grid: 'a grid of entries under one lead article',
};
const MOTIF_WORDS = {
	ecg: 'a heart trace', wayfinding: 'hospital signs', capsules: 'a tray of capsules', chart: 'a dose-response curve', forest: 'a forest plot',
	slide: 'a microscope field', helix: 'a double helix', flow: 'a trial flow diagram', cells: 'a field of cells', label: 'a dispensing label',
	heat: 'a heat map', plate: 'an anatomical plate', spiral: 'a spirometer spiral', pulse: 'a pulse of rings',
};

/** [id, name, colour, hue, tint, faces, mast, list, head, rule, radius, cover gen, tone, place] */
const ROWS = [
	['casenotes', 'Case notes', 'green', 315, 0.14, 'charter', 'bar', 'rows', 'ruled', 'thin', '0', 'ecg', 'light', 'top'],
	['wardround', 'Ward round', 'blue', 205, 0.15, 'candara', 'tabs', 'thumbs', 'plain', 'thin', '0', 'wayfinding', 'light', 'top'],
	['lightbox', 'Light box', 'slate', 218, 0.08, 'segoe', 'ticker', 'columns', 'bar', 'thin', '.3rem', 'ecg', 'dark', 'band'],
	['formulary', 'Formulary', 'ochre', 42, 0.16, 'garamond', 'stack', 'index', 'boxed', 'hair', '0', 'capsules', 'light', 'top'],
	['pharmacopoeia', 'Pharmacopoeia', 'burgundy', 30, 0.22, 'palatino', 'centred', 'essay', 'ruled', 'double', '0', 'capsules', 'dark', 'centre'],
	['doseresponse', 'Dose-response', 'teal', 178, 0.16, 'cambria', 'split', 'timeline', 'tinted', 'thin', '.5rem', 'chart', 'light', 'bottom'],
	['forestplot', 'Forest plot', 'slate', 245, 0.12, 'typewriter', 'tabs', 'table', 'plain', 'thin', '.25rem', 'forest', 'light', 'top'],
	['metaanalysis', 'Meta-analysis', 'navy', 200, 0.1, 'condensed', 'rail-end', 'rows', 'bar', 'thick', '0', 'forest', 'dark', 'band'],
	['histology', 'Histology', 'crimson', 330, 0.18, 'trebuchet', 'pills', 'thumbs', 'tinted', 'thin', '.6rem', 'slide', 'light', 'bottom'],
	['microscope', 'Microscope', 'plum', 265, 0.15, 'slab', 'banner', 'tabs', 'bar', 'thick', '.2rem', 'slide', 'dark', 'top'],
	['genome', 'Genome', 'teal', 175, 0.18, 'condensed', 'poster', 'grid', 'large', 'thick', '0', 'helix', 'light', 'top'],
	['sequence', 'Sequence', 'green', 130, 0.14, 'typewriter', 'stack', 'columns', 'plain', 'hair', '0', 'helix', 'dark', 'bottom'],
	['trialflow', 'Trial flow', 'blue', 195, 0.12, 'avenir', 'bar', 'timeline', 'ruled', 'thin', '.4rem', 'flow', 'light', 'top'],
	['protocol', 'Protocol', 'indigo', 225, 0.1, 'verdana', 'ticker', 'table', 'boxed', 'thin', '.3rem', 'flow', 'dark', 'band'],
	['specimen', 'Specimen', 'olive', 95, 0.16, 'garamond', 'centred', 'rows', 'tinted', 'thin', '.5rem', 'cells', 'light', 'centre'],
	['culture', 'Culture', 'green', 150, 0.2, 'candara', 'split', 'grid', 'plain', 'hair', '.4rem', 'cells', 'dark', 'top'],
	['prescription', 'Prescription', 'rust', 20, 0.12, 'verdana', 'tabs', 'index', 'boxed', 'dotted', '0', 'label', 'light', 'top'],
	['dispensary', 'Dispensary', 'ochre', 18, 0.1, 'avenir', 'board', 'rows', 'bar', 'thick', '0', 'label', 'dark', 'band'],
	['surveillance', 'Surveillance', 'crimson', 355, 0.14, 'segoe', 'banner', 'authors', 'ruled', 'thin', '0', 'heat', 'light', 'bottom'],
	['outbreak', 'Outbreak', 'burgundy', 5, 0.12, 'condensed', 'slab', 'columns', 'tinted', 'thin', '.3rem', 'heat', 'dark', 'top'],
	['anatomicalplate', 'Anatomical plate', 'rust', 25, 0.16, 'palatino', 'banner', 'essay', 'plain', 'double', '0', 'plate', 'light', 'centre'],
	['dissection', 'Dissection', 'plum', 300, 0.12, 'slab', 'stack', 'thumbs', 'bar', 'thin', '.2rem', 'plate', 'dark', 'bottom'],
	['spirometry', 'Spirometry', 'teal', 185, 0.16, 'cambria', 'pills', 'grid', 'ruled', 'thin', '.7rem', 'spiral', 'light', 'top'],
	['cochlea', 'Cochlea', 'indigo', 280, 0.14, 'garamond', 'poster', 'rows', 'boxed', 'thick', '0', 'spiral', 'dark', 'top'],
	['pulse', 'Pulse', 'crimson', 340, 0.18, 'trebuchet', 'bar', 'authors', 'large', 'thin', '.4rem', 'pulse', 'light', 'top'],
	['triage', 'Triage', 'ochre', 55, 0.16, 'segoe', 'rail', 'index', 'plain', 'thin', '0', 'pulse', 'dark', 'band'],
	['clinicsignage', 'Clinic signage', 'navy', 208, 0.2, 'condensed', 'board', 'table', 'tinted', 'thick', '0', 'wayfinding', 'dark', 'top'],
	['bedside', 'Bedside', 'green', 160, 0.1, 'charter', 'split', 'essay', 'bar', 'thin', '.3rem', 'chart', 'dark', 'bottom'],
];

export const SPECS = ROWS.map(([id, name, colour, hue, tint, faces, mast, list, head, rule, radius, gen, tone, place]) => ({
	id, name, colour, hue, tint, faces, mast, list, head, rule, radius, cover: {gen, tone, place},
	words: `${MAST_WORDS[mast][0].toUpperCase()}${MAST_WORDS[mast].slice(1)}, ${LIST_WORDS[list]}, and covers drawn from ${MOTIF_WORDS[gen]}.`,
}));

export const SPEC_BY_ID = Object.fromEntries(SPECS.map((s) => [s.id, s]));

/** What the choice of a look needs of each: its name, words and suggested colour */
export const SPEC_LOOKS = Object.fromEntries(SPECS.map(({id, name, words, colour}) => [id, {name, colour, words}]));
