// A small read-only file server for the demo. It listens on this computer only.
import {createServer} from 'node:http';
import {readFile, readdir} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
// Only these folders are ever served
const FOLDERS = {
	'/app/': path.join(root, 'app'),
	'/db/': path.join(root, 'db'),
	'/vendor/pglite/': path.join(root, 'node_modules', '@electric-sql', 'pglite', 'dist'),
};
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8', '.woff': 'font/woff', '.sql': 'text/plain; charset=utf-8',
	'.json': 'application/json', '.wasm': 'application/wasm'};

async function find(url) {
	if (url === '/') return path.join(FOLDERS['/app/'], 'index.html');
	for (const [prefix, folder] of Object.entries(FOLDERS)) {
		if (!url.startsWith(prefix)) continue;
		const file = path.resolve(folder, url.slice(prefix.length));
		return file.startsWith(folder + path.sep) ? file : null;
	}
	return null;
}

export function serve(port = 8000) {
	const server = createServer(async (request, response) => {
		const send = (status, type, body, cache = 'no-store') => {
			response.writeHead(status, {'Content-Type': type, 'Cache-Control': cache,
				'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "frame-ancestors 'none'"});
			response.end(body);
		};
		try {
			if (request.method !== 'GET' && request.method !== 'HEAD') return send(405, 'text/plain', 'GET only');
			const url = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
			if (url === '/db/migrations.json') {
				const names = (await readdir(path.join(root, 'db', 'migrations'))).filter((n) => n.endsWith('.sql')).sort();
				return send(200, TYPES['.json'], JSON.stringify(names));
			}
			const file = await find(url);
			if (!file) return send(404, 'text/plain', 'not found');
			// The large database library does not change between visits
			send(200, TYPES[path.extname(file)] ?? 'application/octet-stream', await readFile(file),
				url.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-store');
		} catch {
			send(404, 'text/plain', 'not found');
		}
	});
	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', () => resolve(server));
	});
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const port = Number(process.env.PORT ?? 8000);
	serve(port).then(
		() => console.log(`Demo running at http://127.0.0.1:${port}/  (press Ctrl+C to stop)`),
		(error) => {
			console.error(error.code === 'EADDRINUSE'
				? `Port ${port} is in use. Set another, for example: set PORT=8010` : error.message);
			process.exit(1);
		});
}
