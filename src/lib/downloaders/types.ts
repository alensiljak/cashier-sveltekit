/**
 * A downloader fetches a report from a provider and returns its text. It does not save
 * it and never touches the ledger: the caller stages the text and passes it to the
 * importer named by `importerId`, whose review screen is the only way into the ledger.
 */

export interface DownloadedReport {
	/** Suggested file name for staging. */
	filename: string;
	text: string;
}

export type DownloadProgress = 'requesting' | 'waiting' | 'downloading';

/** Everything a downloader needs from its environment, so tests need neither network nor delays. */
export interface DownloadEnv {
	/** Defaults to a fetch through the CORS proxy. */
	fetch?: (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;
	/** Defaults to `setTimeout`. Must reject when the signal aborts. */
	sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
	signal?: AbortSignal;
	onProgress?: (stage: DownloadProgress) => void;
	/** Today's date, for the default range and file names. */
	today?: Date;
}

export interface Downloader<TSecrets, TRange> {
	/** Stable key. */
	readonly id: string;
	/** The importer that parses what this downloader returns. */
	readonly importerId: string;
	download(secrets: TSecrets, range: TRange, env?: DownloadEnv): Promise<DownloadedReport>;
}

/** A provider answered, but with an error; `code` is the provider's own. */
export class DownloadError extends Error {
	constructor(
		message: string,
		readonly code?: string
	) {
		super(message);
		this.name = 'DownloadError';
	}
}
