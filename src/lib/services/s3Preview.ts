/** Readable content of bucket objects, for the S3 explorer. */
import * as Y from 'yjs';
import { decodeSnapshot, vectorOf } from '#lib/sync/deltaSync';
import { stripSigned } from '#lib/sync/signedObjects';
import { s3Folder } from './folder/folders';
import { MARKER_NAME } from './folder/marker';
import { openFolder } from './folder/storage';
import type { S3Config } from './s3Config';

/**
 * Readable content of a bucket object, decrypted on the fly. Yjs state files are shown as the
 * records they hold. Files that are not text are described instead of shown.
 */
export async function previewObject(cfg: S3Config, objectKey: string): Promise<string> {
	const folder = s3Folder(cfg);
	// The marker and an earlier key file describe the encryption, and are not encrypted.
	const plain = objectKey === MARKER_NAME || objectKey === folder.earlierKeyFile;
	const source = plain ? folder.files : await openFolder(folder, { passive: true });
	const raw = (await source.get(objectKey)) as Uint8Array<ArrayBuffer> | null;
	if (!raw) throw new Error('The object no longer exists');
	// The signature header is not shown; checking it is the sync's job.
	const bytes = stripSigned(raw);

	const records = (update: Uint8Array) => {
		const doc = new Y.Doc();
		Y.applyUpdate(doc, update);
		const out: Record<string, unknown> = {};
		for (const name of doc.share.keys()) out[name] = doc.getMap(name).toJSON();
		return out;
	};

	if (objectKey.endsWith('.upd')) {
		// A delta holds changes, not records: show what it reaches, and what it carries.
		const structs = Y.decodeUpdate(bytes).structs;
		return JSON.stringify(
			{
				delta: true,
				structs: structs.length,
				reaches: Object.fromEntries(vectorOf(bytes)),
				records: records(bytes)
			},
			null,
			2
		);
	}
	if (/\/snap-[^/]+\.ydoc$/.test(objectKey)) {
		const { coverage, update } = decodeSnapshot(bytes);
		return JSON.stringify({ coverage, ...records(update) }, null, 2);
	}
	if (objectKey.endsWith('.ydoc')) return JSON.stringify(records(bytes), null, 2);

	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return `[Binary content, ${bytes.length} bytes]`;
	}
	if (objectKey.endsWith('.json')) {
		try {
			return JSON.stringify(JSON.parse(text), null, 2);
		} catch {
			// Show it as it is.
		}
	}
	return text;
}
