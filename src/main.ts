import { App, FuzzyMatch, FuzzySuggestModal, Menu, Modal, Notice, Platform, Plugin, PluginSettingTab, Setting, SettingDefinitionGroup, SettingDefinitionItem, TAbstractFile, TFile, normalizePath, requestUrl, requireApiVersion } from 'obsidian';
import { BookIndex, BookSyncLine, Highlight, VaultLike } from './core/model';
import { DetectedFormat, isProFormat, parseBinaryImport, parseImport } from './core/detect';
import { dedupeHighlights } from './core/dedupe';
import { previewFileName, previewFrontmatter, previewHighlight, previewHighlights, syncHighlights } from './core/notes';
import { DEFAULT_FILE_NAME_TEMPLATE, DEFAULT_FRONTMATTER_TEMPLATE, DEFAULT_HIGHLIGHT_TEMPLATE, isDefaultFrontmatterTemplate, isDefaultHighlightTemplate, resolveImportTemplates, validateFileNameTemplate, validateFrontmatterTemplate, validateHighlightTemplate } from './core/templates';
import { emptyResultMessage, importSummary } from './core/summary';
import { HighlightStyle, booksInExport, importPreviewBookLine, importPreviewDetails, importPreviewHeadline, importResultHeadline, lockedProPreview, normalizeHighlightStyle, parseNoteTags } from './core/importPreview';
import { isSqliteHeader } from './core/sqlite';
import { looksLikeMoonReaderTxtHead } from './core/parseMoonReader';
import { describeImportFile, shouldSniffTxt } from './core/fileLabel';
import { LicenseManager, DEFAULT_LICENSE_CONFIG } from './license/licenseManager';
import { EMPTY_LICENSE, HttpPost, LicenseCache } from './license/types';
import { KeyStore, selectKeyStore } from './license/keyStore';
import { BuyGate } from './license/buyGate';
import { CHECKOUT_READY, CHECKOUT_URL } from './license/checkout';
import { ConsentState, openCheckoutIfConsented } from './license/consent';
import { PAID_HINT_CLASS, buildConsentBlock, linkBundleMention, showPaidGuidance } from './license/consentUi';
import { GET_PRO_DESCRIPTION, PaidGuidanceSession, ProOfferState, proOfferVisible, revealPaidGuidance } from './license/proOffer';
import { obsidianHttpGetJson } from './license/obsidianHttp';
import { appLocalStore, buildDeviceLabel, getDeviceCode } from './license/deviceLabel';
import { DONT_SHOW_AGAIN_LABEL, TEMPLATE_OFFER_FEATURE, proPromptVisible, renderCrossPluginLine, renderTemplateOffer, templateOfferText } from './proMoments';
import { OPEN_PRO_SETTINGS_LABEL, PRO_IMPORT_FEATURE, PRO_SECTION_CLASS, UPGRADE_COMMAND_ID, UPGRADE_COMMAND_NAME, openPluginProSettings, proConsentIsShown, proImportNoticeText, scrollProSectionIntoView, upgradeCommandVisible } from './proEntry';
import {
	OBSIDIAN_BUNDLE_URL, appendBundleButton, renderComparisonTable, renderLicenseFeedback,
	renderMilestoneNotice, shouldShowMilestoneOffer,
} from './upgradeUi';

interface Settings {
	folder: string;
	fileNameTemplate: string;
	frontmatterTemplate: string;
	highlightTemplate: string;
	skipBookmarks: boolean;
	openAfter: boolean;
	/** Show a dry-run summary before writing notes. */
	previewBeforeImport: boolean;
	/** Default highlight layout. A custom Pro highlight template overrides this. */
	highlightStyle: HighlightStyle;
	/** Comma-separated tags written on new notes that use the default properties. */
	noteTags: string;
	/** The template line under a free import summary was turned off with "Don't show again". */
	templateOfferDismissed: boolean;
	/** The Pro-format preview prompt was turned off with "Don't show again". */
	proFormatOfferDismissed: boolean;
	freeUseCount: number;
	milestoneOfferDismissed: boolean;
	license: LicenseCache;
	index: BookIndex;
}

const DEFAULTS: Settings = {
	folder: 'Highlights',
	fileNameTemplate: DEFAULT_FILE_NAME_TEMPLATE,
	frontmatterTemplate: DEFAULT_FRONTMATTER_TEMPLATE,
	highlightTemplate: DEFAULT_HIGHLIGHT_TEMPLATE,
	skipBookmarks: true,
	openAfter: true,
	previewBeforeImport: true,
	highlightStyle: 'blockquote',
	noteTags: '',
	templateOfferDismissed: false,
	proFormatOfferDismissed: false,
	freeUseCount: 0,
	milestoneOfferDismissed: false,
	license: { ...EMPTY_LICENSE },
	index: {},
};

const IMPORT_EXTENSIONS = new Set(['txt', 'html', 'htm', 'json', 'lua', 'sqlite', 'sqlite3', 'db', 'mrexpt']);
const ACCEPT = '.txt,.html,.htm,.json,.lua,.sqlite,.sqlite3,.db,.mrexpt';
const SUPPORTED_HINT = 'Passagewise reads Kindle My Clippings.txt, Kindle notebook HTML, KOReader .lua or .json, KoboReader.sqlite, and Moon+ Reader .mrexpt or shared TXT.';

const httpPost: HttpPost = async (url, body) => {
	const res = await requestUrl({ url, method: 'POST', contentType: 'application/json', headers: { 'Polar-Version': '2026-10' }, body: JSON.stringify(body), throw: false });
	let json: unknown = null;
	try { json = res.json; } catch { json = null; }
	return { status: res.status, json };
};

