import { Highlight, HighlightKind, ParseResult } from './model';
import { bookKey, highlightId, normalizeAuthors, normalizeNewlines, normalizeText } from './text';

/**
 * Moon+ Reader (Android) exports. Two text formats, both read in memory with no Node APIs.
 *
 * 1. "Export list to file" in the Bookmarks screen writes `<book>.mrexpt`. Layout, from public parsers
 *    (see test/fixtures/SOURCES.md): a short header (a number, `indent:…`, `trim:…`), then one record per
 *    highlight, each starting with a line that is exactly `#`. Record fields, one per line:
 *      0 id · 1 book title · 2 file path · 3 lower-case path · 4 chapter index · 5 split index ·
 *      6 character position · 7 highlight length · 8 colour (signed ARGB int) · 9 time (ms since epoch) ·
 *      10 bookmark label · 11 note · 12 highlighted text · 13 underline · 14 strikethrough · 15 (unused)
 *    Line breaks inside the note and text are written as `<BR>`. A length of 0 is a plain bookmark.
 *
 * 2. "Share notes & highlights (TXT)" writes plain text (often shared straight into an Obsidian note):
 *      Title - Author (Highlight: 87; Note: 6)
 *      ───────────────
 *      ◆ Chapter name
 *      ▪ highlighted text (attached note)
 *    The note, if any, is the last parenthesised part of the entry. It is only split off when the header
 *    says the book has notes, so a quote that ends in brackets stays whole in a book without notes.
 *
 * Both formats use the book title alone as the book key, so the same highlight from either format gets the
 * same ID (the .mrexpt file has no author).
 */

const BR_RE = /<br\s*\/?>/gi;

