/**
 * What an approved device is sent when it joins (doc/backup.md#by-invitation): the chosen
 * connections and other credentials, the security key, and the trusted and removed devices. The
 * sync group secret goes with it, in the same message (sync/pairing.svelte.ts).
 *
 * The content has the shape of a format 3 backup, so that it is checked by that reader and applied
 * by the rules of a restore: a set security key is kept, no trusted record is overwritten, and a
 * removed device is not brought back. It is never saved as a file.
 */
import db from '#lib/data/db';
import type { Revocation, TrustedPeer } from '#lib/data/model';
import { applyBackup } from '#lib/services/backup/apply';
import type { StoredSetting } from '#lib/services/backup/model';
import { readV3 } from '#lib/services/backup/readers/v3';
import { CREDENTIAL_SETTINGS, type CredentialSetting } from '#lib/services/backup/rules';
import { holdsSecret, parseJson, secretId } from '#lib/services/backup/secrets';
import { verifySecurityKey, WrongSecurityKeyError } from '#lib/services/securityKey';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';

/** The connections that sync goes through, which are chosen at first. */
export const SYNC_CONNECTIONS = ['webdav', 's3', 'ice'];

/** Always sent, so it is not among the choices. */
const SECURITY_KEY_LABEL = 'securityKey';

export interface JoinChoice {
	/** What to send besides the security key, by the labels of the credentials (rules.ts). */
	connections: string[];
	/** The security key, as the user just entered it. */
	securityKey: string;
}

export interface JoinData {
	version: 3;
	peers: { peers: TrustedPeer[]; revocations: Revocation[] };
	/** '<store>:<setting key>' to the setting's value, whole and as stored. */
	credentials: Record<string, string>;
}

export interface JoinReceipt {
	/** Labels of the credentials that were saved here. */
	received: string[];
	/** This device had another security key set, and kept it. */
	securityKeyKept: boolean;
}

/** A WebDAV server may need no password: its address alone is a connection too. */
function worthSending(stored: StoredSetting, setting: CredentialSetting): boolean {
	if (holdsSecret(stored.value, setting)) return true;
	if (setting.key !== DeviceSettingKeys.webdavSettings) return false;
	return !!(parseJson(stored.value) as { url?: string } | undefined)?.url;
}

/** The connections and other credentials this device has, as a joining device can be sent them. */
async function heldCredentials() {
	const stored = (await deviceSettings.getAllWithSecrets()) as StoredSetting[];
	return CREDENTIAL_SETTINGS.flatMap((setting) => {
		if (setting.store !== 'device' || setting.label === SECURITY_KEY_LABEL) return [];
		const found = stored.find((s) => s.key === setting.key);
		return found && worthSending(found, setting) ? [{ setting, value: found.value }] : [];
	});
}

/** What there is to choose from, by label. */
export async function listSendable(): Promise<string[]> {
	return (await heldCredentials()).map((c) => c.setting.label);
}

/** What to send to the device `joinerId`, which is already trusted here. */
export async function collectJoinData(joinerId: string, choice: JoinChoice): Promise<JoinData> {
	if (!(await verifySecurityKey(choice.securityKey))) throw new WrongSecurityKeyError();
	const credentials: Record<string, string> = {
		[secretId({ store: 'device', key: DeviceSettingKeys.securityKey })]: JSON.stringify(
			choice.securityKey
		)
	};
	for (const { setting, value } of await heldCredentials()) {
		if (choice.connections.includes(setting.label)) credentials[secretId(setting)] = value;
	}
	const isJoiner = (p: TrustedPeer) => p.id === joinerId || !!p.legacyIds?.includes(joinerId);
	const peers: TrustedPeer[] = await db.peers.toArray();
	const revocations: Revocation[] = await db.revocations.toArray();
	return {
		version: 3,
		peers: {
			// The file-sync baseline is between this device and that one.
			peers: peers
				.filter((p) => !isJoiner(p))
				.map((p) => {
					const peer = { ...p };
					delete peer.fileSyncInitializedAt;
					return peer as TrustedPeer;
				}),
			// Old news to the newcomer, so it gets no notice of them.
			revocations: revocations.filter((r) => r.id !== joinerId).map((r) => ({ ...r, seen: true }))
		},
		credentials
	};
}

/**
 * Saves what the approving device sent. `ownIds` are this device's IDs and the sender's, which is
 * trusted already: nothing sent about them is taken. Throws on content that is not valid, before
 * anything is written.
 */
export async function applyJoinData(data: unknown, ownIds: string[]): Promise<JoinReceipt> {
	if (!data || typeof data !== 'object') throw new Error('What the other device sent is damaged.');
	const parsed = readV3(data as Record<string, unknown>);
	const notOwn = (entry: { id: string }) => !ownIds.includes(entry.id);
	const peers = parsed.peers && {
		peers: parsed.peers.peers.filter(notOwn),
		revocations: parsed.peers.revocations.filter(notOwn)
	};
	const result = await applyBackup(
		{
			version: parsed.version,
			peers,
			withheld: [],
			fileCredentials: parsed.fileCredentials
		},
		{ sections: ['device', 'credentials'] }
	);
	const kept = !!result.securityKeyKept;
	return {
		received: (parsed.credentials ?? []).filter((l) => !kept || l !== SECURITY_KEY_LABEL),
		securityKeyKept: kept
	};
}
