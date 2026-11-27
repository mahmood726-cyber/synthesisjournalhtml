// Reading and changing data when the rules run in our own database: in the
// browser for the demo, or inside the self-contained server.
import {TABLES, TABLE_FUNCTIONS} from './schema.js';

export const name = (value) => {
	if (typeof value !== 'string' || !/^[a-z_]{1,63}$/.test(value)) throw new Error(`bad name: ${value}`);
	return value;
};

/** @param {(sql: string, params?: any[]) => Promise<object[]>} query  runs as one person */
export function makeVerbs(query) {
	const select = (table, where = {}) => {
		if (!Object.hasOwn(TABLES, table)) throw new Error(`bad name: ${table}`);
		const keys = Object.keys(where);
		const filter = keys.map((k, i) => `${name(k)} = $${i + 1}`).join(' and ');
		return query(`select * from public.${table}${filter ? ` where ${filter}` : ''}`
			+ ` order by ${TABLES[table].join(', ')}`, keys.map((k) => where[k]));
	};
	const rpc = async (fn, args = {}) => {
		const keys = Object.keys(args);
		const named = keys.map((k, i) => `${name(k)} => $${i + 1}`).join(', ');
		const rows = await query(`select * from public.${name(fn)}(${named})`, keys.map((k) => args[k]));
		return TABLE_FUNCTIONS.has(fn) ? rows : rows[0]?.[fn];
	};
	return {select, rpc};
}
