// A .tar.gz with permissions chosen here. The tool that comes with Windows marks
// everything as writable by anyone, which is unsafe to unpack on a server.
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import path from 'node:path';

const BLOCK = 512;

function header(name, size, mode, type, time) {
	const block = Buffer.alloc(BLOCK);
	const octal = (value, at, length) => block.write(`${value.toString(8).padStart(length - 1, '0')}\0`, at);
	block.write(name, 0, 100);
	octal(mode, 100, 8);
	octal(0, 108, 8); // owned by root
	octal(0, 116, 8);
	octal(size, 124, 12);
	octal(time, 136, 12);
	block.write(' '.repeat(8), 148);
	block.write(type, 156);
	block.write('ustar\0' + '00', 257);
	block.write('root', 265);
	block.write('root', 297);
	const sum = block.reduce((total, byte) => total + byte, 0);
	block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
	return block;
}

const padded = (data) => [data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK)];

/**
 * @param {string} file     the archive to write
 * @param {string} holder   the folder that contains `top`
 * @param {string} top      the folder to put in the archive
 * @param {string[]} programs  files, relative to `holder`, that may be run
 */
export async function tarball(file, holder, top, programs = []) {
	const time = Math.floor(Date.now() / 1000);
	const parts = [];
	const entry = (name, data, mode, type) => {
		if (Buffer.byteLength(name) > 100) {
			// The GNU way of writing a long name: an entry holding just the name
			const long = Buffer.from(`${name}\0`);
			parts.push(header('././@LongLink', long.length, 0o644, 'L', time), ...padded(long));
		}
		parts.push(header(name, data.length, mode, type, time), ...padded(data));
	};
	const walk = async (name) => {
		entry(`${name}/`, Buffer.alloc(0), 0o755, '5');
		const inside = await readdir(path.join(holder, name), {withFileTypes: true});
		for (const item of inside.sort((a, b) => (a.name < b.name ? -1 : 1))) {
			const own = `${name}/${item.name}`;
			if (item.isDirectory()) await walk(own);
			else if (item.isFile()) {
				entry(own, await readFile(path.join(holder, own)), programs.includes(own) ? 0o755 : 0o644, '0');
			} else throw new Error(`${own} is not an ordinary file`);
		}
	};
	await walk(top);
	parts.push(Buffer.alloc(BLOCK * 2));
	await writeFile(file, gzipSync(Buffer.concat(parts)));
}
