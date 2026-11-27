import {h} from '../ui.js';

export const KIND = {manuscript: 'Manuscript', anonymised_manuscript: 'Manuscript with names removed',
	published: 'Published file'};
const NAMES = {manuscript: 'manuscript', anonymised_manuscript: 'manuscript-names-removed',
	published: 'published-article'};
export const TYPES = {
	pdf: 'application/pdf',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	odt: 'application/vnd.oasis.opendocument.text',
	rtf: 'application/rtf',
	txt: 'text/plain',
};
export const ACCEPT = Object.keys(TYPES).map((e) => `.${e}`).join(',');

/** Download buttons for the files this person is allowed to see */
export function fileList(ctx, files) {
	if (!files.length) return h('p', {class: 'muted'}, 'No files you can open.');
	const versions = new Set(files.map((f) => f.round)).size > 1;
	const ordered = [...files].sort((a, b) => b.round - a.round || a.kind.localeCompare(b.kind));
	return h('ul', {class: 'files'}, ordered.map((file) => {
		const version = versions ? ` (version ${file.round})` : '';
		const suffix = file.round > 1 ? `-v${file.round}` : '';
		return h('li', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
			const bytes = await ctx.store.download(file.storage_path);
			const url = URL.createObjectURL(new Blob([bytes], {type: TYPES[file.extension]}));
			// A neutral name: the person's own file name could identify them
			const link = h('a', {href: url, download: `${NAMES[file.kind]}${suffix}.${file.extension}`});
			document.body.append(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		}, {stay: true})}, `Download: ${KIND[file.kind]}${version}`));
	}));
}

/** Registers a file with the journal, then stores its contents */
export async function addFile(store, submission, kind, file) {
	const {bytes, extension} = await readFile(file);
	const path = await store.rpc('add_file',
		{p_submission: submission, p_kind: kind, p_extension: extension});
	await store.upload(path, bytes);
}

/** Refuses a file before anything is saved */
export async function readFile(file) {
	if (!file?.name) throw new Error('choose a file first');
	const extension = file.name.split('.').pop().toLowerCase();
	if (!(extension in TYPES)) throw new Error('use a PDF, Word (.docx), ODT, RTF or text file');
	const bytes = new Uint8Array(await file.arrayBuffer());
	if (!bytes.length) throw new Error('the file is empty');
	if (bytes.length > 5 * 1024 * 1024) throw new Error('the file is larger than 5 MB');
	if (!looksLike(bytes, extension)) {
		throw new Error(`this file does not look like a real ${extension.toUpperCase()} file`);
	}
	return {bytes, extension};
}

// The first bytes each type begins with. A hosted store should check these too.
const STARTS = {pdf: '%PDF-', docx: 'PK', odt: 'PK', rtf: '{\\rtf'};
export function looksLike(bytes, extension) {
	const start = STARTS[extension];
	if (!start) return !bytes.subarray(0, 4000).includes(0);
	return [...start].every((c, i) => bytes[i] === c.charCodeAt(0));
}
