// The article XML for PubMed Central and PubMed, the checks and the package,
// and names recorded in parts. With XML_OUT set, sample files are written there
// for checking against the official DTDs.
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {jatsArticle, jatsNotice, figuresOf, PUBLIC_ID} from '../app/xml/jats.js';
import {pubmedSet} from '../app/xml/pubmed.js';
import {encodeTiff} from '../app/xml/tiff.js';
import {pmcCheck, pmcPackage, packageName, readXml, tiffResolution} from '../app/xml/check.js';
import {abstractParts, licenceOf, nameParts, SAY} from '../app/xml/common.js';
import {crossrefXml} from '../app/deposit.js';
import {ris} from '../app/cite.js';
import {freshSite, submitted, decide, publishPaper, denied, JOURNAL} from './harness.mjs';

const save = async (name, xml) => {
	if (!process.env.XML_OUT) return;
	await mkdir(process.env.XML_OUT, {recursive: true});
	await writeFile(`${process.env.XML_OUT}/${name}.xml`, xml);
};

const journal = {slug: 'jim', name: 'Journal of Imagined Medicine & Care', issn: '1234-5679',
	copyright_holder: 'The Authors', language: 'en',
	about: {publisher: 'An Invented Society\n1 Made-up Street\nExampletown'}};

const fullText = {
	version: 1,
	sections: [
		{id: 's1', title: 'Introduction', level: 1, blocks: [
			{type: 'paragraph', content: [{text: 'Walking <helps> & '}, {text: 'more', bold: true, italic: true},
				{text: ' here'}, {cite: ['r1', 'r2']}, {text: '. See '}, {ref: 't1'}, {text: ' and '}, {ref: 'g001'},
				{text: '; '}, {text: 'the site', link: 'https://example.org/?a=1&b=2'}, {text: ', '},
				{text: 'write to us', link: 'mailto:desk@example.org'}, {text: ', H'}, {text: '2', sub: true},
				{text: 'O and x'}, {text: '2', sup: true}, {text: '.'}]},
		]},
		{id: 's2', title: 'Methods', level: 1, blocks: []},
		{id: 's3', title: 'Participants', level: 2, blocks: [
			{type: 'list', ordered: true, items: [[{text: 'Adults'}], [{text: 'Office workers'}]]},
			{type: 'list', ordered: false, items: [[{text: 'No limit on age'}]]},
		]},
		{id: 's4', title: 'Recruitment', level: 3, blocks: [{type: 'paragraph', content: [{text: 'By poster.'}]}]},
		{id: 's5', title: 'Results', level: 1, blocks: [
			{type: 'table', id: 't1', label: 'Table 1', caption: [{text: 'People by arm'}],
				head: [[{content: [{text: 'Arm'}], colspan: 1, rowspan: 2}, {content: [{text: 'People'}], colspan: 2, rowspan: 1}],
					[{content: [{text: 'Start'}], colspan: 1, rowspan: 1}, {content: [{text: 'End'}], colspan: 1, rowspan: 1}]],
				body: [[{content: [{text: 'Walk'}], colspan: 1, rowspan: 1}, {content: [{text: '60'}], colspan: 1, rowspan: 1},
					{content: [], colspan: 1, rowspan: 1}]],
				notes: [{text: 'Counts of people.'}]},
			{type: 'table', id: 't2', label: 'Table 2', caption: [{text: 'An empty table'}], body: [],
				head: [[{content: [{text: 'Only headings'}], colspan: 1, rowspan: 1}]], notes: []},
			{type: 'figure', id: 'g001', label: 'Figure 1', caption: [{text: 'Glucose after lunch'}],
				alt: 'Two lines; the walking group is lower.', file: 'g001.png', width: 800, height: 600},
		]},
	],
	references: [
		{id: 'r1', text: 'Writer A. A first paper. J Inv. 2020. doi:10.5555/ref.1', doi: '10.5555/ref.1', pmid: '123456'},
		{id: 'r2', text: 'Writer B. A second paper <draft>.', doi: null, pmid: null},
	],
	acknowledgements: 'We thank the invented volunteers.',
};

