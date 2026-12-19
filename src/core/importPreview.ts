/** Pre-import preview copy and tag parsing. Pure: no `obsidian` import, no vault writes. */

import { BookSyncLine, Highlight } from './model';
import { plural } from './summary';

export type HighlightStyle = 'blockquote' | 'callout';

export function normalizeHighlightStyle(value: unknown): HighlightStyle {
	return value === 'callout' ? 'callout' : 'blockquote';
}

/** Split a settings field into Obsidian tags. Empty input writes no tags, so default notes stay unchanged. */
export function parseNoteTags(raw: string | undefined): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const part of (raw ?? '').split(/[,;\s]+/)) {
		const tag = part.trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_/-]+/gu, '');
		if (!tag) continue;
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(tag);
	}
	return out;
}

export interface ExportBook {
	title: string;
	authors: string;
	bookKey: string;
	highlights: number;
}

/** Books and highlight counts in an export, after the bookmark setting. Used for a locked Pro preview. */
export function booksInExport(highlights: readonly Highlight[], skipBookmarks: boolean): ExportBook[] {
	const map = new Map<string, ExportBook>();
	for (const item of highlights) {
		if (skipBookmarks && item.kind === 'bookmark') continue;
		const current = map.get(item.bookKey);
		if (current) current.highlights += 1;
		else map.set(item.bookKey, { title: item.title, authors: item.authors, bookKey: item.bookKey, highlights: 1 });
	}
	return [...map.values()];
}

export function bookLineLabel(title: string, authors: string): string {
	return authors.trim() ? `${title} — ${authors}` : title;
}

export interface ImportPreviewInput {
	name: string;
	formatLabel: string;
	books: readonly BookSyncLine[];
	newHighlights: number;
	alreadyInNotes: number;
	duplicates: number;
	bookmarks: number;
	unreadable: number;
	warnings?: string[];
}

function joinList(items: string[]): string {
	if (items.length <= 1) return items.join('');
	return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** First line of the import preview. */
export function importPreviewHeadline(s: ImportPreviewInput): string {
	const books = s.books.length;
	if (!s.newHighlights) {
		return books === 1
			? `No new highlights in “${s.name}”. That book is already up to date.`
			: books === 2
				? `No new highlights in “${s.name}”. Both books are already up to date.`
				: `No new highlights in “${s.name}”. All ${books.toLocaleString('en-US')} books are already up to date.`;
	}
	const created = s.books.filter((b) => b.created && b.added).length;
	const updated = s.books.filter((b) => !b.created && b.added).length;
	const notes: string[] = [];
	if (created) notes.push(plural(created, 'new note'));
	if (updated) notes.push(`${plural(updated, 'note')} to update`);
	return `${s.formatLabel} · “${s.name}”: ${plural(s.newHighlights, 'new highlight')} in ${plural(created + updated, 'book')}${notes.length ? ` (${notes.join(', ')})` : ''}.`;
}

/** Supporting lines under the headline: skipped counts, unreadable entries, parser warnings. */
export function importPreviewDetails(s: ImportPreviewInput): string[] {
	const lines: string[] = [];
	const skipped: string[] = [];
	if (s.alreadyInNotes) skipped.push(`${s.alreadyInNotes.toLocaleString('en-US')} already in your notes`);
	if (s.duplicates) skipped.push(plural(s.duplicates, 'duplicate'));
	if (s.bookmarks) skipped.push(plural(s.bookmarks, 'bookmark'));
	if (skipped.length) lines.push(`Skipped ${joinList(skipped)}.`);
	if (s.unreadable) lines.push(`${plural(s.unreadable, 'entry')} could not be read.`.replace('entrys', 'entries'));
	const renamed = s.books.filter((b) => b.collided).length;
	if (renamed) {
		lines.push(renamed === 1
			? '1 book will be saved under another name so a different book is not overwritten.'
			: `${renamed.toLocaleString('en-US')} books will be saved under another name so a different book is not overwritten.`);
	}
	for (const warning of s.warnings ?? []) lines.push(warning);
	return lines;
}

/** One row per book in the preview list. */
export function importPreviewBookLine(book: BookSyncLine): string {
	const name = bookLineLabel(book.title, book.authors);
	if (!book.added) return `${name}: already up to date`;
	if (book.created) return `${name}: ${plural(book.added, 'new highlight')} (new note)`;
	const already = book.already ? `, ${book.already.toLocaleString('en-US')} already in the note` : '';
	return `${name}: ${plural(book.added, 'new highlight')}${already}`;
}

export interface LockedProPreview {
	headline: string;
	books: string[];
	footer: string;
}

/** Non-destructive preview of a Pro-format file on the free version. Nothing is written. */
export function lockedProPreview(formatLabel: string, name: string, books: readonly ExportBook[], checkoutReady: boolean): LockedProPreview {
	const highlights = books.reduce((sum, book) => sum + book.highlights, 0);
	const headline = books.length
		? `${formatLabel} · “${name}”: ${plural(highlights, 'highlight')} from ${plural(books.length, 'book')}.`
		: `${formatLabel} · “${name}”: no highlights to import.`;
	const rows = books.map((book) => `${bookLineLabel(book.title, book.authors)}: ${plural(book.highlights, 'highlight')}`);
	const how = checkoutReady
		? `${formatLabel} imports are part of Passagewise Pro (US$12 once). Kindle imports are free. Open Pro settings to buy Pro or enter a license key.`
		: `${formatLabel} imports are part of Passagewise Pro. Kindle imports are free. Pro is not on sale yet.`;
	return { headline, books: rows, footer: how };
}

export function importResultHeadline(changed: number): string {
	return changed === 1 ? '1 note from this import' : `${changed.toLocaleString('en-US')} notes from this import`;
}
