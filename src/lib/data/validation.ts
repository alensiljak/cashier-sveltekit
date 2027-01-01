import { levenshtein } from '#lib/utils/entityResolution';

export interface ValidationIssue {
	kind: 'error' | 'warning';
	message: string;
}

/** Best rename candidate must share at least this share of its characters with the unknown account. */
const SUGGESTION_MIN_SIMILARITY = 0.8;

/** Suggestion cache per account-list identity; a replaced list (ledger reload) drops its cache to GC. */
const suggestionCaches = new WeakMap<ReadonlySet<string>, Map<string, string | undefined>>();

/**
 * Finds the known account most plausibly meant by an unknown one — the nearest
 * by edit distance, returned only when similar enough to be a rename/move of
 * the same account rather than an unrelated name.
 *
 * Memoized per account-list identity: the suggestion only changes when the
 * ledger's account list does, so repeated checks while editing (each keystroke
 * re-runs the editor's account effect) don't repeat the O(accounts) sweep.
 * Callers must treat the set as immutable — a mutated set would serve stale
 * suggestions; pass a new set when the list changes.
 */
export function suggestAccount(
	account: string,
	knownAccounts: ReadonlySet<string>
): string | undefined {
	let cache = suggestionCaches.get(knownAccounts);
	if (!cache) {
		cache = new Map();
		suggestionCaches.set(knownAccounts, cache);
	}
	if (cache.has(account)) return cache.get(account);
	const suggestion = computeSuggestion(account, knownAccounts);
	cache.set(account, suggestion);
	return suggestion;
}

function computeSuggestion(
	account: string,
	knownAccounts: ReadonlySet<string>
): string | undefined {
	let best: string | undefined;
	let bestDistance = Infinity;
	for (const candidate of knownAccounts) {
		const distance = levenshtein(account, candidate);
		if (distance < bestDistance) {
			bestDistance = distance;
			best = candidate;
		}
	}
	if (best === undefined) return undefined;
	const longest = Math.max(account.length, best.length);
	const similarity = longest === 0 ? 1 : 1 - bestDistance / longest;
	return similarity >= SUGGESTION_MIN_SIMILARITY ? best : undefined;
}

/**
 * Flags posting accounts that are not open in the loaded ledger — typically
 * left behind when an account was renamed or moved in the book (e.g. a
 * scheduled-transaction template still pointing at the old name). Blank
 * accounts are skipped; each unknown account is reported once.
 */
export function unknownAccountIssues(
	postingAccounts: string[],
	knownAccounts: ReadonlySet<string>
): ValidationIssue[] {
	const unknown = [...new Set(postingAccounts.filter((a) => a && !knownAccounts.has(a)))];
	return unknown.map((account) => {
		const suggestion = suggestAccount(account, knownAccounts);
		return {
			kind: 'warning',
			message:
				`Account "${account}" is not open in the ledger (renamed, moved, closed, or never opened)` +
				(suggestion ? ` — did you mean "${suggestion}"?` : '')
		};
	});
}
