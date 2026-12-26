import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { parseKindleClippings } from '../src/core/parseClippings';
import { parseKindleHtml } from '../src/core/parseKindleHtml';
import { parseKoreaderJson, parseKoreaderLua } from '../src/core/parseKoreader';
import { detectBinaryFormat, detectFormat, isProFormat, parseImport, parseBinaryImport } from '../src/core/detect';
import { parseKoboSqlite } from '../src/core/parseKobo';
import { isSqliteHeader, readSqlite } from '../src/core/sqlite';
import { dedupeHighlights } from '../src/core/dedupe';
import { applyRegion, blockId, knownIdsInNote, notePath, previewFileName, previewFrontmatter, previewHighlight, previewHighlights, renderCallout, renderHighlight, syncHighlights } from '../src/core/notes';
import { booksInExport, importPreviewBookLine, importPreviewDetails, importPreviewHeadline, importResultHeadline, lockedProPreview, normalizeHighlightStyle, parseNoteTags } from '../src/core/importPreview';
import { VaultLike } from '../src/core/model';
import { bookKey } from '../src/core/text';
import { emptyResultMessage, importSummary } from '../src/core/summary';
import { parseLuaValue } from '../src/core/parseLua';
import { looksLikeMoonReaderTxtHead, MOON_TXT_HEAD_BYTES, moonColourHex, moonColourName, moonTime, parseMoonReaderMrexpt, parseMoonReaderTxt } from '../src/core/parseMoonReader';
import { describeImportFile, shouldSniffTxt, SNIFF_MAX_BYTES } from '../src/core/fileLabel';
import { renderItem } from '../src/core/notes';
import { DEFAULT_FILE_NAME_TEMPLATE, DEFAULT_FRONTMATTER_TEMPLATE, DEFAULT_HIGHLIGHT_TEMPLATE, resolveImportTemplates, validateFileNameTemplate, validateFrontmatterTemplate, validateHighlightTemplate } from '../src/core/templates';
import { checkRegion, CHECKOUT_READY, CHECKOUT_URL } from '../src/license/checkout';
import { TERMS_URL, ConsentState, openCheckoutIfConsented } from '../src/license/consent';
import { PAID_HINT_CLASS, buildConsentBlock, linkBundleMention, showPaidGuidance } from '../src/license/consentUi';
import { BUNDLE_MENTION, BUNDLE_URL, GET_PRO_DESCRIPTION, PAID_GUIDANCE, PaidGuidanceSession, ProOfferKind, ProOfferState, proOfferVisible, revealPaidGuidance } from '../src/license/proOffer';
import { BuyState } from '../src/license/buyGate';
import { OPEN_PRO_SETTINGS_LABEL, PRO_IMPORT_FEATURE, PRO_SECTION_CLASS, UPGRADE_COMMAND_ID, UPGRADE_COMMAND_NAME, findProScrollTarget, openPluginProSettings, planProNotice, proConsentIsShown, proImportNoticeText, scrollProSectionIntoView, upgradeCommandVisible } from '../src/proEntry';
import { LicenseManager, DEFAULT_LICENSE_CONFIG } from '../src/license/licenseManager';
import { EMPTY_LICENSE, HttpPost } from '../src/license/types';

const fixtures = join(process.cwd(), 'test/fixtures');
const srcRoot = join(process.cwd(), 'src');
const fixture = (name: string) => readFileSync(join(fixtures, name), 'utf8');
const fixtureBytes = (name: string) => new Uint8Array(readFileSync(join(fixtures, name)));

let passed = 0;
let failed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void | Promise<void>) {
	const run = Promise.resolve().then(fn);
	return run.then(() => {
		passed += 1;
		if (process.env.VERBOSE) console.log(`ok - ${name}`);
	}).catch((err) => {
		failed += 1;
		failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
	});
}

function assert(cond: unknown, message = 'assertion failed'): asserts cond {
	if (!cond) throw new Error(message);
}

