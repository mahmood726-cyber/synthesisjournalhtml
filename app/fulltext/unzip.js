// Opens a ZIP file such as a Word document, with firm limits so that a hostile one
// cannot fill the memory. Nothing is written anywhere.

const LIMITS = {
	file: 30 * 1024 * 1024,
	entries: 2000,
	// Unpacked: one part, and all the parts read together
	part: 30 * 1024 * 1024,
	all: 90 * 1024 * 1024,
};

const bad = (why) => new Error(`this file cannot be opened: ${why}`);
const CRC = Array.from({length: 256}, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (bytes) => {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};

/** Inflates raw deflate data, stopping as soon as it grows past `most` bytes */
async function inflate(data, most) {
	const stream = new DecompressionStream('deflate-raw');
	const writer = stream.writable.getWriter();
	// A fault shows when reading
	writer.write(data).catch(() => {});
	writer.close().catch(() => {});
	const reader = stream.readable.getReader();
	const parts = [];
	let size = 0;
	for (;;) {
		let next;
		try {
			next = await reader.read();
		} catch {
			throw bad('part of it is damaged');
		}
		if (next.done) break;
		size += next.value.length;
		if (size > most) {
			reader.cancel().catch(() => {});
			throw bad('part of it unpacks to more than it says');
		}
		parts.push(next.value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

/**
 * @param {Uint8Array} bytes
 * @returns {{has: (name: string) => boolean, read: (name: string) => Promise<Uint8Array|null>}}
 */
export function openZip(bytes, limits = LIMITS) {
	if (!(bytes instanceof Uint8Array)) throw bad('no file was given');
	if (bytes.length > limits.file) throw bad(`it is larger than ${limits.file / 1024 / 1024} MB`);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const u16 = (at) => view.getUint16(at, true);
	const u32 = (at) => view.getUint32(at, true);
	if (bytes.length < 22 || u32(0) !== 0x04034b50) {
		throw bad('it is not a Word (.docx) file. Old .doc files and password-protected files must be saved again as .docx');
	}
	let end = -1;
	for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65535); at -= 1) {
		if (u32(at) === 0x06054b50 && at + 22 + u16(at + 20) === bytes.length) {
			end = at;
			break;
		}
	}
	if (end < 0) throw bad('it is cut off or damaged');
	const count = u16(end + 10);
	const directoryStart = u32(end + 16);
	const directorySize = u32(end + 12);
	let at = directoryStart;
	if (count === 0xffff || at === 0xffffffff) throw bad('it uses the very large ZIP format, which Word does not need');
	if (count > limits.entries) throw bad('it holds too many parts');
	if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || directoryStart + directorySize !== end) throw bad('its list of parts is damaged or split across disks');
	const entries = new Map();
	for (let i = 0; i < count; i += 1) {
		if (at + 46 > end || u32(at) !== 0x02014b50) throw bad('its list of parts is damaged');
		const flags = u16(at + 8);
		const method = u16(at + 10);
		const checksum = u32(at + 16);
		const packed = u32(at + 20);
		const size = u32(at + 24);
		const nameLength = u16(at + 28);
		const local = u32(at + 42);
		if (at + 46 + nameLength + u16(at + 30) + u16(at + 32) > end) throw bad('its list of parts is damaged');
		const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
		// Nothing is ever written to disk, but an odd path means the file is not what it claims
		if (!name || name.length > 300 || /^\/|\\|:|[\u0000-\u001F]|(^|\/)\.\.?(\/|$)/.test(name)) {
			throw bad('it holds a part with an unsafe name');
		}
		if (entries.has(name)) throw bad('it holds two parts with the same name');
		entries.set(name, {flags, method, packed, size, local, checksum});
		at += 46 + nameLength + u16(at + 30) + u16(at + 32);
	}
	if (at !== end) throw bad('its list of parts has an unexpected length');
	let unpacked = 0;
	const cache = new Map();

	async function open(name) {
		const {flags, method, packed, size, local, checksum} = entries.get(name);
		if (flags & 1) throw bad('it is password-protected');
		if (method !== 0 && method !== 8) throw bad('it is packed in a way Word does not use');
		if (size > limits.part) throw bad('one of its parts is too large');
		unpacked += size;
		if (unpacked > limits.all) throw bad('it unpacks to too much');
		if (local + 30 > directoryStart || u32(local) !== 0x04034b50) throw bad('it is damaged');
		const nameEnd = local + 30 + u16(local + 26);
		const start = nameEnd + u16(local + 28);
		if (start + packed > directoryStart) throw bad('it is cut off');
		const localName = new TextDecoder().decode(bytes.subarray(local + 30, nameEnd));
		if (name !== localName) throw bad('the local name disagrees with the list of parts');
		if (u16(local + 6) !== flags || u16(local + 8) !== method) throw bad('the local header disagrees with the list of parts');
		// Bit 3 permits a data descriptor after the compressed content.
		if (!(flags & 8) && (u32(local + 14) !== checksum || u32(local + 18) !== packed || u32(local + 22) !== size)) throw bad('the local header disagrees with the list of parts');
		const data = bytes.subarray(start, start + packed);
		const content = method === 0 ? data.slice() : await inflate(data, size);
		if (content.length !== size) throw bad('a part is not the size it says');
		if (crc32(content) !== checksum) throw bad('a part has a wrong checksum');
		return content;
	}

	return {
		has: (name) => entries.has(name),
		names: () => [...entries.keys()],
		/** One part's contents, or null if there is no such part */
		read(name) {
			if (!entries.has(name)) return Promise.resolve(null);
			if (!cache.has(name)) cache.set(name, open(name));
			return cache.get(name);
		},
	};
}
