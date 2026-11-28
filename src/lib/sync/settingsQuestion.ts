/**
 * The question asked when two separately made documents of the shared settings first meet (see
 * `CrdtSettingsStore.meeting`). A sync that runs into it posts it here, and the dialog in the
 * root layout shows it. Nothing of the settings is synced with that source until it is answered;
 * closing the dialog leaves it for the next sync.
 */
import { writable } from 'svelte/store';
import { loadDisplaySettings } from '#lib/services/displaySettings';
import type { SettingsMeeting } from '#lib/storage/crdtSettingsStore';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';

export interface SettingsQuestion {
	/** Where the other settings are, as shown: "the S3 bucket", or a device's name. */
	source: string;
	meeting: SettingsMeeting;
	/** Transaction origin for the merge (see `CrdtSettingsStore.resolveMeeting`). */
	origin: unknown;
	/** Finishes what was started when the question came up. Without it, the user syncs again. */
	resume?: () => Promise<unknown>;
}

export const settingsQuestion = writable<SettingsQuestion | null>(null);

/** The choices were saved, but what the question had interrupted failed afterwards. */
export class AfterAnswerError extends Error {}

/** Posts a question. One that is already open stays, with the choices made in it. */
export function askAboutSettings(question: SettingsQuestion): void {
	settingsQuestion.update((open) => open ?? question);
}

export async function answerSettingsQuestion(
	{ meeting, origin, resume }: SettingsQuestion,
	takeTheirs: ReadonlySet<string>
): Promise<void> {
	await (await getSettingsStore()).resolveMeeting(meeting, takeTheirs, origin);
	await loadDisplaySettings();
	settingsQuestion.set(null);
	try {
		await resume?.();
	} catch (e) {
		throw new AfterAnswerError(e instanceof Error ? e.message : String(e));
	}
}