function eq<T>(actual: T, expected: T, message?: string) {
	if (actual !== expected) throw new Error(message || `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

class MemoryVault implements VaultLike {
	files = new Map<string, string>();
	folders = new Set<string>();
	async read(path: string) { return this.files.has(path) ? this.files.get(path)! : null; }
	async write(path: string, content: string) { this.files.set(path, content); }
	async exists(path: string) { return this.files.has(path); }
	async createFolder(path: string) { this.folders.add(path); }
}

const jobs: Promise<void>[] = [];

jobs.push(test('English clippings: highlight, note attach, bookmark, date, location', () => {
	const { highlights, issues } = parseKindleClippings(fixture('clippings-en.txt'));
	eq(issues.length, 0, `issues: ${issues.map((i) => i.message).join('; ')}`);
	const pride = highlights.filter((h) => h.title === 'Pride and Prejudice');
	const alice = highlights.filter((h) => h.title.startsWith('Alice'));
	assert(pride.length >= 2, `expected pride entries, got ${pride.map((h) => h.kind + ':' + h.text.slice(0, 20)).join('|')}`);
	const opening = pride.find((h) => h.kind === 'highlight' && /truth universally acknowledged/.test(h.text));
	assert(opening, 'missing opening highlight');
	eq(opening!.page, 3);
	eq(opening!.location.start, 42);
	eq(opening!.addedAt, '2016-03-26T14:59:39');
	assert(pride.some((h) => h.kind === 'bookmark'), 'missing bookmark');
	assert(alice.length === 1 && /great puzzle/.test(alice[0].text), 'missing Alice highlight');
}));

jobs.push(test('English clippings: a following note is attached to the highlight', () => {
	const { highlights } = parseKindleClippings(fixture('clippings-en.txt'));
	const opening = highlights.find((h) => h.kind === 'highlight' && /feelings or views/.test(h.text) || (h.kind === 'highlight' && /truth universally/.test(h.text) && h.note));
	assert(opening, 'note was not attached');
	assert(/social pressure/.test(opening!.note), `note missing: ${opening!.note}`);
	assert(!highlights.some((h) => h.kind === 'note' && /social pressure/.test(h.note) && !h.text === false && highlights.filter((x) => /social pressure/.test(x.note)).length > 1 && false), 'ok');
	eq(highlights.filter((h) => /social pressure/.test(h.note)).length, 1, 'note should be attached once');
}));

jobs.push(test('German, French, Spanish, Chinese, Japanese locales parse', () => {
	const de = parseKindleClippings(fixture('clippings-de.txt'));
	eq(de.issues.length, 0, de.issues[0]?.message || '');
	eq(de.highlights[0].kind, 'highlight');
	eq(de.highlights[0].location.start, 22);
	eq(de.highlights[0].addedAt, '2018-06-14T23:06:53');
	assert(de.highlights[0].note.includes('berühmte'), 'German note not attached');

	const fr = parseKindleClippings(fixture('clippings-fr.txt'));
	eq(fr.highlights[0].kind, 'highlight');
	eq(fr.highlights[0].page, 3);
	eq(fr.highlights[0].location.start, 42);
	eq(fr.highlights[0].addedAt, '2016-03-26T14:59:39');

	const es = parseKindleClippings(fixture('clippings-es.txt'));
	eq(es.highlights[0].location.end, 44);
	eq(es.highlights[0].addedAt, '2016-03-26T14:59:39');

	const zh = parseKindleClippings(fixture('clippings-zh-cn.txt'));
	eq(zh.issues.length, 0, zh.issues[0]?.message || '');
	eq(zh.highlights.filter((h) => h.kind === 'highlight').length, 2);
	eq(zh.highlights.find((h) => h.kind === 'highlight' && h.page === 1)?.location.start, 12);
	eq(zh.highlights[0].addedAt, '2023-05-19T13:11:48');
	assert(zh.highlights.some((h) => h.kind === 'bookmark' && h.page === 4), 'zh-CN bookmark missing');
	assert(zh.highlights.some((h) => h.text.includes('有朋自遠方來')), 'second zh highlight missing');

	const tw = parseKindleClippings(fixture('clippings-zh-tw.txt'));
	eq(tw.highlights.length, 2, `zh-TW count ${tw.highlights.length} issues=${tw.issues.map((i) => i.message).join()}`);
	eq(tw.highlights[0].page, 1);
	eq(tw.highlights[0].addedAt, '2023-05-19T13:11:48');

	const ja = parseKindleClippings(fixture('clippings-ja.txt'));
	eq(ja.issues.length, 0, ja.issues[0]?.message || '');
	eq(ja.highlights.length, 2);
	eq(ja.highlights[0].page, 12);
	eq(ja.highlights[0].location.start, 348);
	eq(ja.highlights[0].addedAt, '2021-01-09T13:36:03');
	eq(ja.highlights[1].page, 13);
	assert(ja.highlights[0].text.includes('吾輩は猫である'), 'ja text missing');
}));

jobs.push(test('BOM, CRLF, and an extra blank line do not break parsing', () => {
	const raw = fixture('clippings-en.txt').replace(/\n/g, '\r\n').replace('Alice', '\r\n\r\nAlice');
	const { highlights, issues } = parseKindleClippings(raw);
	assert(highlights.some((h) => /great puzzle/.test(h.text)), `Alice missing, issues=${issues.map((i) => i.message).join()}`);
}));

jobs.push(test('Italian and Portuguese keywords parse without a device dump', () => {
	const it = parseKindleClippings(`Orgoglio e pregiudizio (Jane Austen)\n- La tua evidenziazione a pagina 3 | posizione 42-44 | Aggiunto il sabato 26 marzo 2016 14:59:39\n\nIt is a truth universally acknowledged.\n==========\n`);
	eq(it.highlights[0].kind, 'highlight');
	eq(it.highlights[0].page, 3);
	eq(it.highlights[0].location.start, 42);

	const pt = parseKindleClippings(`Orgulho e Preconceito (Jane Austen)\n- Seu destaque na página 3 | posição 42-44 | Adicionado em sábado 26 março 2016 14:59:39\n\nIt is a truth universally acknowledged.\n==========\n`);
	eq(pt.highlights[0].kind, 'highlight');
	eq(pt.highlights[0].location.end, 44);
}));

jobs.push(test('Dedup: exact duplicates and adjusted ranges keep the longer text and merge notes', () => {
	const parsed = parseKindleClippings(fixture('clippings-en.txt'));
	const pride = parsed.highlights.filter((h) => h.title === 'Pride and Prejudice' && h.kind !== 'bookmark');
	const { highlights, skipped } = dedupeHighlights(pride);
	const quotes = highlights.filter((h) => h.kind === 'highlight');
	eq(quotes.length, 1, `expected 1 merged highlight, got ${quotes.length}: ${quotes.map((h) => h.text.length).join(',')}`);
	assert(quotes[0].text.includes('However little known'), 'should keep the longer adjusted range');
	assert(/social pressure/.test(quotes[0].note), 'note should survive the merge');
	assert(skipped >= 1, `expected skipped duplicates, got ${skipped}`);
	assert(quotes[0].aliases.length >= 1, 'shorter highlight id should become an alias');
}));

jobs.push(test('Kindle HTML: title, colour, paired note, chapter, second highlight', () => {
	const { highlights, issues } = parseKindleHtml(fixture('notebook.html'));
	eq(issues.length, 0, issues[0]?.message || '');
	eq(highlights.length, 2);
	eq(highlights[0].title, 'Pride and Prejudice');
	eq(highlights[0].authors, 'Jane Austen');
	eq(highlights[0].color, 'yellow');
	eq(highlights[0].chapter, 'Chapter I');
	eq(highlights[0].location.start, 42);
	assert(/social pressure/.test(highlights[0].note), `note not paired: ${highlights[0].note}`);
	eq(highlights[1].color, 'pink');
	eq(highlights[1].page, 7);
	assert(/astonishment/.test(highlights[1].text), 'second highlight missing');
}));

jobs.push(test('Kindle HTML: mismatched macOS tags still parse', () => {
	const { highlights } = parseKindleHtml(fixture('notebook-macos-broken.html'));
	eq(highlights.length, 1);
	assert(/truth universally/.test(highlights[0].text), highlights[0].text);
	eq(highlights[0].location.start, 42);
}));

jobs.push(test('KOReader Lua annotations and older highlight/bookmark sidecars', () => {
	const current = parseKoreaderLua(fixture('metadata.epub.lua'));
	eq(current.issues.length, 0, current.issues[0]?.message || '');
	eq(current.highlights.length, 2);
	eq(current.highlights[0].title, 'Pride and Prejudice');
	eq(current.highlights[0].page, 3);
	eq(current.highlights[0].addedAt, '2024-01-30T16:52:58');
	assert(/famous opening/.test(current.highlights[0].note), 'lua note missing');

	const older = parseKoreaderLua(fixture('metadata-old.lua'));
	eq(older.issues.length, 0, older.issues[0]?.message || '');
	eq(older.highlights.length, 2);
	assert(older.highlights.some((h) => /truth universally/.test(h.text) && h.page === 3), 'old highlight missing');
	assert(older.highlights.some((h) => /astonishment/.test(h.text) && h.page === 7), 'old bookmark-highlight missing');
}));

jobs.push(test('KOReader JSON: single book and documents[]', () => {
	const single = parseKoreaderJson(fixture('koreader-single.json'));
	eq(single.highlights.length, 1);
	eq(single.highlights[0].page, 3);
	assert(/famous opening/.test(single.highlights[0].note), 'json note missing');
	assert(single.highlights[0].addedAt, 'json timestamp missing');

	const multi = parseKoreaderJson(fixture('koreader-multi.json'));
	eq(multi.highlights.length, 2);
	assert(multi.highlights.some((h) => h.title.startsWith('Alice')), 'second document missing');
}));

jobs.push(test('Detect format from filename and contents', () => {
	eq(detectFormat(fixture('clippings-en.txt'), 'My Clippings.txt'), 'kindle-clippings');
	eq(detectFormat(fixture('notebook.html'), 'Notebook.html'), 'kindle-html');
	eq(detectFormat(fixture('metadata.epub.lua'), 'metadata.epub.lua'), 'koreader-lua');
	eq(detectFormat(fixture('koreader-single.json'), 'export.json'), 'koreader-json');
	assert(isProFormat('koreader-lua') && isProFormat('koreader-json') && !isProFormat('kindle-clippings'));
}));

jobs.push(test('Pro gate: KOReader is Pro, Kindle is free; unlocked only when set', () => {
	const parsed = parseImport(fixture('metadata.epub.lua'), 'metadata.epub.lua');
	assert(isProFormat(parsed.format));
	assert(!isProFormat(parseImport(fixture('clippings-en.txt'), 'My Clippings.txt').format));
}));

jobs.push(test('First import writes one note per book, each highlight ending in a block ID', async () => {
	const parsed = parseKindleClippings(fixture('clippings-en.txt'));
	const deduped = dedupeHighlights(parsed.highlights.filter((h) => h.kind !== 'bookmark'));
	const vault = new MemoryVault();
	const report = await syncHighlights(deduped.highlights, vault, {
		folder: 'Highlights',
		fileNameTemplate: '{{title}}',
		skipBookmarks: true,
		index: {},
	});
	eq(report.createdNotes, 2);
	eq(report.booksWritten, 2);
	assert(report.newHighlights >= 2, `newHighlights ${report.newHighlights}`);
	const pride = vault.files.get('Highlights/Pride and Prejudice.md');
	assert(pride, 'pride note missing');
	assert(/\^pw-[a-f0-9]{16}$/m.test(pride!), 'block ID missing');
	assert(!pride!.includes('<!--'), 'no HTML comments in new notes');
	assert(!/^# /m.test(pride!), 'no duplicate H1 (Obsidian shows the file name as the title)');
	assert(pride!.includes('truth universally acknowledged'), 'quote missing');
	assert(/social pressure/.test(pride!), 'note missing from note body');
	const alice = vault.files.get("Highlights/Alice's Adventures in Wonderland.md");
	assert(alice && /great puzzle/.test(alice), 'alice note missing');
}));

jobs.push(test('Reimport adds only new highlights and does not overwrite user writing', async () => {
	const first = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	await syncHighlights(first, vault, opts);
	const path = 'Highlights/Pride and Prejudice.md';
	const original = vault.files.get(path)!;
	const edited = original
		.replace('## Highlights', '## My thoughts\n\nThis opening is about money and marriage, not love.\n\n## Highlights')
		.replace('The famous opening: social pressure, not romance.', 'I rewrote this note myself.');
	vault.files.set(path, edited);

	const again = await syncHighlights(first, vault, { ...opts, index: { [bookKey('Pride and Prejudice', 'Jane Austen')]: { path } } });
	const after = vault.files.get(path)!;
	assert(after.includes('This opening is about money and marriage, not love.'), 'user paragraph was lost');
	assert(after.includes('I rewrote this note myself.'), 'user edit inside a kept block was overwritten');
	eq(again.newHighlights, 0, `expected no new highlights, got ${again.newHighlights}`);
	eq(knownIdsInNote(after).size, knownIdsInNote(edited).size);
	eq(after, edited, 'unchanged note must not be rewritten');

	const extra = parseKindleClippings(`Pride and Prejudice (Jane Austen)\n- Your Highlight on page 8 | location 300-301 | Added on Sunday, 27 March 2016 09:00:00\n\nI am all astonishment.\n==========\n`).highlights;
	const third = await syncHighlights([...first, ...extra], vault, { ...opts, index: { [bookKey('Pride and Prejudice', 'Jane Austen')]: { path } } });
	const final = vault.files.get(path)!;
	assert(third.newHighlights === 1, `expected 1 new highlight, got ${third.newHighlights}`);
	assert(final.includes('I am all astonishment.'), 'new highlight was not appended');
	assert(final.includes('This opening is about money and marriage, not love.'), 'user paragraph lost on third import');
	assert(final.includes('I rewrote this note myself.'), 'user edit lost on third import');
}));

jobs.push(test('A note without imported highlights keeps its body and gets a Highlights section', () => {
	const incoming = parseKindleClippings(`Pride and Prejudice (Jane Austen)\n- Your Highlight on page 8 | location 300-301 | Added on Sunday, 27 March 2016 09:00:00\n\nI am all astonishment.\n==========\n`).highlights;
	const applied = applyRegion('# Pride and Prejudice\n\nMy own essay.\n', 'Pride and Prejudice', 'Jane Austen', incoming);
	assert(applied.content.includes('My own essay.'), 'existing body lost');
	assert(applied.content.includes('## Highlights'), 'section not appended');
	assert(applied.content.includes('I am all astonishment.'));
	eq(applied.added, 1);
}));

jobs.push(test('Frontmatter the user added is left alone on update', async () => {
	const items = parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.title === 'Pride and Prejudice' && h.kind === 'highlight');
	const vault = new MemoryVault();
	const path = 'Highlights/Pride and Prejudice.md';
	await syncHighlights(dedupeHighlights(items).highlights, vault, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} });
	const withExtra = vault.files.get(path)!.replace('---\n', '---\nstatus: reading\nrating: 5\n');
	vault.files.set(path, withExtra);
	await syncHighlights(dedupeHighlights(items).highlights, vault, {
		folder: 'Highlights',
		fileNameTemplate: '{{title}}',
		skipBookmarks: true,
		index: { [bookKey('Pride and Prejudice', 'Jane Austen')]: { path } },
	});
	const after = vault.files.get(path)!;
	assert(after.includes('status: reading'), 'user frontmatter lost');
	assert(after.includes('rating: 5'), 'user frontmatter lost');
}));

jobs.push(test('Cross-source dedup: the same quote from clippings and HTML is one highlight', () => {
	const a = parseKindleClippings(fixture('clippings-en.txt')).highlights;
	const b = parseKindleHtml(fixture('notebook.html')).highlights;
	const { highlights } = dedupeHighlights([...a, ...b].filter((h) => /truth universally/.test(h.text) || /truth universally/.test(h.note)));
	const quotes = highlights.filter((h) => /truth universally/.test(h.text));
	eq(quotes.length, 1, `expected one opening quote, got ${quotes.length}`);
}));

jobs.push(test('notePath sanitises reserved characters', () => {
	eq(notePath('Highlights', 'Foo: Bar * Baz', '', '{{title}}'), 'Highlights/Foo Bar Baz.md');
}));

jobs.push(test('Source files stay mobile-safe: no Node or Electron APIs in src/', () => {
		const files: string[] = [];
	const walk = (p: string) => {
		for (const name of readdirSync(p)) {
			const next = join(p, name);
			if (statSync(next).isDirectory()) walk(next);
			else if (extname(next) === '.ts') files.push(next);
		}
	};
	walk(srcRoot);
	const banned = [
		/\brequire\s*\(\s*['"](?:fs|path|os|child_process|electron|net|http|https|crypto)['"]/,
		/\bfrom\s+['"]node:/,
		/\bfrom\s+['"](?:fs|path|os|electron)['"]/,
		/\bprocess\.versions/,
		/\bBuffer\./,
		/\b__dirname\b/,
		/\b__filename\b/,
	];
	for (const file of files) {
		const text = readFileSync(file, 'utf8');
		for (const re of banned) {
			assert(!re.test(text), `${file} uses a Node/Electron API: ${re}`);
		}
	}
}));


jobs.push(test('Kobo sqlite: highlights, notes, chapter join, hidden and dogear skipped', () => {
	const data = fixtureBytes('KoboReader.sqlite');
	assert(isSqliteHeader(data), 'fixture is not sqlite');
	const { highlights, issues } = parseKoboSqlite(data);
	eq(issues.length, 0, issues.map((i) => i.message).join('; '));
	assert(highlights.length === 5, `expected 5 visible highlights, got ${highlights.length} (${highlights.map((h) => h.title + ':' + h.text.slice(0, 24)).join(' | ')})`);
	assert(!highlights.some((h) => /hidden highlight/i.test(h.text)), 'hidden row leaked');
	const pride = highlights.find((h) => /truth universally/.test(h.text));
	assert(pride, 'pride highlight missing');
	eq(pride!.title, 'Pride and Prejudice');
	eq(pride!.authors, 'Jane Austen');
	eq(pride!.chapter, 'Chapter I');
	eq(pride!.source, 'kobo-sqlite');
	assert(/social pressure/.test(pride!.note), 'kobo note missing');
	assert(pride!.addedAt && pride!.addedAt.startsWith('2022-03-08T03:55:38'), `date ${pride!.addedAt}`);
	assert(pride!.aliases.includes('bbbbbbbb-1111-1111-1111-111111111111'), 'BookmarkID should be an alias');
	assert(highlights.some((h) => h.title.startsWith('Alice') && /great puzzle/.test(h.text)), 'alice missing');
	const astonish = highlights.find((h) => h.text === 'I am all astonishment.');
	assert(astonish && /short reaction/.test(astonish.note), 'type=note row missing');
	const frank = highlights.find((h) => /dreary night of November/.test(h.text));
	assert(frank, 'sideloaded book without content row missing');
	assert(/Frankenstein/i.test(frank!.title), `fallback title was ${frank!.title}`);
	const long = highlights.find((h) => h.text.length > 5000);
	assert(long && long.text.length === 9199, `overflow text length ${long && long.text.length}`);
	assert(long!.text.startsWith('I am all astonishment.'), 'overflow text start mismatch');
}));

jobs.push(test('Kobo sqlite: 1024-byte pages and overflow still parse', () => {
	const { highlights, issues } = parseKoboSqlite(fixtureBytes('kobo-pagesize-1024.sqlite'));
	eq(issues.length, 0, issues[0]?.message || '');
	eq(highlights.length, 5);
	const long = highlights.find((h) => h.text.length > 5000);
	assert(long && long.text.length === 9199, `1024-page overflow length ${long && long.text.length}`);
	const db = readSqlite(fixtureBytes('kobo-pagesize-1024.sqlite'));
	eq(db.pageSize, 1024);
	assert(db.tables.some((table) => table.name.toLowerCase() === 'bookmark'));
}));

jobs.push(test('Kobo sqlite: not a Kobo database, and junk is rejected', () => {
	const other = parseKoboSqlite(fixtureBytes('not-kobo.sqlite'));
	eq(other.highlights.length, 0);
	assert(other.issues.some((i) => /no Bookmark table/i.test(i.message)), other.issues.map((i) => i.message).join('; '));
	const junk = parseKoboSqlite(new TextEncoder().encode('this is not a database'));
	eq(junk.highlights.length, 0);
	assert(junk.issues.some((i) => /not a SQLite/i.test(i.message)), junk.issues[0]?.message || '');
}));

jobs.push(test('Detect and Pro-gate a Kobo sqlite file', () => {
	eq(detectFormat('', 'KoboReader.sqlite'), 'kobo-sqlite');
	eq(detectBinaryFormat(fixtureBytes('KoboReader.sqlite'), 'KoboReader.sqlite'), 'kobo-sqlite');
	assert(isProFormat('kobo-sqlite'));
	const parsed = parseBinaryImport(fixtureBytes('KoboReader.sqlite'), 'backup.sqlite');
	eq(parsed.format, 'kobo-sqlite');
	assert(parsed.result.highlights.length >= 4);
}));


const extraPride = (text: string, loc: number) => parseKindleClippings(`Pride and Prejudice (Jane Austen)\n- Your Highlight on page 9 | location ${loc}-${loc + 1} | Added on Sunday, 27 March 2016 09:00:00\n\n${text}\n==========\n`).highlights;

jobs.push(test('Reimport: new highlights go to the end of the highlights section, above the reader\'s own later sections', async () => {
	const first = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights).highlights;
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	const r1 = await syncHighlights(first, vault, opts);
	const path = 'Highlights/Pride and Prejudice.md';
	const lines = vault.files.get(path)!.split('\n');
	const metaAt = lines.findIndex((l) => /\^pw-/.test(l));
	lines.splice(metaAt + 1, 0, '', 'MY COMMENT under the quote.');
	vault.files.set(path, `${lines.join('\n').trimEnd()}\n\n## Summary\n\nMy summary.\n`);
	const r2 = await syncHighlights([...first, ...extraPride('She is tolerable; but not handsome enough to tempt me.', 150)], vault, { ...opts, index: r1.index });
	const after = vault.files.get(path)!;
	eq(r2.newHighlights, 1);
	const iComment = after.indexOf('MY COMMENT'), iNew = after.indexOf('She is tolerable'), iSummary = after.indexOf('## Summary');
	assert(iComment > 0 && iComment < iNew && iNew < iSummary, `order wrong: comment ${iComment}, new ${iNew}, summary ${iSummary}`);
	assert(after.includes('My summary.'), 'summary lost');
	assert(!/\n\n\n/.test(after), 'no runs of blank lines after insertion');
	eq(r2.changedPaths.length, 1, 'only the Pride note changed');
	eq(r2.unchangedNotes, 1, 'Alice note untouched');
}));

