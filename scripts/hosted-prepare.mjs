// Copies the database rules to where the Supabase command line looks for them.
// db/migrations stays the only place they are edited.
import {readdir, mkdir, rm, copyFile} from 'node:fs/promises';

const from = new URL('../db/migrations/', import.meta.url);
const to = new URL('../supabase/migrations/', import.meta.url);

await rm(to, {recursive: true, force: true});
await mkdir(to, {recursive: true});
const names = (await readdir(from)).filter((n) => n.endsWith('.sql')).sort();
for (const name of names) {
	const parts = /^(\d{4})_([a-z0-9_]+\.sql)$/.exec(name);
	if (!parts) throw new Error(`unexpected migration name: ${name}`);
	// A fixed date keeps each file's version the same on every computer
	await copyFile(new URL(name, from), new URL(`2026010100${parts[1]}_${parts[2]}`, to));
}
console.log(`${names.length} migrations copied to supabase/migrations`);
