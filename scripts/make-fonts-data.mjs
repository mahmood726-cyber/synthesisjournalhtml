// Writes app/fonts-data.js from the font files in app/fonts, so that a site built in
// a browser can carry the fonts without reading files. Run after changing a font:
//   node scripts/make-fonts-data.mjs
// A test checks that the two agree.
import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const folder = fileURLToPath(new URL('../app/fonts/', import.meta.url));
const NAMES = ['SourceSerif4-Roman.woff', 'SourceSerif4-Italic.woff', 'Inter.woff', 'NotoNaskhArabic.woff2'];
const lines = [];
for (const name of NAMES) lines.push(`\t${JSON.stringify(name)}: ${JSON.stringify((await readFile(path.join(folder, name))).toString('base64'))},`);
const source = `// Made by scripts/make-fonts-data.mjs from the files in app/fonts: do not edit.
// Source Serif 4 (Adobe) and Inter (Rasmus Andersson), both under the SIL Open Font
// License 1.1 (see app/fonts/LICENSE-*), subset to Latin, Greek and the signs a
// results section uses, with the weight axis narrowed to 400 to 700. Noto Naskh Arabic
// (The Noto Project Authors, same licence) is the Arabic-script subset, loaded by a page only
// when it holds Arabic letters.
const DATA = {
${lines.join('\n')}
};

/** The font files a published site carries, by their names under fonts/ */
export function fontFiles() {
	return new Map(Object.entries(DATA).map(([name, base64]) => {
		const binary = atob(base64);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return [name, bytes];
	}));
}

export const FONT_NAMES = Object.keys(DATA);
`;
await writeFile(fileURLToPath(new URL('../app/fonts-data.js', import.meta.url)), source);
console.log('written', source.length, 'characters');
