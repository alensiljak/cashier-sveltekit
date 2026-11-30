import { deviceSettings, DeviceSettingKeys } from '#lib/settings';

export interface S3Config {
	/** S3-compatible endpoint, e.g. https://<account>.r2.cloudflarestorage.com */
	endpoint: string;
	region: string;
	bucket: string;
	/** Optional key prefix (folder) inside the bucket. */
	prefix: string;
	accessKeyId: string;
	secretAccessKey: string;
	/** Whether storage this device initializes there is encrypted. */
	encrypt: boolean;
}

export const emptyS3Config = (): S3Config => ({
	endpoint: '',
	region: 'auto',
	bucket: '',
	prefix: '',
	accessKeyId: '',
	secretAccessKey: '',
	encrypt: true
});

export function isS3Configured(cfg: S3Config | null): cfg is S3Config {
	return !!cfg && !!cfg.endpoint && !!cfg.bucket && !!cfg.accessKeyId && !!cfg.secretAccessKey;
}

export async function loadS3Config(): Promise<S3Config | null> {
	const saved = await deviceSettings.get<Partial<S3Config> & { passphrase?: string }>(
		DeviceSettingKeys.s3Settings
	);
	if (!saved) return null;
	const { passphrase, ...rest } = saved;
	if (passphrase !== undefined) {
		// An earlier version, or a backup made by one: the bucket had a passphrase of its own. It is
		// kept aside until the bucket has been opened with it (see folder/storage.ts).
		if (passphrase) await deviceSettings.set(DeviceSettingKeys.s3EarlierPassphrase, passphrase);
		await deviceSettings.set(DeviceSettingKeys.s3Settings, rest);
	}
	return { ...emptyS3Config(), ...rest };
}

export async function saveS3Config(cfg: S3Config): Promise<void> {
	const saved = await deviceSettings.get<Partial<S3Config>>(DeviceSettingKeys.s3Settings);
	await deviceSettings.set(DeviceSettingKeys.s3Settings, { ...cfg });
	const entered = (['accessKeyId', 'secretAccessKey'] as const).some(
		(field) => !!cfg[field] && cfg[field] !== saved?.[field]
	);
	if (entered) {
		// Imported on demand: signing out reaches the store registries.
		const { noteSecretsEntered } = await import('#lib/services/signOut');
		await noteSecretsEntered();
	}
}
