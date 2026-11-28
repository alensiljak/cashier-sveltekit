/*
	Check and sync a channel through the shared hub and tell the user how it went. Used by the
	home Sync card, the /sync page and the channel pages, so all word the outcome the same way.
*/
import { refreshAllWaiting } from '#lib/services/uploadQueue';
import Notifier from '#lib/utils/notifier';
import type { SyncLine } from '#lib/services/folder/fileSession';
import type { ChannelId } from './channel';
import { syncHub } from './hub';

export async function checkWithNotice(id: ChannelId, label: string) {
	const s = await syncHub.check(id);
	if (s.status === 'error') Notifier.error(`${label} check failed: ${s.error}`);
}

export async function syncWithNotice(
	id: ChannelId,
	label: string,
	onLine?: (line: SyncLine) => void
) {
	const r = await syncHub.sync(id, onLine);
	if (!r.ok) {
		Notifier.error(`${label} sync failed: ${r.errors.join('; ')}`);
	} else {
		const files = r.decisions === 1 ? 'file waits' : 'files wait';
		const done = r.merged ? `${label} synced — new data received` : `${label} synced`;
		Notifier.success(r.decisions ? `${done}. ${r.decisions} ${files} for your decision.` : done);
	}
	// What was uploaded no longer waits.
	void refreshAllWaiting();
	return r;
}
