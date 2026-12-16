// 0.3.2 Pro moments: Pro-format notice with counts, and the template line. No Obsidian, no network.
import { DONT_SHOW_AGAIN_LABEL, SEE_PRO_LABEL, TemplateOfferInput, countImportable, proFormatNoticeText, renderTemplateOffer, templateOfferText } from '../src/proMoments';
import { proImportNoticeText } from '../src/proEntry';

let fails = 0;
const ok = (c: boolean, name: string) => { console.log(`${c ? 'PASS' : 'FAIL'} ${name}`); if (!c) fails++; };

const hs = [
	{ kind: 'highlight', bookKey: 'a' }, { kind: 'highlight', bookKey: 'a' }, { kind: 'note', bookKey: 'b' },
	{ kind: 'bookmark', bookKey: 'c' },
];
const c1 = countImportable(hs, true);
ok(c1.highlights === 3 && c1.books === 2, 'counts skip bookmarks when that setting is on');
const c2 = countImportable(hs, false);
ok(c2.highlights === 4 && c2.books === 3, 'counts bookmarks when that setting is off');

const fb = proImportNoticeText('Kobo', true);
ok(proFormatNoticeText('Kobo', true, { highlights: 214, books: 9 }, fb)
	=== 'This Kobo file has 214 highlights from 9 books. Kobo imports are part of Passagewise Pro (US$12 once); Kindle imports are free. To buy Pro or enter your license key, open Settings → Passagewise.', 'Pro-format notice leads with counts');
ok(proFormatNoticeText('KOReader', true, { highlights: 1, books: 1 }, fb).startsWith('This KOReader file has 1 highlight from 1 book.'), 'singular wording');
ok(proFormatNoticeText('Kobo', true, { highlights: 0, books: 0 }, fb) === fb, 'nothing readable: earlier sentence unchanged');
ok(proFormatNoticeText('Kobo', false, { highlights: 5, books: 1 }, proImportNoticeText('Kobo', false)) === proImportNoticeText('Kobo', false), 'checkout closed: earlier sentence unchanged');

const base: TemplateOfferInput = { isPro: false, checkoutReady: true, dismissed: false, shownThisSession: false, wroteNotes: true, customFrontmatter: false, customHighlight: true };
ok(templateOfferText(base) === 'These notes use the default layout: your custom highlight template is part of Passagewise Pro.', 'highlight template sentence');
ok(templateOfferText({ ...base, customFrontmatter: true, customHighlight: false }) === 'These notes use the default layout: your custom properties template is part of Passagewise Pro.', 'properties template sentence');
ok(templateOfferText({ ...base, customFrontmatter: true }) === 'These notes use the default layout: your custom properties and highlight templates are part of Passagewise Pro.', 'both templates sentence');
ok(templateOfferText({ ...base, customHighlight: false }) === null, 'default templates: no line');
ok(templateOfferText({ ...base, isPro: true }) === null, 'Pro: never');
ok(templateOfferText({ ...base, checkoutReady: false }) === null, 'checkout closed: never');
ok(templateOfferText({ ...base, dismissed: true }) === null, "Don't show again: never");
ok(templateOfferText({ ...base, shownThisSession: true }) === null, 'once per session');
ok(templateOfferText({ ...base, wroteNotes: false }) === null, 'nothing written: no line');

class El {
	children: El[] = []; cls = ''; text = ''; attrs: Record<string, string> = {}; tag = 'div';
	private l: Array<() => void> = [];
	createDiv(o?: { cls?: string; text?: string }): El { return this.createEl('div', o); }
	createEl(tag: string, o?: { cls?: string; text?: string; attr?: Record<string, string> }): El {
		const e = new El(); e.tag = tag; e.cls = o?.cls ?? ''; e.text = o?.text ?? ''; e.attrs = { ...(o?.attr ?? {}) }; this.children.push(e); return e;
	}
	addEventListener(_t: 'click', fn: () => void): void { this.l.push(fn); }
	click(): void { for (const f of this.l) f(); }
}
const root = new El();
let opened = 0, dismissed = 0;
const box = renderTemplateOffer(root, 'T', { open: () => { opened++; }, dismiss: () => { dismissed++; } });
const all = (e: El): El[] => [e, ...e.children.flatMap(all)];
const buttons = all(box).filter((e) => e.tag === 'button');
ok(box.cls === 'pw-template-offer' && box.children[0]?.text === 'T', 'line rendered');
ok(buttons.length === 2 && buttons[0]?.text === SEE_PRO_LABEL && buttons[1]?.text === DONT_SHOW_AGAIN_LABEL, 'two labelled buttons');
ok(buttons.every((b) => b.attrs.type === 'button' && !('style' in b.attrs)), 'type=button, no inline style');
buttons[0]?.click(); buttons[1]?.click();
ok(opened === 1 && dismissed === 1, 'buttons call open and dismiss');

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('proMoments: all passed');
