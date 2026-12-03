// An author's affiliation, as the author wrote it, marked up for JATS: a country at the end
// becomes <country country="GB">, and a ROR address becomes an <institution-id>. Nothing is
// invented: if no country ends the text, the text stays as written.
import {escape, tidy, element} from './common.js';

const names = new Intl.DisplayNames('en', {type: 'region'});
const BY_NAME = new Map();
for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
	for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
		// UK is not the ISO code (GB is); EU, UN and EZ are not countries
		if (['UK', 'EU', 'UN', 'EZ'].includes(a + b)) continue;
		const code = a + b;
		let name;
		try { name = names.of(code); } catch { continue; }
		if (name && name !== code) BY_NAME.set(name.toLocaleLowerCase('en'), code);
	}
}
// Common ways of writing a country that the standard names do not cover
const ALIASES = {uk: 'GB', 'united kingdom': 'GB', 'u.k.': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB',
	'great britain': 'GB', usa: 'US', 'u.s.a.': 'US', 'u.s.': 'US', 'united states of america': 'US',
	america: 'US', korea: 'KR', 'south korea': 'KR', 'republic of korea': 'KR', russia: 'RU', iran: 'IR',
	turkey: 'TR', 'türkiye': 'TR', 'czech republic': 'CZ', vietnam: 'VN', taiwan: 'TW', 'hong kong': 'HK',
	'the netherlands': 'NL', holland: 'NL', uae: 'AE', tanzania: 'TZ', 'ivory coast': 'CI', palestine: 'PS'};

export const countryCode = (text) => {
	const key = tidy(text).replace(/[.]+$/, '').toLocaleLowerCase('en');
	return ALIASES[key] ?? BY_NAME.get(key) ?? null;
};

const ROR = /\s*(?:\(|\[)?\s*(?:ROR:?\s*)?(https:\/\/ror\.org\/0[a-z0-9]{8})\s*(?:\)|\])?/i;

/** The inside of an <aff>: text with a country element and a ROR identifier where they are stated */
export function affiliationXml(value) {
	let text = tidy(value);
	const ror = text.match(ROR)?.[1]?.toLowerCase();
	if (ror) text = tidy(text.replace(ROR, ' ')).replace(/[,;]\s*$/, '');
	const comma = text.lastIndexOf(',');
	const last = comma < 0 ? '' : text.slice(comma + 1);
	const code = last ? countryCode(last) : null;
	const body = code
		? `${escape(text.slice(0, comma + 1))} ${element('country', escape(tidy(last)), {country: code})}`
		: escape(text);
	// The DTD allows the identifier only inside an institution-wrap
	return (ror ? element('institution-wrap', element('institution-id', escape(ror), {'institution-id-type': 'ROR'})) : '') + body;
}

/** True when an affiliation names its country at the end (what Web of Science asks for) */
export const hasCountry = (value) => {
	const text = tidy(value);
	const comma = text.lastIndexOf(',');
	return comma >= 0 && Boolean(countryCode(text.slice(comma + 1)));
};
