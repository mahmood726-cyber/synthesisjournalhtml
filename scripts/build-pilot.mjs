// Static, fictional journal prototype. No hosted credentials, server data, or real
// manuscripts are copied. The actual PlainJournal workflow runs in browser storage.
import {cp, mkdir, readFile, readdir, writeFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.resolve(process.argv[2] ?? 'pilot-dist');
if (await stat(out).then(() => true, () => false)) {
    if ((await readdir(out)).length) throw new Error('Choose a new or empty output directory.');
}
await mkdir(out, {recursive: true});
const from = (...parts) => path.join(root, ...parts);
const to = (...parts) => path.join(out, ...parts);
const copy = (src, dst) => cp(from(...src), to(...dst), {recursive: true});
await copy(['pilot','index.html'], ['index.html']);
await copy(['pilot','pilot.css'], ['pilot.css']);
await copy(['app'], ['app']);
await copy(['db','migrations'], ['db','migrations']);
await copy(['db','local','hosted-shim.sql'], ['db','local','hosted-shim.sql']);
await writeFile(to('db','migrations.json'), JSON.stringify((await readdir(from('db','migrations'))).filter(n => n.endsWith('.sql')).sort()));
await copy(['node_modules','@electric-sql','pglite','dist'], ['vendor','pglite']);
await copy(['node_modules','@electric-sql','pglite','LICENSE'], ['vendor','pglite','LICENSE']);
await copy(['LICENSE'], ['PLAINJOURNAL-LICENSE']);
const update = async (file, edit) => {
    const before = await readFile(to('app',file),'utf8');
    const after = edit(before);
    if (before === after) throw new Error('Expected pilot marker not found: ' + file);
    await writeFile(to('app',file),after);
};
await update('index.html', s => s.replace('<title>plainjournal demo</title>', '<meta name="robots" content="noindex,nofollow"><title>PlainJournal · fictional editorial sandbox</title>')
    .replace('Demo with invented people. Everything stays in this browser.', 'PILOT ONLY: invented articles and people. Never enter real manuscripts or personal information. Everything stays in this browser.')
    .replace('<span class="brand">plainjournal</span>', '<a class="brand" href="/">← Pilot overview</a>'));
await update('main.js', s => s.replace("const DATA = 'plainjournal-demo';", "const DATA = 'plainjournal-africa-pilot';")
    .replace("saved('person', PEOPLE[0].id)", "saved('person', '')"));
await update('demo-data.js', s => s.replaceAll('Journal of Imagined Medicine', 'African Evidence Synthesis Journal (fictional sandbox)'));
console.log('Fictional pilot built:', out);