class VaultBridge implements VaultLike {
	constructor(private app: App) {}
	async read(path: string): Promise<string | null> {
		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		if (file instanceof TFile) return this.app.vault.read(file);
		return null;
	}
	async write(path: string, content: string): Promise<void> {
		const normalised = normalizePath(path);
		const file = this.app.vault.getAbstractFileByPath(normalised);
		if (file instanceof TFile) {
			await this.app.vault.modify(file, content);
			return;
		}
		await this.app.vault.create(normalised, content);
	}
	async exists(path: string): Promise<boolean> {
		return this.app.vault.getAbstractFileByPath(normalizePath(path)) instanceof TFile;
	}
	async createFolder(path: string): Promise<void> {
		const normalised = normalizePath(path);
		if (!normalised || normalised === '/' || this.app.vault.getAbstractFileByPath(normalised)) return;
		const parts = normalised.split('/');
		let current = '';
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(current)) {
				await this.app.vault.createFolder(current);
			}
		}
	}
}

/** First row opens the system file picker; the rest are export files already in the vault. */
type PickItem = { kind: 'device' } | { kind: 'vault'; file: TFile };

/** Tells whether a vault .txt file is a Moon+ Reader shared TXT. `known` answers from the cache; `check` reads the file. */
interface TxtSniffer {
	known(file: TFile): boolean | undefined;
	check(file: TFile): Promise<boolean>;
}

class ImportPickerModal extends FuzzySuggestModal<PickItem> {
	constructor(app: App, private files: TFile[], private pro: boolean, private sniffer: TxtSniffer, private onChoose: (item: PickItem) => void) {
		super(app);
		this.setPlaceholder('Choose a highlights file to import');
		this.setInstructions([
			{ command: '↑↓', purpose: 'to navigate' },
			{ command: '↵', purpose: 'to import' },
			{ command: 'esc', purpose: 'to dismiss' },
		]);
	}
	getItems(): PickItem[] {
		return [{ kind: 'device' }, ...this.files.map((file): PickItem => ({ kind: 'vault', file }))];
	}
	getItemText(item: PickItem): string {
		return item.kind === 'device' ? 'Choose a file on this device…' : item.file.path;
	}
	renderSuggestion(match: FuzzyMatch<PickItem>, el: HTMLElement): void {
		super.renderSuggestion(match, el);
		const item = match.item;
		const hint = item.kind === 'device'
			? (Platform.isMobile ? 'Pick an export from the Files app.' : 'For example My Clippings.txt on a connected Kindle.')
			: describeFile(item.file, this.pro, this.sniffer.known(item.file) === true);
		const note = el.createDiv({ cls: 'passagewise-suggestion-note', text: hint });
		if (!hint) note.hide();
		// A shared Moon+ Reader TXT has no tell-tale name, so look at the start of the file and label it once known.
		if (item.kind === 'vault' && !hint && isSniffableTxt(item.file) && this.sniffer.known(item.file) === undefined) {
			void this.sniffer.check(item.file).then((moon) => {
				if (!moon || !note.isConnected) return;
				note.setText(describeFile(item.file, this.pro, true));
				note.show();
			});
		}
	}
	onChooseItem(item: PickItem): void { this.onChoose(item); }
}

type PreviewChoice = 'import' | 'cancel' | 'pro' | 'dismiss';

interface PreviewModalSpec {
	title: string;
	headline: string;
	details: string[];
	books: string[];
	footer: string;
	confirmLabel: string | null;
	proLabel: string | null;
	dismissLabel: string | null;
	showCrossPlugin: boolean;
}

class ImportPreviewModal extends Modal {
	private settled = false;
	constructor(app: App, private spec: PreviewModalSpec, private onChoice: (choice: PreviewChoice) => void) {
		super(app);
	}
	onOpen(): void {
		const spec = this.spec;
		this.titleEl.setText(spec.title);
		this.contentEl.addClass('passagewise-preview');
		this.contentEl.createEl('p', { cls: 'passagewise-preview-headline', text: spec.headline });
		for (const line of spec.details) this.contentEl.createEl('p', { cls: 'passagewise-preview-detail', text: line });
		if (spec.books.length) {
			const list = this.contentEl.createEl('ul', { cls: 'passagewise-preview-books' });
			for (const row of spec.books) list.createEl('li', { text: row });
		}
		if (spec.footer) this.contentEl.createEl('p', { cls: 'passagewise-preview-footer', text: spec.footer });
		if (spec.showCrossPlugin) renderCrossPluginLine(this.contentEl);
		const actions = this.contentEl.createDiv({ cls: 'passagewise-preview-actions' });
		actions.createEl('button', { text: spec.confirmLabel ? 'Cancel' : 'Close', attr: { type: 'button' } })
			.addEventListener('click', () => this.finish('cancel'));
		if (spec.dismissLabel) {
			actions.createEl('button', { text: spec.dismissLabel, attr: { type: 'button' } })
				.addEventListener('click', () => this.finish('dismiss'));
		}
		if (spec.proLabel) {
			actions.createEl('button', { cls: 'mod-cta', text: spec.proLabel, attr: { type: 'button' } })
				.addEventListener('click', () => this.finish('pro'));
		}
		if (spec.confirmLabel) {
			actions.createEl('button', { cls: 'mod-cta', text: spec.confirmLabel, attr: { type: 'button' } })
				.addEventListener('click', () => this.finish('import'));
		}
	}
	onClose(): void {
		this.contentEl.empty();
		this.finish('cancel', false);
	}
	private finish(choice: PreviewChoice, closeModal = true): void {
		if (this.settled) return;
		this.settled = true;
		this.onChoice(choice);
		if (closeModal) this.close();
	}
}

function askPreview(app: App, spec: PreviewModalSpec): Promise<PreviewChoice> {
	return new Promise((resolve) => {
		new ImportPreviewModal(app, spec, resolve).open();
	});
}

class ImportResultModal extends Modal {
	constructor(
		app: App,
		private books: BookSyncLine[],
		private onOpenNote: (path: string) => void,
	) {
		super(app);
	}
	onOpen(): void {
		this.titleEl.setText(importResultHeadline(this.books.length));
		this.contentEl.addClass('passagewise-preview');
		this.contentEl.createEl('p', { cls: 'passagewise-preview-detail', text: 'Open a note from this import. An updated note opens at the first new highlight.' });
		const list = this.contentEl.createEl('ul', { cls: 'passagewise-preview-books' });
		for (const book of this.books) {
			const row = list.createEl('li');
			const added = book.added === 1 ? '1 new highlight' : `${book.added.toLocaleString('en-US')} new highlights`;
			row.createEl('button', { cls: 'passagewise-preview-open', text: `${book.title}: ${added}`, attr: { type: 'button' } })
				.addEventListener('click', () => {
					this.close();
					this.onOpenNote(book.path);
				});
		}
		const actions = this.contentEl.createDiv({ cls: 'passagewise-preview-actions' });
		actions.createEl('button', { text: 'Close', attr: { type: 'button' } }).addEventListener('click', () => this.close());
	}
	onClose(): void { this.contentEl.empty(); }
}