jobs.push(test('Reimport: a highlight deleted from the note is added again (established behaviour, 2026-11-21)', async () => {
	const first = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	const r1 = await syncHighlights(first, vault, opts);
	const path = 'Highlights/Pride and Prejudice.md';
	const original = vault.files.get(path)!;
	assert(original.includes('truth universally acknowledged'), 'quote missing after first import');
	const start = original.indexOf('> It is a truth universally acknowledged');
	assert(start >= 0, 'quote block not found');
	const afterQuote = original.slice(start);
	const idLine = afterQuote.search(/\^pw-[a-f0-9]+\s*$/m);
	assert(idLine >= 0, 'block ID after quote not found');
	const idEndMatch = afterQuote.slice(idLine).match(/\^pw-[a-f0-9]+/);
	const end = start + idLine + (idEndMatch ? idEndMatch[0].length : 0);
	let from = start;
	while (from > 0 && original[from - 1] === '\n') from -= 1;
	if (from > 0) from += 1; // keep a single preceding newline
	const stripped = (original.slice(0, from) + original.slice(end)).replace(/\n{3,}/g, '\n\n');
	assert(!stripped.includes('truth universally acknowledged'), 'quote still in the note after deletion');
	assert(!/\^pw-/.test(stripped) || knownIdsInNote(stripped).size < knownIdsInNote(original).size, 'deleted id still present');
	vault.files.set(path, stripped);
	const r2 = await syncHighlights(first, vault, { ...opts, index: r1.index });
	const after = vault.files.get(path)!;
	eq(r2.newHighlights, 1, `expected the deleted highlight back, got ${r2.newHighlights}`);
	assert(after.includes('truth universally acknowledged'), 'deleted highlight was not re-added');
	assert(/\^pw-[a-f0-9]{16}/.test(after), 're-added highlight has no block ID');
}));

jobs.push(test('Reimport: a shorter variant already covered by a longer quote is not added again', async () => {
	const long = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => /feelings or views/.test(h.text))).highlights;
	const vault = new MemoryVault();
	const opts = { folder: '', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	await syncHighlights(long, vault, opts);
	const short = parseKindleHtml(fixture('notebook.html')).highlights.filter((h) => /truth universally/.test(h.text));
	const r = await syncHighlights(short, vault, opts);
	eq(r.newHighlights, 0, 'short HTML variant duplicated the long clippings quote');
}));

jobs.push(test('Notes: reader notes cannot become headings; CRLF notes stay CRLF; prototype comment markers are recognised', () => {
	const item = extraPride('A quote that is long enough to compare.', 500)[0];
	item.note = '# not a heading\n```\nnot a fence';
	const created = applyRegion(null, 'Pride and Prejudice', 'Jane Austen', [item]).content;
	assert(created.includes('\\# not a heading') && created.includes('\\```'), created);
	const crlf = '---\r\ntitle: "x"\r\n---\r\n\r\n## Highlights\r\n\r\n> old\r\n\r\np. 1 ^pw-0123456789abcdef\r\n';
	const out = applyRegion(crlf, 'x', '', extraPride('Another fresh quote for the CRLF test.', 700)).content;
	assert(!/[^\r]\n/.test(out), 'mixed line endings');
	const legacy = '## Highlights\n\n<!-- passagewise:managed:start -->\n<!-- passagewise:item:aaaaaaaaaaaaaaaa aliases:bbbbbbbbbbbbbbbb -->\n> x\n<!-- passagewise:item:aaaaaaaaaaaaaaaa:end -->\n<!-- passagewise:managed:end -->\n';
	const ids = knownIdsInNote(legacy);
	assert(ids.has('aaaaaaaaaaaaaaaa') && ids.has('bbbbbbbbbbbbbbbb'), 'legacy ids missing');
}));

jobs.push(test('Notes: a deleted note is recreated at the default path on the next import', async () => {
	const items = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights).highlights;
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: { [bookKey('Pride and Prejudice', 'Jane Austen')]: { path: 'Old/Gone.md' } } };
	const r = await syncHighlights(items, vault, opts);
	assert(vault.files.has('Highlights/Pride and Prejudice.md'), 'not recreated');
	eq(r.createdNotes, 2);
}));

jobs.push(test('A text file that is not a Kindle export is rejected', () => {
	const shopping = parseImport('Shopping list\n- eggs\n- milk\n', 'shopping.txt');
	eq(shopping.format, 'unknown');
	const named = parseImport('Shopping list\n- eggs\n- milk\n==========\n', 'My Clippings.txt');
	eq(named.result.highlights.length, 0, 'non-clipping entry parsed as a highlight');
}));

jobs.push(test('Dedup scales: 5,000 highlights in one book, with repeats and adjusted ranges, in well under 5 s', () => {
	let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
	const vocab = Array.from({ length: 6000 }, (_, i) => `w${i.toString(36)}`);
	const pick = () => vocab[Math.floor(Math.pow(rnd(), 3) * vocab.length)];
	let raw = '';
	const texts: string[] = [];
	for (let i = 0; i < 5000; i++) {
		let text = Array.from({ length: 12 + Math.floor(rnd() * 30) }, pick).join(' ') + ` n${i}`;
		if (i % 50 === 49) text = texts[i - 10]; // exact repeat
		if (i % 50 === 25) text = `${texts[i - 5]} extended`; // adjusted range keeps the longer text
		texts.push(text);
		raw += `Big Book (A)\n- Your Highlight on page ${i} | location ${i * 7}-${i * 7 + 3} | Added on Saturday, 26 March 2016 14:59:39\n\n${text}\n==========\n`;
	}
	const parsed = parseKindleClippings(raw).highlights;
	const t = Date.now();
	const out = dedupeHighlights(parsed);
	const ms = Date.now() - t;
	assert(ms < 5000, `dedupe took ${ms} ms`);
	// 100 repeats + 100 extended ranges, plus 8 chance look-alikes under the similarity rule. The old pairwise
	// implementation gives the same 4,792 (and identical IDs/aliases); it took about 160 s, verified 2026-11-20.
	eq(out.highlights.length, 4792, `kept ${out.highlights.length}`);
}));

function syntheticSidecar(n: number): string {
	const rows: string[] = [];
	for (let i = 0; i < n; i++) {
		rows.push(`        [${i + 1}] = {\n            ["chapter"] = "Chapter ${Math.floor(i / 40) + 1}",\n            ["datetime"] = "2024-01-30 16:52:58",\n            ["pageno"] = ${Math.floor(i / 3) + 1},\n            ["text"] = "Synthetic sentence number ${i} with a \\"quote\\" and enough words to look like a real highlight of moderate length for the parser.",\n        },`);
	}
	return `-- synthetic\nreturn {\n    ["doc_props"] = {\n        ["title"] = "Synthetic Book",\n        ["authors"] = "Author",\n    },\n    ["annotations"] = {\n${rows.join('\n')}\n    },\n}\n`;
}

jobs.push(test('KOReader Lua: 5,000-annotation sidecar parses fast (was ~22 s for 2 MB in Obsidian, 2026-11-21)', () => {
	const raw = syntheticSidecar(5000);
	assert(raw.length > 1_000_000, `sidecar is ${raw.length} chars`);
	const t0 = performance.now();
	const { highlights, issues } = parseKoreaderLua(raw);
	const ms = performance.now() - t0;
	eq(issues.length, 0, issues[0]?.message || '');
	eq(highlights.length, 5000);
	assert(highlights[10].text.includes('"quote"'), highlights[10].text);
	assert(ms < 1500, `Lua parse took ${Math.round(ms)} ms`);
}));

jobs.push(test('KOReader Lua: string escapes (%q style newline, decimal and hex bytes, UTF-8)', () => {
	const v = parseLuaValue('return { ["a"] = "line one\\\nline two", ["b"] = "tab\\9end", ["c"] = "caf\\195\\169", ["d"] = "x\\x41y", ["e"] = "日本語 \\"q\\"", ["f"] = \'it\\\'s\' }') as Record<string, unknown>;
	eq(v.a, 'line one\nline two');
	eq(v.b, 'tab\tend');
	eq(v.c, 'café');
	eq(v.d, 'xAy');
	eq(v.e, '日本語 "q"');
	eq(v.f, "it's");
	let threw = false;
	try { parseLuaValue('return { ["a"] = "unterminated'); } catch { threw = true; }
	assert(threw, 'unterminated string must be an error, not a silently cut value');
}));

jobs.push(test('Damaged Pro files are reported as damaged, with a plain message', () => {
	const json = parseImport('{"title": "Pride and Prejudice", "entries": [ {"text": "It is a truth', 'koreader.json');
	eq(json.format, 'koreader-json');
	assert(json.result.damaged, 'cut-off JSON is damaged');
	const lua = parseImport('-- x\nreturn {\n ["doc_props"] = { ["title"] = "X" },\n ["annotations"] = { [1] = { ["text"] = "unterminated\n', 'metadata.epub.lua');
	eq(lua.format, 'koreader-lua');
	assert(lua.result.damaged, 'cut-off Lua is damaged');
	const full = fixtureBytes('KoboReader.sqlite');
	const cut = parseBinaryImport(full.slice(0, Math.floor(full.length / 3)), 'KoboReader.sqlite');
	assert(cut.result.damaged, 'truncated SQLite is damaged');
	const garbage = new Uint8Array(8000).fill(0xab); garbage.set(full.slice(0, 100));
	const g = parseBinaryImport(garbage, 'KoboReader.sqlite');
	assert(g.result.damaged, `garbage after a valid header is damaged: ${g.result.issues[0]?.message}`);
	const msg = emptyResultMessage({ name: 'KoboReader.sqlite', formatLabel: 'Kobo', bookmarks: 0, skipBookmarks: true, damaged: true, reason: cut.result.issues[0]?.message });
	eq(msg, '“KoboReader.sqlite” could not be read. The Kobo file looks damaged or incomplete. Eject the Kobo safely, then copy KoboReader.sqlite again.');
	const other = parseBinaryImport(fixtureBytes('not-kobo.sqlite'), 'not-kobo.sqlite');
	assert(!other.result.damaged, 'a valid non-Kobo database is not damaged');
	const otherMsg = emptyResultMessage({ name: 'not-kobo.sqlite', formatLabel: 'Kobo', bookmarks: 0, skipBookmarks: true, reason: other.result.issues[0]?.message });
	eq(otherMsg, 'No highlights found in “not-kobo.sqlite”. This database is not a Kobo KoboReader.sqlite (it has no Bookmark table).');
	assert(!/\.\.$/.test(otherMsg), 'no double period');
}));

jobs.push(test('Kobo: bookmarks-only database and WAL hint are warnings, not unreadable entries', () => {
	const only = parseKoboSqlite(fixtureBytes('kobo-bookmarks-only.sqlite'));
	eq(only.highlights.length, 0);
	eq(only.issues.length, 0);
	assert(/^Only 6 bookmarks were found\. Kobo bookmarks have no text/.test(only.warnings?.[0] || ''), only.warnings?.[0]);
	const wal = fixtureBytes('KoboReader.sqlite').slice();
	wal[18] = 2; wal[19] = 2;
	const w = parseKoboSqlite(wal);
	eq(w.issues.length, 0, 'WAL is not an unreadable entry');
	eq(w.highlights.length, parseKoboSqlite(fixtureBytes('KoboReader.sqlite')).highlights.length);
	assert(/eject the Kobo safely/.test(w.warnings?.[0] || ''), w.warnings?.[0]);
}));

jobs.push(test('Detection: other .json/.lua files in the vault are not treated as KOReader exports', () => {
	eq(detectFormat('{"compilerOptions": {"strict": true}}', 'tsconfig.json'), 'unknown');
	eq(detectFormat('[1, 2, 3]', 'data.json'), 'unknown');
	eq(detectFormat('local M = {}\nfunction M.setup() end\nreturn M\n', 'init.lua'), 'unknown');
	eq(detectFormat('{"title":"X","entries":[]}', 'export.json'), 'koreader-json');
	eq(detectFormat('{"title": "X", "entr', 'export.json'), 'koreader-json');
	eq(detectFormat(fixture('metadata-old.lua'), 'notes.lua'), 'koreader-lua');
}));

jobs.push(test('Book note without authors has no empty authors property', async () => {
	const vault = new MemoryVault();
	const kobo = parseKoboSqlite(fixtureBytes('KoboReader.sqlite'));
	const frank = kobo.highlights.filter((h) => h.title === 'Frankenstein');
	eq(frank.length, 1);
	eq(frank[0].authors, '');
	await syncHighlights(frank, vault, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} });
	const note = vault.files.get('Highlights/Frankenstein.md') || '';
	assert(note.startsWith('---\ntitle: "Frankenstein"\n---\n'), note);
	assert(!/authors:/.test(note), note);
}));

jobs.push(test('Re-import reports the line of the first new highlight (the note opens there)', async () => {
	const vault = new MemoryVault();
	const all = parseKoreaderJson(fixture('koreader-multi.json')).highlights;
	const lua = parseKoreaderLua(fixture('metadata.epub.lua')).highlights;
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	const first = await syncHighlights(all, vault, opts);
	eq(Object.keys(first.firstNewLine).length, 0, 'new notes open at the top');
	const path = 'Highlights/Pride and Prejudice.md';
	vault.files.set(path, vault.files.get(path) + '\nMy own paragraph.\n\n## My summary\n\nText.\n');
	const second = await syncHighlights(lua, vault, { ...opts, index: first.index });
	eq(second.newHighlights, 1);
	const line = second.firstNewLine[path];
	const lines = (vault.files.get(path) || '').split('\n');
	assert(line != null && lines[line].startsWith('> Mr. Bennet'), `line ${line}: ${lines[line ?? 0]}`);
	const bare = applyRegion('---\ntitle: "X"\n---\n\nSome text.\n', 'X', '', lua.slice(1));
	assert(bare.content.split('\n')[bare.firstNewLine ?? 0].startsWith('> '), `no-heading case: ${bare.firstNewLine}`);
}));

jobs.push(test('Kobo: rows of a multi-page Bookmark table come out in order (b-tree traversal)', () => {
	const { highlights, issues } = parseKoboSqlite(fixtureBytes('kobo-many-rows.sqlite'));
	eq(issues.length, 0, issues[0]?.message || '');
	eq(highlights.length, 800);
	const nums = highlights.map((h) => Number(/number (\d{4})/.exec(h.text)?.[1]));
	for (let i = 0; i < nums.length; i++) eq(nums[i], i, `row ${i} is sentence ${nums[i]}`);
}));

