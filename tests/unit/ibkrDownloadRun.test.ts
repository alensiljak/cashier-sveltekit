import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadPendingImport } from '../../src/lib/importers/pendingImport';
import {
	downloadAndReview,
	listSavedReports,
	reviewSavedReport
} from '../../src/lib/downloaders/ibkr/run';
import { DownloadError } from '../../src/lib/downloaders/types';

// OPFS writes canonicalize line endings (CRLF → LF), so the fixture is compared in that form.
const REPORT = readFileSync('tests/data/ibkr/cash-balances.xml', 'utf8').replace(/\r\n?/g, '\n');
const SECRETS = { token: 'TOKEN-12345', queryId: '1' };
const OK_REQUEST =
	'<FlexStatementResponse><Status>Success</Status><ReferenceCode>R</ReferenceCode></FlexStatementResponse>';

function env(...bodies: string[]) {
	const fetch = vi.fn(async () => new Response(bodies.shift() ?? '', { status: 200 }));
	return { fetch, sleep: async () => {} };
}

describe('IBKR download hand-off', () => {
	it('stages the report and opens it for review', async () => {
		const e = env(OK_REQUEST, REPORT);
		const staged = await downloadAndReview(SECRETS, {}, e);
		expect(staged.path).toMatch(/^\.cashier\/downloads\/ibkr\/ibkr-flex-\d{4}-\d{2}-\d{2}\.xml$/);
		const pending = loadPendingImport();
		expect(pending?.importerId).toBe('ibkr');
		expect(pending?.text).toBe(REPORT);
		expect(await listSavedReports()).toHaveLength(1);
	});

	it('rejects text the IBKR importer does not recognise, before staging', async () => {
		sessionStorage.clear();
		const e = env(OK_REQUEST, '<html>login</html>');
		await expect(downloadAndReview(SECRETS, {}, e)).rejects.toThrow(DownloadError);
		expect(loadPendingImport()).toBeNull();
		expect(await listSavedReports()).toHaveLength(0);
	});

	it('reviews a saved report without any network call', async () => {
		const staged = await downloadAndReview(SECRETS, {}, env(OK_REQUEST, REPORT));
		sessionStorage.clear();
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		await reviewSavedReport(staged);
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(loadPendingImport()?.text).toBe(REPORT);
		fetchSpy.mockRestore();
	});
});
