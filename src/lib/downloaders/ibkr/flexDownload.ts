/**
 * IBKR Flex Web Service client (port of beans/import/dl_ibkr.py).
 *
 * 1. `SendRequest` returns a reference code for the query.
 * 2. `GetStatement` returns the report, or an error response while it is still being
 *    generated.
 *
 * The token is a query parameter (IBKR offers no header form), so it is part of the
 * proxied URL. Never log these URLs.
 */

import { proxyFetch } from '#lib/services/prices/proxyFetch';
import { DownloadError, type DownloadedReport, type DownloadEnv, type Downloader } from '../types';

const FLEX_URL = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';

/** Days back when no start date is given (as in dl_ibkr.py). */
export const DEFAULT_DAYS_BACK = 60;
/** Wait between the request and the first statement fetch, and between retries. */
export const WAIT_MS = 5000;
/** Fetch attempts while IBKR reports that the statement is not ready. */
export const MAX_ATTEMPTS = 6;
/** "Statement generation in progress"; unconfirmed against a live response (task 2.3). */
export const IN_PROGRESS_CODES = ['1019'];

export interface IbkrFlexSecrets {
	token: string;
	queryId: string;
}

export interface IbkrFlexRange {
	/** yyyy-MM-dd. Defaults to `DEFAULT_DAYS_BACK` days before today. */
	from?: string;
}

function formatDate(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function defaultFrom(today: Date): string {
	const from = new Date(today);
	from.setDate(from.getDate() - DEFAULT_DAYS_BACK);
	return formatDate(from);
}

interface FlexStatus {
	status?: string;
	referenceCode?: string;
	errorCode?: string;
	errorMessage?: string;
}

/** The fields of a `FlexStatementResponse`, or undefined when the text is something else (the report). */
function parseStatusResponse(text: string): FlexStatus | undefined {
	const doc = new DOMParser().parseFromString(text, 'application/xml');
	const root = doc.documentElement;
	if (!root || root.localName !== 'FlexStatementResponse') return undefined;
	const child = (name: string) =>
		root.getElementsByTagName(name)[0]?.textContent?.trim() || undefined;
	return {
		status: child('Status'),
		referenceCode: child('ReferenceCode'),
		errorCode: child('ErrorCode'),
		errorMessage: child('ErrorMessage')
	};
}

function failure(prefix: string, s: FlexStatus): DownloadError {
	const detail = s.errorMessage ?? `status "${s.status ?? 'missing'}"`;
	return new DownloadError(
		`${prefix}: ${detail}${s.errorCode ? ` (code ${s.errorCode})` : ''}`,
		s.errorCode
	);
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
			},
			{ once: true }
		);
	});
}

async function getText(
	fetchFn: NonNullable<DownloadEnv['fetch']>,
	url: string,
	signal?: AbortSignal
): Promise<string> {
	const response = await fetchFn(url, { signal });
	if (!response.ok) {
		// Deliberately without the URL, which holds the token.
		// The proxy's own errors are JSON `{error}` (e.g. "Host not allowed: …"), which tells
		// a stale proxy apart from IBKR refusing the request. Nothing else from the body is shown.
		let reason = '';
		try {
			const body = (await response.json()) as { error?: unknown };
			if (typeof body?.error === 'string') reason = ` (proxy: ${body.error})`;
		} catch {
			// Not a proxy error: the answer came from IBKR.
		}
		throw new DownloadError(`IBKR request failed with HTTP ${response.status}${reason}`);
	}
	return response.text();
}

export async function downloadFlexReport(
	secrets: IbkrFlexSecrets,
	range: IbkrFlexRange = {},
	env: DownloadEnv = {}
): Promise<DownloadedReport> {
	const token = secrets.token.trim();
	const queryId = secrets.queryId.trim();
	if (!token || !queryId) throw new DownloadError('The IBKR Flex token and query ID are required.');

	const fetchFn = env.fetch ?? ((url, init) => proxyFetch(url, init));
	const sleep = env.sleep ?? defaultSleep;
	const today = env.today ?? new Date();
	const from = range.from ?? defaultFrom(today);
	const q = encodeURIComponent(queryId);
	const t = encodeURIComponent(token);

	env.onProgress?.('requesting');
	const requested = parseStatusResponse(
		await getText(fetchFn, `${FLEX_URL}SendRequest?v=3&t=${t}&q=${q}&from=${from}`, env.signal)
	);
	if (!requested) throw new DownloadError('Unexpected response from IBKR to the report request.');
	if (requested.status !== 'Success' || !requested.referenceCode) {
		throw failure('IBKR rejected the report request', requested);
	}
	const ref = encodeURIComponent(requested.referenceCode);

	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		env.onProgress?.('waiting');
		await sleep(WAIT_MS, env.signal);
		env.onProgress?.('downloading');
		const text = await getText(
			fetchFn,
			`${FLEX_URL}GetStatement?v=3&q=${ref}&t=${t}&from=${from}`,
			env.signal
		);
		const status = parseStatusResponse(text);
		if (!status) return { filename: `ibkr-flex-${formatDate(today)}.xml`, text };
		if (status.errorCode && IN_PROGRESS_CODES.includes(status.errorCode)) continue;
		throw failure('IBKR could not provide the report', status);
	}
	throw new DownloadError('IBKR did not finish generating the report in time. Try again shortly.');
}

export const ibkrFlexDownloader: Downloader<IbkrFlexSecrets, IbkrFlexRange> = {
	id: 'ibkr-flex',
	importerId: 'ibkr',
	download: downloadFlexReport
};
