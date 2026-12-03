# Live sync between browser tabs

## Status (2026-12-03)

- Steps 1–6 implemented (targeted unit tests pass). Only the manual two-tab check (step 7) remains; move this doc to `completed-projects/` after it passes.

## Goal

Every open tab of the same instance is a live view of the same data: a transaction entered (or a sync merged) in one tab appears in the journal, reports and ledger of the other tabs without a reload. Keep the current guarantees: the CRDT merge stays the source of truth, and no two tabs write the same OPFS file or run a sync concurrently.

## Findings

- Only `CrdtSettingsStore` joins tabs: `joinTabs()` relays Yjs updates over a `BroadcastChannel` named `cashier-store:${dbName}` with origin `TAB_ORIGIN` (`src/lib/storage/crdtSettingsStore.ts:65-95`). The `CrdtDocStore` base — and so the working-set and scheduled-xact stores — has no tab channel, and y-indexeddb 9.0.12 has no built-in cross-tab broadcast. Result today: tab B is stale until it reloads (no data loss; updates append to the same IndexedDB and merge on load).
- Each tab runs its own ledger worker (`new Worker` in `src/lib/services/ledgerWorkerClient.ts:60`); `reloadLedgerFromOpfs()` is manual and per-tab, and `syncHub.onMerged` reloads only the tab that ran the sync.
- OPFS writes (`opfsBackend.writeFile`, `utils/opfslib.ts` `openWrite`, worker `opfsSaveBinary`) and sync runs (`syncHub` `busy` is per-tab; each tab runs its own upload queue) have no cross-tab lock. Web Locks are already the app's tool for this (`utils/appTabs.ts`, `services/history/history.ts`, `services/sharedFiles.ts`); destroy is already guarded via `otherTabsOpen()` in `DestroyStoreDialog.svelte`.
- Test pattern for two "tabs" in one process already exists: `tests/unit/crdtSettingsStore.test.ts:147` creates a second store instance and `vi.waitFor`s the value (BroadcastChannel works under fake-indexeddb/Node).

## Implementation steps

1. ✅ Move `joinTabs()` / `TAB_ORIGIN` from `CrdtSettingsStore` up into `CrdtDocStore`, so xacts, scx and settings all relay updates between tabs (channel per `dbName`; on update, post unless origin is `TAB_ORIGIN`; on message, `await ready()` then `Y.applyUpdate(doc, data, TAB_ORIGIN)`). `CrdtSettingsStore` drops its own copy and keeps its `close()`.
2. ✅ Route tab-received updates through the same path as `merge()` so local subscribers (`subscribe()`, history watcher, upload queue) fire in the receiving tab. Done by feeding the channel message into `importState` with `TAB_ORIGIN`: serialized with the tab's own writes, reset checks/adopt included, `flush()` commits, and the upload queue is scheduled. `TAB_ORIGIN` keeps the update out of the receiving tab's delta-sync outbox, so nothing is uploaded twice.
3. ✅ Ledger refresh in receiving tabs: on an xact/scx update with `TAB_ORIGIN`, debounce 400 ms and re-run `reloadLedgerFromOpfs()`. `services/tabLedgerRefresh.ts` (`refreshLedgerOnTabUpdate`) is wired once per store from `xactStoreRegistry` / `scxStoreRegistry` — not per page — so reports and lists update everywhere.
4. ✅ OPFS change notice (`services/opfsChangeNotice.ts`, posted from `opfslib` write/delete paths, listener started in `+layout.svelte`; `deleteDirectory` does not notify): when a tab writes or deletes `.bean` files (source-editor save, import, sync pull), post a `cashier-opfs-changed` BroadcastChannel message; other tabs re-run `recheckOpfsStale()` and show the existing stale indicator (no auto-reload — the other tab may hold unsaved editor text).
5. ✅ Cross-tab mutex (`utils/webLock.ts`; `syncHub` locks per channel, `opfslib` writes lock per path, wait toast from `sync/hub.ts`; not locked: `opfsBackend.writeFile`, worker `opfsSaveBinary`, `opfsExport.ts`, opfs sync page): wrap sync runs (`syncHub`) and OPFS file write sessions in a Web Lock (pattern from `sharedFiles.ts`), so two tabs cannot sync or save the same file at once.
6. ✅ Tests (xact/scx two-instance, tabLedgerRefresh, opfsChangeNotice, webLock + syncHub): extend the two-instance pattern to `CrdtXactStore`/`CrdtScxStore` (update in instance A appears in B via `vi.waitFor`); the ledger-refresh hook fires on a `TAB_ORIGIN` update; the lock serializes concurrent syncs. Targeted run: `npm run test:unit -- tests/unit/crdtXactStore.test.ts tests/unit/crdtSettingsStore.test.ts …`. `npm run verify` stays with the user.
7. Manual check on the dev server: two tabs — add a transaction in one, it appears in the other's journal and reports without reload; saving the same file from both tabs is serialized with a notice.

## Follow-up (not in this change)

- PWA update currently reloads every open tab (`pwaUpdate.ts` `controllerchange` → `location.reload()`); consider asking first when another tab has unsaved editor text.
- Optionally replace the stale indicator in step 4 with a full ledger auto-reload on OPFS changes from other tabs.

## Open questions

- Eager tab-join per store (cheap, matches settings today) vs. lazy join only when a page subscribes — start eager.
- Exact debounce for the ledger reload in step 3; 300–500 ms matches the upload queue's `REFRESH_DELAY_MS` pattern.
