import { describe, expect, it, vi } from 'vitest';
import {
	downloadFlexReport,
	MAX_ATTEMPTS,
	WAIT_MS
} from '../../src/lib/downloaders/ibkr/flexDownload';
import { DownloadError } from '../../src/lib/downloaders/types';

const SECRETS = { token: 'TOKEN-1', queryId: '4242' };
const TODAY = new Date(2026, 11, 6); // 2026-12-06 local

const OK_REQUEST =
	'<FlexStatementResponse timestamp="x"><Status>Success</Status><ReferenceCode>REF9</ReferenceCode></FlexStatementResponse>';
const IN_PROGRESS =
	'<FlexStatementResponse><Status>Warn</Status><ErrorCode>1019</ErrorCode><ErrorMessage>Statement generation in progress. Please try again shortly.</ErrorMessage></FlexStatementResponse>';
const REPORT = '<FlexQueryResponse queryName="q"><FlexStatements count="1"/></FlexQueryResponse>';

function xml(text: string, status = 200): Response {
	return new Response(text, { status, headers: { 'content-type': 'text/xml' } });
}

/** Answers each call in turn and records the URLs. */
function script(...responses: (string | Response)[]) {
	const urls: string[] = [];
	const fetch = vi.fn(async (url: string) => {
		urls.push(url);
		const next = responses.shift();
		if (next === undefined) throw new Error('unexpected request');
		return typeof next === 'string' ? xml(next) : next;
	});
	return { urls, fetch };
}

const sleep = vi.fn(async () => {});

describe('downloadFlexReport', () => {
	it('requests, waits, then returns the report', async () => {
		const { urls, fetch } = script(OK_REQUEST, REPORT);
		const stages: string[] = [];
		const result = await downloadFlexReport(
			SECRETS,
			{},
			{ fetch, sleep, today: TODAY, onProgress: (s) => stages.push(s) }
		);

		expect(result).toEqual({ filename: 'ibkr-flex-2026-12-06.xml', text: REPORT });
		expect(urls[0]).toContain('/SendRequest?v=3&t=TOKEN-1&q=4242&from=2026-10-07');
		expect(urls[1]).toContain('/GetStatement?v=3&q=REF9&t=TOKEN-1&from=2026-10-07');
		expect(sleep).toHaveBeenCalledWith(WAIT_MS, undefined);
		expect(stages).toEqual(['requesting', 'waiting', 'downloading']);
	});

	it('uses a custom start date', async () => {
		const { urls, fetch } = script(OK_REQUEST, REPORT);
		await downloadFlexReport(SECRETS, { from: '2026-01-15' }, { fetch, sleep, today: TODAY });
		expect(urls[0]).toContain('&from=2026-01-15');
		expect(urls[1]).toContain('&from=2026-01-15');
	});

	it('encodes the token and query id', async () => {
		const { urls, fetch } = script(OK_REQUEST, REPORT);
		await downloadFlexReport({ token: 'a b&c', queryId: '1/2' }, {}, { fetch, sleep });
		expect(urls[0]).toContain('t=a%20b%26c&q=1%2F2');
	});

	it('shows IBKR code and message when the request is rejected', async () => {
		const { fetch } = script(
			'<FlexStatementResponse><Status>Fail</Status><ErrorCode>1015</ErrorCode><ErrorMessage>Token is invalid.</ErrorMessage></FlexStatementResponse>'
		);
		const error = await downloadFlexReport(SECRETS, {}, { fetch, sleep }).catch((e) => e);
		expect(error).toBeInstanceOf(DownloadError);
		expect(error.message).toContain('Token is invalid.');
		expect(error.message).toContain('1015');
		expect(error.code).toBe('1015');
	});

	it('treats a status other than Success as a failure even without an error code', async () => {
		const { fetch } = script(
			'<FlexStatementResponse><Status>Warn</Status><ReferenceCode>R</ReferenceCode></FlexStatementResponse>'
		);
		await expect(downloadFlexReport(SECRETS, {}, { fetch, sleep })).rejects.toThrow(/Warn/);
	});

	it('retries while the statement is in progress, then succeeds', async () => {
		const { fetch } = script(OK_REQUEST, IN_PROGRESS, IN_PROGRESS, REPORT);
		const result = await downloadFlexReport(SECRETS, {}, { fetch, sleep: vi.fn(async () => {}) });
		expect(result.text).toBe(REPORT);
		expect(fetch).toHaveBeenCalledTimes(4);
	});

	it('gives up after the attempt cap', async () => {
		const { fetch } = script(OK_REQUEST, ...Array(MAX_ATTEMPTS).fill(IN_PROGRESS));
		await expect(downloadFlexReport(SECRETS, {}, { fetch, sleep })).rejects.toThrow(/in time/);
		expect(fetch).toHaveBeenCalledTimes(1 + MAX_ATTEMPTS);
	});

	it('fails at once on any other statement error', async () => {
		const { fetch } = script(
			OK_REQUEST,
			'<FlexStatementResponse><Status>Fail</Status><ErrorCode>1012</ErrorCode><ErrorMessage>Token has expired.</ErrorMessage></FlexStatementResponse>'
		);
		await expect(downloadFlexReport(SECRETS, {}, { fetch, sleep })).rejects.toThrow(
			/Token has expired.*1012/
		);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('rejects a response that is not a FlexStatementResponse to the request', async () => {
		const { fetch } = script('<html>nope</html>');
		await expect(downloadFlexReport(SECRETS, {}, { fetch, sleep })).rejects.toThrow(/Unexpected/);
	});

	it('reports HTTP errors without the URL (it holds the token)', async () => {
		const { fetch } = script(xml('', 503));
		const error = await downloadFlexReport(SECRETS, {}, { fetch, sleep }).catch((e) => e);
		expect(error.message).toContain('503');
		expect(error.message).not.toContain('TOKEN-1');
	});

	it('requires a token and query id before any request', async () => {
		const { fetch } = script();
		await expect(
			downloadFlexReport({ token: ' ', queryId: '1' }, {}, { fetch, sleep })
		).rejects.toThrow(/required/);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('stops when aborted and fetches nothing more', async () => {
		const controller = new AbortController();
		const { fetch } = script(OK_REQUEST, REPORT);
		const abortingSleep = async (_ms: number, signal?: AbortSignal) => {
			controller.abort();
			if (signal?.aborted) throw signal.reason;
		};
		await expect(
			downloadFlexReport(SECRETS, {}, { fetch, sleep: abortingSleep, signal: controller.signal })
		).rejects.toBeTruthy();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('tells a proxy refusal apart from an IBKR one', async () => {
		const proxy = new Response('{"error":"Host not allowed: ndcdyn.interactivebrokers.com"}', {
			status: 403,
			headers: { 'content-type': 'application/json' }
		});
		const a = await downloadFlexReport(SECRETS, {}, { fetch: script(proxy).fetch, sleep }).catch(
			(e) => e
		);
		expect(a.message).toContain('HTTP 403 (proxy: Host not allowed');
		const b = await downloadFlexReport(
			SECRETS,
			{},
			{ fetch: script(new Response('<html>Forbidden</html>', { status: 403 })).fetch, sleep }
		).catch((e) => e);
		expect(b.message).toBe('IBKR request failed with HTTP 403');
	});
});
