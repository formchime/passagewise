import { BookIndex, BookSyncLine, Highlight, SyncOptions, SyncReport, VaultLike } from './model';
import { fingerprint, normalizeText, sanitizeFileName } from './text';
import {
	DEFAULT_FILE_NAME_TEMPLATE,
	fileNameFromTemplate,
	isDefaultFrontmatterTemplate,
	isDefaultHighlightTemplate,
	renderCustomFrontmatter,
	renderHighlightTemplate,
} from './templates';
import { HighlightStyle, normalizeHighlightStyle } from './importPreview';

/**
 * Note layout (one note per book):
 *
 *   ---
 *   title: "…"
 *   authors: "…"
 *   ---
 *
 *   ## Highlights
 *
 *   > quote
 *
 *   attached note from the reader
 *
 *   p. 3 · loc. 41–45 · 2016-03-26 ^pw-b402e2a9d5e45050
 *
 * Each highlight ends with an Obsidian block ID (`^pw-<id>`). Obsidian hides block IDs in
 * Reading view and shows them small in Live Preview, and they can be linked to (`[[Book#^pw-…]]`).
 * Re-import never rewrites existing text: it only inserts new highlights at the end of the
 * section that holds the last imported highlight. If a previously imported highlight was
 * deleted from the note and is still in the export file, the next import adds it again
 * (established behaviour, 2026-11-21). The plugin does not remember deletions.
 *
 * A custom highlight template still ends with `^pw-<id>`. The id is appended when the
 * template leaves it out. Two books are never written into the same file: if the file
 * name is already another book's note, the second book gets a suffixed name.
 */

export const BLOCK_PREFIX = 'pw-';
const BLOCK_ID_RE = /\^pw-([a-f0-9]{8,32})\s*$/gm;
/** Prototype layout from 2026-11-19 (HTML comment per highlight). Still recognised so its notes are not duplicated. */
const LEGACY_ITEM_RE = /<!-- passagewise:item:([a-f0-9]+)(?: aliases:([^>]*))? -->/g;
const LEGACY_END_RE = /<!-- passagewise:(?:item:[a-f0-9]+:end|managed:end) -->/;

export function blockId(id: string): string {
	return `^${BLOCK_PREFIX}${id}`;
}

export function formatMeta(item: Highlight): string {
	const parts: string[] = [];
	if (item.page != null) parts.push(`p. ${item.page}`);
	if (item.location.start != null) {
		const end = item.location.end && item.location.end !== item.location.start ? `–${item.location.end}` : '';
		parts.push(`loc. ${item.location.start}${end}`);
	}
	if (item.chapter) parts.push(item.chapter);
	// Highlight colour is shown for Moon+ Reader only (other formats keep their 0.1.0 layout).
	if (item.color && item.source === 'moonreader-mrexpt') parts.push(item.color);
	if (item.addedAt) parts.push(item.addedAt.slice(0, 10));
	else if (item.addedAtRaw) parts.push(item.addedAtRaw);
	return parts.join(' · ');
}