jobs.push(test('Summary text', () => {
	eq(importSummary({ name: 'My Clippings.txt', added: 1, books: 1, created: 1, updated: 0, already: 0, duplicates: 2, bookmarks: 1, unreadable: 0 }),
		'Added 1 highlight to 1 book (1 new note).\nSkipped 2 duplicates and 1 bookmark.');
	eq(importSummary({ name: 'My Clippings.txt', added: 0, books: 2, created: 0, updated: 0, already: 4, duplicates: 2, bookmarks: 1, unreadable: 0 }),
		'No new highlights in “My Clippings.txt”. Both books are already up to date.');
	eq(importSummary({ name: 'k.sqlite', added: 0, books: 3, created: 0, updated: 0, already: 3, duplicates: 1, bookmarks: 0, unreadable: 0, warnings: ['W.'] }),
		'No new highlights in “k.sqlite”. All 3 books are already up to date.\nW.');
	eq(importSummary({ name: 'a.txt', added: 3, books: 2, created: 0, updated: 2, already: 5, duplicates: 0, bookmarks: 0, unreadable: 2 }),
		'Added 3 highlights to 2 books (2 notes updated).\nSkipped 5 already in your notes.\n2 entries could not be read.');
}));

jobs.push(test('License: shipped IDs are configured; CHECKOUT_READY is on; benefit_id must match', async () => {
	eq(CHECKOUT_READY, true, 'CHECKOUT_READY is true from 0.1.0 (checkout opened 2026-11-28)');
	eq(CHECKOUT_URL, 'https://formchime.com/api/checkout?product=passagewise-pro');
	eq(DEFAULT_LICENSE_CONFIG.organizationId, '189678f8-c892-4af0-8586-0bf2a6873e02');
	eq(DEFAULT_LICENSE_CONFIG.productId, '5cbf2191-abb9-4485-aa63-649bad01ca7d');
	eq(DEFAULT_LICENSE_CONFIG.benefitId, 'b91d76b3-34c4-443c-ad8a-c9e8264bee8a');
	eq(DEFAULT_LICENSE_CONFIG.useActivations, true);
	eq(DEFAULT_LICENSE_CONFIG.apiBase, 'https://api.polar.sh');
	assert(DEFAULT_LICENSE_CONFIG.benefitId !== '3ee8f2d9-246f-4e6f-8c5e-e4336400503a' && DEFAULT_LICENSE_CONFIG.benefitId !== '5ec5a70e-bb98-4923-b040-5c5679f9daa8', 'not the Docxwise or Streakwise benefit');
	const shipped = new LicenseManager({ ...EMPTY_LICENSE }, DEFAULT_LICENSE_CONFIG, async () => ({ status: 200, json: {} }), () => Date.now(), async () => {});
	assert(shipped.isConfigured(), 'shipped org and benefit UUIDs must make isConfigured() true');
	// CHECKOUT_READY does not gate license HTTP: Activate still calls Polar once the IDs are real.
	let calls = 0;
	const urls: string[] = [];
	const lm0 = new LicenseManager({ ...EMPTY_LICENSE }, DEFAULT_LICENSE_CONFIG, async (url) => {
		calls++;
		urls.push(url);
		if (url.endsWith('/activate')) return { status: 200, json: { id: 'act-1' } };
		return { status: 200, json: { status: 'granted', organization_id: DEFAULT_LICENSE_CONFIG.organizationId, benefit_id: DEFAULT_LICENSE_CONFIG.benefitId, expires_at: null } };
	}, () => Date.now(), async () => {}, () => 0);
	await lm0.activate('SOME-KEY', 'Obsidian – Linux – test');
	assert(calls >= 1, 'Activate contacts Polar');
	assert(urls.some((u) => u.endsWith('/activate')), 'Activate uses the Polar activate endpoint');
	assert(lm0.isPro(), 'a matching Passagewise benefit unlocks Pro');
	const cfg = { ...DEFAULT_LICENSE_CONFIG, productId: '11111111-1111-1111-1111-111111111111', benefitId: '22222222-2222-2222-2222-222222222222' };
	const polar = (benefit: string): HttpPost => async (url) => url.endsWith('/activate')
		? { status: 200, json: { id: 'act-1' } }
		: { status: 200, json: { status: 'granted', organization_id: cfg.organizationId, benefit_id: benefit, expires_at: null } };
	const wrong = new LicenseManager({ ...EMPTY_LICENSE }, cfg, polar('33333333-3333-3333-3333-333333333333'), () => Date.now(), async () => {}, () => 0);
	await wrong.activate('KEY', 'x');
	assert(!wrong.isPro(), 'a key for another product (other benefit_id) must not unlock');
	const right = new LicenseManager({ ...EMPTY_LICENSE }, cfg, polar(cfg.benefitId), () => Date.now(), async () => {}, () => 0);
	await right.activate('KEY', 'x');
	assert(right.isPro(), 'matching benefit_id unlocks');
	const forged = new LicenseManager({ ...EMPTY_LICENSE, status: 'valid', lastValidatedAt: Date.now(), activationId: 'a' }, cfg, polar(cfg.benefitId), () => Date.now(), async () => {});
	assert(!forged.isPro(), 'hand-edited data.json without a key must not unlock');
	eq(await checkRegion(async () => ({ status: 200, json: { blocked: true } }), 10, () => new Promise(() => {})), 'blocked');
}));


// ---- Moon+ Reader (added 2026-11-29, branch feat/moonreader-import) ----

jobs.push(test('Moon+ .mrexpt: fields, reading order, note, <BR>, colour, bookmark, note-only', () => {
	const { highlights, issues } = parseMoonReaderMrexpt(fixture('moonreader-alice.mrexpt'));
	eq(issues.length, 0, `issues: ${issues.map((i) => i.message).join('; ')}`);
	eq(highlights.length, 8);
	assert(highlights.every((h) => h.title === "Alice's Adventures in Wonderland"), 'file extension dropped from the title');
	assert(highlights.every((h) => h.source === 'moonreader-mrexpt' && h.authors === ''));
	eq(highlights[0].text.slice(0, 26), 'Alice was beginning to get', 'sorted by chapter/position, not file order');
	eq(highlights[highlights.length - 1].text, '"Then you should say what you mean," the March Hare went on.');
	const book = highlights.find((h) => h.text.startsWith('and what is the use'))!;
	eq(book.note, 'Pictures matter.\nSo do conversations.', '<BR> in a note becomes a line break');
	eq(book.color, 'orange');
	const bat = highlights.find((h) => h.text.startsWith('Twinkle'))!;
	eq(bat.text, "Twinkle, twinkle, little bat!\nHow I wonder what you're at!");
	eq(bat.color, 'yellow');
	eq(highlights.find((h) => h.text.startsWith('Curiouser'))!.color, 'blue, underline');
	eq(highlights.filter((h) => h.kind === 'bookmark').length, 1, 'length 0 is a bookmark');
	const noteOnly = highlights.find((h) => h.kind === 'note')!;
	eq(noteOnly.note, 'Re-read the Caucus-race chapter later.');
	eq(noteOnly.text, '');
	const first = highlights[0];
	const local = new Date(1731585600000);
	const expectDay = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
	eq(first.addedAt?.slice(0, 10), expectDay, 'ms timestamp → local date (2024-11-14 in most time zones)');
	eq(first.addedAtRaw, '1731585600000');
}));

jobs.push(test('Moon+ colour and time helpers', () => {
	eq(moonColourHex(-256), '#ffff00');
	eq(moonColourHex(-28160), '#ff9200');
	eq(moonColourName(-11751600), 'green');
	eq(moonColourName(-8355712), '#808080', 'grey has no name');
	eq(moonTime(0), undefined);
	eq(moonTime(-5), undefined);
	assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(moonTime(1731585600000) || ''));
}));

jobs.push(test('Moon+ .mrexpt: detection, Pro tier, repeat merged, note rendering', async () => {
	eq(detectFormat(fixture('moonreader-alice.mrexpt'), 'Alice.mrexpt'), 'moonreader-mrexpt');
	eq(detectFormat(fixture('moonreader-alice.mrexpt'), 'renamed.txt'), 'moonreader-mrexpt', 'detected by header, not only by extension');
	assert(isProFormat('moonreader-mrexpt') && isProFormat('moonreader-txt'), 'Moon+ is a Pro format like KOReader and Kobo');
	const { result } = parseImport(fixture('moonreader-alice.mrexpt'), 'Alice.mrexpt');
	const deduped = dedupeHighlights(result.highlights);
	eq(deduped.skipped, 1, 'exact repeat (another Moon+ id, same text) is merged');
	const vault = new MemoryVault();
	const report = await syncHighlights(deduped.highlights, vault, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} });
	eq(report.createdNotes, 1);
	eq(report.newHighlights, 6);
	eq(report.skippedBookmarks, 1);
	const note = vault.files.get("Highlights/Alice's Adventures in Wonderland.md")!;
	assert(note.includes('> Twinkle, twinkle, little bat!\n> How I wonder'), 'multi-line quote');
	assert(note.includes('Pictures matter.\nSo do conversations.'), 'attached note under the quote');
	assert(/\norange · 2024-11-\d\d \^pw-/.test(note), `meta line with colour: ${note}`);
	assert(!note.includes('authors:'), 'no empty authors property');
	const again = await syncHighlights(dedupeHighlights(parseMoonReaderMrexpt(fixture('moonreader-alice.mrexpt')).highlights).highlights, vault, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: report.index });
	eq(again.newHighlights, 0, 're-import adds nothing');
	eq(again.unchangedNotes, 1);
}));

jobs.push(test('Moon+ .mrexpt: truncated and wrong files', () => {
	const cut = parseMoonReaderMrexpt(fixture('moonreader-truncated.mrexpt'));
	eq(cut.highlights.length, 2, 'complete records are kept');
	eq(cut.issues.length, 1, 'cut-off record reported');
	const none = parseMoonReaderMrexpt('36\nindent:false\ntrim:false\n');
	assert(none.damaged && none.highlights.length === 0);
	eq(parseMoonReaderMrexpt('').issues[0].message, 'The file is empty');
}));

jobs.push(test('Moon+ shared TXT: header, chapters, trailing note, nested brackets', () => {
	const { highlights, issues, warnings } = parseMoonReaderTxt(fixture('moonreader-alice-share.txt'));
	eq(issues.length, 0);
	eq(warnings, undefined);
	eq(highlights.length, 5);
	assert(highlights.every((h) => h.title === "Alice's Adventures in Wonderland" && h.authors === 'Lewis Carroll'));
	eq(highlights[0].chapter, 'Chapter I. Down the Rabbit-Hole');
	eq(highlights[1].text, 'and what is the use of a book, thought Alice, without pictures or conversations?');
	eq(highlights[1].note, 'Pictures matter. So do conversations.');
	eq(highlights[3].text, "Who in the world am I? Ah, that's the great puzzle!");
	eq(highlights[3].note, 'Identity question (again)');
	eq(highlights[4].chapter, 'Chapter VII. A Mad Tea-Party');
	eq(highlights[4].note, '');
	eq(detectFormat(fixture('moonreader-alice-share.txt'), 'Alice.txt'), 'moonreader-txt');
	eq(renderItem(highlights[0]).split('\n').pop()!.startsWith('Chapter I. Down the Rabbit-Hole ^pw-'), true);
}));

jobs.push(test('Moon+ shared TXT: book without notes keeps brackets; short share warns', () => {
	const { highlights, warnings } = parseMoonReaderTxt(fixture('moonreader-pride-share.txt'));
	eq(highlights.length, 2);
	eq(highlights[1].text, 'The letter on the table was short and plain (only three lines, all of them polite)');
	eq(highlights[1].note, '');
	eq(highlights[0].authors, 'Jane Austen');
	assert(warnings && warnings.length === 1 && warnings[0].includes('reported 3 highlights'), 'header count vs entries');
}));

jobs.push(test('Moon+ shared into a Markdown note; ordinary notes are not imported', () => {
	eq(detectFormat(fixture('MoonReader Import.md'), 'MoonReader Import.md'), 'moonreader-txt');
	const { result } = parseImport(fixture('MoonReader Import.md'), 'MoonReader Import.md');
	eq(result.highlights.length, 1);
	eq(result.highlights[0].text, "We're all mad here. I'm mad. You're mad.");
	eq(detectFormat('# My note\n\nSome text (with brackets)\n', 'Note.md'), 'unknown');
	eq(detectFormat('- Your Highlight on page 3 | location 1-2\n==========\n', 'Note.md'), 'unknown', '.md is never read as Kindle');
}));

jobs.push(test('Moon+ TXT after .mrexpt: same highlights are not added twice', async () => {
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	const first = await syncHighlights(dedupeHighlights(parseMoonReaderMrexpt(fixture('moonreader-alice.mrexpt')).highlights).highlights, vault, opts);
	const second = await syncHighlights(dedupeHighlights(parseMoonReaderTxt(fixture('moonreader-alice-share.txt')).highlights).highlights, vault, { ...opts, index: first.index });
	eq(second.booksWritten, 1);
	eq(second.updatedNotes, 1, 'same note (book key is the title in both formats)');
	eq(second.newHighlights, 1, 'only the TXT-only highlight is added');
	const note = vault.files.get("Highlights/Alice's Adventures in Wonderland.md")!;
	eq(note.split('Curiouser and curiouser!').length - 1, 1);
	assert(note.includes("Who in the world am I?"));
}));

jobs.push(test('Moon+ does not change other formats: Kindle/KOReader meta has no colour', () => {
	const lua = parseKoreaderLua(fixture('metadata.epub.lua')).highlights.find((h) => h.color);
	if (lua) assert(!renderItem(lua).includes(lua.color + ' ^pw-'), 'KOReader colour stays hidden as in 0.1.0');
	eq(detectFormat(fixture('clippings-en.txt'), 'My Clippings.txt'), 'kindle-clippings');
	eq(detectFormat(fixture('koreader-single.json'), 'export.json'), 'koreader-json');
}));

