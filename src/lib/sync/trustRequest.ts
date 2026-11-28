/**
 * The offer to trust other devices, made when shared settings cannot sync because no device that
 * uploaded them is trusted: without one there is nothing to compare this device's settings with.
 * A sync that runs into it posts it here, and the dialog in the root layout shows it. Nothing is
 * trusted without the user saying so; closing the dialog leaves it for the next sync.
 */
import { get, writable } from 'svelte/store';
import db from '#lib/data/db';
import { bucketDeviceInfo, readDeviceRecords, type BucketDeviceInfo } from './deviceRecords';
import { peerOf } from './identityMigration';
import type { RemoteStore } from './remoteStore';
import { trustDevice } from './ydocDevices';

/** A device that uploaded shared settings and whose data is not merged here. */
export interface TrustCandidate extends BucketDeviceInfo {
	deviceId: string;
	/** The name to trust it under: this device's label for it, or what it announces. */
	name: string;
	/** On the Trusted Devices list already, but set to read-only: trusting it does not help. */
	readOnly: boolean;
}

export interface TrustRequest {
	/** Where the settings are, as shown: "the S3 bucket". */
	source: string;
	devices: TrustCandidate[];
	/** Looks at the storage again, now with the devices trusted. */
	resume: () => Promise<unknown>;
}

export const trustRequest = writable<TrustRequest | null>(null);

/** The devices as they are shown, with what their records in the storage say about them. */
async function describeDevices(remote: RemoteStore, ids: string[]): Promise<TrustCandidate[]> {
	// Without their records the devices can still be trusted, as ones that cannot be checked.
	const records = await readDeviceRecords(remote).catch(() => new Map<string, never>());
	const peers = await db.peers.toArray();
	return Promise.all(
		ids.map(async (deviceId) => {
			const peer = peerOf(peers, deviceId);
			const info = await bucketDeviceInfo(deviceId, records.get(deviceId), peers);
			return {
				...info,
				deviceId,
				name:
					peer?.name ??
					info.replaces?.name ??
					info.announcedName ??
					`Device ${deviceId.slice(0, 6)}`,
				readOnly: !!peer?.readOnly
			};
		})
	);
}

/** Posts a request. One that is already open stays, with what is ticked in it. */
export async function askToTrust(
	request: Omit<TrustRequest, 'devices'> & { remote: RemoteStore; deviceIds: string[] }
): Promise<void> {
	const { source, resume, remote, deviceIds } = request;
	if (!deviceIds.length || get(trustRequest)) return;
	const devices = await describeDevices(remote, deviceIds);
	trustRequest.update((open) => open ?? { source, devices, resume });
}

/** Trusts the chosen devices of a request, then looks at the storage again. */
export async function trustAndResume(
	{ devices, resume }: TrustRequest,
	chosen: ReadonlySet<string>
): Promise<void> {
	for (const d of devices) {
		if (d.readOnly || !chosen.has(d.deviceId)) continue;
		// With the key from its device record, the trusted device is a checked one.
		await trustDevice(d.deviceId, d.name, d.publicKey, d.previousId);
	}
	// Closed first: what is still in the way after this is asked about anew.
	trustRequest.set(null);
	await resume();
}
