/**
 * Tells other tabs that this one wrote or deleted `.bean` files in OPFS. Receiving tabs re-run
 * the stale check and show the stale indicator; they never reload by themselves, as the tab
 * may hold unsaved editor text.
 */

export const OPFS_CHANGED_CHANNEL = 'cashier-opfs-changed';

let sender: BroadcastChannel | undefined;

/** Posts the notice if `paths` include a `.bean` file. Never throws: it is only a hint. */
export function notifyOpfsChanged(...paths: string[]): void {
	if (typeof BroadcastChannel === 'undefined') return;
	if (!paths.some((p) => p.endsWith('.bean'))) return;
	try {
		sender ??= new BroadcastChannel(OPFS_CHANGED_CHANNEL);
		sender.postMessage({ paths });
	} catch (e) {
		console.warn('[tabs] Could not post the OPFS change notice:', e);
	}
}

/**
 * Calls `onChanged` when another tab reports a change. Returns the function that stops listening.
 * (A tab does not receive its own messages.)
 */
export function watchOpfsChanges(onChanged: () => void): () => void {
	if (typeof BroadcastChannel === 'undefined') return () => {};
	const channel = new BroadcastChannel(OPFS_CHANGED_CHANNEL);
	channel.onmessage = () => onChanged();
	return () => channel.close();
}

/** Marks the ledger stale in this tab whenever another tab changes `.bean` files. */
export function markStaleOnOpfsChanges(): () => void {
	return watchOpfsChanges(() => {
		void (async () => {
			const [{ recheckOpfsStale }, { ledgerStale }] = await Promise.all([
				import('#lib/services/opfsMetaCheck'),
				import('#lib/services/noticeStore')
			]);
			if (await recheckOpfsStale()) ledgerStale.set(true);
		})().catch((e) => console.warn('[tabs] Could not recheck OPFS files:', e));
	});
}
