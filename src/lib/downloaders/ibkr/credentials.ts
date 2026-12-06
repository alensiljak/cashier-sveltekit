import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { DownloadError } from '../types';
import type { IbkrFlexSecrets } from './flexDownload';

/**
 * The Flex token and query ID live in device-only settings, never in the synced
 * `importer.ibkr` config (which is exported as plain text). A backup holds them only
 * in its encrypted credentials group. The token can be revoked in IBKR Account
 * Management → Flex Web Service.
 */

export async function loadFlexCredentials(): Promise<IbkrFlexSecrets | null> {
	return deviceSettings.get<IbkrFlexSecrets>(DeviceSettingKeys.ibkrFlexCredentials);
}

export function validateFlexCredentials(token: string, queryId: string): IbkrFlexSecrets {
	const t = token.trim();
	const q = queryId.trim();
	if (!/^[\w-]{8,}$/.test(t)) {
		throw new DownloadError(
			'The Flex token looks wrong — copy it from IBKR Account Management → Flex Web Service.'
		);
	}
	if (!/^\d+$/.test(q)) {
		throw new DownloadError(
			'The query ID is a number — copy it from IBKR Reports → Flex Queries (the ID next to the query).'
		);
	}
	return { token: t, queryId: q };
}

/** Validate and store device-only. Returns the stored record. */
export async function saveFlexCredentials(
	token: string,
	queryId: string
): Promise<IbkrFlexSecrets> {
	const credentials = validateFlexCredentials(token, queryId);
	await deviceSettings.set(DeviceSettingKeys.ibkrFlexCredentials, credentials);
	return credentials;
}

export async function clearFlexCredentials(): Promise<void> {
	await deviceSettings.delete(DeviceSettingKeys.ibkrFlexCredentials);
}
