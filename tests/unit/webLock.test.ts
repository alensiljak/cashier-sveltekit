/*
	Cross-tab mutex: withExclusiveLock and its use by SyncHub.sync. Node has no navigator.locks,
	so a small in-memory LockManager stands in for it.
*/
import { SyncHub } from '#lib/sync/syncHub.svelte';
import type { SyncChannel } from '#lib/sync/channel';
import { setLockWaitNotice, withExclusiveLock } from '#lib/utils/webLock';
import { afterEach, assert, beforeEach, describe, test, vi } from 'vitest';

function fakeLockManager() {
	const tails = new Map<string, Promise<unknown>>();
	const held = new Set<string>();
	return {
		request: async (
			name: string,
			a: unknown,
			b?: (lock: unknown) => Promise<unknown>
		): Promise<unknown> => {
			const opts = (b ? a : {}) as { ifAvailable?: boolean };
			const cb = (b ?? a) as (lock: unknown) => Promise<unknown>;
			if (opts.ifAvailable && held.has(name)) return cb(null);
			const prev = tails.get(name) ?? Promise.resolve();
			const run = prev.then(async () => {
				held.add(name);
				try {
					return await cb({ name });
				} finally {
					held.delete(name);
				}
			});
			tails.set(
				name,
				run.catch(() => undefined)
			);
			if (opts.ifAvailable && !held.has(name)) held.add(name);
			return run;
		}
	};
}

const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

beforeEach(() => {
	Object.defineProperty(globalThis, 'navigator', {
		value: { locks: fakeLockManager() },
		configurable: true
	});
});

afterEach(() => {
	setLockWaitNotice(null);
	if (original) Object.defineProperty(globalThis, 'navigator', original);
	else delete (globalThis as { navigator?: unknown }).navigator;
});

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('withExclusiveLock', () => {
	test('runs tasks for the same name one at a time and notifies the waiter', async () => {
		const log: string[] = [];
		const notices: string[] = [];
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));

		const a = withExclusiveLock('x', async () => {
			log.push('a start');
			await gate;
			log.push('a end');
		});
		await tick();
		const b = withExclusiveLock(
			'x',
			async () => {
				log.push('b start');
			},
			(n) => notices.push(n)
		);
		await tick();
		assert.deepEqual(log, ['a start']);
		assert.deepEqual(notices, ['x']);

		release();
		await Promise.all([a, b]);
		assert.deepEqual(log, ['a start', 'a end', 'b start']);
	});

	test('different names do not block each other, and no notice when free', async () => {
		const notice = vi.fn();
		setLockWaitNotice(notice);
		let release!: () => void;
		const a = withExclusiveLock('one', () => new Promise<void>((r) => (release = r)));
		await tick();
		assert.equal(await withExclusiveLock('two', async () => 42), 42);
		assert.equal(notice.mock.calls.length, 0);
		release();
		await a;
	});

	test('runs unlocked without LockManager', async () => {
		Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
		assert.equal(await withExclusiveLock('x', async () => 'ok'), 'ok');
	});
});

describe('SyncHub.sync', () => {
	test('serializes concurrent syncs of the same channel across hubs (tabs)', async () => {
		const log: string[] = [];
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const channel = (tag: string, wait?: Promise<void>) =>
			({
				id: 'webdav',
				isEnabled: () => true,
				unavailableReason: () => null,
				sync: async () => {
					log.push(`${tag} start`);
					await wait;
					log.push(`${tag} end`);
					return { ok: true, merged: false, decisions: 0, errors: [] };
				}
			}) as unknown as SyncChannel;

		const tabA = new SyncHub([channel('A', gate)]);
		const tabB = new SyncHub([channel('B')]);
		const a = tabA.sync('webdav');
		await tick();
		const b = tabB.sync('webdav');
		await tick();
		assert.deepEqual(log, ['A start']);
		release();
		await Promise.all([a, b]);
		assert.deepEqual(log, ['A start', 'A end', 'B start', 'B end']);
	});
});
