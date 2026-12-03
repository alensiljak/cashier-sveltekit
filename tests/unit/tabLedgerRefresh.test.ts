import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAB_ORIGIN } from '#lib/storage/crdtDocStore';
import { refreshLedgerOnTabUpdate } from '#lib/services/tabLedgerRefresh';

type Handler = (update: Uint8Array, origin: unknown) => void;

function fakeStore() {
	let handler: Handler | undefined;
	return {
		onUpdate(h: Handler) {
			handler = h;
			return () => {
				handler = undefined;
			};
		},
		emit(origin: unknown) {
			handler?.(new Uint8Array(), origin);
		}
	};
}

describe('refreshLedgerOnTabUpdate', () => {
	afterEach(() => vi.useRealTimers());

	it('reloads once, debounced, for updates from another tab', async () => {
		vi.useFakeTimers();
		const store = fakeStore();
		const reload = vi.fn().mockResolvedValue(undefined);
		refreshLedgerOnTabUpdate(store, reload, 400);

		store.emit(TAB_ORIGIN);
		await vi.advanceTimersByTimeAsync(200);
		store.emit(TAB_ORIGIN);
		await vi.advanceTimersByTimeAsync(399);
		expect(reload).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('ignores local updates', async () => {
		vi.useFakeTimers();
		const store = fakeStore();
		const reload = vi.fn().mockResolvedValue(undefined);
		refreshLedgerOnTabUpdate(store, reload, 400);

		store.emit(undefined);
		store.emit('other');
		await vi.advanceTimersByTimeAsync(1000);
		expect(reload).not.toHaveBeenCalled();
	});

	it('stops and cancels a pending reload when unsubscribed', async () => {
		vi.useFakeTimers();
		const store = fakeStore();
		const reload = vi.fn().mockResolvedValue(undefined);
		const stop = refreshLedgerOnTabUpdate(store, reload, 400);

		store.emit(TAB_ORIGIN);
		stop();
		await vi.advanceTimersByTimeAsync(1000);
		expect(reload).not.toHaveBeenCalled();
	});
});
