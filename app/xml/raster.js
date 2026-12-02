// Pictures to TIFF in the browser. A PNG or JPEG keeps the pixels it has; an SVG
// (a drawing, such as a forest plot made by the program) is drawn at the size the
// dots per inch ask for, so it gives real detail. The browser decodes the picture;
// nothing is sent anywhere.
import {encodeTiff} from './tiff.js';

const TYPES = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml'};
/** The width an article's figure is printed at, in inches, where nothing says */
export const PRINT_WIDTH = 6.5;
const MOST_PIXELS = 100_000_000;

export const typeOf = (name) => TYPES[String(name).split('.').pop().toLowerCase()] ?? null;

// A data address, since this site's pages may load pictures only from themselves and as data
function load(bytes, type) {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error('the browser could not read the picture'));
		image.src = `data:${type};base64,${btoa(binary)}`;
	});
}

/** The picture drawn on a canvas, and the dots per inch it then states */
async function drawn(bytes, name, dpi) {
	const type = typeOf(name);
	if (!type) throw new Error(`${name} is not a PNG, JPEG or SVG picture`);
	const image = await load(bytes, type);
	let width = image.naturalWidth;
	let height = image.naturalHeight;
	let states = dpi;
	if (type === 'image/svg+xml') {
		// A drawing is as sharp as it is drawn: PRINT_WIDTH inches across at the dots per inch asked
		const ratio = (height || 1) / (width || 1);
		width = Math.round(PRINT_WIDTH * dpi);
		height = Math.max(1, Math.round(width * ratio));
	} else {
		states = Math.max(1, Math.round(width / PRINT_WIDTH));
	}
	if (!width || !height || width * height > MOST_PIXELS) throw new Error('the picture is empty or too large');
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	context.fillStyle = '#fff';
	context.fillRect(0, 0, width, height);
	context.drawImage(image, 0, 0, width, height);
	return {canvas, context, width, height, dpi: states, from: type};
}

/**
 * @param {Uint8Array} bytes  the picture
 * @param {string} name  its file name, which says what kind it is
 * @param {object} [options]
 * @param {number} [options.dpi]  for an SVG: the dots per inch to draw it at (default 600)
 * @returns {Promise<{tiff: Uint8Array, width: number, height: number, dpi: number, from: string}>}
 */
export async function toTiff(bytes, name, {dpi = 600} = {}) {
	const {context, width, height, dpi: states, from} = await drawn(bytes, name, dpi);
	const {data} = context.getImageData(0, 0, width, height);
	return {tiff: encodeTiff({width, height, rgba: data, dpi: states}), width, height, dpi: states, from};
}

/** The same, as a PNG file; a drawing is as sharp as the dots per inch ask */
export async function toPng(bytes, name, {dpi = 600} = {}) {
	const {canvas, width, height, dpi: states} = await drawn(bytes, name, dpi);
	const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the browser could not make a PNG'))), 'image/png'));
	return {png: new Uint8Array(await blob.arrayBuffer()), width, height, dpi: states};
}
