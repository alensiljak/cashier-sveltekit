import { defaultAccountGroups, SettingKeys, settings, type AccountGroup } from '#lib/settings';

/**
 * The account groups, or the default ones while none are saved. The defaults are not written: a
 * setting the app saved by itself would count as this device's own choice when it first syncs.
 */
export async function getAccountGroups(): Promise<AccountGroup[]> {
	const stored = await settings.get<AccountGroup[]>(SettingKeys.accountGroups);
	// A copy, as the caller may change the groups before it saves them.
	return stored?.length ? stored : structuredClone(defaultAccountGroups);
}