function describeFile(file: TFile, pro: boolean, moonTxt = false): string {
	return describeImportFile(file.name, file.extension, pro, moonTxt);
}

function isSniffableTxt(file: TFile): boolean {
	return shouldSniffTxt(file.name, file.extension, file.stat.size);
}

function sizeLabel(bytes: number): string {
	return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatLabel(format: DetectedFormat): string {
	switch (format) {
		case 'kindle-clippings': return 'Kindle clippings';
		case 'kindle-html': return 'Kindle notebook';
		case 'koreader-lua':
		case 'koreader-json': return 'KOReader';
		case 'kobo-sqlite': return 'Kobo';
		case 'moonreader-mrexpt':
		case 'moonreader-txt': return 'Moon+ Reader';
		default: return 'export';
	}
}

export default class PassagewisePlugin extends Plugin {
	settings!: Settings;
	license!: LicenseManager;
	keyStore!: KeyStore;
	deviceCode = '';
	deviceLabel = '';
	settingTab!: PassagewiseSettingTab;
	/** Pro-import notices already shown this session, one per feature. */
	private readonly proNoticesSeen = new Set<string>();
	private busy = false;
	/** Notes created or updated by the last import in this session. */
	private lastImportNotes: BookSyncLine[] = [];
	private lastImportLines: Record<string, number> = {};

	async onload() {
		await this.loadSettings();
		this.deviceCode = getDeviceCode(appLocalStore(this.app));
		this.deviceLabel = buildDeviceLabel(Platform, this.deviceCode);
		this.license = new LicenseManager(this.settings.license, DEFAULT_LICENSE_CONFIG, httpPost, () => Date.now(), async (cache) => {
			this.keyStore.save(cache.key);
			this.settings.license = cache;
			await this.saveSettings();
		}, () => performance.now(), (ms) => new Promise((r) => window.setTimeout(r, ms)));
		this.license.setDeviceLabel(this.deviceLabel);

		this.addRibbonIcon('highlighter', 'Import highlights', () => this.openPicker());
		this.addCommand({
			id: 'import-highlights',
			name: 'Import highlights',
			callback: () => this.openPicker(),
		});
		this.addCommand({
			id: 'import-current-file',
			name: 'Import highlights from the current file',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				// A Markdown note counts too: Moon+ Reader's "Share notes & highlights (TXT)" can be shared straight into a note.
				if (!file || !(IMPORT_EXTENSIONS.has(file.extension.toLowerCase()) || file.extension.toLowerCase() === 'md')) return false;
				if (!checking) void this.importVaultFile(file);
				return true;
			},
		});
		this.addCommand({
			id: 'open-last-import-notes',
			name: 'Open notes from the last import',
			checkCallback: (checking) => {
				if (!this.lastImportNotes.length) return false;
				if (!checking) this.openLastImportNotes();
				return true;
			},
		});
		// Hidden once Pro is on, or when this build has no checkout. Does not fetch or open a browser.
		this.addCommand({
			id: UPGRADE_COMMAND_ID,
			name: UPGRADE_COMMAND_NAME,
			checkCallback: (checking) => {
				if (!upgradeCommandVisible(this.isPro(), CHECKOUT_READY)) return false;
				if (!checking) this.openProSettings();
				return true;
			},
		});
		this.registerEvent(this.app.workspace.on('file-menu', (menu: Menu, file: TAbstractFile) => {
			if (!(file instanceof TFile) || !IMPORT_EXTENSIONS.has(file.extension.toLowerCase())) return;
			menu.addItem((item) => item.setTitle('Import highlights').setIcon('highlighter').onClick(() => void this.importVaultFile(file)));
		}));
		// Keep the book → note index in step when the user renames or moves a book note (or its folder),
		// so the next import updates the renamed note instead of creating a new one.
		this.registerEvent(this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
			let changed = false;
			for (const entry of Object.values(this.settings.index)) {
				if (entry.path === oldPath) { entry.path = file.path; changed = true; }
				else if (entry.path.startsWith(`${oldPath}/`)) { entry.path = file.path + entry.path.slice(oldPath.length); changed = true; }
			}
			if (changed) void this.saveSettings();
		}));
		this.settingTab = new PassagewiseSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		if (this.settings.license.key) this.app.workspace.onLayoutReady(() => { void this.license.onLoad(); });
	}

	onunload(): void {
		this.settingTab?.cancelScrollToPro();
	}

	isPro(): boolean { return this.license.isPro(); }

	/** Opens Settings → Passagewise at the Pro section. Does not fetch or open a browser. */
	openProSettings(): void {
		// `app.setting` is Obsidian's internal settings UI and is not on the public App type.
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		openPluginProSettings(setting, this.manifest.id, () => this.settingTab.scheduleScrollToPro());
	}

	/** Moon+ Reader shared TXT check per vault file, kept while the file is unchanged. Only used to label the import list. */
	private moonTxtCache = new Map<string, { mtime: number; size: number; moon: boolean }>();
	private moonTxtPending = new Map<string, Promise<boolean>>();

	private readonly txtSniffer: TxtSniffer = {
		known: (file) => {
			const hit = this.moonTxtCache.get(file.path);
			return hit && hit.mtime === file.stat.mtime && hit.size === file.stat.size ? hit.moon : undefined;
		},
		check: (file) => {
			const running = this.moonTxtPending.get(file.path);
			if (running) return running;
			const { mtime, size } = file.stat;
			const job = this.app.vault.readBinary(file)
				.then((data) => looksLikeMoonReaderTxtHead(data), () => false)
				.then((moon) => {
					this.moonTxtCache.set(file.path, { mtime, size, moon });
					this.moonTxtPending.delete(file.path);
					return moon;
				});
			this.moonTxtPending.set(file.path, job);
			return job;
		},
	};

	private importableFiles(): TFile[] {
		return this.app.vault.getFiles()
			.filter((file) => IMPORT_EXTENSIONS.has(file.extension.toLowerCase()))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	openPicker() {
		new ImportPickerModal(this.app, this.importableFiles(), this.isPro(), this.txtSniffer, (item) => {
			if (item.kind === 'vault') void this.importVaultFile(item.file);
			else this.pickDeviceFile();
		}).open();
	}

	/** System file picker (desktop file dialog, Files app on iOS/Android). The file is read once and not copied into the vault. */
	pickDeviceFile() {
		activeDocument.querySelectorAll('input.passagewise-file-input').forEach((el) => el.remove());
		// Android maps `accept` to MIME types; .mrexpt has none, so a filter could grey the file out. Show every file there.
		const input = activeDocument.body.createEl('input', { type: 'file', attr: Platform.isAndroidApp ? {} : { accept: ACCEPT }, cls: 'passagewise-file-input' });
		const cleanup = () => input.remove();
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			cleanup();
			if (!file) return;
			void this.importBytes(file.name, file.size, () => file.arrayBuffer());
		}, { once: true });
		input.addEventListener('cancel', cleanup, { once: true });
		input.click();
	}

	async importVaultFile(file: TFile) {
		await this.importBytes(file.name, file.stat.size, () => this.app.vault.readBinary(file));
	}

	async importBytes(name: string, size: number, read: () => Promise<ArrayBuffer>) {
		if (this.busy) { new Notice('An import is already running.'); return; }
		this.busy = true;
		const progress = size > 512 * 1024 ? new Notice(`Importing “${name}” (${sizeLabel(size)})…`, 0) : null;
		try {
			await this.runImport(name, size, await read());
		} catch (e) {
			console.error('Passagewise import failed', e);
			new Notice(`Could not import “${name}”: ${(e as Error).message || String(e)}`, 10000);
		} finally {
			progress?.hide();
			this.busy = false;
		}
	}

	private async runImport(name: string, size: number, data: ArrayBuffer) {
		const binary = isSqliteHeader(data);
		const text = binary ? '' : new TextDecoder('utf-8').decode(data);
		if (!data.byteLength || (!binary && !text.trim())) {
			new Notice(`“${name}” is empty.`);
			return;
		}
		const { format, result } = binary ? parseBinaryImport(data, name) : parseImport(text, name);
		if (format === 'unknown' || (binary && format !== 'kobo-sqlite')) {
			new Notice(`“${name}” is not a highlights export. ${SUPPORTED_HINT}`, 10000);
			return;
		}
		if (isProFormat(format) && !this.isPro()) {
			await this.showLockedProPreview(name, format, result.highlights);
			return;
		}
		if (format === 'kobo-sqlite' && size > 20 * 1024 * 1024 && Platform.isMobile) {
			new Notice('This Kobo database is larger than 20 MB, so the import may take a while on a phone.', 6000);
		}
		const bookmarks = result.highlights.filter((h) => h.kind === 'bookmark').length;
		const usable = this.settings.skipBookmarks ? result.highlights.length - bookmarks : result.highlights.length;
		if (!usable) {
			if (result.issues.length) console.warn('Passagewise: nothing imported', result.issues);
			new Notice(emptyResultMessage({
				name, formatLabel: formatLabel(format), bookmarks, skipBookmarks: this.settings.skipBookmarks,
				damaged: result.damaged, reason: result.issues[0]?.message, warnings: result.warnings,
			}), 10000);
			return;
		}

		const deduped = dedupeHighlights(result.highlights);
		const templates = resolveImportTemplates(this.isPro(), this.settings);
		const syncOptions = {
			folder: this.settings.folder,
			fileNameTemplate: templates.fileNameTemplate,
			frontmatterTemplate: templates.frontmatterTemplate,
			highlightTemplate: templates.highlightTemplate,
			highlightStyle: this.settings.highlightStyle,
			noteTags: parseNoteTags(this.settings.noteTags),
			skipBookmarks: this.settings.skipBookmarks,
			index: this.settings.index,
		};
		const vault = new VaultBridge(this.app);
		if (this.settings.previewBeforeImport) {
			const preview = await previewHighlights(deduped.highlights, vault, syncOptions);
			const input = {
				name,
				formatLabel: formatLabel(format),
				books: preview.books,
				newHighlights: preview.newHighlights,
				alreadyInNotes: preview.alreadyInNotes,
				duplicates: deduped.skipped,
				bookmarks: preview.skippedBookmarks,
				unreadable: result.issues.length,
				warnings: result.warnings,
			};
			const choice = await askPreview(this.app, {
				title: 'Import preview',
				headline: importPreviewHeadline(input),
				details: importPreviewDetails(input),
				books: preview.books.map(importPreviewBookLine),
				footer: preview.newHighlights ? 'Nothing is written until you press Import. Existing text in a note is never rewritten.' : '',
				confirmLabel: preview.newHighlights ? 'Import' : null,
				proLabel: null,
				dismissLabel: null,
				showCrossPlugin: false,
			});
			if (choice !== 'import') return;
		}
		const report = await syncHighlights(deduped.highlights, vault, syncOptions);
		this.settings.index = report.index;
		await this.saveSettings();
		this.lastImportNotes = report.books.filter((book) => book.changed);
		this.lastImportLines = report.firstNewLine;
		if (result.issues.length) console.warn(`Passagewise: ${result.issues.length} entr${result.issues.length === 1 ? 'y' : 'ies'} could not be read`, result.issues);
		const templateOffer = templateOfferText({
			isPro: this.isPro(), checkoutReady: CHECKOUT_READY, dismissed: this.settings.templateOfferDismissed,
			shownThisSession: this.proNoticesSeen.has(TEMPLATE_OFFER_FEATURE), wroteNotes: report.changedPaths.length > 0,
			customFrontmatter: !isDefaultFrontmatterTemplate(this.settings.frontmatterTemplate),
			customHighlight: !isDefaultHighlightTemplate(this.settings.highlightTemplate),
		});
		const summary = new Notice(importSummary({
			name,
			added: report.newHighlights,
			books: report.booksWritten,
			created: report.createdNotes,
			updated: report.updatedNotes,
			already: report.alreadyInNotes,
			duplicates: deduped.skipped,
			bookmarks: report.skippedBookmarks,
			unreadable: result.issues.length,
			warnings: result.warnings,
			renamedNotes: report.collidedNotes,
		}), templateOffer ? 15000 : 10000);
		if (templateOffer) {
			this.proNoticesSeen.add(TEMPLATE_OFFER_FEATURE);
			// Same element as the Pro-import notice button: noticeEl exists on every supported app version.
			renderTemplateOffer((summary as unknown as { noticeEl: HTMLElement }).noticeEl, templateOffer, {
				open: () => { summary.hide(); this.openProSettings(); },
				dismiss: () => { summary.hide(); this.settings.templateOfferDismissed = true; void this.saveSettings(); },
			});
		}
		if (!this.isPro() && report.changedPaths.length > 0) {
			this.settings.freeUseCount = (this.settings.freeUseCount ?? 0) + 1;
			if (!templateOffer && shouldShowMilestoneOffer({
				isPro: false,
				dismissed: this.settings.milestoneOfferDismissed,
				freeUseCount: this.settings.freeUseCount,
				threshold: 3,
			})) {
				this.settings.milestoneOfferDismissed = true;
				const mFrag = createFragment();
				let mNotice: Notice | undefined;
				renderMilestoneNotice(mFrag, {
					text: "You've imported highlights 3 times with Passagewise. Pro adds Kobo, KOReader & Moon+ Reader imports plus custom note templates — US$12 once, or all 6 FormChime plugins for US$39.",
					proLabel: 'Get Passagewise Pro',
				}, {
					openPro: () => { mNotice?.hide(); this.openProSettings(); },
					openBundle: () => { mNotice?.hide(); window.open(OBSIDIAN_BUNDLE_URL); },
					dismiss: () => { mNotice?.hide(); },
				});
				mNotice = new Notice(mFrag, 14000);
			}
			void this.saveSettings();
		}
		if (this.lastImportNotes.length > 1) {
			new ImportResultModal(this.app, this.lastImportNotes, (path) => { void this.openImportedNote(path, report.firstNewLine[path]); }).open();
		} else if (this.settings.openAfter && report.changedPaths[0]) {
			await this.openImportedNote(report.changedPaths[0], report.firstNewLine[report.changedPaths[0]]);
		}
	}

	private async openImportedNote(path: string, line?: number): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		// An updated note opens at the first new highlight (it is usually at the end), a new note at the top.
		if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file, line != null ? { eState: { line } } : undefined);
	}

	private openLastImportNotes(): void {
		if (this.lastImportNotes.length === 1) {
			void this.openImportedNote(this.lastImportNotes[0].path, this.lastImportLines[this.lastImportNotes[0].path]);
			return;
		}
		if (this.lastImportNotes.length > 1) {
			new ImportResultModal(this.app, this.lastImportNotes, (path) => { void this.openImportedNote(path, this.lastImportLines[path]); }).open();
		}
	}

	/** Free version: list the books in a Pro-format file, then offer Pro settings. Nothing is written. */
	private async showLockedProPreview(name: string, format: DetectedFormat, highlights: readonly Highlight[]): Promise<void> {
		const label = formatLabel(format);
		if (!proPromptVisible({
			isPro: this.isPro(),
			dismissed: this.settings.proFormatOfferDismissed,
			shownThisSession: this.proNoticesSeen.has(PRO_IMPORT_FEATURE),
		})) {
			new Notice(proImportNoticeText(label, CHECKOUT_READY), 10000);
			return;
		}
		this.proNoticesSeen.add(PRO_IMPORT_FEATURE);
		const books = booksInExport(highlights, this.settings.skipBookmarks);
		const preview = lockedProPreview(label, name, books, CHECKOUT_READY);
		const choice = await askPreview(this.app, {
			title: 'Import preview',
			headline: preview.headline,
			details: [],
			books: preview.books,
			footer: preview.footer,
			confirmLabel: null,
			proLabel: CHECKOUT_READY ? OPEN_PRO_SETTINGS_LABEL : null,
			dismissLabel: DONT_SHOW_AGAIN_LABEL,
			showCrossPlugin: !this.isPro(),
		});
		if (choice === 'dismiss') {
			this.settings.proFormatOfferDismissed = true;
			await this.saveSettings();
			return;
		}
		if (choice === 'pro') this.openProSettings();
	}

	async loadSettings() {
		const raw = ((await this.loadData()) ?? {}) as Partial<Settings> & { pro?: unknown };
		delete raw.pro; // prototype field, never trusted
		this.settings = {
			...DEFAULTS,
			...raw,
			highlightStyle: normalizeHighlightStyle(raw.highlightStyle),
			noteTags: typeof raw.noteTags === 'string' ? raw.noteTags : '',
			previewBeforeImport: raw.previewBeforeImport !== false,
			templateOfferDismissed: raw.templateOfferDismissed === true,
			proFormatOfferDismissed: raw.proFormatOfferDismissed === true,
			license: { ...EMPTY_LICENSE, ...(raw.license ?? {}) },
			index: raw.index || {},
		};
		this.keyStore = selectKeyStore(this.app);
		this.settings.license.key = this.keyStore.load(this.settings.license.key);
	}

	async saveSettings() {
		await this.saveData({ ...this.settings, license: { ...this.settings.license, key: this.keyStore.keyForDataJson(this.settings.license.key) } });
	}
}