const article = {
	submission_id: '00000000-0000-4000-8000-000000000777', title: 'Walking after lunch & glucose <120 workers>',
	abstract: 'Background: Little is known.\n\nMethods: We walked.\n\nResults: It fell.\n\nConclusions: Walk.',
	authors: ['Ada Beatrice Lovelace', 'Suharto'], section: 'Research',
	author_details: [
		{name: 'Ada Beatrice Lovelace', given_names: 'Ada Beatrice', family_name: 'Lovelace',
			affiliation: 'Department of Sums, Example University', orcid: '0000-0002-1825-0097'},
		{name: 'Suharto', given_names: null, family_name: 'Suharto', affiliation: 'Clinic of Examples', orcid: null}],
	keywords: ['walking', 'blood sugar'], volume: '3', issue: '2', first_page: '15', last_page: '24',
	doi: '10.5555/jim.3.15', licence: 'CC BY 4.0', file_extension: 'pdf',
	received_on: new Date('2026-01-10T00:00:00Z'), accepted_on: '2026-02-20',
	published_at: new Date('2026-03-04T10:00:00Z'),
	competing_interests: 'None declared.', funding: 'An invented grant, number 1.',
};
const correction = {id: '00000000-0000-4000-8000-00000000c001', submission_id: article.submission_id,
	kind: 'correction', body: 'Table 1 had a wrong count.\n\nIt is 60.', published_at: new Date('2026-04-01T00:00:00Z')};
const retraction = {...correction, id: '00000000-0000-4000-8000-00000000c002', kind: 'retraction',
	body: 'The data cannot be verified.'};
const concern = {...correction, id: '00000000-0000-4000-8000-00000000c003', kind: 'expression_of_concern',
	body: 'The editors are looking into the source of the data. This notice will be updated.'};

// A small whole TIFF that states a resolution
function tiff(dpi) {
	return encodeTiff({width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(255), dpi});
}
const pdf = new TextEncoder().encode('%PDF-1.7 <x:xmpmeta pdfaid:part="2"> %%EOF');
const musts = (problems) => problems.filter((p) => p.level === 'must').map((p) => p.message);

