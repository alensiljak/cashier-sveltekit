/**
 * The S3 bucket (and the folder in it) as a `RemoteStore`: the files as they are stored.
 * Encryption and signatures sit above it (see folder/folders.ts).
 */
import type { RemoteObjectInfo, RemoteStore } from '#lib/sync/remoteStore';
import type { S3Config } from './s3Config';
import { deleteObject, getObject, listObjectInfos, putObject } from './s3Client';

export class S3RemoteStore implements RemoteStore {
	constructor(private readonly cfg: S3Config) {}

	list(prefix: string): Promise<RemoteObjectInfo[]> {
		return listObjectInfos(this.cfg, prefix);
	}

	get(key: string): Promise<Uint8Array | null> {
		return getObject(this.cfg, key);
	}

	put(key: string, body: Uint8Array, opts: { onlyIfAbsent?: boolean } = {}): Promise<boolean> {
		return putObject(this.cfg, key, body as Uint8Array<ArrayBuffer>, {
			onlyIfAbsent: opts.onlyIfAbsent
		});
	}

	delete(key: string): Promise<void> {
		return deleteObject(this.cfg, key);
	}
}