// ---- Import list label for Moon+ shared TXT (added 2026-11-30) ----

jobs.push(test('Import list: Moon+ shared TXT is recognised from the start of the file only', () => {
	assert(looksLikeMoonReaderTxtHead(fixtureBytes('moonreader-alice-share.txt')), 'Alice share');
	assert(looksLikeMoonReaderTxtHead(fixtureBytes('moonreader-pride-share.txt')), 'Pride share (no notes)');
	assert(looksLikeMoonReaderTxtHead(fixtureBytes('moonreader-alice-share.txt').buffer as ArrayBuffer), 'accepts an ArrayBuffer');
	const enc = new TextEncoder();
	const share = fixture('moonreader-alice-share.txt');
	assert(looksLikeMoonReaderTxtHead(enc.encode('\uFEFF' + share.replace(/\n/g, '\r\n'))), 'BOM and CRLF');
	// A long share: everything after the head is ignored, so the label does not depend on the file size.
	assert(looksLikeMoonReaderTxtHead(enc.encode(share + '\n' + '▪ more text\n'.repeat(5000))), 'long share');
	for (const name of ['clippings-en.txt', 'clippings-zh-tw.txt', 'clippings-ja.txt', 'moonreader-alice.mrexpt']) {
		assert(!looksLikeMoonReaderTxtHead(fixtureBytes(name)), `${name} is not a Moon+ share`);
	}
	assert(!looksLikeMoonReaderTxtHead(enc.encode('Shopping list\n▪ milk\n▪ eggs\n')), 'bullets alone are not enough');
	assert(!looksLikeMoonReaderTxtHead(new Uint8Array(0)), 'empty');
	// Header further in than the head: not labelled (the import itself still reads the whole file).
	assert(!looksLikeMoonReaderTxtHead(enc.encode('x\n'.repeat(MOON_TXT_HEAD_BYTES) + share)), 'header beyond the head');
	eq(detectFormat('x\n'.repeat(MOON_TXT_HEAD_BYTES) + share, 'late.txt'), 'moonreader-txt', 'import detection is unchanged');
	// A cut inside a multi-byte character at the head boundary must not throw.
	const cjk = enc.encode('論語 - 孔子 (Highlight: 1; Note: 0)\n───────────────\n◆ 學而\n▪ ' + '學'.repeat(3000));
	assert(cjk.byteLength > MOON_TXT_HEAD_BYTES && looksLikeMoonReaderTxtHead(cjk), 'CJK share cut mid-character');
}));

jobs.push(test('Import list: labels and which files are checked', () => {
	eq(describeImportFile('Alice share.txt', 'txt', false, true), 'Moon+ Reader (Pro)', 'free user sees the Pro tag');
	eq(describeImportFile('Alice share.txt', 'txt', true, true), 'Moon+ Reader');
	eq(describeImportFile('Alice.mrexpt', 'mrexpt', false), 'Moon+ Reader (Pro)', 'same label as .mrexpt');
	eq(describeImportFile('Alice.mrexpt', 'mrexpt', true), 'Moon+ Reader');
	eq(describeImportFile('notes.txt', 'txt', false, false), '', 'unknown .txt stays unlabelled');
	eq(describeImportFile('My Clippings.txt', 'txt', false, true), 'Kindle clippings', 'a clippings name wins');
	eq(describeImportFile('book.html', 'html', false, true), 'Kindle notebook (HTML)', 'moonTxt only applies to .txt');
	eq(describeImportFile('KoboReader.sqlite', 'sqlite', false), 'Kobo database (Pro)');
	assert(shouldSniffTxt('share.txt', 'txt', 900), 'small .txt');
	assert(shouldSniffTxt('SHARE.TXT', 'TXT', 900), 'upper-case extension');
	assert(!shouldSniffTxt('My Clippings.txt', 'txt', 900), 'clippings are labelled by name');
	assert(!shouldSniffTxt('share.txt', 'txt', 0), 'empty file');
	assert(!shouldSniffTxt('share.txt', 'txt', SNIFF_MAX_BYTES + 1), 'large file is not read for a label');
	assert(!shouldSniffTxt('a.mrexpt', 'mrexpt', 900) && !shouldSniffTxt('a.json', 'json', 900), 'only .txt');
}));

class FakeEl {
	classes = new Set<string>();
	hidden = false;
	style: { display?: string } = {};
	parentElement: FakeEl | null = null;
	children: FakeEl[] = [];
	didScroll = false;
	scrollOpts: { block?: string; inline?: string } | undefined;
	constructor(cls = '') { for (const c of cls.split(/\s+/).filter(Boolean)) this.classes.add(c); }
	add(cls: string): FakeEl {
		const n = new FakeEl(cls);
		n.parentElement = this;
		this.children.push(n);
		return n;
	}
	querySelector(sel: string): FakeEl | null {
		const want = sel.startsWith('.') ? sel.slice(1) : sel;
		const walk = (n: FakeEl): FakeEl | null => {
			if (n.classes.has(want)) return n;
			for (const c of n.children) { const hit = walk(c); if (hit) return hit; }
			return null;
		};
		for (const c of this.children) { const hit = walk(c); if (hit) return hit; }
		return null;
	}
	scrollIntoView(opts?: { block?: string; inline?: string }) { this.didScroll = true; this.scrollOpts = opts; }
}

jobs.push(test('Upgrade command is visible only when Pro is off and checkout is ready', () => {
	eq(UPGRADE_COMMAND_NAME, 'Upgrade to Pro or enter license key');
	eq(OPEN_PRO_SETTINGS_LABEL, 'Open Pro settings');
	assert(!UPGRADE_COMMAND_ID.includes('passagewise'), 'command id must not contain the plugin id');
	assert(!UPGRADE_COMMAND_ID.toLowerCase().includes('obsidian'), 'command id must not contain obsidian');
	assert(upgradeCommandVisible(false, true));
	assert(!upgradeCommandVisible(true, true), 'hidden once Pro is on');
	assert(!upgradeCommandVisible(false, false), 'hidden when this build has no checkout');
	assert(!upgradeCommandVisible(true, false));
}));

jobs.push(test('Opening Pro settings opens the plugin tab and scrolls, and does nothing else', () => {
	const calls: string[] = [];
	const setting = {
		open() { calls.push('open'); },
		openTabById(id: string) { calls.push(`tab:${id}`); },
	};
	let scrolled = 0;
	assert(openPluginProSettings(setting, 'passagewise', () => { scrolled += 1; calls.push('scroll'); }));
	eq(calls.join(','), 'open,tab:passagewise,scroll');
	eq(scrolled, 1);
	let extra = 0;
	assert(!openPluginProSettings(undefined, 'passagewise', () => { extra += 1; }));
	eq(extra, 0, 'missing settings UI does not scroll or fetch');
}));

jobs.push(test('Pro import notice: same feature once per session; settings link only when checkout is ready', () => {
	const seen = new Set<string>();
	eq(planProNotice(seen, PRO_IMPORT_FEATURE, true), 'text-and-settings');
	eq(planProNotice(seen, PRO_IMPORT_FEATURE, true), 'skip', 'KOReader then Kobo share one notice');
	eq(planProNotice(seen, 'other-feature', true), 'text-and-settings', 'a different feature can still show');
	const unsold = new Set<string>();
	eq(planProNotice(unsold, PRO_IMPORT_FEATURE, false), 'text');
	eq(planProNotice(unsold, PRO_IMPORT_FEATURE, false), 'skip');
	eq(proImportNoticeText('KOReader', true), 'KOReader imports are part of Passagewise Pro. Kindle imports are free. To buy Pro (US$12 once) or enter your license key, open Settings → Passagewise.');
	eq(proImportNoticeText('Kobo', false), 'Kobo imports are part of Passagewise Pro. Kindle imports are free. Pro is not on sale yet.');
	assert(!proImportNoticeText('KOReader', true).includes(OPEN_PRO_SETTINGS_LABEL), 'the sentence stays as it was; the control is separate');
}));

jobs.push(test('Scroll prefers a visible consent block, otherwise the Pro section', () => {
	const root = new FakeEl();
	const heading = root.add(PRO_SECTION_CLASS);
	const buy = root.add('setting-item');
	const consent = buy.add('pw-consent-block');
	eq(findProScrollTarget(root), consent);
	assert(scrollProSectionIntoView(root));
	assert(consent.didScroll);
	eq(consent.scrollOpts?.block, 'center');
	eq(consent.scrollOpts?.inline, 'nearest');
	assert(!heading.didScroll);
	assert(proConsentIsShown(root));

	buy.hidden = true;
	assert(!proConsentIsShown(root));
	eq(findProScrollTarget(root), heading);
	assert(scrollProSectionIntoView(root));
	assert(heading.didScroll);

	const empty = new FakeEl();
	assert(!scrollProSectionIntoView(empty));
	eq(findProScrollTarget(empty), null);
}));

const PRIDE_NOTE = `---
title: "Pride and Prejudice"
authors: "Jane Austen"
---

## Highlights

> It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered as the rightful property of some one or other of their daughters.

The famous opening: social pressure, not romance.

p. 3 · loc. 41–45 · 2016-03-26 ^pw-b402e2a9d5e45050
`;

const ALICE_NOTE = `---
title: "Alice's Adventures in Wonderland"
authors: "Lewis Carroll"
---

## Highlights

> Who in the world am I? Ah, that's the great puzzle!

loc. 784–785 · 2016-03-26 ^pw-069b7c15d22c9f5e
`;

function clipping(title: string, author: string, text: string, page: number) {
	return parseKindleClippings(`${title} (${author})\n- Your Highlight on page ${page} | location ${page * 10}-${page * 10 + 2} | Added on Sunday, 27 March 2016 09:00:00\n\n${text}\n==========\n`).highlights;
}

jobs.push(test('Default templates match today\'s note bytes, including an explicit reset to the default strings', async () => {
	const items = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const plain = new MemoryVault();
	const named = new MemoryVault();
	const base = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	await syncHighlights(items, plain, base);
	await syncHighlights(items, named, {
		...base,
		fileNameTemplate: DEFAULT_FILE_NAME_TEMPLATE,
		frontmatterTemplate: DEFAULT_FRONTMATTER_TEMPLATE,
		highlightTemplate: DEFAULT_HIGHLIGHT_TEMPLATE,
	});
	eq(plain.files.get('Highlights/Pride and Prejudice.md'), PRIDE_NOTE);
	eq(plain.files.get("Highlights/Alice's Adventures in Wonderland.md"), ALICE_NOTE);
	eq(named.files.get('Highlights/Pride and Prejudice.md'), PRIDE_NOTE);
	eq(named.files.get("Highlights/Alice's Adventures in Wonderland.md"), ALICE_NOTE);
	const pride = items.find((h) => h.title === 'Pride and Prejudice')!;
	eq(renderHighlight(undefined, pride), renderItem(pride));
	eq(renderHighlight('', pride), renderItem(pride));
	eq(renderHighlight(DEFAULT_HIGHLIGHT_TEMPLATE + '\n', pride), renderItem(pride));
	const noAuthor = applyRegion(null, 'Frankenstein', '', [pride]).content;
	const noAuthorDefault = applyRegion(null, 'Frankenstein', '', [pride], {
		frontmatterTemplate: DEFAULT_FRONTMATTER_TEMPLATE,
		highlightTemplate: DEFAULT_HIGHLIGHT_TEMPLATE,
	}).content;
	eq(noAuthorDefault, noAuthor);
	assert(!noAuthor.includes('authors:'), noAuthor);
}));

jobs.push(test('Preview of the default templates is the shipped layout', () => {
	eq(previewFileName('Highlights', DEFAULT_FILE_NAME_TEMPLATE), 'Highlights/Pride and Prejudice.md');
	eq(previewFileName('', '{{author}}'), 'Jane Austen.md');
	eq(previewFrontmatter(DEFAULT_FRONTMATTER_TEMPLATE), '---\ntitle: "Pride and Prejudice"\nauthors: "Jane Austen"\n---');
	eq(previewHighlight(DEFAULT_HIGHLIGHT_TEMPLATE), [
		'> It is a truth universally acknowledged, …',
		'',
		'The famous opening: social pressure, not romance.',
		'',
		'p. 3 · loc. 41–45 · 2016-03-26 ^pw-b402e2a9d5e45050',
	].join('\n'));
	eq(previewHighlight(''), previewHighlight(DEFAULT_HIGHLIGHT_TEMPLATE));
}));

jobs.push(test('A highlight template that omits the block id still ends with it, once', () => {
	const item = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights).highlights.find((h) => /However little known/.test(h.text))!;
	const id = blockId(item.id);
	const plain = renderHighlight('{{highlight}}', item);
	assert(plain.endsWith(id), plain);
	eq(plain.split(id).length, 2, 'block id should appear once');
	const placed = renderHighlight('{{blockId}}\n\n{{highlight}}', item);
	assert(placed.endsWith(id), placed);
	eq(placed.split(id).length, 2, placed);
	assert(!placed.startsWith(id), 'id is moved to the end rather than repeated');
	const noted = renderHighlight('{{highlight}}\n\n{{note}}', item);
	assert(noted.includes('social pressure') && noted.endsWith(id), noted);
	const heading = { ...item, note: '# not a heading\n```\nnot a fence' };
	const safe = renderHighlight('{{note}}', heading);
	assert(safe.includes('\\# not a heading') && safe.includes('\\```'), safe);
	const quoted = renderHighlight('> {{highlight}}', { ...item, text: '# looks like a heading' });
	assert(quoted.startsWith('> # looks like a heading'), quoted);
	const bare = renderHighlight('{{highlight}}', { ...item, text: '# looks like a heading' });
	assert(bare.startsWith('\\# looks like a heading'), bare);
}));

