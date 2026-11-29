// The languages an article, or a title and abstract added to it, can be said to
// be in. The database keeps the same codes (app.language_codes in
// db/migrations/0027_languages.sql); tests/languages.test.mjs compares them.
//
// Each row: ISO 639-1 code, English name, the language's own name, ISO 639-2/B
// (which DOAJ takes), ISO 639-3 (used in OAI-PMH records), and "rtl" where it is
// written from right to left. The own names have not been checked by speakers.
const ROWS = [
	['af', 'Afrikaans', 'Afrikaans', 'afr', 'afr'],
	['am', 'Amharic', 'አማርኛ', 'amh', 'amh'],
	['ar', 'Arabic', 'العربية', 'ara', 'ara', 'rtl'],
	['bg', 'Bulgarian', 'български', 'bul', 'bul'],
	['bn', 'Bengali', 'বাংলা', 'ben', 'ben'],
	['ca', 'Catalan', 'català', 'cat', 'cat'],
	['cs', 'Czech', 'čeština', 'cze', 'ces'],
	['da', 'Danish', 'dansk', 'dan', 'dan'],
	['de', 'German', 'Deutsch', 'ger', 'deu'],
	['el', 'Greek', 'Ελληνικά', 'gre', 'ell'],
	['en', 'English', 'English', 'eng', 'eng'],
	['es', 'Spanish', 'español', 'spa', 'spa'],
	['et', 'Estonian', 'eesti', 'est', 'est'],
	['fa', 'Persian', 'فارسی', 'per', 'fas', 'rtl'],
	['fi', 'Finnish', 'suomi', 'fin', 'fin'],
	['fr', 'French', 'français', 'fre', 'fra'],
	['gu', 'Gujarati', 'ગુજરાતી', 'guj', 'guj'],
	['ha', 'Hausa', 'Hausa', 'hau', 'hau'],
	['he', 'Hebrew', 'עברית', 'heb', 'heb', 'rtl'],
	['hi', 'Hindi', 'हिन्दी', 'hin', 'hin'],
	['hr', 'Croatian', 'hrvatski', 'hrv', 'hrv'],
	['hu', 'Hungarian', 'magyar', 'hun', 'hun'],
	['hy', 'Armenian', 'հայերեն', 'arm', 'hye'],
	['id', 'Indonesian', 'Bahasa Indonesia', 'ind', 'ind'],
	['ig', 'Igbo', 'Igbo', 'ibo', 'ibo'],
	['it', 'Italian', 'italiano', 'ita', 'ita'],
	['ja', 'Japanese', '日本語', 'jpn', 'jpn'],
	['ka', 'Georgian', 'ქართული', 'geo', 'kat'],
	['kk', 'Kazakh', 'қазақ тілі', 'kaz', 'kaz'],
	['ko', 'Korean', '한국어', 'kor', 'kor'],
	['lt', 'Lithuanian', 'lietuvių', 'lit', 'lit'],
	['lv', 'Latvian', 'latviešu', 'lav', 'lav'],
	['ml', 'Malayalam', 'മലയാളം', 'mal', 'mal'],
	['mr', 'Marathi', 'मराठी', 'mar', 'mar'],
	['ms', 'Malay', 'Bahasa Melayu', 'may', 'msa'],
	['nl', 'Dutch', 'Nederlands', 'dut', 'nld'],
	['no', 'Norwegian', 'norsk', 'nor', 'nor'],
	['pa', 'Punjabi', 'ਪੰਜਾਬੀ', 'pan', 'pan'],
	['pl', 'Polish', 'polski', 'pol', 'pol'],
	['ps', 'Pashto', 'پښتو', 'pus', 'pus', 'rtl'],
	['pt', 'Portuguese', 'português', 'por', 'por'],
	['ro', 'Romanian', 'română', 'rum', 'ron'],
	['ru', 'Russian', 'русский', 'rus', 'rus'],
	['si', 'Sinhala', 'සිංහල', 'sin', 'sin'],
	['sk', 'Slovak', 'slovenčina', 'slo', 'slk'],
	['sl', 'Slovenian', 'slovenščina', 'slv', 'slv'],
	['so', 'Somali', 'Soomaali', 'som', 'som'],
	['sq', 'Albanian', 'shqip', 'alb', 'sqi'],
	['sr', 'Serbian', 'српски', 'srp', 'srp'],
	['sv', 'Swedish', 'svenska', 'swe', 'swe'],
	['sw', 'Swahili', 'Kiswahili', 'swa', 'swa'],
	['ta', 'Tamil', 'தமிழ்', 'tam', 'tam'],
	['te', 'Telugu', 'తెలుగు', 'tel', 'tel'],
	['th', 'Thai', 'ไทย', 'tha', 'tha'],
	['tr', 'Turkish', 'Türkçe', 'tur', 'tur'],
	['uk', 'Ukrainian', 'українська', 'ukr', 'ukr'],
	['ur', 'Urdu', 'اردو', 'urd', 'urd', 'rtl'],
	['uz', 'Uzbek', 'oʻzbek', 'uzb', 'uzb'],
	['vi', 'Vietnamese', 'Tiếng Việt', 'vie', 'vie'],
	['xh', 'Xhosa', 'isiXhosa', 'xho', 'xho'],
	['yo', 'Yoruba', 'Yorùbá', 'yor', 'yor'],
	['zh', 'Chinese', '中文', 'chi', 'zho'],
	['zu', 'Zulu', 'isiZulu', 'zul', 'zul'],
];

export const LANGUAGES = new Map(ROWS.map(([code, name, own, b, t, way]) =>
	[code, {code, name, own, b, t, dir: way === 'rtl' ? 'rtl' : 'ltr'}]));

/** The row for a recorded code, or null: nothing is assumed about any other */
export const languageOf = (code) => LANGUAGES.get(code) ?? null;

/** A language's name for itself, as a heading */
export const autonym = ({own, code}) => own.charAt(0).toLocaleUpperCase(code) + own.slice(1);

/** At most this many languages besides the main one; the database says the same */
export const MOST_ADDED = 5;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * The added titles, abstracts and keywords of a record, as far as they can be
 * used: a known language, and something said in it.
 * @returns {{language: object, title: string, abstract: string, keywords: string[]}[]}
 */
export function translationsOf(record) {
	const list = Array.isArray(record?.translations) ? record.translations : [];
	return list.map((entry) => ({
		language: languageOf(entry?.language),
		title: text(entry?.title),
		abstract: text(entry?.abstract),
		keywords: (Array.isArray(entry?.keywords) ? entry.keywords : []).map(text).filter(Boolean),
	})).filter((t) => t.language && t.language.code !== record.language
		&& (t.title || t.abstract || t.keywords.length));
}