interface TemplateField {
	setPlaceholder(value: string): this;
	setValue(value: string): this;
	onChange(callback: (value: string) => void): this;
	inputEl: HTMLInputElement | HTMLTextAreaElement;
}

/** Live preview under a template field. `freeNote` is shown when that field is Pro-only. */
function attachTemplate(st: Setting, opts: {
	multiline: boolean;
	value: string;
	placeholder: string;
	rows: number;
	reset: string;
	pro: () => boolean;
	/** Shown under the preview while Pro is off. Omit for settings that apply on the free version. */
	freeNote?: string;
	warnings: (value: string) => string[];
	preview: (value: string) => string;
	commit: (value: string) => Promise<void>;
}): void {
	st.settingEl.addClass('pw-template-setting');
	if (opts.multiline) st.settingEl.addClass('is-multiline');
	let draw: (value: string) => void = () => { /* filled in after the preview nodes exist */ };
	const wire = (field: TemplateField) => {
		field.setPlaceholder(opts.placeholder);
		field.setValue(opts.value);
		field.inputEl.spellcheck = false;
		if (opts.multiline && field.inputEl instanceof HTMLTextAreaElement) field.inputEl.rows = opts.rows;
		field.onChange((value) => {
			draw(value);
			void opts.commit(value);
		});
		st.addButton((button) => button.setButtonText('Reset to default').onClick(() => {
			field.setValue(opts.reset);
			draw(opts.reset);
			void opts.commit(opts.reset);
		}));
	};
	if (opts.multiline) st.addTextArea((area) => wire(area));
	else st.addText((field) => wire(field));

	const extra = st.settingEl.createDiv({ cls: 'pw-template-extra' });
	extra.createDiv({ cls: 'pw-template-label', text: 'Preview' });
	const pre = extra.createEl('pre', { cls: 'pw-template-preview' });
	const warn = extra.createDiv({ cls: 'pw-template-warns' });
	const note = extra.createDiv({ cls: 'pw-template-note' });
	draw = (value) => {
		pre.setText(opts.preview(value));
		warn.empty();
		for (const line of opts.warnings(value)) warn.createDiv({ cls: 'pw-template-warn', text: line });
		if (opts.freeNote && !opts.pro()) {
			note.setText(opts.freeNote);
			note.show();
		} else note.hide();
	};
	draw(opts.value);
}

