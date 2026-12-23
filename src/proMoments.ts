/**
 * 0.3.2: Pro offers at the two moments a free import could have done more.
 * Pure: no `obsidian` import, no network, no browser. Buying still happens on the settings tab.
 *
 * 1. A Pro-format file (Kobo, KOReader, Moon+ Reader): the locked preview is the Pro prompt.
 *    At most once per session, never when Pro is on, and never again after Don't show again
 *    (stored as proFormatOfferDismissed in data.json).
 * 2. A free Kindle import while custom note templates are saved: the import used the default
 *    layout, so the summary notice says so once per session, with See Passagewise Pro and
 *    Don't show again (stored as templateOfferDismissed in data.json).
 *
 * Directly below either prompt, one static line may mention Importwise, Binderwise and Sheetwise.
 * The line is never shown to Pro users. Nothing is fetched or tracked.
 */

export const TEMPLATE_OFFER_FEATURE = 'template-offer';
export const SEE_PRO_LABEL = 'See Passagewise Pro';
export const DONT_SHOW_AGAIN_LABEL = "Don't show again";

export const IMPORTWISE_PLUGIN_URL = 'obsidian://show-plugin?id=importwise';
export const BINDERWISE_PLUGIN_URL = 'obsidian://show-plugin?id=binderwise';
export const SHEETWISE_PLUGIN_URL = 'obsidian://show-plugin?id=sheetwise';
export const CROSS_PLUGIN_TEXT = 'Moving other files? Importwise imports Word/Google Docs, Binderwise imports Scrivener projects, Sheetwise imports Excel/CSV.';

interface CountedHighlight { kind: string; bookKey: string }

/** Highlights the import would write (bookmarks left out when that setting is on) and their books. */
export function countImportable(highlights: readonly CountedHighlight[], skipBookmarks: boolean): { highlights: number; books: number } {
	const kept = skipBookmarks ? highlights.filter((h) => h.kind !== 'bookmark') : highlights;
	return { highlights: kept.length, books: new Set(kept.map((h) => h.bookKey)).size };
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * The Pro-format notice. With counts it leads with what is in the file; without (nothing
 * readable) it is the earlier sentence, unchanged.
 */
export function proFormatNoticeText(formatName: string, checkoutReady: boolean, counts: { highlights: number; books: number }, fallback: string): string {
	if (!checkoutReady || counts.highlights === 0) return fallback;
	return `This ${formatName} file has ${n(counts.highlights, 'highlight')} from ${n(counts.books, 'book')}. ${formatName} imports are part of Passagewise Pro (US$12 once); Kindle imports are free. To buy Pro or enter your license key, open Settings → Passagewise.`;
}

export interface ProPromptGate {
	isPro: boolean;
	dismissed: boolean;
	shownThisSession: boolean;
}

/** Shared gate for both contextual Pro prompts. */
export function proPromptVisible(i: ProPromptGate): boolean {
	return !i.isPro && !i.dismissed && !i.shownThisSession;
}

export interface TemplateOfferInput extends ProPromptGate {
	checkoutReady: boolean;
	/** The import wrote or updated at least one note. */
	wroteNotes: boolean;
	customFrontmatter: boolean;
	customHighlight: boolean;
}

export function templateOfferText(i: TemplateOfferInput): string | null {
	if (!proPromptVisible(i) || !i.checkoutReady || !i.wroteNotes) return null;
	const which = i.customFrontmatter && i.customHighlight ? 'properties and highlight templates'
		: i.customFrontmatter ? 'properties template'
		: i.customHighlight ? 'highlight template' : '';
	if (!which) return null;
	return `These notes use the default layout: your custom ${which} ${which.endsWith('s') ? 'are' : 'is'} part of Passagewise Pro.`;
}

interface OfferParent {
	createDiv(o?: { cls?: string; text?: string }): OfferParent;
	createEl(tag: 'button' | 'a', o?: { cls?: string; text?: string; attr?: Record<string, string> }): OfferParent;
	appendText?(text: string): void;
	addEventListener(type: 'click', l: () => void): void;
}

/**
 * One plain-text line under a Pro prompt. Importwise, Binderwise and Sheetwise are in-app plugin links.
 * No-op when the parent cannot host links.
 */
export function renderCrossPluginLine<T extends OfferParent>(parent: T): T {
	const line = parent.createDiv({ cls: 'pw-cross-plugin' }) as T;
	const write = (text: string) => {
		if (line.appendText) line.appendText(text);
		else line.createDiv({ text });
	};
	write('Moving other files? ');
	line.createEl('a', { text: 'Importwise', attr: { href: IMPORTWISE_PLUGIN_URL } });
	write(' imports Word/Google Docs, ');
	line.createEl('a', { text: 'Binderwise', attr: { href: BINDERWISE_PLUGIN_URL } });
	write(' imports Scrivener projects, ');
	line.createEl('a', { text: 'Sheetwise', attr: { href: SHEETWISE_PLUGIN_URL } });
	write(' imports Excel/CSV.');
	return line;
}

/** Appends the template line, its two buttons, and the cross-plugin line. Styling lives in styles.css. */
export function renderTemplateOffer<T extends OfferParent>(parent: T, text: string, actions: { open: () => void; dismiss: () => void }): T {
	const box = parent.createDiv({ cls: 'pw-template-offer' }) as T;
	box.createDiv({ cls: 'pw-template-offer-text', text });
	const row = box.createDiv({ cls: 'pw-template-offer-actions' }) as T;
	row.createEl('button', { cls: 'mod-cta', text: SEE_PRO_LABEL, attr: { type: 'button' } }).addEventListener('click', actions.open);
	row.createEl('button', { text: DONT_SHOW_AGAIN_LABEL, attr: { type: 'button' } }).addEventListener('click', actions.dismiss);
	renderCrossPluginLine(box);
	return box;
}
