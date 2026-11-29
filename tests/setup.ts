/**
 * Vitest global setup — runs once per test file before its imports execute
 * side effects.
 *
 * Three browser/library things the codebase relies on at module-load time
 * don't exist (or don't perform) in Vitest's Node/jsdom environment, so we
 * stub them here rather than special-casing test mode in production code:
 *
 * 1. `Worker` — LedgerWorkerClient spawns a real Worker in its constructor.
 *    Tests that only need the class to exist (not actually run the worker)
 *    get a no-op stub.
 * 2. WASM asset fetch — `@rustledger/wasm` inits via `fetch(wasmUrl)`. Vite's
 *    `?url` import resolves to an absolute filesystem-style path that isn't a
 *    valid URL for Node's fetch. We intercept `.wasm` requests and serve the
 *    real bytes from disk so WASM-dependent tests exercise the actual parser
 *    instead of being skipped or mocked away.
 * 3. `indexedDB` — Dexie-backed modules (db.ts) call `indexedDB.open(...)` at
 *    construction time; jsdom doesn't implement IndexedDB at all.
 *    `fake-indexeddb/auto` installs a real (in-memory) IndexedDB implementation
 *    on the global scope so Dexie-backed code runs against actual IndexedDB
 *    semantics instead of being mocked away.
 * 4. OPFS — jsdom has no `navigator.storage.getDirectory`. `tests/helpers/fakeOpfs.ts`
 *    installs an in-memory handle tree, reset to empty before every test, so
 *    opfslib and friends run against real handle semantics. Seed or inspect via
 *    `opfsRoot()` / `seedFakeOpfs()` / `setOpfsRoot()` from that helper.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, vi } from 'vitest';
import { installFakeOpfs, resetFakeOpfs } from './helpers/fakeOpfs';

installFakeOpfs();
beforeEach(() => {
	resetFakeOpfs();
});

class NoopWorker {
	onmessage: ((e: MessageEvent) => void) | null = null;
	onerror: ((e: ErrorEvent) => void) | null = null;
	postMessage(): void {}
	terminate(): void {}
	addEventListener(): void {}
	removeEventListener(): void {}
}

if (typeof globalThis.Worker === 'undefined') {
	// @ts-expect-error - test stub, not a full Worker implementation
	globalThis.Worker = NoopWorker;
}

const realFetch = globalThis.fetch?.bind(globalThis);

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
	const url = typeof input === 'string' ? input : input.toString();
	if (url.endsWith('.wasm')) {
		// Vite's `?url` import gives us a path like
		// "/node_modules/@rustledger/wasm/rustledger_wasm_bg.wasm" — resolve it
		// against the project root and read the real binary from disk.
		const relative = url.replace(/^\/+/, '').replace(/^@fs\//, '');
		const absolute = path.isAbsolute(relative) ? relative : path.join(process.cwd(), relative);
		const bytes = await readFile(absolute);
		return new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } });
	}
	if (!realFetch) throw new Error(`fetch() unavailable in test env for: ${url}`);
	return realFetch(input, init);
}) as typeof fetch;

vi.stubGlobal('fetch', globalThis.fetch);
