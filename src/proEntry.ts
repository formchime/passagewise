/**
 * Command palette and Pro-import notice entry points.
 * Pure: no `obsidian` import, no network, no browser.
 * Buying still happens on the settings tab (region gate, consent, then CHECKOUT_URL).
 */

export const UPGRADE_COMMAND_ID = 'upgrade-or-enter-license';
export const UPGRADE_COMMAND_NAME = 'Upgrade to Pro or enter license key';
export const OPEN_PRO_SETTINGS_LABEL = 'Open Pro settings';

/** Every Pro-format import shares one notice per session. */
export const PRO_IMPORT_FEATURE = 'pro-import';

/** Class on the Pro heading (legacy) and the Status row, so the tab can scroll before consent exists. */
export const PRO_SECTION_CLASS = 'pw-pro-section';

/** Matches the class `buildConsentBlock` puts on the buy row. */
const CONSENT_BLOCK_SELECTOR = '.pw-consent-block';

export function upgradeCommandVisible(isPro: boolean, checkoutReady: boolean): boolean {
	return checkoutReady && !isPro;
}

export type ProNoticePlan = 'skip' | 'text' | 'text-and-settings';

/**
 * First hit of this feature in the session returns a notice plan.
 * Later hits of the same feature return 'skip'. The set is the session.
 */
export function planProNotice(seen: Set<string>, feature: string, checkoutReady: boolean): ProNoticePlan {
	if (seen.has(feature)) return 'skip';
	seen.add(feature);
	return checkoutReady ? 'text-and-settings' : 'text';
}

/** The existing Pro-import notice sentence, unchanged. */
export function proImportNoticeText(formatName: string, checkoutReady: boolean): string {
	const how = checkoutReady
		? 'To buy Pro (US$12 once) or enter your license key, open Settings → Passagewise.'
		: 'Pro is not on sale yet.';
	return `${formatName} imports are part of Passagewise Pro. Kindle imports are free. ${how}`;
}

export interface SettingsHost {
	open(): void;
	openTabById(id: string): void;
}

/** Opens the plugin settings tab, then scrolls. Does not fetch or open a browser. */
export function openPluginProSettings(setting: SettingsHost | undefined, pluginId: string, scroll: () => void): boolean {
	if (!setting) return false;
	setting.open();
	setting.openTabById(pluginId);
	scroll();
	return true;
}

interface ElLike {
	hidden?: boolean;
	parentElement?: ElLike | null;
	style?: { display?: string };
	ownerDocument?: { defaultView?: { getComputedStyle?: (el: unknown) => { display: string; visibility: string } | null } | null } | null;
	querySelector?: (sel: string) => ElLike | null;
	scrollIntoView?: (opts?: ScrollIntoViewOptions) => void;
}

function asEl(root: unknown): ElLike | null {
	if (!root || typeof root !== 'object') return null;
	return root;
}

function isShown(el: ElLike | null | undefined): el is ElLike {
	let n: ElLike | null | undefined = el;
	while (n) {
		if (n.hidden) return false;
		if (n.style?.display === 'none') return false;
		const view = n.ownerDocument?.defaultView;
		const cs = view?.getComputedStyle?.(n);
		if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
		n = n.parentElement;
	}
	return !!el;
}

/** Prefer a visible consent block; otherwise the Pro heading or Status row. */
export function findProScrollTarget(root: unknown): ElLike | null {
	const el = asEl(root);
	if (!el?.querySelector) return null;
	const consent = el.querySelector(CONSENT_BLOCK_SELECTOR);
	if (isShown(consent)) return consent;
	const section = el.querySelector(`.${PRO_SECTION_CLASS}`);
	return isShown(section) ? section : null;
}

export function scrollProSectionIntoView(root: unknown): boolean {
	const target = findProScrollTarget(root);
	if (!target?.scrollIntoView) return false;
	target.scrollIntoView({ block: 'center', inline: 'nearest' });
	return true;
}

/** Whether the consent block is on screen, so scroll retries can stop. */
export function proConsentIsShown(root: unknown): boolean {
	const el = asEl(root);
	return !!el?.querySelector && isShown(el.querySelector(CONSENT_BLOCK_SELECTOR));
}