function fromMoonText(value: string): string {
	return (value || '').replace(BR_RE, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').trim();
}

/** "Sapiens.epub" → "Sapiens". Moon+ sometimes uses the file name as the title for books without metadata. */
export function cleanMoonTitle(title: string): string {
	return normalizeText(title).replace(/\.(epub|mobi|azw3?|pdf|fb2(\.zip)?|txt|docx?|cbz|cbr|umd|chm)$/i, '').trim() || 'Untitled';
}

export function moonBookKey(title: string): string {
	return bookKey(cleanMoonTitle(title), '');
}

function intOf(value: string | undefined): number | undefined {
	const t = (value ?? '').trim();
	if (!/^-?\d+$/.test(t)) return undefined;
	const n = Number(t);
	return Number.isFinite(n) ? n : undefined;
}

const COLOUR_NAMES: Array<[string, number, number, number]> = [
	['yellow', 255, 235, 59],
	['orange', 255, 152, 0],
	['red', 244, 67, 54],
	['pink', 233, 30, 99],
	['purple', 156, 39, 176],
	['blue', 33, 150, 243],
	['cyan', 0, 188, 212],
	['green', 76, 175, 80],
];

/** Signed 32-bit ARGB → `#rrggbb`. */
export function moonColourHex(value: number): string {
	const unsigned = value < 0 ? value + 0x100000000 : value;
	const rgb = unsigned % 0x1000000;
	return `#${rgb.toString(16).padStart(6, '0')}`;
}

/** Nearest plain colour name for a Moon+ highlight colour, or the hex value when it is grey-ish. */
export function moonColourName(value: number): string {
	const hex = moonColourHex(value);
	const n = parseInt(hex.slice(1), 16);
	const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
	const max = Math.max(r, g, b), min = Math.min(r, g, b);
	if (max - min < 40) return hex;
	let best = hex;
	let bestDist = Infinity;
	for (const [name, cr, cg, cb] of COLOUR_NAMES) {
		const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
		if (d < bestDist) { bestDist = d; best = name; }
	}
	return best;
}

function pad(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}

/** Milliseconds since epoch → local, timezone-naive ISO (same shape as Kindle dates). */
export function moonTime(ms: number | undefined): string | undefined {
	if (ms == null || ms <= 0) return undefined;
	const d = new Date(ms > 1e12 ? ms : ms * 1000);
	if (Number.isNaN(d.getTime()) || d.getFullYear() < 1990 || d.getFullYear() > 2100) return undefined;
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

interface MrexptRecord {
	order: number;
	chapter: number;
	split: number;
	position: number;
	item: Highlight;
}

export function looksLikeMrexpt(raw: string, fileName?: string): boolean {
	if (fileName && /\.mrexpt$/i.test(fileName)) return true;
	const head = normalizeNewlines(raw.slice(0, 400)).split('\n').map((l) => l.trim());
	return /^\d+$/.test(head[0] || '') && /^indent:(true|false)$/i.test(head[1] || '') && /^trim:(true|false)$/i.test(head[2] || '');
}

export function parseMoonReaderMrexpt(raw: string): ParseResult {
	const text = normalizeNewlines(raw);
	if (!text.trim()) return { highlights: [], issues: [{ message: 'The file is empty' }] };
	const lines = text.split('\n');
	const starts: number[] = [];
	for (let i = 0; i < lines.length; i++) if (lines[i].trim() === '#') starts.push(i);
	if (!starts.length) {
		return { highlights: [], damaged: true, issues: [{ message: 'No Moon+ Reader entries found (the file has no "#" record lines)' }] };
	}
	const records: MrexptRecord[] = [];
	const issues: ParseResult['issues'] = [];
	for (let s = 0; s < starts.length; s++) {
		const from = starts[s] + 1;
		const to = s + 1 < starts.length ? starts[s + 1] : lines.length;
		const f = lines.slice(from, to);
		while (f.length && !f[f.length - 1].trim() && f.length > 16) f.pop();
		const block = f.join('\n');
		if (f.length < 13) {
			if (f.some((l) => l.trim())) issues.push({ message: 'Entry is cut off (fewer than 13 lines)', block: block.slice(0, 240) });
			continue;
		}
		const title = cleanMoonTitle(f[1] || '');
		const length = intOf(f[7]);
		const colour = intOf(f[8]);
		const ms = intOf(f[9]);
		const note = fromMoonText(f[11]);
		const quote = fromMoonText(f[12]);
		const chapter = intOf(f[4]);
		const split = intOf(f[5]);
		const position = intOf(f[6]);
		if (chapter == null || position == null) {
			issues.push({ message: 'Entry does not look like a Moon+ Reader record', block: block.slice(0, 240) });
			continue;
		}
		let kind: HighlightKind = 'highlight';
		if (length === 0) kind = 'bookmark';
		else if (!quote && note) kind = 'note';
		if (kind === 'highlight' && !quote) {
			issues.push({ message: 'Entry has no text', block: block.slice(0, 240) });
			continue;
		}
		const key = moonBookKey(title);
		const body = kind === 'highlight' ? quote : '';
		const styles: string[] = [];
		if (f[13]?.trim() === '1') styles.push('underline');
		if (f[14]?.trim() === '1') styles.push('strikethrough');
		const colourLabel = colour != null && colour !== 0 && kind === 'highlight' ? moonColourName(colour) : '';
		const item: Highlight = {
			id: highlightId(key, body || note || `pos:${chapter}:${split ?? 0}:${position}`, kind),
			aliases: [],
			bookKey: key,
			title,
			authors: '',
			kind,
			text: body,
			note,
			location: { raw: `moon:${chapter}:${split ?? 0}:${position}` },
			chapter: '',
			color: [colourLabel, ...styles].filter(Boolean).join(', '),
			addedAt: moonTime(ms),
			addedAtRaw: ms != null ? String(ms) : '',
			source: 'moonreader-mrexpt',
		};
		records.push({ order: records.length, chapter, split: split ?? 0, position, item });
	}
	// Reading order: chapter, then split index, then character position. Moon+ may list by time.
	records.sort((a, b) => a.chapter - b.chapter || a.split - b.split || a.position - b.position || a.order - b.order);
	return { highlights: records.map((r) => r.item), issues };
}

// ---- Shared TXT ----

const HEADER_RE = /^(.+?)\s*\(\s*([^():;；]+?)\s*[:：]\s*(\d+)\s*[;；]\s*([^():;；]+?)\s*[:：]\s*(\d+)\s*\)\s*$/;
const RULE_RE = /^[─━—–\-_=]{5,}$/;
const CHAPTER_MARK = /^[◆◇♦]\s*/;
const ITEM_MARK = /^[▪▫■□•]\s*/;

function headerIndex(lines: string[]): number {
	for (let i = 0; i < lines.length; i++) {
		const t = lines[i].trim();
		if (!t) continue;
		if (!HEADER_RE.test(t)) continue;
		// Must be followed (after blanks) by the rule line, a chapter or an item.
		for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
			const n = lines[j].trim();
			if (!n) continue;
			if (RULE_RE.test(n) || CHAPTER_MARK.test(n) || ITEM_MARK.test(n)) return i;
			break;
		}
	}
	return -1;
}

export function looksLikeMoonReaderTxt(raw: string): boolean {
	const text = normalizeNewlines(raw);
	if (!/[▪◆]/.test(text)) return false;
	return headerIndex(text.split('\n')) !== -1;
}

/** Bytes looked at when labelling a .txt file in the import list. The share header is on the first lines. */
export const MOON_TXT_HEAD_BYTES = 4096;

/**
 * Same check as looksLikeMoonReaderTxt, on the first MOON_TXT_HEAD_BYTES of a file only, so the import list can
 * label a shared TXT without decoding the whole file. Pure: no Node or Electron APIs.
 */
export function looksLikeMoonReaderTxtHead(data: ArrayBuffer | Uint8Array): boolean {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	const head = bytes.subarray(0, Math.min(bytes.byteLength, MOON_TXT_HEAD_BYTES));
	return looksLikeMoonReaderTxt(new TextDecoder('utf-8').decode(head));
}

function splitTitleAuthor(head: string): { title: string; authors: string } {
	const value = head.trim();
	const at = value.lastIndexOf(' - ');
	if (at <= 0) return { title: value, authors: '' };
	return { title: value.slice(0, at).trim(), authors: normalizeAuthors(value.slice(at + 3).trim()) };
}

/** Split a trailing "(note)" off an entry. Handles nested brackets inside the note. */
function splitTrailingNote(entry: string): { text: string; note: string } {
	const trimmed = entry.trimEnd();
	if (!trimmed.endsWith(')')) return { text: trimmed, note: '' };
	let depth = 0;
	for (let i = trimmed.length - 1; i >= 0; i--) {
		const c = trimmed[i];
		if (c === ')') depth += 1;
		else if (c === '(') {
			depth -= 1;
			if (depth === 0) {
				const text = trimmed.slice(0, i).trimEnd();
				const note = trimmed.slice(i + 1, -1).trim();
				if (!text || !note) return { text: trimmed, note: '' };
				return { text, note };
			}
		}
	}
	return { text: trimmed, note: '' };
}

export function parseMoonReaderTxt(raw: string): ParseResult {
	const text = normalizeNewlines(raw);
	if (!text.trim()) return { highlights: [], issues: [{ message: 'The file is empty' }] };
	const lines = text.split('\n');
	const start = headerIndex(lines);
	if (start === -1) return { highlights: [], issues: [{ message: 'No Moon+ Reader header line (Title - Author (Highlight: N; Note: N)) found' }] };
	const highlights: Highlight[] = [];
	const issues: ParseResult['issues'] = [];
	const warnings: string[] = [];
	let i = start;
	// One file can hold several books when the user shares more than once into the same note.
	while (i < lines.length) {
		const header = HEADER_RE.exec(lines[i].trim());
		if (!header) { i += 1; continue; }
		const { title: rawTitle, authors } = splitTitleAuthor(header[1]);
		const title = cleanMoonTitle(rawTitle);
		const declaredNotes = Number(header[5]);
		const declaredHighlights = Number(header[3]);
		const key = moonBookKey(title);
		let chapter = '';
		const entries: Array<{ chapter: string; lines: string[] }> = [];
		i += 1;
		for (; i < lines.length; i++) {
			const t = lines[i].trim();
			if (HEADER_RE.test(t) && headerIndex(lines.slice(i, i + 6)) === 0) break;
			if (!t || RULE_RE.test(t)) continue;
			if (CHAPTER_MARK.test(t)) { chapter = t.replace(CHAPTER_MARK, '').trim(); continue; }
			if (ITEM_MARK.test(t)) { entries.push({ chapter, lines: [t.replace(ITEM_MARK, '')] }); continue; }
			const last = entries[entries.length - 1];
			if (last) last.lines.push(t);
			else issues.push({ message: 'Line before the first highlight was ignored', block: t.slice(0, 240) });
		}
		for (const entry of entries) {
			const joined = entry.lines.join('\n');
			const { text: quote, note } = declaredNotes > 0 ? splitTrailingNote(joined) : { text: joined.trimEnd(), note: '' };
			if (!normalizeText(quote)) { issues.push({ message: 'Entry has no text', block: joined.slice(0, 240) }); continue; }
			highlights.push({
				id: highlightId(key, quote, 'highlight'),
				aliases: [],
				bookKey: key,
				title,
				authors,
				kind: 'highlight',
				text: quote,
				note,
				location: {},
				chapter: entry.chapter,
				color: '',
				addedAtRaw: '',
				source: 'moonreader-txt',
			});
		}
		if (declaredHighlights > entries.length) {
			warnings.push(`“${title}”: Moon+ Reader reported ${declaredHighlights} highlights, but the shared text holds ${entries.length}. Sharing can leave some out; try “Export list to file” (.mrexpt) in Moon+ Reader instead.`);
		}
	}
	return { highlights, issues, warnings: warnings.length ? warnings : undefined };
}
