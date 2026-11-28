// Original artwork for issue covers, drawn from shapes. The same issue always
// gets the same picture; different issues get different ones. It decorates and
// claims nothing about the articles.

/** Ground, ink and three accents */
export const PALETTES = [
	['#ece3d1', '#1c2b31', '#2c6e84', '#b4512c', '#d89a35'],
	['#13213f', '#f3ead6', '#e6a53a', '#d4564b', '#62b6c2'],
	['#3b0f31', '#f8e9ee', '#e44c74', '#f2a56c', '#97d1c0'],
	['#1f2f20', '#f2efd9', '#cdb857', '#7fb079', '#e47c50'],
	['#8e1330', '#fdf0e5', '#f6b39b', '#3db8b0', '#ffd276'],
	['#dde9e6', '#10373d', '#0b7a85', '#d2603f', '#7a4f8f'],
];

/** Numbers from 0 to 1 that repeat for the same words */
export function random(words) {
	let seed = 2166136261;
	for (const c of String(words)) seed = Math.imul(seed ^ c.codePointAt(0), 16777619) >>> 0;
	return () => {
		seed = (seed + 0x6d2b79f5) >>> 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const n = (value) => Math.round(value * 10) / 10;
const circle = (x, y, r, fill, extra = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"${extra}/>`;
const pick = (list, next) => list[Math.floor(next() * list.length)];

/** Layered flowing lines, like signals or landscape strata */
function ridges(next, [, ink, a, b, c]) {
	const out = [circle(60 + next() * 190, 150 + next() * 40, 26 + next() * 26, c, ' opacity=".9"')];
	const lift = 40 + next() * 55;
	const phase = next() * 7;
	for (let i = 0; i < 26; i += 1) {
		const base = 170 + i * 6.4;
		const at = (x) => base - Math.sin(x / (46 + i) + phase + i * 0.17) * (6 + i * 0.5)
			- lift * Math.exp(-(((x - 90 - i * 5) / 80) ** 2)) * (1 - i / 34);
		let d = `M-4 ${n(at(-4))}`;
		for (let x = 8; x <= 308; x += 12) d += `L${x} ${n(at(x))}`;
		const colour = i % 7 === 3 ? b : i % 5 === 1 ? a : ink;
		out.push(i % 4 === 0
			? `<path d="${d}V345H-4Z" fill="${i % 8 ? a : b}" opacity=".22"/>`
			: `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${n(0.5 + next() * 1.6)}" opacity="${n(0.35 + next() * 0.6)}"/>`);
	}
	return out.join('');
}

/** A field of cells with membranes, nuclei and granules */
function cells(next, [ground, ink, a, b, c]) {
	const out = [];
	const placed = [];
	for (let tries = 0; tries < 260 && placed.length < 17; tries += 1) {
		const r = placed.length < 2 ? 46 + next() * 22 : 12 + next() * 28;
		const x = next() * 300;
		const y = 135 + next() * 195;
		if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < (p.r + r) * 0.84)) continue;
		placed.push({x, y, r});
		const body = pick([a, b, c], next);
		const wobble = Array.from({length: 11}, (_, i) => {
			const angle = (i / 11) * Math.PI * 2;
			const reach = r * (0.9 + next() * 0.2);
			return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
		});
		const mid = (p, q) => `${n((p[0] + q[0]) / 2)} ${n((p[1] + q[1]) / 2)}`;
		let d = `M${mid(wobble[10], wobble[0])}`;
		for (let i = 0; i < 11; i += 1) d += `Q${n(wobble[i][0])} ${n(wobble[i][1])} ${mid(wobble[i], wobble[(i + 1) % 11])}`;
		out.push(`<path d="${d}Z" fill="${body}" fill-opacity=".34" stroke="${body}" stroke-width="2.2"/>`);
		const nx = x + (next() - 0.5) * r * 0.6;
		const ny = y + (next() - 0.5) * r * 0.6;
		out.push(circle(nx, ny, r * 0.34, body), circle(nx - r * 0.08, ny - r * 0.08, r * 0.11, ground, ' opacity=".75"'));
		for (let g = 0; g < r / 3; g += 1) {
			const angle = next() * Math.PI * 2;
			const reach = r * (0.45 + next() * 0.38);
			out.push(circle(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, 0.7 + next() * 1.8, ink, ' opacity=".65"'));
		}
	}
	return out.join('');
}

/** A branching tree, like vessels, airways or nerve fibres */
function branches(next, [, ink, a, b, c]) {
	const lines = [];
	const tips = [];
	const grow = (x, y, angle, length, width, depth) => {
		const bend = (next() - 0.5) * 0.7;
		const ex = x + Math.cos(angle) * length;
		const ey = y + Math.sin(angle) * length;
		const colour = depth > 4 ? a : depth > 2 ? b : c;
		lines.push(`<path d="M${n(x)} ${n(y)}Q${n(x + Math.cos(angle + bend) * length * 0.6)} ${n(y + Math.sin(angle + bend) * length * 0.6)} ${n(ex)} ${n(ey)}" fill="none" stroke="${colour}" stroke-width="${n(width)}" stroke-linecap="round"/>`);
		if (depth === 0) {
			tips.push([ex, ey]);
			return;
		}
		const spread = 0.35 + next() * 0.35;
		grow(ex, ey, angle - spread, length * (0.72 + next() * 0.12), width * 0.66, depth - 1);
		grow(ex, ey, angle + spread * (0.7 + next() * 0.5), length * (0.7 + next() * 0.12), width * 0.66, depth - 1);
	};
	const from = 105 + next() * 90;
	grow(from, 348, -Math.PI / 2 + (next() - 0.5) * 0.25, 58, 15, 6);
	return lines.join('') + tips.map(([x, y]) => circle(x, y, 1.4 + next() * 3.4,
		pick([a, b, c, ink], next), ` opacity="${n(0.55 + next() * 0.45)}"`)).join('');
}

/** Rings and arcs around a centre, like an eye, a scan or a well plate */
function rings(next, [ground, ink, a, b, c]) {
	const x = 120 + next() * 70;
	const y = 228 + next() * 20;
	const out = [];
	for (let i = 13; i > 0; i -= 1) {
		const r = i * 9.5;
		const colour = [a, b, c][i % 3];
		const around = 2 * Math.PI * r;
		out.push(circle(x, y, r, 'none', ` stroke="${colour}" stroke-width="${n(1.5 + next() * 6.5)}" stroke-dasharray="${n(around * (0.25 + next() * 0.6))} ${n(around * (0.04 + next() * 0.2))}" stroke-dashoffset="${n(next() * around)}" opacity="${n(0.45 + next() * 0.5)}"`));
	}
	out.push(circle(x, y, 17, c), circle(x, y, 8, ground), circle(x - 5, y - 6, 3, ink));
	for (let i = 0; i < 46; i += 1) {
		const angle = next() * Math.PI * 2;
		const reach = 40 + next() * 120;
		out.push(circle(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach * 0.8, 0.8 + next() * 2.2, ink, ' opacity=".6"'));
	}
	return out.join('');
}

export const STYLES = [ridges, cells, branches, rings];
