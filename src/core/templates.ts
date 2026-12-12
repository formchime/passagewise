import { hasUnsafeFileNameChar } from './text';

/**
 * Note templates. The default strings are what Settings shows.
 * Import treats those strings (and a blank field) as the built-in layout,
 * which is rendered by the same code as before templates existed.
 * No network, no Node APIs.
 */

export const DEFAULT_FILE_NAME_TEMPLATE = '{{title}}';

export const DEFAULT_FRONTMATTER_TEMPLATE = `---
title: "{{title}}"
authors: "{{author}}"
---`;

export const DEFAULT_HIGHLIGHT_TEMPLATE = `> {{highlight}}

{{note}}

{{meta}}`;

const FILE_NAME_VARS = new Set(['title', 'author', 'authors']);
const FRONTMATTER_VARS = FILE_NAME_VARS;
const HIGHLIGHT_VARS = new Set([
	...FILE_NAME_VARS,
	'highlight', 'text', 'quote', 'note', 'location', 'page', 'date', 'color', 'chapter', 'meta', 'id', 'blockId',
]);

const VAR_RE = /\{\{\s*([A-Za-z][\w]*)\s*\}\}/g;

export function normalizeTemplate(value: string | undefined): string {
	return (value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

export function isDefaultFileNameTemplate(value: string | undefined): boolean {
	const n = normalizeTemplate(value);
	return n === '' || n === DEFAULT_FILE_NAME_TEMPLATE;
}

export function isDefaultFrontmatterTemplate(value: string | undefined): boolean {
	const n = normalizeTemplate(value);
	return n === '' || n === DEFAULT_FRONTMATTER_TEMPLATE;
}

export function isDefaultHighlightTemplate(value: string | undefined): boolean {
	const n = normalizeTemplate(value);
	return n === '' || n === DEFAULT_HIGHLIGHT_TEMPLATE;
}

export interface TemplateSettings {
	fileNameTemplate: string;
	frontmatterTemplate: string;
	highlightTemplate: string;
}

/** Free imports always use the built-in layout. Pro uses what was saved, and a blank field is the default. */
export function resolveImportTemplates(isPro: boolean, settings: TemplateSettings): TemplateSettings {
	if (!isPro) {
		return {
			fileNameTemplate: DEFAULT_FILE_NAME_TEMPLATE,
			frontmatterTemplate: DEFAULT_FRONTMATTER_TEMPLATE,
			highlightTemplate: DEFAULT_HIGHLIGHT_TEMPLATE,
		};
	}
	return {
		fileNameTemplate: settings.fileNameTemplate.trim() || DEFAULT_FILE_NAME_TEMPLATE,
		frontmatterTemplate: isDefaultFrontmatterTemplate(settings.frontmatterTemplate)
			? DEFAULT_FRONTMATTER_TEMPLATE
			: settings.frontmatterTemplate,
		highlightTemplate: isDefaultHighlightTemplate(settings.highlightTemplate)
			? DEFAULT_HIGHLIGHT_TEMPLATE
			: settings.highlightTemplate,
	};
}

/** Filled file name before reserved characters are removed. Empty authors fall back to the title, as before. */
export function fileNameFromTemplate(template: string, title: string, authors: string): string {
	const source = (template ?? '').trim() || DEFAULT_FILE_NAME_TEMPLATE;
	const filled = source
		.replace(/\{\{\s*title\s*\}\}/g, title)
		.replace(/\{\{\s*authors\s*\}\}/g, authors)
		.replace(/\{\{\s*author\s*\}\}/g, authors)
		.trim();
	return filled || title;
}

export function validateFileNameTemplate(template: string): string[] {
	const value = template.trim() || DEFAULT_FILE_NAME_TEMPLATE;
	if (isDefaultFileNameTemplate(value)) return [];
	const warnings: string[] = [];
	if (hasUnsafeFileNameChar(value)) {
		warnings.push('This file name contains a character that cannot be used in a file name (\\ / : * ? " < > |, or a line break). Passagewise removes it.');
	}
	if (!/\{\{\s*title\s*\}\}/.test(value)) {
		warnings.push('Without {{title}}, two books can get the same file name. Passagewise will not overwrite the other book\'s note; it adds a suffix instead.');
	}
	for (const name of varNames(value)) {
		if (!FILE_NAME_VARS.has(name)) warnings.push(`{{${name}}} is not available in the file name. Use {{title}} and {{author}}.`);
	}
	return warnings;
}

export function validateFrontmatterTemplate(template: string): string[] {
	if (isDefaultFrontmatterTemplate(template)) return [];
	const warnings: string[] = [];
	const value = normalizeTemplate(template);
	if ((value.match(/---/g) || []).length < 2) {
		warnings.push('Frontmatter usually starts and ends with a line of ---.');
	}
	if (!/\{\{\s*title\s*\}\}/.test(value)) {
		warnings.push('Without {{title}}, a later import is less sure which book this note belongs to.');
	}
	if (/\{\{\s*title\s*\}\}/.test(value) && !/["']\{\{\s*title\s*\}\}["']/.test(value)) {
		warnings.push('Put {{title}} in quotes so a colon in the title does not break the properties.');
	}
	for (const name of varNames(value)) {
		if (FRONTMATTER_VARS.has(name)) continue;
		if (HIGHLIGHT_VARS.has(name)) warnings.push(`{{${name}}} belongs on the highlight template, not in the frontmatter.`);
		else warnings.push(`Unknown variable {{${name}}}.`);
	}
	return warnings;
}

export function validateHighlightTemplate(template: string): string[] {
	if (isDefaultHighlightTemplate(template)) return [];
	const warnings: string[] = [];
	const value = normalizeTemplate(template);
	if (!/\{\{\s*(highlight|text|quote)\s*\}\}/.test(value)) {
		warnings.push('This template has no {{highlight}}, so the quote will not appear.');
	}
	for (const name of varNames(value)) {
		if (!HIGHLIGHT_VARS.has(name)) warnings.push(`Unknown variable {{${name}}}.`);
	}
	return warnings;
}

function varNames(template: string): string[] {
	return [...template.matchAll(VAR_RE)].map((m) => m[1]);
}

/** Escape a value that the user placed inside double quotes. */
export function yamlEscape(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

export function renderCustomFrontmatter(template: string, title: string, authors: string): string {
	const escTitle = yamlEscape(title);
	const escAuthors = yamlEscape(authors);
	return normalizeTemplate(template)
		.replace(/\{\{\s*title\s*\}\}/g, escTitle)
		.replace(/\{\{\s*authors\s*\}\}/g, escAuthors)
		.replace(/\{\{\s*author\s*\}\}/g, escAuthors);
}

const TEXT_VARS = new Set(['highlight', 'text', 'quote']);

function hasOwn(obj: Record<string, string>, key: string): boolean {
	return Object.keys(obj).indexOf(key) !== -1;
}

/**
 * Custom highlight body, without the block id (the caller appends ^pw-…).
 * A line that is only an empty variable is left out. `p. {{page}}` is left out when there is no page.
 * `> {{highlight}}` repeats the quote marker on each line.
 */
export function renderHighlightTemplate(
	template: string,
	vars: Record<string, string>,
	escapeLine: (line: string) => string,
): string {
	const lines = normalizeTemplate(template).split('\n');
	const out: { text: string; fromValue: boolean }[] = [];
	for (const line of lines) {
		const only = /^(\s*>\s?)?\s*\{\{\s*([A-Za-z][\w]*)\s*\}\}\s*$/.exec(line);
		if (only) {
			const prefix = only[1] ?? '';
			const name = only[2];
			if (!hasOwn(vars, name)) {
				out.push({ text: line, fromValue: false });
				continue;
			}
			const raw = valueOf(name, vars, escapeLine, prefix.includes('>'));
			if (!raw) continue;
			for (const part of raw.split('\n')) out.push({ text: `${prefix}${part}`, fromValue: true });
			continue;
		}
		if (!line.trim()) {
			out.push({ text: '', fromValue: false });
			continue;
		}
		const filled = fillLine(line, vars, escapeLine);
		if (!filled && line.includes('{{')) continue;
		out.push({ text: filled, fromValue: false });
	}
	return collapseLines(out);
}

function valueOf(name: string, vars: Record<string, string>, escapeLine: (line: string) => string, quoted: boolean): string {
	const raw = vars[name] ?? '';
	const escape = name === 'note' || (TEXT_VARS.has(name) && !quoted);
	if (!escape) return raw;
	return raw.split('\n').map(escapeLine).join('\n');
}

function fillLine(line: string, vars: Record<string, string>, escapeLine: (line: string) => string): string {
	const quoted = /^\s*>/.test(line);
	const chunks = line.split(/\s*(?:·|\|)\s*/);
	const joiner = line.includes('|') && !line.includes('·') ? ' | ' : ' · ';
	const filled = chunks.map((chunk) => fillSegment(chunk, vars, escapeLine, quoted)).filter((part) => part !== '');
	if (chunks.length === 1) return filled[0] ?? '';
	return filled.join(joiner);
}

function fillSegment(segment: string, vars: Record<string, string>, escapeLine: (line: string) => string, quoted: boolean): string {
	let sawEmpty = false;
	let sawValue = false;
	const replaced = segment.replace(VAR_RE, (full, name: string) => {
		if (!hasOwn(vars, name)) return full;
		const raw = valueOf(name, vars, escapeLine, quoted).replace(/\n/g, ' ');
		if (!raw) {
			sawEmpty = true;
			return '';
		}
		sawValue = true;
		return raw;
	});
	const trimmed = replaced.replace(/[ \t]{2,}/g, ' ').trim();
	if (!sawValue && sawEmpty) {
		const leftover = trimmed.replace(/[.:]+$/g, '').trim();
		if (leftover === '' || /^(p|loc|page|location)$/i.test(leftover)) return '';
	}
	return trimmed;
}

function collapseLines(lines: { text: string; fromValue: boolean }[]): string {
	const out: string[] = [];
	let pendingBlank = false;
	for (const line of lines) {
		if (!line.text.trim()) {
			if (line.fromValue) {
				if (out.length) out.push('');
			} else if (out.length) pendingBlank = true;
			continue;
		}
		if (pendingBlank && out.length && out[out.length - 1] !== '') out.push('');
		pendingBlank = false;
		out.push(line.text);
	}
	while (out.length && out[out.length - 1] === '') out.pop();
	return out.join('\n');
}
