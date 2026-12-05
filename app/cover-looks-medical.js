// Covers for the medical looks. Each draws one motif from medicine's own pictures (a
// heart trace, a forest plot, a field of cells) beside the journal's name and the
// issue's volume, number and month. Shapes decorate and claim nothing about any
// article. The same issue always gets the same cover.
import {random} from './cover-art.js';
import {FACES} from './look-kit.js';

const n = (value) => Math.round(value * 10) / 10;

/** Each motif draws inside a box r = {x, y, w, h} with the colours of the cover's tone */
const MOTIFS = {
	// A heart trace on a faint grid
	ecg(next, {x, y, w, h, ink, accent}) {
		const out = [];
		for (let gx = x; gx <= x + w; gx += 20) out.push(`<path d="M${n(gx)} ${n(y)}V${n(y + h)}" stroke="${ink}" stroke-width=".6" opacity=".12"/>`);
		for (let gy = y; gy <= y + h; gy += 20) out.push(`<path d="M${n(x)} ${n(gy)}H${n(x + w)}" stroke="${ink}" stroke-width=".6" opacity=".12"/>`);
		const mid = y + h * 0.55;
		let d = `M${n(x)} ${n(mid)}`;
		const gap = w / 3.4;
		for (let bx = x + gap * 0.5; bx < x + w - 24; bx += gap * (0.92 + next() * 0.16)) {
			const tall = h * (0.3 + next() * 0.12);
			d += `H${n(bx - 20)}q5 ${n(-h * 0.05)} 10 0H${n(bx - 4)}l3 ${n(h * 0.07)}l4 ${n(-tall - h * 0.07)}l4 ${n(tall + h * 0.16)}l3 ${n(-h * 0.09)}H${n(bx + 16)}q8 ${n(-h * 0.11)} 16 0`;
		}
		d += `H${n(x + w)}`;
		out.push(`<path d="${d}" fill="none" stroke="${accent}" stroke-width="2.4" stroke-linejoin="round"/>`);
		return out.join('');
	},
	// A field of cells, each with its nucleus
	cells(next, {x, y, w, h, ink, accent, accent2}) {
		const out = [];
		for (let i = 0; i < 16; i += 1) {
			const r = 12 + next() * 34;
			const cx = x + r + next() * (w - 2 * r);
			const cy = y + r + next() * (h - 2 * r);
			out.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${accent2}" fill-opacity=".22" stroke="${accent}" stroke-width="1.6"/>`,
				`<circle cx="${n(cx + (next() - 0.5) * r * 0.3)}" cy="${n(cy + (next() - 0.5) * r * 0.3)}" r="${n(r * 0.34)}" fill="${accent}" fill-opacity=".6"/>`);
			if (i % 4 === 0) out.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r * 1.18)}" fill="none" stroke="${ink}" stroke-width=".7" opacity=".4"/>`);
		}
		return out.join('');
	},
	// A double helix with its rungs
	helix(next, {x, y, w, h, ink, accent, accent2}) {
		const mid = y + h / 2;
		const amp = h * 0.32;
		const turns = 2.5 + next();
		const one = [];
		const two = [];
		const rungs = [];
		const steps = 64;
		for (let i = 0; i <= steps; i += 1) {
			const t = (i / steps) * Math.PI * 2 * turns;
			const px = x + (w * i) / steps;
			const a = mid + Math.sin(t) * amp;
			const b = mid - Math.sin(t) * amp;
			one.push(`${i ? 'L' : 'M'}${n(px)} ${n(a)}`);
			two.push(`${i ? 'L' : 'M'}${n(px)} ${n(b)}`);
			if (i % 3 === 0) rungs.push(`<path d="M${n(px)} ${n(a)}V${n(b)}" stroke="${ink}" stroke-width="1.4" opacity=".45"/>`);
		}
		return `${rungs.join('')}<path d="${one.join('')}" fill="none" stroke="${accent}" stroke-width="3.2"/><path d="${two.join('')}" fill="none" stroke="${accent2}" stroke-width="3.2"/>`;
	},
	// A tray of capsules at different angles
	capsules(next, {x, y, w, h, accent, accent2}) {
		const out = [];
		const cols = 4;
		const rows = Math.max(3, Math.floor(h / 46));
		const cw = w / cols;
		const ch = h / rows;
		for (let r = 0; r < rows; r += 1) {
			for (let c = 0; c < cols; c += 1) {
				const cx = x + cw * (c + 0.5);
				const cy = y + ch * (r + 0.5);
				const len = Math.min(cw * 0.82, 62);
				const hh = len * 0.38;
				const turn = (next() - 0.5) * 140;
				const left = cx - len / 2;
				const top = cy - hh / 2;
				out.push(`<g transform="rotate(${n(turn)} ${n(cx)} ${n(cy)})"><rect x="${n(left)}" y="${n(top)}" width="${n(len)}" height="${n(hh)}" rx="${n(hh / 2)}" fill="${accent2}"/>`
					+ `<path d="M${n(cx)} ${n(top)}H${n(left + hh / 2)}A${n(hh / 2)} ${n(hh / 2)} 0 0 0 ${n(left + hh / 2)} ${n(top + hh)}H${n(cx)}Z" fill="${accent}"/></g>`);
			}
		}
		return out.join('');
	},
	// A dose-response curve with its band of uncertainty and a few measured points
	chart(next, {x, y, w, h, ink, accent, accent2}) {
		const base = y + h - 16;
		const left = x + 14;
		const out = [`<path d="M${n(left)} ${n(y + 4)}V${n(base)}H${n(x + w - 6)}" fill="none" stroke="${ink}" stroke-width="1.4"/>`];
		for (let g = 1; g <= 4; g += 1) out.push(`<path d="M${n(left)} ${n(base - ((base - y) * g) / 5)}H${n(x + w - 6)}" stroke="${ink}" stroke-width=".6" stroke-dasharray="2 4" opacity=".4"/>`);
		const curve = (t) => base - (base - y - 14) * (1 / (1 + Math.exp(-(t - 0.5) * (7 + next() * 0))));
		const up = [];
		const down = [];
		const mid = [];
		for (let i = 0; i <= 40; i += 1) {
			const t = i / 40;
			const px = left + (x + w - 6 - left) * t;
			const c = curve(t);
			const gap = 6 + 16 * Math.sin(Math.PI * t) ** 0.6;
			mid.push(`${i ? 'L' : 'M'}${n(px)} ${n(c)}`);
			up.push(`${n(px)} ${n(c - gap)}`);
			down.unshift(`${n(px)} ${n(c + gap)}`);
		}
		out.push(`<polygon points="${[...up, ...down].join(' ')}" fill="${accent2}" fill-opacity=".28"/>`, `<path d="${mid.join('')}" fill="none" stroke="${accent}" stroke-width="2.8"/>`);
		for (let i = 1; i <= 6; i += 1) {
			const t = i / 7 + (next() - 0.5) * 0.04;
			const px = left + (x + w - 6 - left) * t;
			const c = curve(t) + (next() - 0.5) * 14;
			out.push(`<path d="M${n(px)} ${n(c - 11)}V${n(c + 11)}" stroke="${ink}" stroke-width="1.4"/><circle cx="${n(px)}" cy="${n(c)}" r="4" fill="${ink}"/>`);
		}
		return out.join('');
	},
	// A forest plot: an interval and a square on each row, a diamond at the foot
	forest(next, {x, y, w, h, ink, accent, accent2}) {
		const rows = Math.max(4, Math.min(10, Math.floor((h - 40) / 24)));
		const nullX = x + w * 0.52;
		const out = [`<path d="M${n(nullX)} ${n(y)}V${n(y + h)}" stroke="${ink}" stroke-width="1.2" stroke-dasharray="4 4" opacity=".7"/>`];
		for (let i = 0; i < rows; i += 1) {
			const cy = y + 14 + i * ((h - 52) / Math.max(1, rows - 1));
			const centre = nullX + (next() - 0.62) * w * 0.4;
			const half = 14 + next() * 44;
			const size = 4 + next() * 7;
			out.push(`<path d="M${n(x)} ${n(cy)}h${n(18 + next() * 28)}" stroke="${ink}" stroke-width="3" opacity=".25"/>`,
				`<path d="M${n(centre - half)} ${n(cy)}H${n(centre + half)}M${n(centre - half)} ${n(cy - 4)}v8M${n(centre + half)} ${n(cy - 4)}v8" stroke="${ink}" stroke-width="1.6"/>`,
				`<rect x="${n(centre - size / 2)}" y="${n(cy - size / 2)}" width="${n(size)}" height="${n(size)}" fill="${i % 3 ? ink : accent}"/>`);
		}
		const by = y + h - 18;
		const c = nullX - w * 0.1;
		out.push(`<path d="M${n(x)} ${n(by - 14)}H${n(x + w)}" stroke="${ink}" stroke-width=".8" opacity=".5"/>`,
			`<polygon points="${n(c - 34)},${n(by)} ${n(c)},${n(by - 9)} ${n(c + 34)},${n(by)} ${n(c)},${n(by + 9)}" fill="${accent2}" stroke="${accent}" stroke-width="2"/>`);
		return out.join('');
	},
	// A circular microscope field of stained shapes
	slide(next, {x, y, w, h, ink, accent, accent2, field}) {
		const r = Math.min(w, h) / 2 - 8;
		const cx = x + w / 2;
		const cy = y + h / 2;
		const out = [`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${field}" stroke="${ink}" stroke-width="2"/>`];
		for (let i = 0; i < 46; i += 1) {
			const a = next() * Math.PI * 2;
			const d = Math.sqrt(next()) * (r - 10);
			const rx = 3 + next() * 12;
			out.push(`<ellipse cx="${n(cx + Math.cos(a) * d)}" cy="${n(cy + Math.sin(a) * d)}" rx="${n(rx)}" ry="${n(rx * (0.5 + next() * 0.6))}" fill="${i % 3 ? accent : accent2}" fill-opacity="${n(0.35 + next() * 0.45)}" transform="rotate(${n(next() * 180)} ${n(cx + Math.cos(a) * d)} ${n(cy + Math.sin(a) * d)})"/>`);
		}
		for (let t = 0; t < 12; t += 1) {
			const a = (t / 12) * Math.PI * 2;
			out.push(`<path d="M${n(cx + Math.cos(a) * (r + 2))} ${n(cy + Math.sin(a) * (r + 2))}L${n(cx + Math.cos(a) * (r + 7))} ${n(cy + Math.sin(a) * (r + 7))}" stroke="${ink}" stroke-width="1.4" opacity=".6"/>`);
		}
		return out.join('');
	},
	// Hospital signs: bars with an arrow at one end
	wayfinding(next, {x, y, w, h, ink, accent, accent2, bg}) {
		const rows = Math.max(3, Math.min(6, Math.floor(h / 52)));
		const rh = (h - (rows - 1) * 8) / rows;
		const out = [];
		for (let i = 0; i < rows; i += 1) {
			const top = y + i * (rh + 8);
			const fill = [accent, ink, accent2][i % 3];
			const word = [bg, bg, ink][i % 3];
			const right = next() > 0.5;
			out.push(`<rect x="${n(x)}" y="${n(top)}" width="${n(w)}" height="${n(rh)}" rx="3" fill="${fill}"/>`);
			const ax = right ? x + w - rh * 0.8 : x + rh * 0.8;
			const dir = right ? 1 : -1;
			out.push(`<polygon points="${n(ax - dir * rh * 0.22)},${n(top + rh * 0.5)} ${n(ax + dir * rh * 0.04)},${n(top + rh * 0.22)} ${n(ax + dir * rh * 0.04)},${n(top + rh * 0.78)}" fill="${word}"/>`);
			const wx = right ? x + 14 : x + w - 14 - (40 + next() * 70);
			out.push(`<rect x="${n(wx)}" y="${n(top + rh * 0.28)}" width="${n(60 + next() * 70)}" height="${n(rh * 0.18)}" rx="2" fill="${word}"/>`,
				`<rect x="${n(wx)}" y="${n(top + rh * 0.56)}" width="${n(30 + next() * 50)}" height="${n(rh * 0.12)}" rx="2" fill="${word}" opacity=".6"/>`);
		}
		return out.join('');
	},
	// A dispensing label: bars of text and a barcode
	label(next, {x, y, w, h, ink, accent, bg}) {
		const out = [`<rect x="${n(x + 6)}" y="${n(y)}" width="${n(w - 12)}" height="${n(h)}" rx="6" fill="${bg}" stroke="${ink}" stroke-width="2"/>`,
			`<rect x="${n(x + 6)}" y="${n(y)}" width="${n(w - 12)}" height="${n(h * 0.16)}" rx="6" fill="${accent}"/>`];
		let at = y + h * 0.24;
		for (let i = 0; i < 4; i += 1, at += h * 0.1) {
			out.push(`<rect x="${n(x + 22)}" y="${n(at)}" width="${n((w - 44) * (0.45 + next() * 0.5))}" height="${n(h * 0.038)}" rx="2" fill="${ink}" opacity="${i ? 0.4 : 0.85}"/>`);
		}
		let bx = x + 22;
		const top = y + h * 0.68;
		while (bx < x + w - 30) {
			const bw = 1 + Math.floor(next() * 4);
			out.push(`<rect x="${n(bx)}" y="${n(top)}" width="${bw}" height="${n(h * 0.22)}" fill="${ink}"/>`);
			bx += bw + 1 + Math.floor(next() * 3);
		}
		return out.join('');
	},
	// A heat map of squares, stronger in some places
	heat(next, {x, y, w, h, accent}) {
		const cols = 12;
		const rows = Math.max(5, Math.floor(h / 24));
		const cw = w / cols;
		const ch = h / rows;
		const phase = next() * 6;
		const out = [];
		for (let r = 0; r < rows; r += 1) {
			for (let c = 0; c < cols; c += 1) {
				const v = Math.min(1, Math.max(0.04, (Math.sin(c * 0.55 + phase) + Math.cos(r * 0.8 + phase * 0.5) + 2) / 4 + (next() - 0.5) * 0.3));
				out.push(`<rect x="${n(x + c * cw + 1)}" y="${n(y + r * ch + 1)}" width="${n(cw - 2)}" height="${n(ch - 2)}" rx="2" fill="${accent}" fill-opacity="${n(v)}"/>`);
			}
		}
		return out.join('');
	},
	// An anatomical plate: nested outlines in section, with leader lines
	plate(next, {x, y, w, h, ink, accent, accent2}) {
		const cx = x + w * 0.4;
		const cy = y + h / 2;
		const out = [];
		for (let i = 6; i >= 1; i -= 1) {
			const rx = (w * 0.34 * i) / 6;
			const ry = (h * 0.42 * i) / 6 * (0.85 + next() * 0.2);
			out.push(`<ellipse cx="${n(cx + (next() - 0.5) * 6)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${i === 6 ? 'none' : accent2}" fill-opacity="${n(0.06 + (6 - i) * 0.07)}" stroke="${i % 2 ? ink : accent}" stroke-width="${i % 2 ? 0.9 : 1.8}"/>`);
		}
		for (let a = 0; a < 14; a += 1) {
			const t = (a / 14) * Math.PI * 2;
			out.push(`<path d="M${n(cx)} ${n(cy)}L${n(cx + Math.cos(t) * w * 0.34)} ${n(cy + Math.sin(t) * h * 0.42)}" stroke="${ink}" stroke-width=".5" opacity=".3"/>`);
		}
		for (let i = 0; i < 5; i += 1) {
			const ly = y + 22 + i * ((h - 44) / 4);
			const tx = cx + Math.cos(-0.6 + i * 0.3) * w * 0.12;
			out.push(`<path d="M${n(tx)} ${n(cy + (ly - cy) * 0.3)}L${n(x + w * 0.72)} ${n(ly)}H${n(x + w - 6)}" fill="none" stroke="${ink}" stroke-width=".9"/>`,
				`<circle cx="${n(tx)}" cy="${n(cy + (ly - cy) * 0.3)}" r="2.4" fill="${accent}"/>`);
		}
		return out.join('');
	},
	// A flow diagram of boxes: enrolment, allocation, follow-up
	flow(next, {x, y, w, h, ink, accent}) {
		const box = (bx, by, bw, bh, fill) => `<rect x="${n(bx)}" y="${n(by)}" width="${n(bw)}" height="${n(bh)}" rx="3" fill="${fill ?? 'none'}" stroke="${ink}" stroke-width="1.6"/>`
			+ `<rect x="${n(bx + 8)}" y="${n(by + bh * 0.3)}" width="${n((bw - 16) * (0.5 + next() * 0.4))}" height="${n(bh * 0.14)}" rx="1.5" fill="${ink}" opacity=".6"/>`
			+ `<rect x="${n(bx + 8)}" y="${n(by + bh * 0.58)}" width="${n((bw - 16) * (0.3 + next() * 0.4))}" height="${n(bh * 0.12)}" rx="1.5" fill="${ink}" opacity=".3"/>`;
		const bh = Math.min(48, (h - 60) / 4);
		const mid = x + w / 2;
		const out = [box(mid - w * 0.3, y, w * 0.6, bh, accent), `<path d="M${n(mid)} ${n(y + bh)}V${n(y + bh + 14)}M${n(x + w * 0.24)} ${n(y + bh + 14)}H${n(x + w * 0.76)}M${n(x + w * 0.24)} ${n(y + bh + 14)}V${n(y + bh + 28)}M${n(x + w * 0.76)} ${n(y + bh + 14)}V${n(y + bh + 28)}" stroke="${ink}" stroke-width="1.6" fill="none"/>`];
		const row2 = y + bh + 28;
		out.push(box(x, row2, w * 0.48, bh), box(x + w * 0.52, row2, w * 0.48, bh));
		const row3 = row2 + bh + 28;
		out.push(`<path d="M${n(x + w * 0.24)} ${n(row2 + bh)}V${n(row3)}M${n(x + w * 0.76)} ${n(row2 + bh)}V${n(row3)}" stroke="${ink}" stroke-width="1.6"/>`,
			box(x, row3, w * 0.48, bh, accent), box(x + w * 0.52, row3, w * 0.48, bh, accent));
		return out.join('');
	},
	// A spirometer-like spiral drawn twice
	spiral(next, {x, y, w, h, ink, accent, accent2}) {
		const cx = x + w / 2;
		const cy = y + h / 2;
		const max = Math.min(w, h) / 2 - 4;
		const turns = 4 + next() * 1.5;
		const path = (offset) => {
			const pts = [];
			for (let i = 0; i <= 240; i += 1) {
				const t = (i / 240) * Math.PI * 2 * turns + offset;
				const r = (max * i) / 240;
				pts.push(`${i ? 'L' : 'M'}${n(cx + Math.cos(t) * r)} ${n(cy + Math.sin(t) * r)}`);
			}
			return pts.join('');
		};
		return `<path d="${path(0)}" fill="none" stroke="${accent}" stroke-width="3.2" stroke-linecap="round"/><path d="${path(Math.PI)}" fill="none" stroke="${accent2}" stroke-width="3.2" stroke-linecap="round" opacity=".8"/>`
			+ `<circle cx="${n(cx)}" cy="${n(cy)}" r="4" fill="${ink}"/>`;
	},
	// Rings spreading from a point
	pulse(next, {x, y, w, h, ink, accent, accent2}) {
		const cx = x + w * (0.3 + next() * 0.15);
		const cy = y + h * (0.4 + next() * 0.2);
		const out = [];
		for (let r = 10, i = 0; r < Math.max(w, h) * 0.95; r += 16 + i, i += 1) {
			out.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="none" stroke="${i % 4 ? accent : accent2}" stroke-width="${n(2.6 - Math.min(1.8, i * 0.12))}" opacity="${n(Math.max(0.15, 1 - i * 0.07))}"/>`);
		}
		out.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="7" fill="${ink}"/>`);
		return out.join('');
	},
};