/** Other FormChime plugins, shown as plain links in settings (static, no network). */
const MORE_PLUGINS = [
	{ id: 'importwise', name: 'Importwise', desc: 'Import Word .docx files as clean Markdown notes.' },
	{ id: 'binderwise', name: 'Binderwise', desc: 'Import Scrivener projects as folders and notes in binder order.' },
	{ id: 'sheetwise', name: 'Sheetwise', desc: 'Import Excel and CSV files as Markdown tables or notes with properties.' },
	{ id: 'docxwise', name: 'Docxwise', desc: 'Export notes to clean .docx files without Pandoc.' },
	{ id: 'streakwise', name: 'Streakwise', desc: 'A habit heatmap and streak tracker for your daily notes.' },
];

/** US$39 six-plugin bundle page. Static link to formchime.com, opened in a new window like the Terms link; nothing is fetched. */
export const BUNDLE_URL = 'https://formchime.com/obsidian-bundle/';
export const BUNDLE_ROW_NAME = 'Obsidian Pro Bundle: 6 plugins, US$39';
export const BUNDLE_ROW_DESC = 'Or choose the Obsidian Pro Bundle (6 plugins, US$39 once), which includes Passagewise Pro. Bought separately, the six Pro licenses are US$76. Polar sends one license key per plugin.';
function bundleRow(): Row {
	return { name: BUNDLE_ROW_NAME, desc: BUNDLE_ROW_DESC,
		build: (st: Setting) => st.addButton((b) => b.setButtonText('See the bundle').onClick(() => { window.open(BUNDLE_URL); })) };
}

