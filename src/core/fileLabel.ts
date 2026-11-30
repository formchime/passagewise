/** Labels for the import list. Pure, so it is shared by the plugin and the tests. */

/** Larger .txt files are not read just to label them (Obsidian has no partial read; a share is far smaller). */
export const SNIFF_MAX_BYTES = 2 * 1024 * 1024;

/** Whether a vault file should be checked for a Moon+ Reader shared TXT before it can be labelled. */
export function shouldSniffTxt(name: string, extension: string, size: number): boolean {
	return extension.toLowerCase() === 'txt' && !/clippings/i.test(name) && size > 0 && size <= SNIFF_MAX_BYTES;
}

/**
 * Short label under a file in the import list, or '' when the kind is not known from the name.
 * `moonTxt` is true once the start of a .txt file was found to be a Moon+ Reader share.
 */
export function describeImportFile(name: string, extension: string, pro: boolean, moonTxt = false): string {
	const lower = name.toLowerCase();
	const ext = extension.toLowerCase();
	const tag = pro ? '' : ' (Pro)';
	if (/clippings/.test(lower) && ext === 'txt') return 'Kindle clippings';
	if (moonTxt && ext === 'txt') return `Moon+ Reader${tag}`;
	if (ext === 'html' || ext === 'htm') return 'Kindle notebook (HTML)';
	if (ext === 'lua') return `KOReader${tag}`;
	if (ext === 'json') return `KOReader JSON${tag}`;
	if (ext === 'sqlite' || ext === 'sqlite3' || ext === 'db') return `Kobo database${tag}`;
	if (ext === 'mrexpt') return `Moon+ Reader${tag}`;
	return '';
}
