import { goto } from '$app/navigation';

export type ReportUrlState = Record<string, string | null | undefined>;

/** Build query params from a state object, skipping empty/undefined values (insertion order kept). */
export function buildReportParams(state: ReportUrlState): URLSearchParams {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(state)) {
		if (value !== undefined && value !== null && value !== '') params.set(key, value);
	}
	return params;
}

/** True when two query strings (with or without leading "?") hold the same params. */
export function sameQuery(a: string, b: string): boolean {
	const norm = (s: string) => [...new URLSearchParams(s)].map(([k, v]) => `${k}=${v}`).sort();
	const x = norm(a);
	const y = norm(b);
	return x.length === y.length && x.every((v, i) => v === y[i]);
}

/**
 * Write report selection state into the current history entry's query string.
 *
 * Deliberately a real (non-shallow) `goto` with `replaceState`: a shallow navigation keeps the
 * entry's original `pageUrl` in history metadata, and on Back SvelteKit navigates to that
 * original (param-less) URL, so the state was lost after a drill-down. A real replace updates
 * the entry's URL itself. Same route, so the component is not remounted.
 *
 * Safe to call from effects/onMount: skips when the URL is unchanged and swallows errors from
 * calls that happen before the router has started.
 */
export async function writeReportState(state: ReportUrlState): Promise<void> {
	if (typeof location === 'undefined') return;
	const params = buildReportParams(state);
	if (sameQuery(location.search, params.toString())) return;
	try {
		// `reset` defaults to false for same-page navigations only when shallow; be explicit.
		await goto(`${location.pathname}?${params}`, { replace: true, reset: false });
	} catch {
		// Router not started yet; the next selection change writes the state.
	}
}

/**
 * Like writeReportState, but pushes a NEW history entry, so Back returns to the previous state.
 * For steps the user would think of as "going somewhere" (e.g. drilling into a category) as
 * opposed to adjusting the current view. Same route, so the component is not remounted; pages
 * that use this should read the pushed params reactively from `page.url`.
 */
export async function pushReportState(state: ReportUrlState): Promise<void> {
	if (typeof location === 'undefined') return;
	const params = buildReportParams(state);
	if (sameQuery(location.search, params.toString())) return;
	try {
		await goto(`${location.pathname}?${params}`, { replace: false, reset: false });
	} catch {
		// Router not started yet; nothing to push onto.
	}
}

/** Drill path <-> URL value. Account names contain ":" but never "|". */
export function encodeDrillPath(path: string[]): string | undefined {
	return path.length > 0 ? path.join('|') : undefined;
}

export function decodeDrillPath(value: string | null | undefined): string[] {
	return value ? value.split('|').filter(Boolean) : [];
}
