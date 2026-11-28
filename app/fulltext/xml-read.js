// A small XML reader for the parts of a Word file, the same in the browser and in
// Node. It refuses document type declarations altogether, so there are no entities
// to expand and nothing outside the file can be asked for.

// Word files may use any prefix; elements are renamed to the usual ones
const PREFIX = new Map();
for (const [prefix, ...spaces] of [
	['w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
		'http://purl.oclc.org/ooxml/wordprocessingml/main'],
	['r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
		'http://purl.oclc.org/ooxml/officeDocument/relationships'],
	['wp', 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
		'http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing'],
	['a', 'http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'],
	['pic', 'http://schemas.openxmlformats.org/drawingml/2006/picture', 'http://purl.oclc.org/ooxml/drawingml/picture'],
	['m', 'http://schemas.openxmlformats.org/officeDocument/2006/math',
		'http://purl.oclc.org/ooxml/officeDocument/math'],
	['c', 'http://schemas.openxmlformats.org/drawingml/2006/chart', 'http://purl.oclc.org/ooxml/drawingml/chart'],
	['v', 'urn:schemas-microsoft-com:vml'],
	['o', 'urn:schemas-microsoft-com:office:office'],
	['mc', 'http://schemas.openxmlformats.org/markup-compatibility/2006'],
]) for (const space of spaces) PREFIX.set(space, prefix);

const NAMED = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\''};

const damaged = () => new Error('part of this Word file is damaged (its XML cannot be read)');

function decode(text) {
	if (!text.includes('&')) return text;
	return text.replace(/&(#x[0-9a-fA-F]{1,6};|#[0-9]{1,7};|[a-z]{2,4};)?/g, (whole, body) => {
		if (!body) throw damaged();
		const name = body.slice(0, -1);
		if (name[0] !== '#') {
			if (!Object.hasOwn(NAMED, name)) throw damaged();
			return NAMED[name];
		}
		const code = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
		if (code > 0x10ffff) throw damaged();
		return String.fromCodePoint(code);
	});
}

/** The text of a part, from its bytes */
export function xmlText(bytes) {
	const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
		: bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
	try {
		return new TextDecoder(wide, {fatal: true}).decode(bytes);
	} catch {
		throw damaged();
	}
}

/**
 * @param {string} source
 * @param {{nodes: number, depth?: number}} budget  how many elements and pieces of
 *   text may still be read; shared between the parts of one file
 * @returns {{name: string, attrs: object, children: Array}} the root element
 */
export function parseXml(source, budget = {nodes: 1_000_000}) {
	const deepest = budget.depth ?? 200;
	const root = {name: '', attrs: {}, children: []};
	const open = [{node: root, spaces: new Map(), written: ''}];
	const NAME = /[^\s/>"'=<]{1,200}/y;
	const ATTRIBUTE = /\s+([^\s/>"'=<]{1,200})\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
	const CLOSE = /\s*(\/?)>/y;
	const spend = () => {
		budget.nodes -= 1;
		if (budget.nodes < 0) throw new Error('this Word file is too large or complicated to read');
	};
	const addText = (text) => {
		if (open.length === 1) {
			if (text.trim()) throw damaged();
			return;
		}
		spend();
		open.at(-1).node.children.push(text);
	};
	let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
	const skipPast = (mark, from) => {
		const end = source.indexOf(mark, from);
		if (end < 0) throw damaged();
		return end;
	};
	while (at < source.length) {
		if (source[at] !== '<') {
			let end = source.indexOf('<', at);
			if (end < 0) end = source.length;
			addText(decode(source.slice(at, end)));
			at = end;
		} else if (source.startsWith('<?', at)) {
			at = skipPast('?>', at + 2) + 2;
		} else if (source.startsWith('<!--', at)) {
			at = skipPast('-->', at + 4) + 3;
		} else if (source.startsWith('<![CDATA[', at)) {
			const end = skipPast(']]>', at + 9);
			addText(source.slice(at + 9, end));
			at = end + 3;
		} else if (source.startsWith('<!', at)) {
			throw new Error('this file declares its own XML document type, which Word never does; it was refused');
		} else if (source.startsWith('</', at)) {
			const end = skipPast('>', at + 2);
			if (open.length === 1 || source.slice(at + 2, end).trim() !== open.at(-1).written) throw damaged();
			open.pop();
			at = end + 1;
		} else {
			NAME.lastIndex = at + 1;
			const written = NAME.exec(source)?.[0];
			if (!written) throw damaged();
			if (open.length === 1 && root.children.length) throw damaged();
			let next = NAME.lastIndex;
			const found = [];
			for (;;) {
				ATTRIBUTE.lastIndex = next;
				const match = ATTRIBUTE.exec(source);
				if (!match) break;
				found.push([match[1], decode(match[2] ?? match[3])]);
				if (found.length > 200) throw damaged();
				next = ATTRIBUTE.lastIndex;
			}
			CLOSE.lastIndex = next;
			const close = CLOSE.exec(source);
			if (!close) throw damaged();
			let spaces = open.at(-1).spaces;
			for (const [name, value] of found) {
				if (name === 'xmlns' || name.startsWith('xmlns:')) {
					if (spaces === open.at(-1).spaces) spaces = new Map(spaces);
					spaces.set(name.slice(6), value);
				}
			}
			const canonical = (name, attribute) => {
				const colon = name.indexOf(':');
				// An attribute without a prefix belongs to no namespace
				if (attribute && colon < 0) return name;
				const prefix = colon < 0 ? '' : name.slice(0, colon);
				const known = PREFIX.get(spaces.get(prefix));
				return known ? `${known}:${name.slice(colon + 1)}` : name;
			};
			// No prototype: an attribute may be called anything
			const attrs = Object.create(null);
			for (const [name, value] of found) attrs[canonical(name, true)] = value;
			spend();
			const node = {name: canonical(written, false), attrs, children: []};
			open.at(-1).node.children.push(node);
			if (!close[1]) {
				open.push({node, spaces, written});
				if (open.length > deepest) throw new Error('this Word file is nested too deeply to read');
			}
			at = CLOSE.lastIndex;
		}
	}
	if (open.length !== 1 || root.children.length !== 1) throw damaged();
	return root.children[0];
}

/** Child elements, optionally of one name */
export const elements = (node, name) => (node?.children ?? [])
	.filter((child) => typeof child !== 'string' && (!name || child.name === name));
/** The first child element of one name */
export const child = (node, name) => node?.children.find((c) => typeof c !== 'string' && c.name === name);
/** Every element below, in order, that has one of the names */
export function* below(node, ...names) {
	const waiting = [...elements(node)].reverse();
	while (waiting.length) {
		const next = waiting.pop();
		if (names.includes(next.name)) yield next;
		for (let i = next.children.length - 1; i >= 0; i -= 1) {
			if (typeof next.children[i] !== 'string') waiting.push(next.children[i]);
		}
	}
}
/** All the text inside */
export function textIn(node) {
	let text = '';
	const waiting = [node];
	while (waiting.length) {
		const next = waiting.pop();
		if (typeof next === 'string') text += next;
		else for (let i = next.children.length - 1; i >= 0; i -= 1) waiting.push(next.children[i]);
	}
	return text;
}
