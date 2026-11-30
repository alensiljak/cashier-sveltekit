/**
 * The folders of the channels: where their files are. Everything else, from encryption to syncing,
 * is the same for all of them.
 */
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { loadBucketSigning } from '#lib/sync/deviceRecords';
import { s3RemoteId, webDavRemoteId } from '#lib/sync/deltaSyncRegistry';
import type { RemoteStore } from '#lib/sync/remoteStore';
import { SignedRemoteStore, type SigningContext } from '#lib/sync/signedObjects';
import { WebDavClient } from '#lib/utils/webdav';
import { isS3Configured, loadS3Config, type S3Config } from '#lib/services/s3Config';
import { S3RemoteStore } from '#lib/services/s3RemoteStore';
import { WebDavRemoteStore } from '#lib/services/webdavRemoteStore';
import { openFolder, type Folder } from './storage';

/** Shape of the webdavSettings device setting. */
export interface WebDavSettings {
	url: string;
	username: string;
	password: string;
	/** Whether storage this device initializes there is encrypted; on when absent. */
	encrypt?: boolean;
}

export const loadWebDavSettings = () =>
	deviceSettings.get<WebDavSettings>(DeviceSettingKeys.webdavSettings);

export async function saveWebDavSettings(settings: WebDavSettings): Promise<void> {
	const saved = await loadWebDavSettings();
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, settings);
	if (settings.password && settings.password !== saved?.password) {
		// Imported on demand: signing out reaches the store registries.
		const { noteSecretsEntered } = await import('#lib/services/signOut');
		await noteSecretsEntered();
	}
}

export const s3Folder = (cfg: S3Config): Folder => ({
	id: s3RemoteId(cfg),
	channel: 's3',
	label: 'the S3 bucket',
	files: new S3RemoteStore(cfg),
	encryptNew: cfg.encrypt !== false,
	earlierKeyFile: 'key.json'
});

export async function webDavFolder(client: WebDavClient): Promise<Folder> {
	return {
		id: webDavRemoteId(client.fileUrl('')),
		channel: 'webdav',
		label: 'the WebDAV folder',
		files: new WebDavRemoteStore(client),
		encryptNew: (await loadWebDavSettings())?.encrypt !== false,
		earlierKeyFile: 'cashier-key.json'
	};
}

/** The folders this device has a connection to, whether or not their sync option is on. */
export async function configuredFolders(): Promise<Folder[]> {
	const folders: Folder[] = [];
	const s3 = await loadS3Config();
	if (isS3Configured(s3)) folders.push(s3Folder(s3));
	const dav = await loadWebDavSettings();
	if (dav?.url) {
		folders.push(await webDavFolder(new WebDavClient(dav.url, dav.username, dav.password)));
	}
	return folders;
}

export interface SignedFolder {
	/** Signs what is written and checks who wrote what is read, above the encryption. */
	remote: RemoteStore;
	signing: SigningContext;
}

/** A folder as sync uses it. See `openFolder` for `passive` and for what it throws. */
export async function openSignedFolder(
	folder: Folder,
	opts: { passive?: boolean } = {}
): Promise<SignedFolder> {
	const sealed = await openFolder(folder, opts);
	const { ctx, directory } = await loadBucketSigning();
	// Device records are not signed as objects, so they are looked up below the signing.
	directory.bind(sealed);
	return { remote: new SignedRemoteStore(sealed, ctx), signing: ctx };
}
