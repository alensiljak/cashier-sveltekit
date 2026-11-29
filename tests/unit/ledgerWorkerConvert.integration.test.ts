/*
    currency-converter.spec.ts's engine-side behavior (e2e:
    tests/e2e/currency-converter.spec.ts): the real ledger worker running
    in-thread (its module just sets `self.onmessage`, which we drive
    directly), seeded with the demo book in the fake OPFS. Pins the worker's
    convert-currency guard: BQL's CONVERT falls back to the unchanged amount
    in the original currency when no price path exists, and the worker must
    turn that into the "No conversion path" error instead of returning it.
*/
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoOpfsTree } from '../helpers/demoLedger';
import { opfsRoot, seedFakeOpfs } from '../helpers/fakeOpfs';

let replies: Array<Record<string, unknown>>;
let onmessage: (e: { data: unknown }) => void;

beforeAll(async () => {
	replies = [];
	const selfAny = self as unknown as { postMessage: (msg: unknown) => void; onmessage: never };
	selfAny.postMessage = (msg: unknown) => {
		replies.push(msg as Record<string, unknown>);
	};
	await import('#lib/workers/ledger.worker');
	onmessage = selfAny.onmessage;
});

beforeEach(() => {
	// tests/setup.ts resets the fake OPFS before every test — re-seed it
	seedFakeOpfs(opfsRoot(), demoOpfsTree());
	replies.length = 0;
});

/** Sends a worker message and waits for its reply (or an error reply). */
async function send(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
	const before = replies.length;
	onmessage({ data: { id: before, ...payload } });
	await vi.waitFor(() => {
		expect(
			replies.slice(before).some((r) => r.type === 'error' || r.type?.toString().endsWith('-done')),
			`a reply for ${JSON.stringify(payload)}`
		).toBe(true);
	});
	return replies
		.slice(before)
		.find((r) => r.type === 'error' || r.type?.toString().endsWith('-done'))!;
}

describe('ledger worker convert-currency over the demo book', () => {
	it('warms up and loads the demo book from OPFS', async () => {
		const warm = await send({ type: 'warmup' });
		expect(warm.type).toBe('warmup-done');

		const load = await send({
			type: 'load',
			mainFileName: 'cashier.bean',
			userBookFilename: 'cashier-demo/book.bean',
			workingSetSource: ''
		});
		expect(load.type).toBe('load-done');
		expect(load.directiveCount).toBeGreaterThan(0);
	});

	it('converts a pair the price table covers (1 VTI ≈ 221 EUR, returns EUR not VTI)', async () => {
		const r = await send({
			type: 'convert-currency',
			amount: 1,
			fromCurrency: 'VTI',
			toCurrency: 'EUR'
		});
		expect(r.type).toBe('convert-currency-done');
		expect(r.currency).toBe('EUR');
		expect(r.number).not.toBe('1');
		expect(parseFloat(String(r.number))).toBeCloseTo(221, 0);
	});

	it('reports no conversion path instead of returning the input unchanged (AUD→EUR island)', async () => {
		const r = await send({
			type: 'convert-currency',
			amount: 100,
			fromCurrency: 'AUD',
			toCurrency: 'EUR'
		});
		expect(r.type).toBe('error');
		expect(String(r.message)).toContain('No conversion path from AUD to EUR');
	});
});
