/**
 * The common config defaults: general account-role templates shared by every
 * provider (e.g. one cash account template), the middle layer of account
 * resolution (see ./resolution.ts). Stored as a shared setting, so backed up and
 * synced between devices — templates only, never secrets (see services/backup/rules.ts).
 */
import { settings, SettingKeys } from '#lib/settings';
import type { AccountRole } from './resolution';

/** Account role -> template, e.g. `{ cash: 'Assets:Investments:{broker}:Cash:{currency}' }`. */
export type CommonDefaults = Partial<Record<AccountRole, string>>;

/** The saved common defaults; empty when none were saved yet. */
export async function loadCommonDefaults(): Promise<CommonDefaults> {
	return (await settings.get<CommonDefaults>(SettingKeys.accountResolutionDefaults)) ?? {};
}

export async function saveCommonDefaults(defaults: CommonDefaults): Promise<void> {
	await settings.set(SettingKeys.accountResolutionDefaults, defaults);
}
