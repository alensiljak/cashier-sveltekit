/**
 * Which account groups this device shows collapsed. The groups are a shared setting, but this is
 * not part of them. A group is known by its title.
 */
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';

export async function getCollapsedGroups(): Promise<string[]> {
	const saved = await deviceSettings.get<string[]>(DeviceSettingKeys.collapsedAccountGroups);
	return Array.isArray(saved) ? saved : [];
}

export async function setGroupCollapsed(title: string, collapsed: boolean): Promise<void> {
	const others = (await getCollapsedGroups()).filter((t) => t !== title);
	await deviceSettings.set(
		DeviceSettingKeys.collapsedAccountGroups,
		collapsed ? [...others, title] : others
	);
}

/** Keeps a renamed group as it was shown. */
export async function renameCollapsedGroup(from: string, to: string): Promise<void> {
	const wasCollapsed = (await getCollapsedGroups()).includes(from);
	await setGroupCollapsed(from, false);
	await setGroupCollapsed(to, wasCollapsed);
}
