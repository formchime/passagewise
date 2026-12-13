import { CONSENT_HINT, ConsentState, PRIVACY_URL, TERMS_URL } from './consent';
import { BUNDLE_MENTION, BUNDLE_URL, PAID_GUIDANCE } from './proOffer';

/** Class of the one-line note shown after checkout opens. */
export const PAID_HINT_CLASS = 'pw-paid-hint';

let seq = 0;

/**
 * Consent block under the "Get Passagewise Pro" description (UIUX spec):
 * checkbox row, then the Buy button, then the hint; left-aligned, no box.
 * Uses Obsidian's DOM helpers (createEl/createDiv/...) only; no `obsidian` import, so it is unit-testable.
 * - The native checkbox is wrapped by a <label> covering the whole row (hit area >= 44px via CSS).
 * - Links open in a new window (rel=noopener) and never toggle the checkbox.
 * - Unchecked: the button is aria-disabled (not disabled), described by the hint. Clicking it does not
 *   open checkout; focus moves to the checkbox and the hint uses the error colour until the box is checked.
 */
export function buildConsentBlock(
	parent: HTMLElement,
	consent: ConsentState,
	buy: () => boolean,
	openUrl: (url: string) => void,
): { box: HTMLInputElement; button: HTMLButtonElement; hint: HTMLElement; block: HTMLElement; label: HTMLElement; links: HTMLElement[] } {
	const id = `pw-consent-${++seq}`;
	const block = parent.createDiv({ cls: 'pw-consent-block' });

	const label = block.createEl('label', { cls: 'pw-consent' });
	const box = label.createEl('input', { type: 'checkbox', attr: { id: `${id}-box` } });
	box.checked = false;
	const text = label.createSpan({ cls: 'pw-consent-text' });
	const links: HTMLElement[] = [];
	const link = (s: string, url: string) => {
		// Opening a link must not toggle the checkbox (the label would otherwise forward the click).
		links.push(appendExternalLink(text, s, url, openUrl));
	};
	text.appendText('I agree to the ');
	link('Terms of Service', TERMS_URL);
	text.appendText(' and ');
	link('Privacy Policy', PRIVACY_URL);
	text.appendText('.');

	const button = block.createEl('button', { cls: 'pw-buy-button mod-cta', text: 'Buy Pro – US$12', attr: { type: 'button' } });
	const hint = block.createDiv({ cls: 'pw-consent-hint', text: CONSENT_HINT, attr: { id: `${id}-hint` } });

	const apply = (on: boolean) => {
		if (on) {
			button.removeAttribute('aria-disabled');
			button.removeAttribute('aria-describedby');
			hint.removeClass('pw-consent-hint-error');
			hint.detach();
		} else {
			button.setAttr('aria-disabled', 'true');
			button.setAttr('aria-describedby', `${id}-hint`);
			if (!hint.parentElement) block.appendChild(hint);
		}
	};
	apply(false);
	box.addEventListener('change', () => consent.set(box.checked));
	consent.onChange(apply);

	button.addEventListener('click', (e) => {
		if (!consent.isChecked) {
			e.preventDefault();
			box.focus();
			// Stays in the error colour until the user checks the box.
			hint.addClass('pw-consent-hint-error');
			return;
		}
		buy();
	});

	return { box, button, hint, block, label, links };
}

/**
 * Same anchor as the Terms and Privacy links: href, new window, rel=noopener,
 * and a click that opens the URL through openUrl instead of navigating the settings view.
 */
function appendExternalLink(parent: HTMLElement, text: string, url: string, openUrl: (url: string) => void): HTMLAnchorElement {
	const a = parent.createEl('a', { cls: 'pw-consent-link', text, attr: { href: url, target: '_blank', rel: 'noopener' } });
	a.createSpan({ cls: 'pw-sr-only', text: ' (opens in new window)' });
	a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openUrl(url); });
	return a;
}

/**
 * Turn the bundle sentence at the end of the Get Pro description into a link.
 * No-op when that sentence is not in the description.
 */
export function linkBundleMention(descEl: HTMLElement, openUrl: (url: string) => void): HTMLAnchorElement | null {
	const text = descEl.textContent ?? '';
	const at = text.indexOf(BUNDLE_MENTION);
	if (at < 0) return null;
	descEl.empty();
	if (at > 0) descEl.appendText(text.slice(0, at));
	return appendExternalLink(descEl, BUNDLE_MENTION, BUNDLE_URL, openUrl);
}

/** One static line under the Get Pro row. A second call keeps the line already there. */
export function showPaidGuidance(parent: HTMLElement): HTMLElement {
	const found = parent.querySelector(`.${PAID_HINT_CLASS}`);
	if (found) return found as HTMLElement;
	return parent.createDiv({ cls: PAID_HINT_CLASS, text: PAID_GUIDANCE });
}
