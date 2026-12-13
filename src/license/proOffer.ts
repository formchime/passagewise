import { BuyState } from './buyGate';

/**
 * Static Pro-settings copy. These strings are compiled into the plugin.
 * Nothing in this file is loaded from the network.
 */

/** Four-plugin bundle page. Opened with the same new-window link as Terms and Privacy. */
export const BUNDLE_URL = 'https://formchime.com/obsidian-bundle/';

export const BUNDLE_MENTION = 'Using more than one FormChime plugin? All four Pro licenses are US$39 once instead of US$55.';

const GET_PRO_LEAD = 'Kobo and KOReader imports. US$12 once (plus tax), all future updates, 5 devices, 14-day refund; not sold in Japan.';

/** Description of the Get Passagewise Pro row, including the bundle sentence at the end. */
export const GET_PRO_DESCRIPTION = `${GET_PRO_LEAD} ${BUNDLE_MENTION}`;

/** Shown under that row only after checkout opens. Not saved. */
export const PAID_GUIDANCE = 'Paid? Polar emails your license key. Paste it into License key below and press Activate. No email? Check spam or sign in at polar.sh/formchime/portal.';

export type ProOfferKind = 'not-on-sale' | 'checking' | 'region-error' | 'buy';

export interface ProOfferState {
	pro: boolean;
	checkoutReady: boolean;
	gate: BuyState;
}

/**
 * Which Pro purchase row is visible.
 * The bundle sentence is part of the 'buy' row only, so a blocked region or an active Pro license hides it with that row.
 */
export function proOfferVisible(kind: ProOfferKind, state: ProOfferState): boolean {
	if (state.pro) return false;
	if (kind === 'not-on-sale') return !state.checkoutReady;
	if (!state.checkoutReady) return false;
	if (kind === 'checking') return state.gate === 'unknown';
	if (kind === 'region-error') return state.gate === 'error';
	return state.gate === 'show';
}

/**
 * In-memory for the current settings-tab visit.
 * Reset when the tab hides. Never written to data.json.
 */
export class PaidGuidanceSession {
	private shown = false;

	get visible(): boolean {
		return this.shown;
	}

	noteOpened(opened: boolean): void {
		if (opened) this.shown = true;
	}

	reset(): void {
		this.shown = false;
	}
}

/** Reveal the post-purchase line only when checkout actually opened. */
export function revealPaidGuidance(opened: boolean, session: PaidGuidanceSession, show: () => void): boolean {
	session.noteOpened(opened);
	if (opened) show();
	return opened;
}
