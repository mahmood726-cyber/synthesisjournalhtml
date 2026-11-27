import {h} from '../ui.js';

const KIND = {manuscript: 'Manuscript', anonymised_manuscript: 'Manuscript with names removed'};

/** Download buttons for the files this person is allowed to see */
export function fileList(ctx, files) {
	if (!files.length) return h('p', {class: 'muted'}, 'No files you can open.');
	return h('ul', {class: 'files'}, files.map((file) =>
		h('li', {}, h('button', {type: 'button', class: 'quiet', onclick: () => ctx.attempt(async () => {
			const bytes = await ctx.store.download(file.storage_path);
			const url = URL.createObjectURL(new Blob([bytes]));
			const link = h('a', {href: url, download: `${file.kind}.txt`});
			document.body.append(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		}, {stay: true})}, `Download: ${KIND[file.kind]}`))));
}

/** Registers a file with the journal, then stores its contents */
export async function addFile(store, submission, kind, file) {
	const bytes = new Uint8Array(await file.arrayBuffer());
	if (!bytes.length) throw new Error('the file is empty');
	if (bytes.length > 5 * 1024 * 1024) throw new Error('the file is larger than 5 MB');
	const path = await store.rpc('add_file', {p_submission: submission, p_kind: kind});
	await store.upload(path, bytes);
}
