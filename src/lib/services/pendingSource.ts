/**
 * Lets another page open a source directly on `/sync/restore`: set this, then navigate there. The
 * restore page reads and clears it on mount.
 */
import { writable } from 'svelte/store';
import type { SourceInfo } from './source';

export const pendingSource = writable<SourceInfo | null>(null);