jobs.push(test('Custom highlight variables, and Kindle colour stays off the default meta line', () => {
	const item = parseKindleHtml(fixture('notebook.html')).highlights[0];
	eq(item.color, 'yellow');
	assert(!renderItem(item).includes('yellow'), 'default meta still hides Kindle colour');
	eq(renderHighlight(DEFAULT_HIGHLIGHT_TEMPLATE, item), renderItem(item));
	const custom = renderHighlight('{{highlight}}\n\n{{color}}\n\n{{page}}', item);
	assert(custom.includes('yellow'), custom);
	assert(custom.endsWith(blockId(item.id)), custom);
	const alice = parseKindleClippings(fixture('clippings-en.txt')).highlights.find((h) => h.title.startsWith('Alice'))!;
	eq(renderHighlight('p. {{page}} · loc. {{location}} · {{date}}', alice), `loc. ${alice.location.start}–${alice.location.end} · ${alice.addedAt!.slice(0, 10)} ${blockId(alice.id)}`);
	const moon = parseMoonReaderMrexpt(fixture('moonreader-alice.mrexpt')).highlights.find((h) => h.color === 'orange')!;
	eq(renderHighlight('', moon), renderItem(moon));
	assert(renderItem(moon).includes('orange'), 'Moon+ colour stays on the default meta line');
}));

jobs.push(test('Custom templates: re-import adds nothing, and a later highlight does not rewrite the earlier one', async () => {
	const first = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const vault = new MemoryVault();
	const opts = {
		folder: 'Highlights',
		fileNameTemplate: '{{title}} - {{author}}',
		frontmatterTemplate: '---\ntitle: "{{title}}"\nauthor: "{{author}}"\n---',
		highlightTemplate: '{{highlight}}',
		skipBookmarks: true,
		index: {},
	};
	const created = await syncHighlights(first, vault, opts);
	const path = 'Highlights/Pride and Prejudice - Jane Austen.md';
	const note = vault.files.get(path)!;
	assert(note.startsWith('---\ntitle: "Pride and Prejudice"\nauthor: "Jane Austen"\n---'), note);
	assert(note.includes('## Highlights'), note);
	const pride = first.find((h) => h.title === 'Pride and Prejudice')!;
	assert(note.trimEnd().endsWith(blockId(pride.id)), note);
	const again = await syncHighlights(first, vault, { ...opts, index: created.index });
	eq(again.newHighlights, 0);
	eq(again.unchangedNotes, 2);
	eq(vault.files.get(path), note, 're-import must not rewrite the note');
	const extra = extraPride('She is tolerable; but not handsome enough to tempt me.', 150);
	const third = await syncHighlights([...first, ...extra], vault, { ...opts, index: again.index, highlightTemplate: 'NEW {{highlight}}' });
	eq(third.newHighlights, 1);
	const after = vault.files.get(path)!;
	assert(after.includes(note.trimEnd()), 'the first import is still in the note, byte for byte up to the new highlight');
	assert(after.includes('NEW She is tolerable'), after);
	assert(!after.includes('NEW It is a truth'), 'the old highlight was rewritten with the new template');
}));

jobs.push(test('Two books never share a file: same author, and same title', async () => {
	const pride = clipping('Pride and Prejudice', 'Jane Austen', 'It is a truth universally acknowledged, that a single man in possession of a good fortune.', 3);
	const emma = clipping('Emma', 'Jane Austen', 'Emma Woodhouse, handsome, clever, and rich, with a comfortable home and a happy disposition.', 1);
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{author}}', skipBookmarks: true, index: {} };
	const first = await syncHighlights([...pride, ...emma], vault, opts);
	eq(first.collidedNotes, 1);
	eq(first.createdNotes, 2);
	const paths = [...vault.files.keys()].sort();
	eq(paths.length, 2);
	const pridePath = paths.find((p) => vault.files.get(p)!.includes('truth universally'))!;
	const emmaPath = paths.find((p) => vault.files.get(p)!.includes('Emma Woodhouse'))!;
	assert(pridePath !== emmaPath, paths.join(' | '));
	assert(!vault.files.get(pridePath)!.includes('Emma Woodhouse'));
	assert(!vault.files.get(emmaPath)!.includes('truth universally'));
	assert(/ \^pw-[a-f0-9]{16}\s*$/m.test(vault.files.get(pridePath)!));
	assert(/ \^pw-[a-f0-9]{16}\s*$/m.test(vault.files.get(emmaPath)!));
	const prideBefore = vault.files.get(pridePath)!;
	const emmaBefore = vault.files.get(emmaPath)!;
	const again = await syncHighlights([...pride, ...emma], vault, { ...opts, index: first.index });
	eq(again.newHighlights, 0);
	eq(again.collidedNotes, 0, 'the suffixed name is remembered');
	eq(vault.files.get(pridePath), prideBefore);
	eq(vault.files.get(emmaPath), emmaBefore);
	const lostIndex = await syncHighlights([...pride, ...emma], vault, opts);
	eq(lostIndex.newHighlights, 0, 'a missing index must not import either book again');
	eq(vault.files.get(pridePath), prideBefore);
	eq(vault.files.get(emmaPath), emmaBefore);

	const mary = clipping('Frankenstein', 'Mary Shelley', 'It was on a dreary night of November that I beheld the accomplishment of my toils.', 4);
	const percy = clipping('Frankenstein', 'Percy Shelley', 'A different book that must stay in its own note and must not replace the first.', 8);
	const sameTitle = new MemoryVault();
	const titleOpts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	const imported = await syncHighlights([...mary, ...percy], sameTitle, titleOpts);
	eq(imported.collidedNotes, 1);
	eq(imported.createdNotes, 2);
	const maryPath = [...sameTitle.files.keys()].find((p) => sameTitle.files.get(p)!.includes('dreary night'))!;
	const percyPath = [...sameTitle.files.keys()].find((p) => sameTitle.files.get(p)!.includes('different book'))!;
	assert(maryPath !== percyPath);
	eq(maryPath, 'Highlights/Frankenstein.md');
	assert(!sameTitle.files.get(maryPath)!.includes('different book'));
	assert(!sameTitle.files.get(percyPath)!.includes('dreary night'));
	const maryBefore = sameTitle.files.get(maryPath)!;
	const more = clipping('Frankenstein', 'Percy Shelley', 'Another sentence from the second book, added on a later import only.', 9);
	const next = await syncHighlights([...mary, ...percy, ...more], sameTitle, { ...titleOpts, index: imported.index });
	eq(next.newHighlights, 1);
	eq(sameTitle.files.get(maryPath), maryBefore, 'the first book note is untouched');
	assert(sameTitle.files.get(percyPath)!.includes('Another sentence'));
	assert(!sameTitle.files.get(maryPath)!.includes('Another sentence'));
}));

jobs.push(test('Long titles that sanitise to one file name still do not overwrite each other', async () => {
	const stem = 'A'.repeat(90);
	const alpha = clipping(`${stem} Alpha`, 'Sam', 'Alpha book quote that is long enough to stay unique in its own note.', 1);
	const beta = clipping(`${stem} Beta`, 'Sam', 'Beta book quote that is long enough to stay unique in its own note.', 2);
	const vault = new MemoryVault();
	const report = await syncHighlights([...alpha, ...beta], vault, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} });
	eq(report.createdNotes, 2);
	eq(report.collidedNotes, 1);
	const files = [...vault.files.values()];
	eq(files.length, 2);
	assert(files.some((note) => note.includes('Alpha book quote') && !note.includes('Beta book quote')));
	assert(files.some((note) => note.includes('Beta book quote') && !note.includes('Alpha book quote')));
	const again = await syncHighlights([...alpha, ...beta], vault, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: report.index });
	eq(again.newHighlights, 0);
	eq(again.unchangedNotes, 2);
}));

jobs.push(test('Template warnings, Pro gate, and the renamed-note sentence', () => {
	eq(validateFileNameTemplate('{{title}}').length, 0);
	eq(validateFileNameTemplate('  {{title}}  ').length, 0);
	assert(validateFileNameTemplate('{{author}}').some((w) => w.includes('same file name')), validateFileNameTemplate('{{author}}').join(' '));
	assert(validateFileNameTemplate('Notes: {{title}}').some((w) => w.includes('cannot be used')), validateFileNameTemplate('Notes: {{title}}').join(' '));
	assert(validateFileNameTemplate('{{highlight}}').some((w) => w.includes('not available')));
	eq(validateHighlightTemplate(DEFAULT_HIGHLIGHT_TEMPLATE).length, 0);
	assert(validateHighlightTemplate('{{color}}').some((w) => w.includes('no {{highlight}}')));
	assert(validateHighlightTemplate('{{nope}}').some((w) => w.includes('Unknown variable')));
	eq(validateFrontmatterTemplate(DEFAULT_FRONTMATTER_TEMPLATE).length, 0);
	assert(validateFrontmatterTemplate('title: {{title}}\n{{note}}').some((w) => w.includes('highlight template')));
	const custom = {
		fileNameTemplate: '{{author}}',
		frontmatterTemplate: 'title: {{title}}',
		highlightTemplate: '{{highlight}}',
	};
	const free = resolveImportTemplates(false, custom);
	eq(free.fileNameTemplate, '{{author}}', 'a saved file name stays available without Pro');
	eq(free.frontmatterTemplate, DEFAULT_FRONTMATTER_TEMPLATE);
	eq(free.highlightTemplate, DEFAULT_HIGHLIGHT_TEMPLATE);
	const blankFree = resolveImportTemplates(false, { fileNameTemplate: '  ', frontmatterTemplate: 'x', highlightTemplate: 'y' });
	eq(blankFree.fileNameTemplate, DEFAULT_FILE_NAME_TEMPLATE);
	const pro = resolveImportTemplates(true, custom);
	eq(pro.fileNameTemplate, '{{author}}');
	eq(pro.highlightTemplate, '{{highlight}}');
	const blank = resolveImportTemplates(true, { fileNameTemplate: '  ', frontmatterTemplate: '\n', highlightTemplate: '' });
	eq(blank.fileNameTemplate, DEFAULT_FILE_NAME_TEMPLATE);
	eq(blank.highlightTemplate, DEFAULT_HIGHLIGHT_TEMPLATE);
	eq(importSummary({ name: 'My Clippings.txt', added: 2, books: 2, created: 2, updated: 0, already: 0, duplicates: 0, bookmarks: 0, unreadable: 0, renamedNotes: 1 }),
		'Added 2 highlights to 2 books (2 new notes).\nSaved 1 book note under another name so a different book would not be overwritten.');
}));

jobs.push(test('A frontmatter template that already has a Highlights heading is not given a second one', () => {
	const item = extraPride('A quote that is long enough to stand alone in this note.', 20)[0];
	const tpl = '---\ntitle: "{{title}}"\n---\n\n## Highlights';
	const body = applyRegion(null, 'Pride and Prejudice', 'Jane Austen', [item], { frontmatterTemplate: tpl, highlightTemplate: '{{highlight}}' }).content;
	eq(body.split('## Highlights').length, 2, body);
	assert(body.includes(blockId(item.id)), body);
	assert(body.startsWith('---\ntitle: "Pride and Prejudice"\n---'), body);
}));

jobs.push(test('A saved 0.2.x file name still applies without Pro, and a lost index does not create a second note', async () => {
	const items = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const saved = '{{title}} - {{authors}}';
	const resolved = resolveImportTemplates(false, {
		fileNameTemplate: saved,
		frontmatterTemplate: 'title: {{title}}',
		highlightTemplate: '{{highlight}}',
	});
	eq(resolved.fileNameTemplate, saved);
	eq(resolved.frontmatterTemplate, DEFAULT_FRONTMATTER_TEMPLATE);
	eq(resolved.highlightTemplate, DEFAULT_HIGHLIGHT_TEMPLATE);
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', ...resolved, skipBookmarks: true, index: {} };
	const first = await syncHighlights(items, vault, opts);
	const path = 'Highlights/Pride and Prejudice - Jane Austen.md';
	assert(vault.files.has(path), [...vault.files.keys()].join(', '));
	assert(vault.files.has("Highlights/Alice's Adventures in Wonderland - Lewis Carroll.md"));
	const note = vault.files.get(path)!;
	assert(note.startsWith('---\ntitle: "Pride and Prejudice"\nauthors: "Jane Austen"\n---'), 'free import must keep the default properties');
	assert(note.includes('\n> It is a truth'), 'free import must keep the default highlight layout');
	eq(first.createdNotes, 2);
	const again = await syncHighlights(items, vault, opts);
	eq(again.newHighlights, 0);
	eq(again.createdNotes, 0);
	eq(vault.files.size, 2, 'a lost index must not add a note under the plain title');
	eq(vault.files.get(path), note);
	assert(!vault.files.has('Highlights/Pride and Prejudice.md'));
}));

jobs.push(test('A closing code fence keeps the block id on the next line', () => {
	const item = extraPride('A quote that is long enough to sit above a fence.', 40)[0];
	const rendered = renderHighlight('{{highlight}}\n\n```\ncode\n```', item);
	const lines = rendered.split('\n');
	eq(lines[lines.length - 1], blockId(item.id));
	eq(lines[lines.length - 2].trim(), '```');
	assert(!lines[lines.length - 2].includes('^pw-'), lines[lines.length - 2]);
	assert(knownIdsInNote(rendered).has(item.id), rendered);
	const tilde = renderHighlight('{{highlight}}\n\n~~~\ncode\n~~~', item);
	const tildeLines = tilde.split('\n');
	eq(tildeLines[tildeLines.length - 1], blockId(item.id));
	eq(tildeLines[tildeLines.length - 2].trim(), '~~~');
}));

