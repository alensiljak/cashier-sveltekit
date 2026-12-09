/*
	The app's Sync hub: every channel, the stored last-sync times, and a ledger reload after a merge.
	Shared by the home Sync card and the /sync page, so both show the same cached status.
*/
import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import Notifier from '#lib/utils/notifier';
import { setLockWaitNotice } from '#lib/utils/webLock';
import { defaultChannels } from './channels';
import { peerConnection } from './peerConnection.svelte';
import { SyncHub } from './syncHub.svelte';

setLockWaitNotice((name) =>
	Notifier.warning(
		name.startsWith('cashier-sync:')
			? 'Another tab is syncing; waiting for it to finish.'
			: 'Another tab is saving this file; waiting for it to finish.'
	)
);

export const syncHub = new SyncHub(defaultChannels(), {
	store: {
		load: async () =>
			(await deviceSettings.get<Record<string, string>>(DeviceSettingKeys.syncChannelLastSync)) ??
			{},
		save: (map) => deviceSettings.set(DeviceSettingKeys.syncChannelLastSync, map)
	},
	staleDays: {
		load: async () => (await deviceSettings.get<number>(DeviceSettingKeys.syncStaleDays)) ?? null,
		save: (days) => deviceSettings.set(DeviceSettingKeys.syncStaleDays, days)
	},
	onMerged: reloadLedgerFromOpfs
});

// A device that synced with us says so; the hub updates what it shows.
peerConnection.onSyncComplete = (fromId, notice) => void syncHub.peerSynced(fromId, notice);
