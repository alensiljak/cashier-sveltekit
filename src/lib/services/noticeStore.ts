/**
 * What the notification bell shows. Kept free of other imports, as every toolbar reads it:
 * NotificationCenter.svelte collects the entries and puts them here.
 */
import { writable } from 'svelte/store';

export const noticeSummary = writable({
	/** How many entries there are; the bell is hidden when there are none. */
	total: 0,
	/** How many of them need the user: the badge. */
	attention: 0,
	/** Something waits to be uploaded: the up arrow. */
	waiting: false
});

/** The list is open. */
export const noticesOpen = writable(false);

/** "Check files" found ledger files that changed since the last load. A reload clears it. */
export const ledgerStale = writable(false);
