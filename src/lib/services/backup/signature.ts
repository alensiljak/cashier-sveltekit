/**
 * Signatures of saved files and history snapshots (doc/backup.md#signed-files). A signed file is
 * the JSON of the backup with one more member at its very end:
 *
 *   {...,"signature":{"publicKey":"<base64 SPKI>","sig":"<base64>"}}
 *
 * The signature (ECDSA P-256 / SHA-256, by the device key) covers `["cashier-file-v1", publicKey,
 * hex(SHA-256(body))]`, where `body` is the text without that member, exactly as it is. Nothing
 * has to write JSON the same way twice, and the file stays plain JSON. The signer is the device
 * whose ID is derived from the public key.
 *
 * scripts/read_backup.py checks signatures too.
 */
import db from '#lib/data/db';
import { isDerivedId } from '#lib/sync/deviceId';
import {
	deviceIdFromPublicKey,
	formatFingerprint,
	getDeviceKey,
	signMessage,
	verifyMessage
} from '#lib/sync/deviceKey';
import { toHex } from '#lib/sync/encoding';
import { getDeviceId } from '#lib/sync/ydocDevices';

const FILE_TAG = 'cashier-file-v1';
const MEMBER = ',"signature":';
const TAIL = /^,"signature":\{"publicKey":"([A-Za-z0-9+/=]+)","sig":"([A-Za-z0-9+/=]+)"\}\}$/;

export class WrongSignatureError extends Error {
	constructor() {
		super('The signature of the file is wrong: it was changed or damaged');
		this.name = 'WrongSignatureError';
	}
}

async function signedMessage(publicKey: string, body: string): Promise<Uint8Array<ArrayBuffer>> {
	const encoder = new TextEncoder();
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(body)));
	return encoder.encode(JSON.stringify([FILE_TAG, publicKey, toHex(hash)]));
}

/**
 * `body`, the JSON of an object with at least one member, signed by this device. A device that
 * still has an ID of the earlier kind, which no key vouches for, leaves it unsigned.
 */
export async function signContent(body: string): Promise<string> {
	const id = await getDeviceId();
	if (!isDerivedId(id)) return body;
	const key = await getDeviceKey();
	if ((await deviceIdFromPublicKey(key.publicKey)) !== id) return body;
	const sig = await signMessage(key.privateKey, await signedMessage(key.publicKey, body));
	const signature = JSON.stringify({ publicKey: key.publicKey, sig });
	return `${body.slice(0, -1)}${MEMBER}${signature}}`;
}

/** The parsed content, or null for what is not a JSON object. */
function parseObject(content: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(content);
		return value && typeof value === 'object' && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/**
 * The ID of the device that signed `content`, or null when it is not signed. Whether that device
 * is trusted is another question (see `fileOrigin`). Throws `WrongSignatureError`.
 */
export async function verifyContent(
	content: string
): Promise<{ deviceId: string; publicKey: string } | null> {
	const text = content.trimEnd();
	const at = text.lastIndexOf(MEMBER);
	const tail = at < 0 ? null : TAIL.exec(text.slice(at));
	if (!tail) {
		// A signature in another form, e.g. after the file was formatted, is not passed over.
		const file = parseObject(text);
		if (file && 'signature' in file) throw new WrongSignatureError();
		return null;
	}
	const [, publicKey, sig] = tail;
	const body = `${text.slice(0, at)}}`;
	if (!(await verifyMessage(publicKey, sig, await signedMessage(publicKey, body)))) {
		throw new WrongSignatureError();
	}
	const deviceId = await deviceIdFromPublicKey(publicKey);
	// What a snapshot says made it has to be who signed it.
	const snapshot = parseObject(body)?.snapshot as { device?: unknown } | undefined;
	if (snapshot && snapshot.device !== deviceId) throw new WrongSignatureError();
	return { deviceId, publicKey };
}

/**
 * Where a file comes from, as far as this device can tell: `own` this device signed it,
 * `trusted` or `read-only` a device on the Trusted Devices list did, `unknown` another one did,
 * and `unsigned`.
 */
export type FileOrigin =
	| { kind: 'unsigned' }
	| {
			kind: 'own' | 'trusted' | 'read-only' | 'unknown';
			deviceId: string;
			fingerprint: string;
			/** The name on the Trusted Devices list. */
			name?: string;
			/** When the file was made, as it says itself, under the signature. */
			createdAt?: string;
	  };

/** Throws `WrongSignatureError` for a file that was changed or damaged. */
export async function fileOrigin(content: string): Promise<FileOrigin> {
	const signer = await verifyContent(content);
	if (!signer) return { kind: 'unsigned' };
	const { deviceId, publicKey } = signer;
	const file = parseObject(content);
	const made = (file?.snapshot as { createdAt?: unknown } | undefined)?.createdAt;
	const createdAt = made ?? file?.createdAt;
	const described = {
		deviceId,
		fingerprint: formatFingerprint(deviceId),
		createdAt: typeof createdAt === 'string' ? createdAt : undefined
	};
	if (deviceId === (await getDeviceId())) return { kind: 'own', ...described };
	// By the key that was saved with the trust, never by what the file says about devices.
	const peer = (await db.peers.toArray()).find((p) => p.publicKey === publicKey);
	if (!peer) return { kind: 'unknown', ...described };
	return { kind: peer.readOnly ? 'read-only' : 'trusted', name: peer.name, ...described };
}

/** Whether the user has to be warned, and may then go ahead, before such a file is restored. */
export const needsWarning = (origin: FileOrigin): boolean =>
	origin.kind !== 'own' && origin.kind !== 'trusted';