jobs.push(test('^{{id}} is one caret, and a note keeps the template indentation', () => {
	const item = extraPride('A quote that is long enough to render beside a note.', 50)[0];
	item.note = 'first line\nsecond line';
	const caret = renderHighlight('^{{id}}', item);
	eq(caret, blockId(item.id));
	assert(!caret.includes('^^'), caret);
	const both = renderHighlight('{{highlight}} ^{{blockId}}', item);
	eq(both.split(blockId(item.id)).length, 2, both);
	assert(!both.includes('^^'), both);
	const listed = renderHighlight('- {{highlight}}\n  {{note}}', item);
	assert(listed.includes('- A quote that is long enough to render beside a note.'), listed);
	assert(listed.includes('\n  first line\n  second line'), listed);
	assert(listed.trimEnd().endsWith(blockId(item.id)), listed);
}));

jobs.push(test('{{author}} is a file name variable, and {{authors}} still works', () => {
	eq(notePath('Highlights', 'Emma', 'Jane Austen', '{{author}}'), 'Highlights/Jane Austen.md');
	eq(notePath('Highlights', 'Emma', 'Jane Austen', '{{title}} - {{authors}}'), 'Highlights/Emma - Jane Austen.md');
	eq(notePath('Highlights', 'Foo: Bar * Baz', '', '{{title}}'), 'Highlights/Foo Bar Baz.md');
	assert(validateFileNameTemplate('{{title}}\nextra').some((w) => w.includes('line break')));
	eq(notePath('Highlights', 'Emma', 'Jane Austen', '{{title}}\nextra'), 'Highlights/Emma extra.md');
}));

const OFFER_KINDS: ProOfferKind[] = ['not-on-sale', 'checking', 'region-error', 'buy'];
const GATES: BuyState[] = ['unknown', 'show', 'hide', 'error'];

function visibleKinds(state: ProOfferState): ProOfferKind[] {
	return OFFER_KINDS.filter((kind) => proOfferVisible(kind, state));
}

/** Minimal stand-in for Obsidian's HTMLElement helpers used by the consent block. */
class OfferDom {
	tag: string;
	className = '';
	text = '';
	attrs: Record<string, string> = {};
	children: OfferDom[] = [];
	parent: OfferDom | null = null;
	checked = false;
	private listeners: Record<string, Array<(e: { preventDefault(): void; stopPropagation(): void }) => void>> = {};

	constructor(tag: string) { this.tag = tag; }

	get textContent(): string {
		return this.text + this.children.map((c) => c.textContent).join('');
	}

	set textContent(value: string) {
		this.text = value;
		this.children = [];
	}

	get parentElement(): OfferDom | null { return this.parent; }

	empty(): void {
		this.text = '';
		this.children = [];
	}

	appendText(val: string): void {
		const node = new OfferDom('#text');
		node.text = val;
		this.appendChild(node);
	}

	appendChild(child: OfferDom): OfferDom {
		if (child.parent) child.detach();
		child.parent = this;
		this.children.push(child);
		return child;
	}

	detach(): void {
		if (!this.parent) return;
		this.parent.children = this.parent.children.filter((c) => c !== this);
		this.parent = null;
	}

	remove(): void { this.detach(); }

	createEl(tag: string, opts?: { cls?: string; text?: string; type?: string; attr?: Record<string, string | number | boolean | null> }): OfferDom {
		const el = new OfferDom(tag);
		if (opts?.cls) el.className = opts.cls;
		if (opts?.text) el.text = opts.text;
		if (opts?.type) el.attrs.type = opts.type;
		if (opts?.attr) {
			for (const [key, value] of Object.entries(opts.attr)) if (value != null) el.attrs[key] = String(value);
		}
		this.appendChild(el);
		return el;
	}

	createDiv(opts?: { cls?: string; text?: string }): OfferDom { return this.createEl('div', opts); }
	createSpan(opts?: { cls?: string; text?: string }): OfferDom { return this.createEl('span', opts); }

	setAttr(key: string, value: string): void { this.attrs[key] = value; }
	removeAttribute(key: string): void { delete this.attrs[key]; }
	addClass(cls: string): void {
		const parts = new Set(this.className.split(/\s+/).filter(Boolean));
		parts.add(cls);
		this.className = [...parts].join(' ');
	}
	removeClass(cls: string): void {
		this.className = this.className.split(/\s+/).filter((part) => part && part !== cls).join(' ');
	}
	focus(): void { /* consent UI moves focus to the checkbox */ }

	addEventListener(type: string, fn: (e: { preventDefault(): void; stopPropagation(): void }) => void): void {
		(this.listeners[type] ??= []).push(fn);
	}

	dispatch(type: string): { prevented: boolean; stopped: boolean } {
		let prevented = false;
		let stopped = false;
		const event = { preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } };
		for (const fn of this.listeners[type] ?? []) fn(event);
		return { prevented, stopped };
	}

	querySelector(sel: string): OfferDom | null {
		for (const child of this.children) {
			if (child.matches(sel)) return child;
			const found = child.querySelector(sel);
			if (found) return found;
		}
		return null;
	}

	private matches(sel: string): boolean {
		return sel.startsWith('.') && this.className.split(/\s+/).includes(sel.slice(1));
	}
}

function walkEls(root: OfferDom, visit: (el: OfferDom) => void): void {
	visit(root);
	for (const child of root.children) walkEls(child, visit);
}

