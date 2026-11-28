/**
 * The shared settings as they travel between devices (S3, WebDAV, Peer Sync). Every channel,
 * with its comparison, preview and merge views, uses these: they hold no secrets, and nothing is
 * imported that has not been checked. Settings that have since become device settings are left
 * out of what comes in: a list from an older version may hold them, the WebDAV password included.
 */
import { MOVED_TO_DEVICE_KEYS, settings } from '#lib/settings';
import { replaceSettings } from './apply';
import type { StoredSetting } from './model';
import { checkSettingsList } from './readers/common';

const byKey = (list: StoredSetting[]) => list.sort((a, b) => a.key.localeCompare(b.key));

/** Parses a list of settings and checks every entry. An empty list passes. */
function parseSettingsList(content: string): StoredSetting[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(content);
	} catch {
		throw new Error('The settings data is not valid JSON');
	}
	return checkSettingsList(parsed).filter((s) => !MOVED_TO_DEVICE_KEYS.includes(s.key));
}

/** The shared settings as JSON. Sorted, so equal settings give equal text. */
export async function exportSettingsJson(): Promise<string> {
	const stored = (await settings.getAllWithSecrets()) as StoredSetting[];
	return JSON.stringify(byKey(stored));
}

/** Whether a list from `exportSettingsJson` holds nothing. Such a list is not uploaded. */
export const isEmptySettingsJson = (content: string): boolean =>
	parseSettingsList(content).length === 0;

/** A list of settings, from here or from elsewhere, as it is compared and shown: indented, sorted. */
export function readableSettingsJson(content: string): string {
	return JSON.stringify(byKey(parseSettingsList(content)), null, 2);
}

/**
 * Replaces the shared settings with a list from another device. The whole list is checked before
 * anything changes.
 */
export async function importSettingsJson(content: string) {
	const list = parseSettingsList(content);
	if (list.length === 0) throw new Error('The settings list is empty, so nothing was changed');
	await replaceSettings(list);
}