/** One settings row. The same rows feed getSettingDefinitions() (Obsidian 1.13+) and display() (older). */
interface Row { name: string; desc?: string; visible?: () => boolean; build?: (st: Setting) => unknown }
interface Section { heading?: string; rows: Row[] }

class PassagewiseSettingTab extends PluginSettingTab {
	private buyGate: BuyGate | null = null;
	private consent: ConsentState | null = null;
	/** Post-purchase line for this settings visit only. Cleared in hide(). Not saved. */
	private paidGuidance = new PaidGuidanceSession();
	private keyDraft = '';
	/** Set when Pro settings are opened; cleared once consent is in view, the gate has settled, or the tab hides. */
	private pendingScrollToPro = false;
	private scrollTimer: number | null = null;
	private scrollFrame: number | null = null;
	constructor(app: App, private plugin: PassagewisePlugin) { super(app, plugin); }

	hide(): void {
		this.cancelScrollToPro();
		this.buyGate = null;
		this.consent = null;
		this.paidGuidance.reset();
	}

	/** Scroll to Pro / consent after the tab is drawn. Retries are cleared in hide() and onunload(). */
	scheduleScrollToPro(): void {
		this.cancelScrollToPro();
		this.pendingScrollToPro = true;
		const tick = (n: number) => {
			if (!this.pendingScrollToPro && n > 0) return;
			this.scrollToProSection();
			if (this.pendingScrollToPro && n < 25) {
				this.scrollTimer = window.setTimeout(() => { this.scrollTimer = null; tick(n + 1); }, 50);
			}
		};
		if (typeof window.requestAnimationFrame === 'function') {
			this.scrollFrame = window.requestAnimationFrame(() => { this.scrollFrame = null; tick(0); });
		} else tick(0);
	}