describe('JATS', () => {
	test('a complete article carries its details, text and back matter', async () => {
		const {xml, problems} = jatsArticle({journal, article, fullText, graphics: new Map([['g001', 'tif']])});
		await save('jats-full', xml);
		assert.deepEqual(problems, []);
		const base = 'jim-3-2-00000000000040008000000000000777';
		for (const piece of [`PUBLIC "${PUBLIC_ID}" "https://jats.nlm.nih.gov/publishing/1.3/JATS-journalpublishing1-3.dtd"`, 'article-type="research-article"',
			'<journal-id journal-id-type="publisher-id">jim</journal-id>', '<issn publication-format="electronic">1234-5679</issn>',
			'<publisher-name>An Invented Society</publisher-name>', '<publisher-loc>1 Made-up Street, Exampletown</publisher-loc>',
			'<subj-group subj-group-type="heading">\n<subject>Research</subject>',
			'<article-title>Walking after lunch &amp; glucose &lt;120 workers&gt;</article-title>',
			'<name><surname>Lovelace</surname><given-names>Ada Beatrice</given-names></name>',
			'<name><surname>Suharto</surname></name>',
			'<contrib-id contrib-id-type="orcid">https://orcid.org/0000-0002-1825-0097</contrib-id>',
			'<aff id="aff-2"><label>2</label>Clinic of Examples</aff>',
			'<pub-date date-type="pub" publication-format="electronic" iso-8601-date="2026-03-04"><day>04</day><month>03</month><year>2026</year></pub-date><pub-date date-type="collection" publication-format="electronic"><year>2026</year></pub-date>',
			'<volume>3</volume>\n<issue>2</issue>\n<fpage>15</fpage><lpage>24</lpage>',
			'<date date-type="received" iso-8601-date="2026-01-10">', '<date date-type="accepted" iso-8601-date="2026-02-20">',
			'<copyright-statement>© 2026 The Authors</copyright-statement>', '<copyright-year>2026</copyright-year>',
			'<license license-type="open-access" xlink:href="https://creativecommons.org/licenses/by/4.0/">',
			'<ali:license_ref>https://creativecommons.org/licenses/by/4.0/</ali:license_ref>',
			'<sec>', '<title>Background</title><p>Little is known.</p>', '<kwd>blood sugar</kwd>',
			'<funding-statement>An invented grant, number 1.</funding-statement>',
			'<fn fn-type="coi-statement" id="fn-coi">', '<ack>',
			'[<xref ref-type="bibr" rid="r1">1</xref>, <xref ref-type="bibr" rid="r2">2</xref>]',
			'<xref ref-type="table" rid="t1">Table 1</xref>', '<xref ref-type="fig" rid="g001">Figure 1</xref>',
			'<bold><italic>more</italic></bold>', '<list list-type="order">', '<th rowspan="2">Arm</th>',
			`<graphic xlink:href="${base}-g001.tif"/>`,
			'doi:<pub-id pub-id-type="doi">10.5555/ref.1</pub-id> <pub-id pub-id-type="pmid">123456</pub-id></mixed-citation>']) {
			assert.ok(xml.includes(piece), piece);
		}
		// A level 3 section sits inside level 2, which sits inside level 1
		assert.match(xml, /<sec id="s2">\n<title>Methods<\/title>\n<sec id="s3">[\s\S]*<sec id="s4">[\s\S]*<\/sec>\n<\/sec>\n<\/sec>\n<sec id="s5">/);
		readXml(xml);
		assert.deepEqual(pmcCheck(xml, {pdf, figures: new Map([[`${base}-g001.tif`, tiff(600)]])}), []);
		assert.deepEqual(figuresOf(fullText).map((f) => f.id), ['g001']);
	});

	test('a reference naming its DOI and its PMID has each marked once, where it stands', () => {
		const {xml} = jatsArticle({journal, article, fullText: {sections: [], references: [
			{id: 'r1', text: 'Writer A. A paper. doi:10.5555/ref.1. PMID: 123456.', doi: '10.5555/ref.1', pmid: '123456'}]}});
		assert.ok(xml.includes('doi:<pub-id pub-id-type="doi">10.5555/ref.1</pub-id>. PMID: <pub-id pub-id-type="pmid">123456</pub-id>.</mixed-citation>'));
	});

	test('the full text on the record is used when none is passed',() => {
		const {xml} = jatsArticle({journal, article: {...article, full_text: fullText}});
		assert.match(xml, /<body>/);
	});

	test('without full text there is front matter, and it says PubMed Central will refuse it', async () => {
		const {xml, problems} = jatsArticle({journal, article});
		await save('jats-nofulltext', xml);
		assert.ok(problems.includes(SAY.noText));
		assert.doesNotMatch(xml, /<body|<ref-list/);
		assert.match(xml, /<fn fn-type="coi-statement"/);
		assert.deepEqual(musts(pmcCheck(xml, {pdf: true})), [SAY.noText]);
	});

	test('nothing missing is invented', async () => {
		const bare = {submission_id: 'abc-1', title: 'Bare', abstract: '', authors: ['Jan van der Berg'],
			published_at: new Date('2020-01-02T00:00:00Z'), licence: null, imported: true};
		const {xml, problems} = jatsArticle({journal: {slug: 'j', name: 'J', about: {}}, article: bare});
		// Without an ISSN the DTD refuses the file, so no sample is written of it;
		// with one, a file lacking everything else must still be valid
		const least = {submission_id: 'abc-2', title: 'Least', authors: [], published_at: null};
		await save('jats-least', jatsArticle({journal: {slug: 'j', name: 'J', issn: '1234-5679'}, article: least}).xml);
		await save('jats-bare', jatsArticle({journal: {slug: 'j', name: 'J', issn: '1234-5679'}, article: bare}).xml);
		for (const wanted of [SAY.noIssn, SAY.noPublisher, SAY.noHeading, SAY.unsplit('Jan van der Berg'),
			SAY.noVolume, SAY.noPages, SAY.noCopyright, SAY.noLicence, SAY.noDoi, SAY.noReceived,
			SAY.noAccepted, SAY.noAbstract, SAY.noKeywords, SAY.noCompeting, SAY.noText]) {
			assert.ok(problems.includes(wanted), wanted);
		}
		assert.match(xml, /<string-name>Jan van der Berg<\/string-name>/);
		assert.match(xml, /article-type="other"/);
		assert.doesNotMatch(xml, /surname|<issn|<publisher|<permissions|<history|<volume|<fpage|CC BY|<article-categories|undefined|null/);
		const found = musts(pmcCheck(xml));
		for (const wanted of [SAY.noIssn, SAY.noPublisher, SAY.noHeading, SAY.unsplit('Jan van der Berg'),
			SAY.noVolume, SAY.noPages, SAY.noCopyright, SAY.noLicence, SAY.noText]) {
			assert.ok(found.includes(wanted), wanted);
		}
	});

	test('one name, a given name only, and parts that are incomplete', async () => {
		const people = [{name: 'Sukarno', given_names: 'Sukarno'}, {name: 'Ana Maria Silva', family_name: 'Silva'},
			{name: 'Li Na', given_names: 'Na', family_name: 'Wang'}];
		const {xml, problems} = jatsArticle({journal, article: {...article, author_details: people}});
		await save('jats-names', xml);
		assert.match(xml, /<name name-style="given-only"><given-names>Sukarno<\/given-names><\/name>/);
		assert.match(xml, /<string-name>Ana Maria Silva<\/string-name>/);
		assert.ok(problems.includes(SAY.noGiven('Ana Maria Silva')));
		assert.ok(problems.some((p) => /Wang|Li Na/.test(p) && /does not appear/.test(p)));
		assert.equal(nameParts({name: 'A B'}).kind, 'unsplit');
		assert.equal(nameParts({name: 'A B', given_names: 'A'}).kind, 'unsplit');
	});

	test('unsound full text is reported and the file stays sound', async () => {
		const bad = {sections: [
			{id: 's1', title: 'One', level: 3, blocks: [
				{type: 'paragraph', content: [{cite: ['r9']}, {ref: 't9'}, {text: 'x', link: 'javascript:alert(1)'}]},
				{type: 'figure', id: 's1', label: 'Figure 1', caption: [{text: 'Words'}], alt: '', file: null},
				{type: 'video'}, {type: 'table', id: 'Bad Id', label: '', caption: [], head: [], body: [], notes: []},
				{type: 'paragraph', content: []},
				{type: 'table', id: 't5', label: 'Table 5', caption: [{text: 'Words'}], head: [], body: [], notes: []},
				{type: 'list', ordered: false, items: []},
			]},
			{id: 's2', title: '', level: 1, blocks: []},
			{id: 's3', title: '', level: 2, blocks: [{type: 'paragraph', content: [{text: 'Nested.'}]}]}],
		references: [{id: 'r1', text: '', doi: 'x', pmid: 'y'}]};
		const {xml, problems} = jatsArticle({journal, article, fullText: bad});
		await save('jats-unsound', xml);
		assert.doesNotMatch(xml, /javascript|ref-type="(bibr|table|fig)"|<graphic|<ref-list/);
		// A section without a heading still has the element the format asks for
		assert.ok(xml.includes(['<sec id="s2">', '<title/>', '<sec id="s3">', '<title/>', '<p>Nested.</p>'].join('\n')));
		const opening = jatsArticle({journal, article, fullText: {sections: [
			{id: 's1', title: '', level: 1, blocks: [{type: 'paragraph', content: [{text: 'First words.'}]}]},
			{id: 's2', title: 'Next', level: 1, blocks: []}]}});
		await save('jats-opening', opening.xml);
		assert.ok(opening.xml.includes(['<body>', '<p>First words.</p>', '<sec id="s2">'].join('\n')));
		for (const pattern of [/has no heading/, /cites a reference/, /mentions a table/, /not a web/, /repeated identifier/,
			/Figure 1 has no image/, /unknown kind/, /no rows/, /without any text/, /no description/]) {
			assert.ok(problems.some((p) => pattern.test(p)), String(pattern));
		}
		assert.deepEqual(musts(pmcCheck(xml, {pdf: true})), ['Figure 1 has no image file.']);
	});

	test('an article number is tagged as one, and a single page is not', () => {
		const {xml} = jatsArticle({journal, article: {...article, first_page: 'e01234', last_page: null}});
		assert.match(xml, /<elocation-id>e01234<\/elocation-id>/);
		assert.doesNotMatch(xml, /<fpage>/);
		assert.match(jatsArticle({journal, article: {...article, first_page: 'E12', last_page: null}}).xml,
			/<fpage>E12<\/fpage>/);
	});

	test('licences give an address only where the record settles it', () => {
		const cc = (kind) => `https://creativecommons.org/licenses/${kind}/4.0/`;
		for (const [recorded, url] of [['CC BY 4.0', cc('by')], ['cc-by-nc-sa 4.0', cc('by-nc-sa')],
			['CC BY-ND 4.0 International', cc('by-nd')],
			['Creative Commons Attribution-NonCommercial 4.0 International', cc('by-nc')],
			['Creative Commons Attribution 4.0 International License', cc('by')],
			['http://creativecommons.org/licenses/by/4.0', cc('by')],
			['https://creativecommons.org/licenses/by-sa/3.0/igo/legalcode', 'https://creativecommons.org/licenses/by-sa/3.0/igo/'],
			['CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
			['https://example.org/terms', 'https://example.org/terms'],
			['CC BY', null], ['CC BY 9.0', null], ['CC BY-XX 4.0', null], ['All rights reserved', null], ['', null]]) {
			assert.equal(licenceOf(recorded).url, url, recorded);
		}
		assert.ok(licenceOf('CC BY').unversioned);
		const {xml, problems} = jatsArticle({journal, article: {...article, licence: 'CC BY'}});
		assert.doesNotMatch(xml, /creativecommons|open-access/);
		assert.ok(problems.includes(SAY.noLicenceVersion));
	});

	test('abstracts are structured only when every part has a label', () => {
		assert.deepEqual(abstractParts('METHODS: a\nRESULTS: b').map((p) => p.label), ['METHODS', 'RESULTS']);
		assert.deepEqual(abstractParts('Background\nx\n\nMethods and results. y').map((p) => p.text), ['x', 'y']);
		assert.deepEqual(abstractParts('Methods: only one part').map((p) => p.label), [null]);
		assert.deepEqual(abstractParts('Methods: a\n\nThen more.').map((p) => p.label), [null, null]);
		assert.deepEqual(abstractParts('Results were good.\n\nSetting up took long.').map((p) => p.label), [null, null]);
		assert.deepEqual(abstractParts(''), []);
	});

	test('corrections and retractions are articles of their own, linked back', async () => {
		for (const [name, notice, type, kind, heading] of [
			['jats-correction', correction, 'corrected-article', 'correction', 'Correction'],
			['jats-retraction', retraction, 'retracted-article', 'retraction', 'Retraction'],
			['jats-expression-of-concern', concern, 'object-of-concern', 'expression-of-concern', 'Expression of concern']]) {
			const {xml, problems} = jatsNotice({journal, article, notice, licence: 'CC BY 4.0'});
			await save(name, xml);
			assert.match(xml, new RegExp(`article-type="${kind}"`));
			assert.ok(xml.includes(`<related-article id="ra-1" related-article-type="${type}" ext-link-type="doi" xlink:href="10.5555/jim.3.15" vol="3" issue="2" page="15"/>`));
			assert.ok(xml.includes(`<article-id pub-id-type="publisher-id">${notice.id}</article-id>`));
			assert.ok(xml.includes(`<article-title>${heading}: Walking`), heading);
			assert.match(xml, /<body>\n<p>(Table 1|The data|The editors)/);
			assert.doesNotMatch(xml, /<contrib/);
			assert.ok(problems.includes(SAY.noVolume) && problems.includes(SAY.noPages));
			// What the system does not record for a notice is still reported
			assert.deepEqual(musts(pmcCheck(xml)), [SAY.noVolume, SAY.noPages]);
		}
		const bare = jatsNotice({journal: {slug: 'j', name: 'J', issn: '1234-5679'}, article: {...article, doi: null, volume: null},
			notice: correction});
		await save('jats-correction-bare', bare.xml);
		assert.ok(bare.problems.some((p) => /link to it may not be followed/.test(p)));
		assert.ok(musts(pmcCheck(bare.xml)).some((m) => /no DOI and no volume/.test(m)));
		const {problems} = jatsArticle({journal, article, notices: [correction]});
		assert.ok(problems.some((p) => /correction notice dated 2026-04-01/.test(p)));
		assert.throws(() => jatsNotice({journal, article, notice: {...correction, submission_id: 'other'}}), /another/);
		assert.throws(() => jatsNotice({journal, article, notice: {...correction, kind: 'praise'}}), /expression of concern/);
		assert.ok(jatsArticle({journal, article, notices: [concern]}).problems.some((p) => /expression of concern notice dated 2026-04-01/.test(p)));
	});
});

describe('checks and the PubMed Central package', () => {
	const made = () => jatsArticle({journal, article, fullText, graphics: new Map([['g001', 'tif']])}).xml;
	const base = packageName(journal, article);

	test('figure formats, files and names are checked', () => {
		const png = jatsArticle({journal, article, fullText}).xml;
		assert.ok(musts(pmcCheck(png)).some((m) => /TIFF or EPS/.test(m)));
		const xml = made();
		assert.ok(musts(pmcCheck(xml, {pdf})).some((m) => /not been supplied/.test(m)));
		const fake = new Map([[`${base}-g001.tif`, new TextEncoder().encode('\u0089PNG')]]);
		assert.ok(musts(pmcCheck(xml, {pdf, figures: fake})).some((m) => /not really a TIFF/.test(m)));
		const low = pmcCheck(xml, {pdf, figures: new Map([[`${base}-g001.tif`, tiff(72)]])});
		assert.deepEqual(low.map((p) => p.level), ['should']);
		assert.match(low[0].message, /72 dots/);
		assert.equal(tiffResolution(tiff(600)), 600);
		assert.equal(tiffResolution(new Uint8Array([0x49, 0x49, 42, 0, 255, 255, 255, 255])), null);
		const spaced = xml.replace(`${base}-g001.tif`, 'my figure.tif');
		assert.ok(musts(pmcCheck(spaced)).some((m) => /space/.test(m)));
	});

	test('broken or incomplete files are caught', () => {
		assert.match(pmcCheck('<article>')[0].message, /not well-formed/);
		assert.match(pmcCheck('<records/>')[0].message, /not a JATS article/);
		assert.match(pmcCheck('<article>&nbsp;</article>')[0].message, /not well-formed/);
		const xml = made();
		for (const [from, to, message] of [
			[/<issn[^>]*>[^<]*<\/issn>/, '', SAY.noIssn],
			[/<!DOCTYPE[^>]*>/, '', /DTD/],
			[/<pub-date [\s\S]*?<\/pub-date>/, '', SAY.noDate],
			[/<copyright-year>2026<\/copyright-year>/, '', SAY.noCopyrightYear],
			[/rid="t1"/, 'rid="t7"', /points to “t7”/],
			[/id="s2"/, 'id="s1"', /used twice/],
			[/<body>[\s\S]*<\/body>/, '<body/>', SAY.noText],
		]) {
			const found = musts(pmcCheck(xml.replace(from, to)));
			assert.ok(found.some((m) => (message instanceof RegExp ? message.test(m) : m === message)), String(from));
		}
		assert.ok(pmcCheck(xml).some((p) => p.level === 'should' && /no matching PDF/i.test(p.message)));
		assert.ok(pmcCheck(xml, {pdf: new TextEncoder().encode('%PDF-1.4')}).some((p) => /PDF\/A/.test(p.message)));
		assert.ok(musts(pmcCheck(xml, {pdf: new TextEncoder().encode('PK')})).includes('The matching file is not a PDF.'));
	});

	test('the package holds matching names and no folders', () => {
		const xml = made();
		const figures = new Map([[`${base}-g001.tif`, tiff(600)], ['unused.tif', tiff(600)]]);
		const pack = pmcPackage({journal, article, xml, pdf, figures});
		assert.equal(pack.name, `${base}.zip`);
		assert.deepEqual(pack.files, [`${base}.xml`, `${base}.pdf`, `${base}-g001.tif`]);
		assert.deepEqual(pack.problems, []);
		assert.equal(new DataView(pack.bytes.buffer).getUint32(0, true), 0x04034b50);
		const without = pmcPackage({journal, article, xml, pdf: new TextEncoder().encode('not a pdf')});
		assert.deepEqual(without.files, [`${base}.xml`]);
		const notice = jatsNotice({journal, article, notice: correction});
		assert.equal(pmcPackage({journal, article, notice: correction, xml: notice.xml}).name,
			'jim-0000000000004000800000000000c001.zip');
		assert.equal(packageName({slug: 'a-b'}, {submission_id: 'X/1 ?', volume: '3 %'}), 'ab-3-x1');
		assert.throws(() => packageName(journal, {submission_id: '??'}), /identifier/);
	});
});

describe('PubMed', () => {
	test('elements come in the stated order, and what cannot be sent is explained', async () => {
		const unsplit = {...article, submission_id: 'b', title: 'Unsplit', author_details: [{name: 'Ada Lovelace'}]};
		const half = {...article, submission_id: 'c', title: 'Half', author_details: [{name: 'Ada Lovelace', family_name: 'Lovelace'}]};
		const given = {...article, submission_id: 'd', title: 'Given', author_details: [{name: 'Ada', given_names: 'Ada'}]};
		const gone = {...article, submission_id: 'e', title: 'Gone'};
		const dateless = {...article, submission_id: 'f', title: 'Dateless', published_at: null};
		const {xml, count, left} = pubmedSet({journal, articles: [{...article, full_text: fullText}, unsplit, half, given, gone, dateless],
			notices: [{...retraction, submission_id: 'e'}]});
		await save('pubmed-full', xml);
		assert.equal(count, 1);
		assert.deepEqual(left.map((l) => [l.title, l.reason]), [
			['Unsplit', 'no family name is recorded for Ada Lovelace'],
			['Half', 'no given names are recorded for Ada Lovelace'],
			['Given', 'no family name is recorded for Ada'],
			['Gone', 'it has been retracted'],
			['Dateless', 'no publication date is recorded']]);
		const order = ['Journal', 'ArticleTitle', 'FirstPage', 'LastPage', 'ELocationID', 'Language', 'AuthorList',
			'PublicationType', 'ArticleIdList', 'History', 'Abstract', 'CopyrightInformation', 'CoiStatement',
			'ObjectList', 'ReferenceList'];
		const record = readXml(xml.replace(/<!DOCTYPE[^>]*>/, '')).root.children.find((c) => c.name === 'Article');
		assert.deepEqual(record.children.filter((c) => c.name).map((c) => c.name), order);
		for (const piece of ['<Author><FirstName>Ada Beatrice</FirstName><LastName>Lovelace</LastName><AffiliationInfo>',
			'<Author><FirstName EmptyYN="Y"/><LastName>Suharto</LastName>',
			'<Identifier Source="ORCID">0000-0002-1825-0097</Identifier>', '<PubDate PubStatus="epublish">',
			'<AbstractText Label="Background">Little is known.</AbstractText>', '<ArticleId IdType="pubmed">123456</ArticleId>']) {
			assert.ok(xml.includes(piece), piece);
		}
	});

	test('a plain article, and a journal that cannot be sent at all', async () => {
		const plain = {submission_id: 'p', title: 'Plain <one>', abstract: 'First.\n\nSecond.', authors: ['Ada Lovelace'],
			author_details: [{name: 'Ada Lovelace', family_name: 'Lovelace', given_names: 'Ada'}],
			published_at: new Date('2026-01-01T00:00:00Z')};
		const small = {name: 'J', issn: '1234-5679', about: {publisher: 'P'}};
		const {xml} = pubmedSet({journal: small, articles: [plain]});
		await save('pubmed-plain', xml);
		assert.match(xml, /<Abstract>First\.\n\nSecond\.<\/Abstract>/);
		assert.doesNotMatch(xml, /Volume|Copyright|CoiStatement|Language|undefined|null/);
		for (const [broken, reason] of [[{...small, issn: null}, 'the journal has no ISSN'],
			[{...small, about: {}}, 'no publisher name is among the journal’s statements']]) {
			const out = pubmedSet({journal: broken, articles: [plain]});
			assert.deepEqual([out.xml, out.count, out.left], [null, 0, [{title: 'Plain <one>', reason}]]);
		}
	});
});

describe('names recorded in parts', () => {
	const withSite = (fn) => async () => {
		const site = await freshSite();
		try {
			await fn(site);
		} finally {
			await site.close();
		}
	};
	const parts = async (site, paper) => (await site.db.query(
		`select given_names, family_name from public.submission_authors where submission_id = $1 order by position`,
		[paper])).rows.map((r) => [r.given_names, r.family_name]);
	const draft = async (site) => {
		const paper = await site.call('author', 'create_submission', JOURNAL, 'Paper', 'Abstract', 'Ada Lovelace');
		await site.call('author', 'add_coauthor', paper, 'Suharto', 'one@example.org');
		await site.addFile('author', paper, 'manuscript');
		await site.addFile('author', paper, 'anonymised_manuscript');
		return paper;
	};
	const describeAuthors = (site, who, paper, authors) =>
		site.call(who, 'describe_submission', paper, JSON.stringify(authors), 'None', '');

	test('authors record them, they reach the published record, and nothing is split', withSite(async (site) => {
		const paper = await draft(site);
		await describeAuthors(site, 'author', paper, [
			{email: site.email('author'), given_names: ' Ada ', family_name: 'Lovelace', affiliation: 'Uni'},
			{email: 'one@example.org', given_names: '', family_name: ''}]);
		assert.deepEqual(await parts(site, paper), [['Ada', 'Lovelace'], [null, null]]);
		// One person has only one name, and says so
		await describeAuthors(site, 'author', paper, [{email: 'one@example.org', family_name: 'Suharto'}]);
		// A caller that does not send them leaves them as they are
		await describeAuthors(site, 'author', paper, [{email: site.email('author'), affiliation: 'Uni 2'}]);
		assert.deepEqual((await parts(site, paper))[0], ['Ada', 'Lovelace']);
		for (const bad of ['x'.repeat(201), 'A‮da', 'A\tda', '​']) {
			await assert.rejects(describeAuthors(site, 'author', paper,
				[{email: site.email('author'), family_name: bad}]), /check/, JSON.stringify(bad.slice(0, 9)));
		}
		await denied(describeAuthors(site, 'stranger', paper, []));
		await site.send('author', paper);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await publishPaper(site, 'editor', paper);
		const [row] = await site.run(null, 'select authors, author_details from public.articles');
		assert.deepEqual(row.authors, ['Ada Lovelace', 'Suharto']);
		assert.deepEqual(row.author_details.map((a) => [a.name, a.given_names, a.family_name, a.affiliation]),
			[['Ada Lovelace', 'Ada', 'Lovelace', 'Uni 2'], ['Suharto', null, 'Suharto', null]]);
	}));

	test('removing a co-author does not move names to the wrong person', withSite(async (site) => {
		const paper = await draft(site);
		await site.call('author', 'add_coauthor', paper, 'Bo Last', 'two@example.org');
		await describeAuthors(site, 'author', paper, [{email: 'two@example.org', given_names: 'Bo', family_name: 'Last'}]);
		await site.call('author', 'remove_coauthor', paper, 'one@example.org');
		await site.send('author', paper);
		await decide(site, 'editor', paper, 'accept', 'Yes');
		await publishPaper(site, 'editor', paper);
		const [row] = await site.run(null, 'select author_details from public.articles');
		assert.deepEqual(row.author_details.map((a) => [a.name, a.family_name]),
			// The first was given no parts here; the harness records a single name
			[['Ada Lovelace', 'Ada Lovelace'], ['Bo Last', 'Last']]);
	}));

	test('a revision may change them', withSite(async (site) => {
		const paper = await submitted(site);
		await decide(site, 'editor', paper, 'revisions', 'Again.');
		await site.addFile('author', paper, 'manuscript', 'second');
		await site.addFile('author', paper, 'anonymised_manuscript', 'second blind');
		await site.call('author', 'submit_revision', paper, 'T', 'A', 'Done', 'None', '',
			JSON.stringify([{email: site.email('author'), given_names: 'Ada', family_name: 'Author'}]));
		assert.deepEqual((await parts(site, paper))[0], ['Ada', 'Author']);
	}));

	const bring = async (site, names) => {
		await site.call('manager', 'import_prepare', JOURNAL, '5', null);
		if (names) await site.call('manager', 'import_author_names', JOURNAL, '5', JSON.stringify(names));
		return site.call('manager', 'import_article', JOURNAL, '5', JSON.stringify({title: 'Old', published: '2020-01-01',
			authors: [{name: 'Nadia Example'}, {name: 'Sukarno'}]}));
	};

	test('an import keeps the parts the old system held', withSite(async (site) => {
		const id = await bring(site, [{name: 'Nadia Example', given_names: 'Nadia', family_name: 'Example'},
			{name: 'Sukarno', given_names: 'Sukarno', family_name: ''}]);
		assert.deepEqual(await parts(site, id), [['Nadia', 'Example'], ['Sukarno', null]]);
		const [row] = await site.run(null, 'select author_details from public.articles');
		assert.deepEqual(row.author_details.map((a) => [a.given_names, a.family_name]),
			[['Nadia', 'Example'], ['Sukarno', null]]);
	}));

	test('parts that do not belong to the author in that place are ignored', withSite(async (site) => {
		const id = await bring(site, [{name: 'Sukarno', family_name: 'Sukarno'}, 'nonsense']);
		assert.deepEqual(await parts(site, id), [[null, null], [null, null]]);
	}));

	test('only the manager who is importing may send them', withSite(async (site) => {
		await site.call('manager', 'import_prepare', JOURNAL, '5', null);
		for (const who of ['editor', 'author', 'stranger', 'otherEditor', null]) {
			await denied(site.call(who, 'import_author_names', JOURNAL, '5', '[]'));
		}
		await denied(site.call('manager', 'import_author_names', JOURNAL, '6', '[]'));
		for (const bad of ['{}', '"x"', JSON.stringify(Array(10001).fill({}))]) {
			await assert.rejects(site.call('manager', 'import_author_names', JOURNAL, '5', bad), /list/);
		}
		await site.call('manager', 'grant_role', JOURNAL, '00000000-0000-4000-8000-000000000007', 'manager');
		await denied(site.call('stranger', 'import_author_names', JOURNAL, '5', '[]'));
		await site.call('manager', 'import_article', JOURNAL, '5', JSON.stringify({title: 'Old',
			published: '2020-01-01', authors: [{name: 'A'}]}));
		await denied(site.call('manager', 'import_author_names', JOURNAL, '5', '[]'));
		await denied(site.run('manager', 'select names from app.imports'));
	}));

	test('Crossref and RIS use the parts when they are recorded', () => {
		const {xml} = crossrefXml({journal, articles: [article, {...article, submission_id: 'z', doi: '10.5555/z',
			author_details: [{name: 'Ana Maria Silva', family_name: 'Silva'}, {name: 'Jan Berg'}]}]},
		'https://j.example.org/', {depositor: 'D', email: 'd@example.org', registrant: 'R', batch: 'batch'});
		assert.match(xml, /<given_name>Ada Beatrice<\/given_name><surname>Lovelace<\/surname>/);
		assert.match(xml, /<person_name sequence="additional" contributor_role="author"><surname>Suharto<\/surname>/);
		assert.match(xml, /<surname>Ana Maria Silva<\/surname>/);
		assert.match(xml, /<surname>Jan Berg<\/surname>/);
		const text = ris(journal, article, 'https://x/');
		assert.match(text, /AU {2}- Lovelace, Ada Beatrice\r\nAU {2}- Suharto\r\n/);
		assert.match(ris(journal, {...article, author_details: []}, ''), /AU {2}- Ada Beatrice Lovelace\r\n/);
	});
});