/** A reader note must not turn into a heading, list marker clash or code fence in the book note. */
function escapeNoteLine(line: string): string {
	if (/^\s{0,3}#{1,6}(\s|$)/.test(line)) return line.replace('#', '\\#');
	if (/^\s{0,3}(```|~~~)/.test(line)) return `\\${line.trimStart()}`;
	if (/^\s{0,3}---+\s*$/.test(line)) return line.replace('-', '\\-');
	return line;
}

export function renderItem(item: Highlight): string {
	const parts: string[] = [];
	if (item.text) parts.push(item.text.split('\n').map((l) => `> ${l}`).join('\n'));
	if (item.note) parts.push(item.note.split('\n').map(escapeNoteLine).join('\n'));
	const meta = formatMeta(item);
	if (meta) parts.push(meta);
	if (!parts.length) parts.push('(bookmark)');
	parts[parts.length - 1] += ` ${blockId(item.id)}`;
	return parts.join('\n\n');
}

function calloutLine(line: string): string {
	return line ? `> ${line}` : '>';
}

/**
 * Obsidian quote callout. The block id stays on the last line so re-import still recognises the highlight.
 * Used only when the highlight template is the default and the style setting is Callout.
 */
export function renderCallout(item: Highlight): string {
	const lines: string[] = ['> [!quote]'];
	if (item.text) {
		for (const line of item.text.split('\n')) lines.push(calloutLine(line));
	}
	if (item.note) {
		if (item.text) lines.push('>');
		for (const line of item.note.split('\n').map(escapeNoteLine)) lines.push(calloutLine(line));
	}
	const meta = formatMeta(item);
	if (meta) {
		if (item.text || item.note) lines.push('>');
		lines.push(calloutLine(meta));
	}
	if (!item.text && !item.note && !meta) lines.push('> (bookmark)');
	lines[lines.length - 1] += ` ${blockId(item.id)}`;
	return lines.join('\n');
}

/** Built-in layout when the template is blank or still the default. Anything else is filled in, then the block id is forced onto the last line. */
export function renderHighlight(template: string | undefined, item: Highlight, style?: HighlightStyle): string {
	if (isDefaultHighlightTemplate(template)) {
		return normalizeHighlightStyle(style) === 'callout' ? renderCallout(item) : renderItem(item);
	}
	return ensureBlockId(renderHighlightTemplate(template || '', highlightVars(item), escapeNoteLine), blockId(item.id));
}

function highlightVars(item: Highlight): Record<string, string> {
	return {
		title: item.title,
		author: item.authors,
		authors: item.authors,
		highlight: item.text,
		text: item.text,
		quote: item.text,
		note: item.note,
		location: locationRange(item),
		page: item.page != null ? String(item.page) : '',
		date: item.addedAt ? item.addedAt.slice(0, 10) : (item.addedAtRaw || ''),
		color: item.color || '',
		chapter: item.chapter || '',
		meta: formatMeta(item),
		id: blockId(item.id),
		blockId: blockId(item.id),
	};
}

function locationRange(item: Highlight): string {
	if (item.location.start == null) return '';
	const end = item.location.end && item.location.end !== item.location.start ? `–${item.location.end}` : '';
	return `${item.location.start}${end}`;
}

/** A Markdown fence. The block id must not sit on this line, or the fence never closes. */
function isFenceLine(line: string): boolean {
	return /^\s{0,3}(?:`{3,}|~{3,})/.test(line);
}

function ensureBlockId(body: string, idToken: string): string {
	let text = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
	if (!text) text = '(bookmark)';
	const escaped = idToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const ends = new RegExp(`${escaped}\\s*$`);
	const lines = text.split('\n');
	const last = lines[lines.length - 1];
	if (ends.test(last) && !isFenceLine(last.replace(ends, ''))) return lines.join('\n');
	const stripped = text.replace(new RegExp(`\\s*${escaped}`, 'g'), '').replace(/[ \t]+$/gm, '').trim();
	const base = stripped || '(bookmark)';
	const out = base.split('\n');
	if (isFenceLine(out[out.length - 1])) out.push(idToken);
	else out[out.length - 1] = `${out[out.length - 1]} ${idToken}`;
	return out.join('\n');
}

/** IDs of highlights already in a note (block IDs, plus prototype comment markers and their aliases). */
export function knownIdsInNote(content: string): Set<string> {
	const ids = new Set<string>();
	for (const m of content.matchAll(BLOCK_ID_RE)) ids.add(m[1]);
	for (const m of content.matchAll(LEGACY_ITEM_RE)) {
		ids.add(m[1]);
		for (const alias of (m[2] || '').split(',')) if (alias.trim()) ids.add(alias.trim());
	}
	return ids;
}

export function idsOf(item: { id: string; aliases: string[] }): string[] {
	return [item.id, ...item.aliases];
}

/** Normalised text used to spot a highlight that is already quoted in the note under another ID. */
function comparable(value: string): string {
	return normalizeText(value).toLowerCase();
}

function stripQuoteMarkers(content: string): string {
	return content.replace(/^\s*>\s?/gm, '');
}

/**
 * Line index where new highlights go: the end of the section that contains the last imported highlight
 * (before the next heading of the same or higher level). -1 means "no highlights yet".
 */
export function insertionLine(lines: string[]): number {
	let last = -1;
	for (let i = 0; i < lines.length; i++) {
		if (/\^pw-[a-f0-9]{8,32}\s*$/.test(lines[i]) || LEGACY_END_RE.test(lines[i])) last = i;
	}
	if (last === -1) return -1;
	let level = 7;
	let inFence = false;
	for (let i = 0; i <= last; i++) {
		if (/^\s{0,3}(```|~~~)/.test(lines[i])) inFence = !inFence;
		const h = !inFence && /^(#{1,6})\s/.exec(lines[i]);
		if (h) level = h[1].length;
	}
	inFence = false;
	for (let i = last + 1; i < lines.length; i++) {
		if (/^\s{0,3}(```|~~~)/.test(lines[i])) inFence = !inFence;
		const h = !inFence && /^(#{1,6})\s/.exec(lines[i]);
		if (h && h[1].length <= level) {
			let end = i;
			while (end > last + 1 && !lines[end - 1].trim()) end -= 1;
			return end;
		}
	}
	let end = lines.length;
	while (end > last + 1 && !lines[end - 1].trim()) end -= 1;
	return end;
}

/** Index of the line after an existing "## Highlights" heading section, or -1. */
function highlightsHeadingEnd(lines: string[]): number {
	const start = lines.findIndex((l) => /^#{1,6}\s+Highlights\s*$/i.test(l));
	if (start === -1) return -1;
	const level = (/^(#+)/.exec(lines[start]) as RegExpExecArray)[1].length;
	for (let i = start + 1; i < lines.length; i++) {
		const h = /^(#{1,6})\s/.exec(lines[i]);
		if (h && h[1].length <= level) {
			let end = i;
			while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
			return end;
		}
	}
	let end = lines.length;
	while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
	return end;
}

function builtinFrontmatter(title: string, authors: string, tags: readonly string[] = []): string {
	// No empty `authors` property: Obsidian would show an empty row (e.g. sideloaded Kobo books without metadata).
	const authorLine = authors.trim() ? `authors: ${yamlQuote(authors)}\n` : '';
	const tagBlock = tags.length ? `tags:\n${tags.map((tag) => `  - ${tag}`).join('\n')}\n` : '';
	return `---\ntitle: ${yamlQuote(title)}\n${authorLine}${tagBlock}---`;
}

export function defaultNoteBody(title: string, authors: string, items: string, tags: readonly string[] = []): string {
	return `${builtinFrontmatter(title, authors, tags)}\n\n## Highlights\n\n${items}\n`;
}

export interface NoteTemplates {
	frontmatterTemplate?: string;
	highlightTemplate?: string;
	highlightStyle?: HighlightStyle;
	noteTags?: string[];
}

function composeNewNote(title: string, authors: string, items: string, templates: NoteTemplates | undefined): string {
	const frontmatterTemplate = templates?.frontmatterTemplate;
	if (isDefaultFrontmatterTemplate(frontmatterTemplate)) return defaultNoteBody(title, authors, items, templates?.noteTags ?? []);
	const fm = renderCustomFrontmatter(frontmatterTemplate || '', title, authors).trimEnd();
	const prefix = /^#{1,6}[ \t]+Highlights[ \t]*$/m.test(fm) ? `${fm}\n\n` : `${fm}\n\n## Highlights\n\n`;
	return `${prefix}${items}\n`;
}

function yamlQuote(value: string): string {
	return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface Applied {
	content: string;
	added: number;
	kept: number;
	created: boolean;
	changed: boolean;
	/** 0-based line of the first added highlight in `content` (set when something was added to an existing note). */
	firstNewLine?: number;
}

/** Pick the incoming highlights that are not in the note yet (by ID, alias, or quote text already present). */
export function newItemsFor(existing: string | null, incoming: Highlight[]): { fresh: Highlight[]; kept: number } {
	if (!existing) return { fresh: dedupeById(incoming), kept: 0 };
	const known = knownIdsInNote(existing);
	const kept = known.size;
	let haystack: string | null = null;
	const fresh: Highlight[] = [];
	for (const item of incoming) {
		if (idsOf(item).some((id) => known.has(id))) continue;
		const quote = comparable(item.text || item.note);
		if (quote.length >= 16) {
			haystack ??= comparable(stripQuoteMarkers(existing));
			if (haystack.includes(quote)) continue;
		}
		fresh.push(item);
		for (const id of idsOf(item)) known.add(id);
	}
	return { fresh, kept };
}

function dedupeById(items: Highlight[]): Highlight[] {
	const seen = new Set<string>();
	const out: Highlight[] = [];
	for (const item of items) {
		if (idsOf(item).some((id) => seen.has(id))) continue;
		for (const id of idsOf(item)) seen.add(id);
		out.push(item);
	}
	return out;
}

export function applyRegion(existing: string | null, title: string, authors: string, incoming: Highlight[], templates?: NoteTemplates): Applied {
	const { fresh, kept } = newItemsFor(existing, incoming);
	const rendered = fresh.map((item) => renderHighlight(templates?.highlightTemplate, item, templates?.highlightStyle)).join('\n\n');
	if (!existing) {
		return { content: composeNewNote(title, authors, rendered, templates), added: fresh.length, kept: 0, created: true, changed: true };
	}
	if (!fresh.length) return { content: existing, added: 0, kept, created: false, changed: false };

	const eol = existing.includes('\r\n') ? '\r\n' : '\n';
	const lines = existing.split(/\r?\n/);
	let at = insertionLine(lines);
	if (at === -1) at = highlightsHeadingEnd(lines);
	let content: string;
	let firstNewLine: number;
	if (at === -1) {
		const body = existing.replace(/\s+$/, '');
		content = `${body}${body ? '\n\n' : ''}## Highlights\n\n${rendered}\n`;
		firstNewLine = content.split('\n').length - 1 - rendered.split('\n').length;
	} else {
		const before = lines.slice(0, at);
		const after = lines.slice(at);
		while (before.length && !before[before.length - 1].trim()) before.pop();
		while (after.length && !after[0].trim()) after.shift();
		const tail = after.length && after.some((l) => l.trim()) ? ['', ...after] : [''];
		content = [...before, '', ...rendered.split('\n'), ...tail].join('\n');
		firstNewLine = before.length + 1;
	}
	if (eol === '\r\n') content = content.replace(/\r?\n/g, '\r\n');
	return { content, added: fresh.length, kept, created: false, changed: true, firstNewLine };
}

export function notePath(folder: string, title: string, authors: string, template: string): string {
	const name = sanitizeFileName(fileNameFromTemplate(template, title, authors));
	const dir = folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
	return dir ? `${dir}/${name}.md` : `${name}.md`;
}

export async function syncHighlights(
	highlights: Highlight[],
	vault: VaultLike,
	options: SyncOptions,
): Promise<SyncReport> {
	return runSync(highlights, vault, options, true);
}

/** Same plan as `syncHighlights`, without creating a folder or writing a note. */
export async function previewHighlights(
	highlights: Highlight[],
	vault: VaultLike,
	options: SyncOptions,
): Promise<SyncReport> {
	return runSync(highlights, vault, options, false);
}

async function runSync(
	highlights: Highlight[],
	vault: VaultLike,
	options: SyncOptions,
	write: boolean,
): Promise<SyncReport> {
	const usable = options.skipBookmarks ? highlights.filter((h) => h.kind !== 'bookmark') : highlights.slice();
	const skippedBookmarks = highlights.length - usable.length;
	const byBook = new Map<string, Highlight[]>();
	for (const item of usable) {
		const list = byBook.get(item.bookKey) || [];
		list.push(item);
		byBook.set(item.bookKey, list);
	}

	const index: BookIndex = { ...options.index };
	const paths: string[] = [];
	const changedPaths: string[] = [];
	const firstNewLine: Record<string, number> = {};
	const books: BookSyncLine[] = [];
	let createdNotes = 0;
	let updatedNotes = 0;
	let unchangedNotes = 0;
	let newHighlights = 0;
	let alreadyInNotes = 0;
	let collidedNotes = 0;
	if (write && options.folder && vault.createFolder && byBook.size) {
		try { await vault.createFolder(options.folder); } catch { /* folder may already exist */ }
	}

	const templates: NoteTemplates = {
		frontmatterTemplate: options.frontmatterTemplate,
		highlightTemplate: options.highlightTemplate,
		highlightStyle: options.highlightStyle,
		noteTags: options.noteTags,
	};

	for (const [key, items] of byBook) {
		const title = items[0].title;
		const authors = items[0].authors;
		const chosen = await chooseNotePath(vault, index, key, items, options.folder, options.fileNameTemplate);
		if (chosen.collided) collidedNotes += 1;
		const path = chosen.path;
		const existing = (await vault.exists(path)) ? await vault.read(path) : null;
		const applied = applyRegion(existing, title, authors, items, templates);
		if (write && applied.changed) {
			await vault.write(path, applied.content);
		}
		if (applied.changed) {
			changedPaths.push(path);
			if (applied.firstNewLine != null) firstNewLine[path] = applied.firstNewLine;
		}
		index[key] = { path };
		paths.push(path);
		if (applied.created) createdNotes += 1;
		else if (applied.changed) updatedNotes += 1;
		else unchangedNotes += 1;
		newHighlights += applied.added;
		alreadyInNotes += items.length - applied.added;
		books.push({
			key,
			title,
			authors,
			path,
			created: applied.created,
			changed: applied.changed,
			added: applied.added,
			already: items.length - applied.added,
			collided: chosen.collided,
		});
	}

	return {
		booksWritten: byBook.size,
		createdNotes,
		updatedNotes,
		unchangedNotes,
		newHighlights,
		keptHighlights: alreadyInNotes,
		alreadyInNotes,
		skippedBookmarks,
		skippedDuplicates: 0,
		collidedNotes,
		paths,
		changedPaths,
		firstNewLine,
		books,
		index,
	};
}

const PREVIEW_TITLE = 'Pride and Prejudice';
const PREVIEW_AUTHORS = 'Jane Austen';

const PREVIEW_ITEM: Highlight = {
	id: 'b402e2a9d5e45050',
	aliases: [],
	bookKey: 'pride and prejudice|jane austen',
	title: PREVIEW_TITLE,
	authors: PREVIEW_AUTHORS,
	kind: 'highlight',
	text: 'It is a truth universally acknowledged, …',
	note: 'The famous opening: social pressure, not romance.',
	location: { start: 41, end: 45 },
	page: 3,
	chapter: '',
	color: '',
	addedAt: '2016-03-26T14:59:39',
	addedAtRaw: '',
	source: 'kindle-clippings',
};

export function previewHighlight(template: string, style?: HighlightStyle): string {
	return renderHighlight(template, PREVIEW_ITEM, style);
}

export function previewFrontmatter(template: string, tags: readonly string[] = []): string {
	if (isDefaultFrontmatterTemplate(template)) return builtinFrontmatter(PREVIEW_TITLE, PREVIEW_AUTHORS, tags);
	return renderCustomFrontmatter(template, PREVIEW_TITLE, PREVIEW_AUTHORS);
}

export function previewFileName(folder: string, template: string): string {
	return notePath(folder, PREVIEW_TITLE, PREVIEW_AUTHORS, template);
}

async function chooseNotePath(
	vault: VaultLike,
	index: BookIndex,
	key: string,
	items: Highlight[],
	folder: string,
	template: string,
): Promise<{ path: string; collided: boolean }> {
	const title = items[0].title;
	const authors = items[0].authors;
	const desired = notePath(folder, title, authors, template);
	const indexed = index[key]?.path;
	const taken = (path: string) => pathTakenByOtherBook(vault, index, key, path, title, authors, items);
	// A note this book already has keeps its name, including after the template changes.
	if (indexed && await vault.exists(indexed) && !(await taken(indexed))) return { path: indexed, collided: false };
	if (!(await taken(desired))) return { path: desired, collided: false };
	const seen = new Set<string>([desired]);
	for (const candidate of collisionCandidates(folder, title, authors, key)) {
		if (seen.has(candidate)) continue;
		seen.add(candidate);
		if (!(await taken(candidate))) return { path: candidate, collided: true };
	}
	for (let n = 2; n < 1000; n++) {
		const candidate = notePath(folder, disambiguatedStem(title, authors, String(n)), '', DEFAULT_FILE_NAME_TEMPLATE);
		if (seen.has(candidate)) continue;
		seen.add(candidate);
		if (!(await taken(candidate))) return { path: candidate, collided: true };
	}
	return {
		path: notePath(folder, disambiguatedStem(title, authors, fingerprint(key)), '', DEFAULT_FILE_NAME_TEMPLATE),
		collided: true,
	};
}

function collisionCandidates(folder: string, title: string, authors: string, key: string): string[] {
	const hash = fingerprint(key).slice(0, 8);
	const stems = [
		disambiguatedStem(title, authors),
		disambiguatedStem(title, authors, hash),
		disambiguatedStem(title, '', hash),
	];
	return stems.map((stem) => notePath(folder, stem, '', DEFAULT_FILE_NAME_TEMPLATE));
}

function disambiguatedStem(title: string, authors: string, extra = ''): string {
	const bits = [authors, extra].map(sanitizeLoose).filter(Boolean);
	const suffix = bits.length ? ` - ${bits.join(' - ')}` : '';
	const room = Math.max(8, 80 - suffix.length);
	let base = sanitizeLoose(title);
	if (!base) base = 'Untitled';
	if (base.length > room) base = base.slice(0, room).trim() || 'Untitled';
	let combined = `${base}${suffix}`.trim();
	if (combined.length > 80) combined = combined.slice(combined.length - 80).trim();
	return combined || 'Untitled';
}

function sanitizeLoose(value: string): string {
	return normalizeText(value).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function pathTakenByOtherBook(
	vault: VaultLike,
	index: BookIndex,
	key: string,
	path: string,
	title: string,
	authors: string,
	items: Highlight[],
): Promise<boolean> {
	for (const [other, entry] of Object.entries(index)) {
		if (other !== key && entry.path === path) return true;
	}
	if (!(await vault.exists(path))) return false;
	const content = await vault.read(path);
	if (content == null) return false;
	return noteIsOtherBook(content, title, authors, items);
}

/** True when this file is already a different book's note. A matching title (and author, when both are present) is the same book. */
function noteIsOtherBook(content: string, title: string, authors: string, items: Highlight[]): boolean {
	const known = knownIdsInNote(content);
	if (items.some((item) => idsOf(item).some((id) => known.has(id)))) return false;
	const id = readFrontmatterIdentity(content);
	const same = (a: string, b: string) => normalizeText(a).toLowerCase() === normalizeText(b).toLowerCase();
	const titleMatch = !!id.title && same(id.title, title);
	const authorsDiffer = !!id.authors && !!authors.trim() && !same(id.authors, authors);
	if (titleMatch && !authorsDiffer) return false;
	if (id.title && !titleMatch) return true;
	if (authorsDiffer) return true;
	return known.size > 0;
}

function readFrontmatterIdentity(content: string): { title?: string; authors?: string } {
	const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
	if (!text.startsWith('---')) return {};
	const rest = text.slice(3);
	const end = rest.search(/\n---\s*(?:\n|$)/);
	if (end === -1) return {};
	const yaml = rest.slice(0, end);
	return {
		title: yamlValue(yaml, 'title'),
		authors: yamlValue(yaml, 'authors') ?? yamlValue(yaml, 'author'),
	};
}

function yamlValue(yaml: string, key: string): string | undefined {
	for (const line of yaml.split('\n')) {
		const m = new RegExp(`^${key}\\s*:\\s*(.*)$`).exec(line.trim());
		if (!m) continue;
		return parseYamlScalar(m[1].trim());
	}
	return undefined;
}

function parseYamlScalar(raw: string): string {
	if (raw === '' || raw === '~' || raw === 'null' || raw === '""' || raw === "''") return '';
	if (raw.startsWith('"')) {
		let out = '';
		for (let i = 1; i < raw.length; i++) {
			const c = raw[i];
			if (c === '\\') {
				const n = raw[i + 1];
				out += n === 'n' ? '\n' : (n ?? '');
				i += 1;
				continue;
			}
			if (c === '"') break;
			out += c;
		}
		return out;
	}
	if (raw.startsWith("'")) {
		const body = raw.endsWith("'") ? raw.slice(1, -1) : raw.slice(1);
		return body.replace(/''/g, "'");
	}
	return raw.replace(/\s+#.*$/, '').trim();
}
