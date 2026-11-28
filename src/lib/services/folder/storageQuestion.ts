/**
 * What keeps a channel's storage from being used until the user decides. A sync that runs into it
 * posts it here, and the dialog in the root layout shows it. Closing the dialog leaves everything
 * as it is, for the next sync to ask again.
 */
import { writable } from 'svelte/store';
import type { StorageError } from './storage';

export const storageQuestion = writable<StorageError | null>(null);

/** Posts a question. One that is already open stays. */
export function askAboutStorage(error: StorageError): void {
	storageQuestion.update((open) => open ?? error);
}