jobs.push(test('Get Pro row: bundle line only when Pro is off and the region allows purchase', () => {
	const lead = 'Kobo and KOReader imports. US$12 once (plus tax), all future updates, 5 devices, 14-day refund; not sold in Japan. ';
	eq(GET_PRO_DESCRIPTION, lead + BUNDLE_MENTION);
	assert(GET_PRO_DESCRIPTION.includes('US$39'), GET_PRO_DESCRIPTION);
	eq(BUNDLE_URL, 'https://formchime.com/obsidian-bundle/');
	eq(PAID_GUIDANCE, 'Paid? Polar emails your license key. Paste it into License key below and press Activate. No email? Check spam or sign in at polar.sh/formchime/portal.');

	for (const gate of GATES) {
		eq(visibleKinds({ pro: true, checkoutReady: true, gate }).length, 0, `pro hides every row (${gate})`);
		eq(visibleKinds({ pro: true, checkoutReady: false, gate }).join(','), '', `pro hides the not-on-sale row (${gate})`);
	}
	for (const gate of GATES) eq(visibleKinds({ pro: false, checkoutReady: false, gate }).join(','), 'not-on-sale', gate);
	eq(visibleKinds({ pro: false, checkoutReady: true, gate: 'unknown' }).join(','), 'checking');
	eq(visibleKinds({ pro: false, checkoutReady: true, gate: 'error' }).join(','), 'region-error');
	eq(visibleKinds({ pro: false, checkoutReady: true, gate: 'hide' }).join(','), '', 'blocked region hides the buy row and the bundle line with it');
	eq(visibleKinds({ pro: false, checkoutReady: true, gate: 'show' }).join(','), 'buy');

	const mainSrc = readFileSync(join(srcRoot, 'main.ts'), 'utf8');
	assert(mainSrc.includes('desc: GET_PRO_DESCRIPTION'), 'the buy row description is the shared string');
	assert(mainSrc.includes("proOfferVisible('buy'"), 'buy row visibility uses the shared gate');
	assert(!mainSrc.includes('All six Pro licenses are'), 'the Get Pro bundle sentence stays in the shared copy, not a second copy');
	assert(mainSrc.includes("heading: 'More from FormChime'") && mainSrc.includes('BUNDLE_ROW_NAME'), 'settings has a More from FormChime section with the bundle row');
	assert(!mainSrc.includes('successUrl'), 'no custom success page');
	const calls = (src: string, re: RegExp) => (src.match(re) ?? []).length;
	let requestCalls = 0;
	let opens = 0;
	let fetches = 0;
	const files: string[] = [];
	const walk = (p: string) => {
		for (const name of readdirSync(p)) {
			const next = join(p, name);
			if (statSync(next).isDirectory()) walk(next);
			else if (extname(next) === '.ts') files.push(next);
		}
	};
	walk(srcRoot);
	for (const file of files) {
		const text = readFileSync(file, 'utf8');
		requestCalls += calls(text, /await requestUrl\s*\(/g);
		opens += calls(text, /window\.open\s*\(/g);
		fetches += calls(text, /\bfetch\s*\(/g);
		if (file.endsWith(`${join('license', 'proOffer.ts')}`) || file.endsWith(`${join('license', 'consentUi.ts')}`)) {
			assert(!/requestUrl\s*\(/.test(text) && !/\bfetch\s*\(/.test(text) && !/window\.open\s*\(/.test(text), file);
		}
	}
	eq(requestCalls, 3, 'region and license HTTP calls are unchanged');
	eq(opens, 3, 'checkout, terms, privacy, and the bundle link share one window.open; the More from FormChime rows add one plugin-link open and one bundle-row open');
	eq(fetches, 0);
	const bundleFiles = files.filter((file) => readFileSync(file, 'utf8').includes('obsidian-bundle'));
	eq(bundleFiles.length, 2);
	assert(bundleFiles.some((f) => f.endsWith('proOffer.ts')) && bundleFiles.some((f) => f.endsWith('main.ts')));
}));

jobs.push(test('Paid guidance shows only after checkout opens, and the bundle link matches the consent links', () => {
	const session = new PaidGuidanceSession();
	let shown = 0;
	eq(revealPaidGuidance(false, session, () => { shown++; }), false);
	eq(session.visible, false);
	eq(shown, 0);
	eq(revealPaidGuidance(true, session, () => { shown++; }), true);
	eq(session.visible, true);
	eq(shown, 1);
	session.noteOpened(false);
	eq(session.visible, true, 'a later refused click does not hide the line during this visit');
	session.reset();
	eq(session.visible, false, 'leaving settings clears the line');

	const parent = new OfferDom('div');
	parent.textContent = GET_PRO_DESCRIPTION;
	const opened: string[] = [];
	const link = linkBundleMention(parent as unknown as HTMLElement, (url) => { opened.push(url); });
	assert(link, 'bundle sentence becomes a link');
	const anchor = parent.children.find((child) => child.tag === 'a');
	assert(anchor, 'anchor appended to the description');
	eq(anchor!.attrs.href, BUNDLE_URL);
	eq(anchor!.attrs.target, '_blank');
	eq(anchor!.attrs.rel, 'noopener');
	assert(anchor!.textContent.includes('US$39'), anchor!.textContent);
	assert(parent.textContent.includes(BUNDLE_MENTION));
	assert(parent.textContent.includes('US$12 once'), 'the existing price sentence stays');
	const bundleClick = anchor!.dispatch('click');
	assert(bundleClick.prevented && bundleClick.stopped);
	eq(opened.join(','), BUNDLE_URL);

	const visit = new PaidGuidanceSession();
	const row = new OfferDom('div');
	const consent = new ConsentState();
	const urls: string[] = [];
	const ui = buildConsentBlock(row as unknown as HTMLElement, consent, () => revealPaidGuidance(
		openCheckoutIfConsented(consent, CHECKOUT_URL, (url) => { urls.push(url); }),
		visit,
		() => { showPaidGuidance(row as unknown as HTMLElement); },
	), (url) => { urls.push(`link:${url}`); });
	const button = ui.button as unknown as OfferDom;
	const blocked = button.dispatch('click');
	assert(blocked.prevented, 'unchecked Buy does not open checkout');
	eq(urls.length, 0);
	eq(visit.visible, false);
	eq(row.querySelector(`.${PAID_HINT_CLASS}`), null);

	const terms = (() => {
		let found: OfferDom | null = null;
		walkEls(row, (el) => { if (el.attrs.href === TERMS_URL) found = el; });
		return found;
	})();
	assert(terms, 'terms link still present');
	const termsClick = (terms as OfferDom).dispatch('click');
	assert(termsClick.prevented && termsClick.stopped);
	eq(urls.join(','), `link:${TERMS_URL}`);
	eq(consent.isChecked, false, 'the terms link does not check the box');

	consent.set(true);
	button.dispatch('click');
	eq(urls[1], CHECKOUT_URL);
	eq(visit.visible, true);
	const hint = row.querySelector(`.${PAID_HINT_CLASS}`);
	assert(hint, 'paid line is shown after checkout opens');
	eq(hint!.textContent, PAID_GUIDANCE);
	showPaidGuidance(row as unknown as HTMLElement);
	let hints = 0;
	walkEls(row, (el) => { if (el.className.split(/\s+/).includes(PAID_HINT_CLASS)) hints++; });
	eq(hints, 1, 'showing the line again does not duplicate it');

	const mainSrc = readFileSync(join(srcRoot, 'main.ts'), 'utf8');
	assert(mainSrc.includes('this.paidGuidance.reset()'), 'hide() clears the line');
	assert(mainSrc.includes('revealPaidGuidance('), 'Buy uses the shared reveal helper');
	assert(!mainSrc.includes('paidGuidance:'), 'the line is not a settings field');
	const saveBody = mainSrc.slice(mainSrc.indexOf('async saveSettings()'), mainSrc.indexOf('async saveSettings()') + 500);
	assert(saveBody.includes('saveData({ ...this.settings'), saveBody);
	assert(!saveBody.includes('paidGuidance') && !saveBody.includes('PAID_GUIDANCE'), 'checkout guidance is not written to data.json');
}));

jobs.push(test('README discloses the in-plugin bundle line and leaves Network use unchanged', () => {
	const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
	const networkAt = readme.indexOf('## Network use\n');
	const nextHeading = readme.indexOf('\n## ', networkAt + 1);
	const network = readme.slice(networkAt, nextHeading);
	assert(network.includes('https://formchime.com/api/region'), network);
	assert(network.includes('No telemetry, analytics or ads.'), network);
	assert(!network.includes('obsidian-bundle'), 'the bundle line is not a network-use change');
	assert(!network.includes('US$39'), network);
	const disclosure = 'The Pro settings row offers the bundle as a clear alternative: Or choose the [Obsidian Pro Bundle](https://formchime.com/obsidian-bundle/) (6 plugins, US$39 once), which includes Passagewise Pro. It is plain text with a link to that page. Nothing is loaded from the internet.';
	const payAt = readme.indexOf('## Payment disclosure\n');
	assert(payAt > networkAt, 'disclosure sits with the other payment and network notes');
	const payEnd = readme.indexOf('\n## ', payAt + 1);
	// 0.3.2: the free-version Pro moments are disclosed right after the bundle line.
	const moments = 'On the free version, importing a Kobo, KOReader or Moon+ Reader file shows a preview of the books and highlight counts (counted on your device) and that the format is part of Pro. That preview is a Pro prompt: it appears at most once per session, never when Pro is on, and **Don\'t show again** turns it off for good. After a free Kindle import with custom templates saved, the summary may add one line, at most once per session, saying the notes used the default layout; **See Passagewise Pro** opens settings and **Don\'t show again** turns the line off for good. Directly below either prompt, one plain-text line may mention Importwise, Binderwise and Sheetwise. Nothing is sent anywhere.';
	eq(readme.slice(payAt, payEnd).trim(), `## Payment disclosure\n\n${disclosure}\n\n${moments}`);
	eq(readme.split(disclosure).length, 2, 'the disclosure sentence appears once');
}));

jobs.push(test('Highlight style: default stays blockquote; callout is opt-in and keeps the block id', () => {
	eq(normalizeHighlightStyle(undefined), 'blockquote');
	eq(normalizeHighlightStyle('callout'), 'callout');
	eq(normalizeHighlightStyle('nope'), 'blockquote');
	const item = parseKindleClippings(fixture('clippings-en.txt')).highlights.find((h) => /truth universally/.test(h.text) && h.note)!;
	eq(renderHighlight(DEFAULT_HIGHLIGHT_TEMPLATE, item), renderItem(item));
	eq(renderHighlight(DEFAULT_HIGHLIGHT_TEMPLATE, item, 'blockquote'), renderItem(item));
	const callout = renderCallout(item);
	eq(renderHighlight(DEFAULT_HIGHLIGHT_TEMPLATE, item, 'callout'), callout);
	assert(callout.startsWith('> [!quote]\n> '), callout);
	assert(callout.includes('\n> The famous opening: social pressure, not romance.\n'), callout);
	assert(callout.endsWith(blockId(item.id)), callout);
	assert(knownIdsInNote(callout).has(item.id), callout);
	eq(renderHighlight('{{highlight}}', item, 'callout'), renderHighlight('{{highlight}}', item), 'a custom template ignores the style setting');
	eq(previewHighlight(DEFAULT_HIGHLIGHT_TEMPLATE, 'callout').startsWith('> [!quote]'), true);
	eq(previewHighlight(DEFAULT_HIGHLIGHT_TEMPLATE), previewHighlight(DEFAULT_HIGHLIGHT_TEMPLATE, 'blockquote'));
}));

jobs.push(test('Callout notes: first import, re-import adds nothing, later highlight stays a callout', async () => {
	const items = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {}, highlightStyle: 'callout' as const };
	const first = await syncHighlights(items, vault, opts);
	const path = 'Highlights/Pride and Prejudice.md';
	const note = vault.files.get(path)!;
	assert(note.includes('> [!quote]'), note);
	assert(note.includes('> It is a truth'), note);
	assert(note.startsWith('---\ntitle: "Pride and Prejudice"\nauthors: "Jane Austen"\n---'), 'default properties stay');
	const again = await syncHighlights(items, vault, { ...opts, index: first.index });
	eq(again.newHighlights, 0);
	eq(vault.files.get(path), note, 're-import must not rewrite a callout note');
	const extra = extraPride('She is tolerable; but not handsome enough to tempt me.', 150);
	const third = await syncHighlights([...items, ...extra], vault, { ...opts, index: again.index });
	eq(third.newHighlights, 1);
	const after = vault.files.get(path)!;
	assert(after.includes(note.trimEnd()), 'the first callouts stay byte for byte');
	assert(after.includes('> She is tolerable'), after);
	const line = third.firstNewLine[path];
	assert(line != null && after.split('\n')[line].startsWith('> [!quote]'), `line ${line}`);
}));

jobs.push(test('Tags on new notes: empty keeps default bytes; tags are written once and not rewritten', async () => {
	eq(parseNoteTags('').length, 0);
	eq(parseNoteTags('  #highlights, kindle; highlights  ').join(','), 'highlights,kindle');
	eq(parseNoteTags('bad tag!').join(','), 'bad,tag');
	const items = dedupeHighlights(parseKindleClippings(fixture('clippings-en.txt')).highlights.filter((h) => h.kind !== 'bookmark')).highlights;
	const plain = new MemoryVault();
	await syncHighlights(items, plain, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {}, noteTags: [] });
	eq(plain.files.get('Highlights/Pride and Prejudice.md'), PRIDE_NOTE);
	const tagged = new MemoryVault();
	const first = await syncHighlights(items, tagged, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {}, noteTags: parseNoteTags('highlights, kindle') });
	const path = 'Highlights/Pride and Prejudice.md';
	const note = tagged.files.get(path)!;
	assert(note.startsWith('---\ntitle: "Pride and Prejudice"\nauthors: "Jane Austen"\ntags:\n  - highlights\n  - kindle\n---\n'), note);
	eq(previewFrontmatter(DEFAULT_FRONTMATTER_TEMPLATE, ['highlights']), '---\ntitle: "Pride and Prejudice"\nauthors: "Jane Austen"\ntags:\n  - highlights\n---');
	const custom = applyRegion(null, 'Pride and Prejudice', 'Jane Austen', items.filter((h) => h.title === 'Pride and Prejudice'), {
		frontmatterTemplate: '---\ntitle: "{{title}}"\n---',
		noteTags: ['highlights'],
	}).content;
	assert(!custom.includes('tags:'), 'a custom properties template is not given extra tags');
	tagged.files.set(path, note.replace('tags:\n  - highlights\n  - kindle\n', 'tags:\n  - mine\n'));
	await syncHighlights(items, tagged, { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: first.index, noteTags: ['highlights', 'kindle'] });
	assert(tagged.files.get(path)!.includes('  - mine'), 'user tags stay');
	assert(!tagged.files.get(path)!.includes('  - kindle'), 'existing notes are not rewritten');
}));

jobs.push(test('Import preview is a dry run: same counts as the later import, and nothing is written', async () => {
	const parsed = parseKindleClippings(fixture('clippings-en.txt'));
	const deduped = dedupeHighlights(parsed.highlights);
	const vault = new MemoryVault();
	const opts = { folder: 'Highlights', fileNameTemplate: '{{title}}', skipBookmarks: true, index: {} };
	const preview = await previewHighlights(deduped.highlights, vault, opts);
	eq(vault.files.size, 0, 'preview must not write a note');
	eq(vault.folders.size, 0, 'preview must not create the folder');
	eq(preview.createdNotes, 2);
	assert(preview.newHighlights >= 2, `newHighlights ${preview.newHighlights}`);
	eq(preview.books.length, 2);
	assert(preview.books.every((book) => book.created && book.added === book.added), 'each book is new');
	const written = await syncHighlights(deduped.highlights, vault, opts);
	eq(written.newHighlights, preview.newHighlights);
	eq(written.createdNotes, preview.createdNotes);
	eq(written.alreadyInNotes, preview.alreadyInNotes);
	eq(written.books.map((b) => b.path).join('|'), preview.books.map((b) => b.path).join('|'));
	const again = await previewHighlights(deduped.highlights, vault, { ...opts, index: written.index });
	eq(again.newHighlights, 0);
	eq(again.unchangedNotes, 2);
	eq(vault.files.get('Highlights/Pride and Prejudice.md'), PRIDE_NOTE, 'a second preview does not change the note');
	const extra = extraPride('I am all astonishment.', 8);
	const later = await previewHighlights([...deduped.highlights, ...extra], vault, { ...opts, index: written.index });
	eq(later.newHighlights, 1);
	eq(later.updatedNotes, 1);
	eq(vault.files.size, 2, 'preview of a later highlight still writes nothing');
}));

jobs.push(test('Import preview copy: headline, skipped counts, per-book lines, locked Pro list', () => {
	const books = [
		{ key: 'a', title: 'Pride and Prejudice', authors: 'Jane Austen', path: 'Highlights/Pride and Prejudice.md', created: true, changed: true, added: 2, already: 0, collided: false },
		{ key: 'b', title: "Alice's Adventures in Wonderland", authors: 'Lewis Carroll', path: "Highlights/Alice's Adventures in Wonderland.md", created: false, changed: true, added: 1, already: 3, collided: false },
	];
	const input = { name: 'My Clippings.txt', formatLabel: 'Kindle clippings', books, newHighlights: 3, alreadyInNotes: 3, duplicates: 2, bookmarks: 1, unreadable: 0 };
	eq(importPreviewHeadline(input), 'Kindle clippings · “My Clippings.txt”: 3 new highlights in 2 books (1 new note, 1 note to update).');
	eq(importPreviewDetails(input).join('\n'), 'Skipped 3 already in your notes, 2 duplicates and 1 bookmark.');
	eq(importPreviewBookLine(books[0]), 'Pride and Prejudice — Jane Austen: 2 new highlights (new note)');
	eq(importPreviewBookLine(books[1]), "Alice's Adventures in Wonderland — Lewis Carroll: 1 new highlight, 3 already in the note");
	eq(importPreviewHeadline({ ...input, newHighlights: 0, books: books.map((b) => ({ ...b, added: 0, created: false, changed: false })) }),
		'No new highlights in “My Clippings.txt”. Both books are already up to date.');
	eq(importResultHeadline(1), '1 note from this import');
	eq(importResultHeadline(3), '3 notes from this import');

	const parsed = parseKoreaderJson(fixture('koreader-multi.json')).highlights;
	const exported = booksInExport(parsed, true);
	assert(exported.length >= 1, 'koreader fixture has books');
	const locked = lockedProPreview('KOReader', 'export.json', exported, true);
	assert(locked.headline.includes('KOReader · “export.json”'), locked.headline);
	assert(locked.headline.includes('highlight'), locked.headline);
	eq(locked.books.length, exported.length);
	assert(locked.footer.includes('US$12 once'), locked.footer);
	assert(locked.footer.includes('Kindle imports are free'), locked.footer);
	const closed = lockedProPreview('Kobo', 'KoboReader.sqlite', [{ title: 'X', authors: '', bookKey: 'x', highlights: 1 }], false);
	assert(closed.footer.includes('not on sale yet'), closed.footer);
	eq(closed.books[0], 'X: 1 highlight');
}));

jobs.push(test('Preview and last-import commands are wired; Kindle stays free and desktop-only stays off', () => {
	const mainSrc = readFileSync(join(srcRoot, 'main.ts'), 'utf8');
	assert(mainSrc.includes('previewHighlights('), 'import runs a dry-run preview');
	assert(mainSrc.includes('previewBeforeImport'), 'preview can be turned off');
	assert(mainSrc.includes('open-last-import-notes'), 'last import notes can be reopened');
	assert(mainSrc.includes('showLockedProPreview'), 'a Pro-format file is previewed before the Pro prompt');
	assert(!mainSrc.includes('showProImportNotice'), 'the old Pro-format notice is replaced by the preview');
	assert(mainSrc.includes('proFormatOfferDismissed'), 'Pro-format prompt respects Don\'t show again');
	assert(mainSrc.includes('PRO_IMPORT_FEATURE'), 'Pro-format prompt is once per session');
	assert(mainSrc.includes('renderCrossPluginLine'), 'the locked preview can show the cross-plugin line');
	const manifest = JSON.parse(readFileSync(join(process.cwd(), 'manifest.json'), 'utf8')) as { isDesktopOnly: boolean; version: string; author: string; authorUrl: string };
	eq(manifest.isDesktopOnly, false);
	eq(manifest.version, '0.4.3');
	eq(manifest.author, 'FormChime');
	eq(manifest.authorUrl, 'https://github.com/formchime');
	assert(!isProFormat(parseImport(fixture('clippings-en.txt'), 'My Clippings.txt').format));
}));

jobs.push(test('README screenshots sit after the first paragraph, and LICENSE copyright is unchanged', () => {
	const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
	const first = 'An Obsidian plugin that imports ebook highlights into one note per book. Re-importing adds only new highlights and never rewrites text that is already in the note, including anything you wrote yourself.';
	const after = readme.slice(readme.indexOf(first) + first.length);
	assert(after.startsWith('\n\n![Passagewise before and after](https://formchime.com/assets/obsidian-gifs/passagewise-before-after.gif)\n*Before → after: a long plain-text Kindle My Clippings.txt export becomes one note per book in Obsidian, with each highlight formatted as a quote.*\n\n![Passagewise import picker'), after.slice(0, 280));
	assert(readme.includes('](docs/picker.png)'), 'picker screenshot uses a relative path');
	assert(readme.includes('](docs/book-note-after-reimport.png)'), 'book-note screenshot uses a relative path');
	assert(!readme.includes('Smallbench Labs'), 'README brand text is FormChime');
	const license = readFileSync(join(process.cwd(), 'LICENSE'), 'utf8');
	assert(license.includes('Copyright (c) 2026 Smallbench Labs'), 'LICENSE copyright holder is unchanged');
	for (const name of ['docs/picker.png', 'docs/book-note-after-reimport.png']) {
		const bytes = readFileSync(join(process.cwd(), name));
		assert(bytes.length > 100, `${name} is non-empty`);
		eq(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name} is a PNG`);
	}
}));

void (async () => {
	await Promise.all(jobs);
	console.log(`${passed} passed, ${failed} failed`);
	if (failures.length) {
		for (const line of failures) console.error('FAIL', line);
		process.exit(1);
	}
})();
