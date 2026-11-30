/** What an opened source holds (see `source.ts`, which opens one). */
import type { DataSection } from '#lib/services/backup/write';
import type { BackupSection, FileOrigin } from '#lib/services/backup';
import { sectionsOf, type BackupData, type StoredSetting } from '#lib/services/backup/model';
import type { ScheduledTransaction } from '#lib/data/model';

export type SourceKind = 'file' | 'snapshot' | 'remote' | 'peer';

export interface SourceInfo {
	kind: SourceKind;
	/** As shown: a file's name, "Snapshot from 12 Nov, 14:02", "the S3 bucket", a peer's name. */
	label: string;
	/** Signed-by information; only a file or a snapshot is signed. */
	origin?: FileOrigin;
	/** When the source was made, as far as it says itself; a file or snapshot only. */
	createdAt?: string;
	/** The three sections' raw Yjs state; a section the source does not hold is left out. */
	states: Partial<Record<DataSection, Uint8Array>>;
	/** The shared settings as a list without history (older files). */
	settingsList?: StoredSetting[];
	/** The scheduled transactions as a list without history (older files and snapshots). */
	scxList?: ScheduledTransaction[];
	/**
	 * Everything else a restore of This device and the credentials needs. Only a file or a
	 * snapshot can hold them; remote storage and a peer never do (doc/backup.md#data).
	 */
	full?: BackupData;
	/** How a file chosen by the user was saved. */
	file?: { compressed: boolean; encrypted: boolean; openedWithSecurityKey: boolean };
}

export function holdsSection(source: SourceInfo, section: DataSection): boolean {
	if (source.states[section]) return true;
	if (section === 'settings') return !!source.settingsList;
	return section === 'scx' && !!source.scxList;
}

const DATA_SECTIONS: DataSection[] = ['settings', 'workingSet', 'scx'];

/** All that the source holds and a restore can take, This device and credentials included. */
export function heldSections(source: SourceInfo): BackupSection[] {
	if (!source.full) return DATA_SECTIONS.filter((s) => holdsSection(source, s));
	// An empty settings list is not restored.
	return sectionsOf(source.full).filter((s) => s !== 'settings' || holdsSection(source, s));
}