	cancelScrollToPro(): void {
		this.pendingScrollToPro = false;
		if (this.scrollTimer !== null) window.clearTimeout(this.scrollTimer);
		this.scrollTimer = null;
		if (this.scrollFrame !== null && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(this.scrollFrame);
		this.scrollFrame = null;
	}

	scrollToProSection(): boolean {
		const ok = scrollProSectionIntoView(this.containerEl);
		if (proConsentIsShown(this.containerEl)) this.pendingScrollToPro = false;
		// Keep retrying until the Pro section exists. A settled gate (or no gate) means consent will not appear later.
		else if (this.containerEl.querySelector(`.${PRO_SECTION_CLASS}`) && (!this.buyGate || this.buyGate.current !== 'unknown')) this.pendingScrollToPro = false;
		return ok;
	}

	private refresh(): void {
		if (requireApiVersion('1.13.0')) this.update();
		else this.renderLegacy();
		if (!this.pendingScrollToPro) return;
		const run = () => { if (this.pendingScrollToPro) this.scrollToProSection(); };
		if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
		else run();
	}

	private proRows(): Row[] {
		const lic = this.plugin.license;
		const pro = lic.isPro();
		const rows: Row[] = [];
		const status = pro ? `Pro is active. Works offline for ${lic.graceDaysLeft()} more day${lic.graceDaysLeft() === 1 ? '' : 's'}.`
			: lic.state.status === 'invalid' ? 'Pro is locked: this key isn\'t active.' : 'You\'re on the free version. Kindle imports are free.';
		rows.push({ name: 'Status', desc: lic.state.message ? `${status} ${lic.state.message}` : status,
			// No region request at all while checkout is not ready. The class is the scroll target before consent exists.
			build: (st) => {
				st.settingEl.addClass(PRO_SECTION_CLASS);
				if (!CHECKOUT_READY || pro) return;
				const gate = this.buyGate ?? (this.buyGate = new BuyGate(obsidianHttpGetJson));
				void gate.ensure(() => this.refresh());
			} });

		const offerState = (): ProOfferState => ({ pro, checkoutReady: CHECKOUT_READY, gate: this.buyGate?.current ?? 'unknown' });
		if (!pro) {
			rows.push({
				name: 'Free vs Pro',
				build: (st) => {
					renderComparisonTable(st.infoEl, {
						proTitle: 'Passagewise Pro (US$12 once)',
						freeItems: [
							'Kindle My Clippings.txt & Kindle HTML imports',
							'Automatic duplicate detection',
							'Safe append without overwriting your notes',
							'Desktop & mobile, works offline',
						],
						proItems: [
							'Kobo (KoboReader.sqlite) highlight imports',
							'KOReader (.lua / JSON) highlight imports',
							'Moon+ Reader (.mrexpt / TXT) imports',
							'Custom book, highlight & frontmatter templates',
						],
					});
				},
			});
		}
		const buyRows: Row[] = [
			{ name: 'Passagewise Pro', desc: 'Adds Kobo and KOReader imports. US$12 once. Not on sale yet.',
				visible: () => proOfferVisible('not-on-sale', offerState()) },
			{ name: 'Checking region…', visible: () => proOfferVisible('checking', offerState()) },
			{ name: 'Passagewise Pro', desc: 'Couldn\'t check your region. Reopen settings later to try again.',
				visible: () => proOfferVisible('region-error', offerState()) },
			{ name: 'Get Passagewise Pro', desc: GET_PRO_DESCRIPTION,
				visible: () => proOfferVisible('buy', offerState()),
				build: (st) => {
					st.infoEl.querySelectorAll('.pw-consent-block').forEach((e) => e.remove());
					const openUrl = (u: string) => { window.open(u); };
					linkBundleMention(st.descEl, openUrl);
					const consent = this.consent = new ConsentState();
					const { block } = buildConsentBlock(st.infoEl, consent, () => revealPaidGuidance(
						openCheckoutIfConsented(consent, CHECKOUT_URL, (u) => {
							if (!CHECKOUT_READY) { new Notice('Passagewise Pro is not on sale yet.'); return; }
							openUrl(u);
						}),
						this.paidGuidance,
						() => { showPaidGuidance(st.infoEl); },
					), openUrl);
					const bundleRow = appendBundleButton(st.infoEl, openUrl);
					if (this.paidGuidance.visible) showPaidGuidance(st.infoEl);
					return () => {
						block.remove();
						bundleRow.remove();
						const hint = st.infoEl.querySelector(`.${PAID_HINT_CLASS}`);
						if (hint) hint.remove();
					};
				} },
		];
		const keyFirst = !!lic.state.key;
		if (!keyFirst) rows.push(...buyRows);
		rows.push({ name: 'This device', visible: () => !!lic.state.key, desc: `Device code ${this.plugin.deviceCode}. In the Polar customer portal this device is listed as "${this.plugin.deviceLabel}".` });
		this.keyDraft = lic.state.key;
		rows.push({ name: 'License key',
			desc: (this.plugin.keyStore.kind === 'keychain' ? 'Kept in Obsidian Keychain, not in your vault. '
				: 'Your Obsidian version has no Keychain, so the key is kept in plain text in this plugin\'s data.json. Update Obsidian to 1.11.4 or later to keep it in Keychain. ')
				+ 'Sent only to Polar (api.polar.sh) when you press Activate, then at most once a day.',
			build: (st) => st
				.addText((t) => { t.inputEl.type = 'password'; t.setPlaceholder('License key').setValue(this.keyDraft).onChange((v) => { this.keyDraft = v.trim(); }); })
				.addButton((b) => b.setButtonText('Activate').setCta().onClick(async () => {
					if (!this.keyDraft) { new Notice('Paste your license key first.'); return; }
					b.setDisabled(true);
					try {
						await lic.activate(this.keyDraft, this.plugin.deviceLabel);
						if (lic.isPro()) new Notice('Passagewise Pro activated! All Pro features are now unlocked.');
						else new Notice(`Couldn't activate license key: ${lic.state.message || 'Please check the key and try again.'}`, 8000);
					} finally {
						b.setDisabled(false);
						this.refresh();
					}
				}))
				.addButton((b) => b.setButtonText('Remove').onClick(async () => { await lic.clear(); new Notice('License key removed.'); this.refresh(); })) });
		if (pro || lic.state.status === 'invalid' || (lic.state.key && lic.state.message)) {
			rows.push({
				name: 'License status',
				build: (st) => {
					renderLicenseFeedback(st.infoEl, {
						isPro: pro,
						status: lic.state.status,
						message: lic.state.message ?? '',
						graceDaysLeft: lic.graceDaysLeft(),
						hasKey: !!lic.state.key,
					});
				},
			});
		}
		if (keyFirst) rows.push(...buyRows);
		return rows;
	}

	private sections(): Section[] {
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		const pro = () => this.plugin.isPro();
		const general: Row[] = [
			{ name: 'Import highlights', desc: 'Choose a My Clippings.txt or another export. It can be on this device or already in your vault.',
				build: (st) => st.addButton((b) => b.setButtonText('Import…').onClick(() => this.plugin.openPicker())) },
			{ name: 'Highlights folder', desc: 'Book notes are created here. Leave empty to use the vault root.',
				build: (st) => st.addText((t) => t.setPlaceholder('Highlights').setValue(s.folder).onChange(async (v) => { s.folder = v.trim(); await save(); })) },
			{ name: 'Skip bookmarks', desc: 'Bookmarks have no text, so they are skipped unless you turn this off.',
				build: (st) => st.addToggle((t) => t.setValue(s.skipBookmarks).onChange(async (v) => { s.skipBookmarks = v; await save(); })) },
			{ name: 'Open the note after import',
				build: (st) => st.addToggle((t) => t.setValue(s.openAfter).onChange(async (v) => { s.openAfter = v; await save(); })) },
			{ name: 'Preview before writing notes', desc: 'Show the detected format, books, and new versus already-imported highlights before anything is written. Turn this off to import as soon as a file is chosen.',
				build: (st) => st.addToggle((t) => t.setValue(s.previewBeforeImport).onChange(async (v) => { s.previewBeforeImport = v; await save(); })) },
			{ name: 'Highlight style', desc: 'Blockquote is the original layout. Callout writes each new highlight as an Obsidian quote callout. A custom highlight template (Pro) overrides this. Highlights already in a note are not rewritten.',
				build: (st) => st.addDropdown((d) => d
					.addOption('blockquote', 'Blockquote')
					.addOption('callout', 'Callout')
					.setValue(s.highlightStyle)
					.onChange(async (v) => { s.highlightStyle = normalizeHighlightStyle(v); await save(); this.refresh(); })) },
			{ name: 'Tags on new notes', desc: 'Comma-separated tags added to a new book note, for example highlights, kindle. Leave empty for none. Existing notes are not rewritten. A custom properties template (Pro) is left as you wrote it.',
				build: (st) => st.addText((t) => t.setPlaceholder('highlights').setValue(s.noteTags).onChange(async (v) => { s.noteTags = v; await save(); })) },
		];
		const templates: Row[] = [
			{ name: 'Note file name',
				desc: 'Name for a new note. {{title}} and {{author}} (or {{authors}}). The preview updates as you type. Existing notes keep their names.',
				build: (st) => attachTemplate(st, {
					multiline: false,
					value: s.fileNameTemplate,
					placeholder: DEFAULT_FILE_NAME_TEMPLATE,
					rows: 1,
					reset: DEFAULT_FILE_NAME_TEMPLATE,
					pro,
					warnings: validateFileNameTemplate,
					preview: (value) => previewFileName(s.folder, value),
					commit: async (value) => { s.fileNameTemplate = value; await save(); },
				}) },
			{ name: 'Frontmatter',
				desc: 'Properties at the top of a new note. {{title}} and {{author}}. A custom template applies with Pro. Properties already in a note are not rewritten.',
				build: (st) => attachTemplate(st, {
					multiline: true,
					value: s.frontmatterTemplate,
					placeholder: DEFAULT_FRONTMATTER_TEMPLATE,
					rows: 6,
					reset: DEFAULT_FRONTMATTER_TEMPLATE,
					pro,
					freeNote: 'Preview only. Imports keep the default layout on the free version.',
					warnings: validateFrontmatterTemplate,
					preview: (value) => previewFrontmatter(value, parseNoteTags(s.noteTags)),
					commit: async (value) => { s.frontmatterTemplate = value; await save(); },
				}) },
			{ name: 'Highlight format',
				desc: 'How each new highlight is written. {{highlight}}, {{note}}, {{page}}, {{location}}, {{date}}, {{color}}, {{chapter}}, {{title}}, {{author}} and {{meta}}. A ^pw- block id is added at the end even when this template leaves it out, so a later import can skip it. A custom format applies with Pro.',
				build: (st) => attachTemplate(st, {
					multiline: true,
					value: s.highlightTemplate,
					placeholder: DEFAULT_HIGHLIGHT_TEMPLATE,
					rows: 8,
					reset: DEFAULT_HIGHLIGHT_TEMPLATE,
					pro,
					freeNote: 'Preview only. Imports keep the default layout on the free version.',
					warnings: validateHighlightTemplate,
					preview: (value) => previewHighlight(value, s.highlightStyle),
					commit: async (value) => { s.highlightTemplate = value; await save(); },
				}) },
		];
		const more: Row[] = MORE_PLUGINS.map((p) => ({
			name: p.name, desc: p.desc,
			build: (st: Setting) => st.addButton((b) => b.setButtonText('View').onClick(() => { window.open(`obsidian://show-plugin?id=${p.id}`); })),
		}));
		more.push(bundleRow());
		return [{ rows: general }, { heading: 'Templates', rows: templates }, { heading: 'Pro', rows: this.proRows() }, { heading: 'More from FormChime', rows: more }];
	}

	private static fill(st: Setting, r: Row): void | (() => void) {
		st.setName(r.name);
		if (r.desc) st.setDesc(r.desc);
		const cleanup = r.build?.(st);
		return typeof cleanup === 'function' ? cleanup as () => void : undefined;
	}

	/** Obsidian 1.13+: declarative settings, also indexed by the settings search. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.sections().map((sec): SettingDefinitionGroup => ({
			type: 'group',
			heading: sec.heading,
			items: sec.rows.map((r) => ({ name: r.name, desc: r.desc, visible: r.visible, render: (st: Setting) => PassagewiseSettingTab.fill(st, r) })),
		}));
	}

	/** Obsidian 1.5–1.12 only (minAppVersion 1.5.0). 1.13+ renders getSettingDefinitions() and never calls this. */
	display(): void { this.renderLegacy(); }

	private renderLegacy(): void {
		const { containerEl: el } = this;
		el.empty();
		el.addClass('passagewise-settings');
		for (const sec of this.sections()) {
			if (sec.heading) {
				const heading = new Setting(el).setName(sec.heading).setHeading();
				if (sec.heading === 'Pro') heading.settingEl.addClass(PRO_SECTION_CLASS);
			}
			for (const r of sec.rows) if (!r.visible || r.visible()) PassagewiseSettingTab.fill(new Setting(el), r);
		}
	}
}

export type { Highlight };
