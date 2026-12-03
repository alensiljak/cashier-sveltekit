/**
 * Keeps the ledger of a tab current when another tab changes the transactions: an update the
 * store received from another tab (origin `TAB_ORIGIN`) re-parses the ledger here, so reports
 * and lists update without a reload. Wired once per store from the store registries.
 */

import { TAB_ORIGIN } from '#lib/storage/crdtDocStore';

/** Same pattern as the upload queue's `REFRESH_DELAY_MS`: a burst of updates reloads once. */
export const LEDGER_REFRESH_DELAY_MS = 400;

interface UpdateSource {
	onUpdate(handler: (update: Uint8Array, origin: unknown) => void): () => void;
}

/**
 * Debounces a ledger reload on every update `store` received from another tab.
 * Returns the function that stops watching.
 */
export function refreshLedgerOnTabUpdate(
	store: UpdateSource,
	reload: () => Promise<void> = defaultReload,
	delayMs: number = LEDGER_REFRESH_DELAY_MS
): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const off = store.onUpdate((_update, origin) => {
		if (origin !== TAB_ORIGIN) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			reload().catch((e) => console.warn('[tabs] Could not refresh the ledger:', e));
		}, delayMs);
	});
	return () => {
		off();
		clearTimeout(timer);
	};
}

async function defaultReload(): Promise<void> {
	// Imported on demand: the ledger worker client pulls in the stores.
	const { reloadLedgerFromOpfs } = await import('#lib/services/ledgerReload');
	await reloadLedgerFromOpfs();
}
