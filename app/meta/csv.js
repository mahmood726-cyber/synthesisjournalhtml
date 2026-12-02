// A small table of studies as text: the header names study, estimate, lower and
// upper (in any order, case ignored), then one study to a line. Commas or tabs
// divide the fields; a field in double quotes may hold commas. Decimal commas are
// refused, since they would be read as a divider.
import {LIMITS} from './pool.js';

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** Fields of one line */
function fields(line, divider) {
	const out = [];
	let at = 0;
	while (at <= line.length) {
		if (line[at] === '"') {
			let value = '';
			at += 1;
			for (;;) {
				if (at >= line.length) throw new Error('a quotation mark is not closed');
				if (line[at] === '"' && line[at + 1] === '"') {
					value += '"';
					at += 2;
				} else if (line[at] === '"') {
					at += 1;
					break;
				} else value += line[at++];
			}
			if (at < line.length && line[at] !== divider) throw new Error('something follows a closing quotation mark');
			out.push(value);
			at += 1;
		} else {
			const end = line.indexOf(divider, at);
			out.push(line.slice(at, end < 0 ? line.length : end));
			if (end < 0) break;
			at = end + 1;
		}
	}
	return out;
}

/**
 * @param {string} text
 * @returns {{label: string, estimate: number, lower: number, upper: number}[]}
 */
export function parseStudies(text) {
	if (typeof text !== 'string' || !text.trim()) throw new Error('give the studies, one to a line, under a header line');
	if (text.length > LIMITS.bytes) throw new Error('the table is too long');
	const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/).filter((line) => line.trim());
	if (lines.length - 1 > LIMITS.studies) throw new Error(`at most ${LIMITS.studies} studies can be pooled here`);
	const divider = lines[0].includes('\t') ? '\t' : ',';
	const header = fields(lines[0], divider).map((name) => name.trim().toLowerCase());
	const column = {};
	for (const name of ['study', 'estimate', 'lower', 'upper']) {
		const found = header.indexOf(name);
		if (found < 0) throw new Error(`the header line has no “${name}” column; it needs study, estimate, lower and upper`);
		column[name] = found;
	}
	if (new Set(header).size !== header.length) throw new Error('the header line names a column twice');
	return lines.slice(1).map((line, i) => {
		const cells = fields(line, divider);
		if (cells.length !== header.length) throw new Error(`line ${i + 2} has ${cells.length} fields and the header has ${header.length}`);
		const number = (name) => {
			const raw = cells[column[name]].trim();
			if (!NUMBER.test(raw)) {
				throw new Error(`line ${i + 2}: “${raw.slice(0, 20)}” is not a number${/^\d+,\d+$/.test(raw) ? ' (write a decimal point, not a comma)' : ''}`);
			}
			return Number(raw);
		};
		return {label: cells[column.study].trim(), estimate: number('estimate'), lower: number('lower'), upper: number('upper')};
	});
}

/** The same studies as text, for the person to keep or for the replication script */
export function studiesText(studies) {
	const quote = (value) => (/[",\t\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
	return ['study,estimate,lower,upper', ...studies.map((s) => [quote(s.label), s.estimate, s.lower, s.upper].join(','))].join('\n');
}