const TONES = {
	light: {bg: '#fbfbfa', ink: '#17212b', field: '#eef2f4'},
	dark: {bg: '#0c1115', ink: '#e9eff3', field: '#04070a'},
};

/**
 * @param {object} kit  helpers of cover-looks.js: pen, sized, frame, monthOf, numbersOf
 * @param {object[]} specs  the looks made of parts
 */
export function medicalCovers({pen, sized, frame, monthOf, numbersOf}, specs) {
	const covers = {};
	for (const spec of specs) {
		const {gen, tone, place} = spec.cover;
		covers[spec.id] = (journal, issue, escape, [deep, bright, mist]) => {
			const {text, box} = pen(escape);
			const t = TONES[tone];
			const next = random(`${journal.name} ${numbersOf(issue)} ${spec.id}`);
			const ink = t.ink;
			// On a dark ground the lighter colours carry; on a light one the deep ones
			const accent = tone === 'dark' ? bright : deep;
			const accent2 = tone === 'dark' ? mist : bright;
			const parts = [box(0, 0, 300, 400, t.bg)];
			const colours = {ink, accent, accent2, bg: t.bg, field: t.field};
			const name = (width, sizes, rows, x, y, fill, anchor = 'start') => {
				const fit = sized(journal.name, width, sizes, 0.58, rows);
				const lines = [];
				let at = y;
				for (const line of fit.lines) {
					at += fit.size * 1.06;
					lines.push(text('c-name', x, at, fit.size, fill, line, {anchor, width, wide: fit.wide}));
				}
				return {lines, end: at};
			};
			const foot = (fill, y = 386) => text('c-meta', 20, y, 10.5, fill, `${numbersOf(issue)}   ${monthOf(issue)}`.trim(), {width: 260});
			if (place === 'top') {
				const {lines, end} = name(256, [30, 27, 24, 21, 18], 3, 22, 18, ink);
				parts.push(...lines, box(22, end + 9, 48, 3, accent));
				parts.push(MOTIFS[gen](next, {x: 20, y: end + 26, w: 260, h: 352 - end - 26, ...colours}), foot(ink));
			} else if (place === 'bottom') {
				parts.push(MOTIFS[gen](next, {x: 20, y: 22, w: 260, h: 230, ...colours}));
				const {lines, end} = name(256, [30, 27, 24, 21, 18], 3, 22, 262, ink);
				parts.push(...lines, box(22, end + 8, 48, 3, accent), foot(ink, Math.max(end + 30, 384)));
			} else if (place === 'band') {
				const fit = sized(journal.name, 256, [26, 23, 21, 19, 16], 0.58, 2);
				const head = 22 + fit.lines.length * fit.size * 1.08 + 12;
				parts.push(box(0, 0, 300, head, deep));
				let at = 14;
				for (const line of fit.lines) {
					at += fit.size * 1.08;
					parts.push(text('c-name', 22, at, fit.size, '#ffffff', line, {width: 256, wide: fit.wide}));
				}
				parts.push(MOTIFS[gen](next, {x: 20, y: head + 22, w: 260, h: 352 - head - 22, ...colours}), foot(ink));
			} else {
				parts.push(MOTIFS[gen](next, {x: 8, y: 8, w: 284, h: 384, ...colours}));
				const fit = sized(journal.name, 214, [26, 23, 21, 19, 16], 0.58, 3);
				const high = 30 + fit.lines.length * fit.size * 1.1 + 22;
				const top = 150;
				parts.push(box(36, top, 228, high, t.bg, ` stroke="${ink}" stroke-width="2"`), box(36, top, 228, 6, accent));
				let at = top + 14;
				for (const line of fit.lines) {
					at += fit.size * 1.1;
					parts.push(text('c-name', 150, at, fit.size, ink, line, {anchor: 'middle', width: 214, wide: fit.wide}));
				}
				parts.push(text('c-meta', 150, top + high - 9, 10.5, ink, `${numbersOf(issue)}   ${monthOf(issue)}`.trim(), {anchor: 'middle', width: 214}));
			}
			return frame(spec.id, issue, escape, parts);
		};
	}
	return covers;
}

/** How the covers of these looks are lettered: each in the type of its look */
export const medicalCoverCss = (specs) => {
	const ids = specs.map((s) => `.lc-${s.id}`).join(',');
	return `.cover:is(${ids}){border-radius:1px}\n${specs.map((s) => {
		const f = FACES[s.faces];
		return `.lc-${s.id}{font-family:${f.display ?? f.serif}}.lc-${s.id} .c-name{font-weight:${s.faces === 'condensed' ? 800 : 650}}.lc-${s.id} .c-meta{font-family:${f.sans};font-weight:600}`;
	}).join('\n')}\n`;
};
