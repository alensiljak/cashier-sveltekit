/** The history's settings, which the devices share (doc/backup.md#history). */
import { SettingKeys, settings } from '#lib/settings';

export interface HistoryOptions {
	/** Whether automatic snapshots are made. */
	automatic: boolean;
	/** Whether safety snapshots are made. */
	safety: boolean;
	/** Changed records that make an automatic snapshot due. */
	changes: number;
	/** Age of the latest snapshot, in days, from which any change makes one due. */
	days: number;
	/** Snapshots each device keeps, apart from those marked Keep. */
	limit: number;
}

export const DEFAULT_HISTORY_OPTIONS: HistoryOptions = {
	automatic: true,
	safety: true,
	changes: 30,
	days: 7,
	limit: 20
};

const KEYS = {
	automatic: SettingKeys.historyAutomatic,
	safety: SettingKeys.historySafety,
	changes: SettingKeys.historyChanges,
	days: SettingKeys.historyDays,
	limit: SettingKeys.historyLimit
} as const;

const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

/** At least 1: a limit of 0 would remove a snapshot as soon as it is made. */
const count = (value: unknown, fallback: number) =>
	typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : fallback;

export async function loadHistoryOptions(): Promise<HistoryOptions> {
	const [automatic, safety, changes, days, limit] = await Promise.all(
		[KEYS.automatic, KEYS.safety, KEYS.changes, KEYS.days, KEYS.limit].map((key) =>
			settings.get<unknown>(key)
		)
	);
	const defaults = DEFAULT_HISTORY_OPTIONS;
	return {
		automatic: flag(automatic, defaults.automatic),
		safety: flag(safety, defaults.safety),
		changes: count(changes, defaults.changes),
		days: count(days, defaults.days),
		limit: count(limit, defaults.limit)
	};
}

export async function setHistoryOption<K extends keyof HistoryOptions>(
	option: K,
	value: HistoryOptions[K]
): Promise<void> {
	await settings.set(KEYS[option], value);
}
