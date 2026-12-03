# Filling elided postings with the ledger engine

## Status (2026-12-03)

- **Complete.** `bookXacts()` replaces the JS heuristic; the four call sites await it; `tests/unit/xactBooker.test.ts` covers it. Targeted unit files pass, `npm run check` is clean. `npm run verify` and the manual dev-server check (step 6) are left to the user.
- Origin: a console warning `Multiple currencies detected: EUR USD . Ignoring transaction 2026-12-01 VGEM.DE distribution` from a scheduled-transaction template with a `-2.72 USD @@ 2.44 EUR` posting; a false positive of the removed `calculateEmptyPostingAmounts` heuristic.
- Implementation notes: the booker serializes each transaction with a fixed date and its batch index as the payee, and maps booked directives back by that index, because the engine sorts directives by date. The scx editor (`scx-editor/[[id]]/+page.svelte`) now warns, without blocking the save, when the single elided posting cannot be booked (open question 1).

## Goal

Let the Beancount booking engine compute the amount of an elided posting, instead of the current JS guess. The guess is not only noisy, it is wrong for two common shapes:

- **Costed buys.** `4 BND {71.45 EUR}` plus a blank cash posting: the heuristic picks the only non-blank currency (`BND`), nets `4`, and writes `-4 BND` into `Assets:Investments:Brokerage:Cash-EUR`. The correct amount is `-285.80 EUR`. This shape is in the demo book (`"Vanguard" "Buy BND shares"`).
- **Priced postings.** `-2.72 USD @@ 2.44 EUR` plus a blank EUR posting: the heuristic refuses because it sees two currencies in `posting.currency`, although the weight is entirely in EUR and the posting is fillable (`2.44 EUR`).

## Findings

### Where the empty postings come from

- Working-set transactions are **already booked**: `CrdtXactStore.parse` (`src/lib/storage/crdtXactStore.ts:52-67`) runs `createParsedLedger` over the record's beancount text and maps with `directiveToXact`. `JournalCard` therefore never sees a blank posting — the augmenter is a no-op there.
- Scheduled transactions keep a blank posting, because `CrdtScxStore.put` stores the model as JSON (`toRecord`, `src/lib/storage/crdtScxStore.ts:58-68`, `src/lib/storage/crdtScxRecord.ts:38-44`) with no beancount round trip and no booking.
- `repaymentService` **creates** a blank posting at runtime: it sets the Liabilities posting from the ledger balance and clears the Assets posting explicitly "so XactAugmenter fills it via zero-sum" (`src/lib/services/repaymentService.ts:15-16, 44-51`). Any replacement keeps being needed here.
- `XactAugmenter.adjustAccountBalances` (`src/lib/utils/xactAugmenter.ts:84`) is **dead code**: its only data source, `appService.loadAccountTransactionsFor`, throws `'Load account transactions not implemented yet!'` (`src/lib/services/appService.ts:373-387`). Only unit tests exercise it.

| Call site                                          | Data               | After the change            |
| -------------------------------------------------- | ------------------ | --------------------------- |
| `src/lib/components/JournalCard.svelte:90`         | booked working set | no-op, unchanged output     |
| `src/lib/components/ScheduledXactsCard.svelte:30`  | scx templates      | booked amounts, no warnings |
| `src/routes/scheduled-xacts/+page.svelte:43`       | scx templates      | same                        |
| `src/lib/components/DailyForecastChart.svelte:143` | scx templates      | same                        |
| `XactAugmenter.adjustAccountBalances:109`          | throws upstream    | `await bookXacts`           |

### Which WASM entry point books

Measured in Node against `@rustledger/wasm` (100 identical costed-buy templates; the ad-hoc probe script was deleted, re-run from `node_modules/@rustledger/wasm/rustledger_wasm_bg.wasm` if needed):

| Entry point                 | Books an elided posting?                         | Handle to free              | 100 templates |
| --------------------------- | ------------------------------------------------ | --------------------------- | ------------- |
| `parse()` / `parseSource()` | **no** — returned posting has no `units`         | none                        | 2.2 ms        |
| `parseMultiFile()`          | **yes** — `-285.80 EUR`                          | none                        | 5.9 ms        |
| `new ParsedLedger()`        | yes                                              | one per instance (`free()`) | 29.7 ms       |
| `validateSource()`          | interpolates, but returns only `{valid, errors}` | none                        | 14.7 ms       |

`xactToBeancountText(tx, defaultCurrency)` (`src/lib/utils/xactUtils.ts:13`) always omits `units` for the elided posting or writes an explicit `0`, so it round-trips as intended.

Observed results worth pinning in tests:

| Source                                                       | Result                                                                           |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `Expenses:Dining 30.90 EUR` + blank `Liabilities:CreditCard` | `-30.90 EUR`                                                                     |
| `4 BND {71.45 EUR}` + blank cash posting                     | `-285.80 EUR` (currency comes from the cost)                                     |
| `-2.72 USD @@ 2.44 EUR` + blank EUR posting                  | `2.44 EUR`                                                                       |
| `1.00 USD` + `1.00 EUR` + blank posting                      | the blank posting is **duplicated**, one per currency — not a usable answer      |
| any malformed account name                                   | parse error, `postings: []`; the whole batch returns raw **unbooked** directives |

### Upstream semantics (not a bug)

`crates/rustledger-wasm/src/api.rs` in `rustledger/rustledger`: `parse` calls `rustledger_parser::parse` only, with the comment "no IO, no booking — so `parse` stays as cheap as its name promises". Booking lives in `load_and_book`, used by `validateSource`, `query` and the multi-file pipeline. `parseMultiFile` documents: "sort → synth-plugins → book → regular-plugins, validation excluded … If parsing produced errors, the raw parsed directives are returned instead (the pipeline is not run on a malformed ledger)".

Genuine upstream gap, unrelated to booking: `PostingJson.price` is an `AmountValue` with no `total` flag, so JSON cannot express `@@` versus `@`. `parse()` returns the number as written, booked surfaces return the per-unit equivalent, and both are indistinguishable — hence `extractPriceFromSource` in `src/lib/utils/transactionParser.ts:45-53`.

## Design

### `src/lib/utils/xactBooker.ts` (new)

Owns the WASM dependency, so `xactUtils` stays usable by importers and backup without pulling it in.

```ts
const FILE = 'xacts.bean';

function isBookable(tx: Xact): boolean; // !balanceAssertion, >1 posting, one without amount

/** Copy booked units onto the postings that had none. Copies nothing (returns false) when the
 *  booked directive no longer lines up with the model — posting count differs or an account at
 *  the same index differs. Price, cost, costDate and meta of existing postings are never touched. */
function copyElidedAmounts(tx: Xact, booked: PostingJson[]): boolean;

async function bookOne(tx: Xact): Promise<void>; // createParsedLedger + free() in finally

/** Fill the elided postings of `transactions` (mutated in place, the array is returned). */
export async function bookXacts(transactions: Xact[]): Promise<Xact[]>;
```

`bookXacts` filters `isBookable`, returns early when nothing needs filling, `await ensureInitialized()`, then:

- one target → `bookOne`;
- otherwise one `parseMultiFile({ [FILE]: serialized }, FILE)` call, mapping directives back **positionally** (accounts repeat: two postings on `Assets:Investments:Brokerage:Cash` in the example above);
- if `errors.some((e) => e.phase === 'parse')` or the transaction count differs, fall back to `bookOne` per transaction to isolate the offender.

Deliberate choices:

- **Positional mapping, not account matching** — account names are not unique within a transaction. The index-and-account guard rejects the duplicated-posting case instead of guessing.
- **Never write `price`/`totalPrice` back.** Booking normalizes `@@ 2.44` to the per-unit `0.8970588235294117647058823529`; copying that over `priceAmount` with `totalPrice: false` would change the transaction's meaning on the next save. Only `amount` and `currency` are copied, and only where `amount == null`.
- **No `directiveToXact`** — that path exists for whole-record construction and carries the `@@` recovery heuristic we do not need here.
- **Silent when unfillable** (posting split) — no console warning. Only the "more than one empty posting" case keeps a user-visible `Notifier.warning`, since no engine can resolve it.

### `src/lib/utils/xactAugmenter.ts`

- Delete `calculateEmptyPostingAmounts` and its doc comment (lines 14-75) and the then-unused `Posting` import; add `import { bookXacts } from '#lib/utils/xactBooker'`.
- `calculateXactAmounts` becomes `async`: warn once per transaction that has more than one amount-less posting, then `await bookXacts(xacts)`, then the existing per-xact loop. Returns `Promise<Money[]>`.
- `adjustAccountBalances:109` → `await bookXacts(txs)`.
- `calculateXactAmount` (the Assets/Liabilities display amount) is unchanged.

### Call sites

Each needs `await`, and the enclosing function is already async in every case:

- `JournalCard.svelte:90` — inside `async loadData`.
- `ScheduledXactsCard.svelte:30` — `calculateAmounts()` becomes `async`, awaited in `onMount`.
- `scheduled-xacts/+page.svelte:43` — same.
- `DailyForecastChart.svelte:143` — `await bookXacts(xacts)`, import swap.

### Behaviour changes

- Costed buys fill `-285.80 EUR` instead of `-4 BND`; `@@` transactions fill instead of warning; the "Multiple currencies detected" console warning disappears.
- The loaded `Xact` objects are mutated in place, as today (`repaymentService` relies on reading the filled amount afterwards).
- Cost: one extra WASM parse per render of a card that has scheduled transactions — ~0.06 ms per template.

## Tests

- `tests/unit/xactAugmenter.test.ts` — drop the `calculateEmptyPostingAmounts` describe block (its 10 cases test the heuristic); `calculateXactAmounts` gets `await`. `calculateXactAmount` and `adjustAccountBalances` blocks unchanged.
- `tests/unit/xactBooker.test.ts` (new, `beforeAll(() => ensureInitialized())`, pattern from `tests/unit/transactionParser.test.ts`): the five shapes in the table above, an explicit `0` amount left alone, no blank posting untouched, a `balanceAssertion` record skipped, two postings on one account mapped positionally, and a batch containing one unparseable transaction still booking the others via the fallback.
- `tests/unit/demoBookFlows.integration.test.ts:93` — `await`.
- Targeted run: `npm run test:unit -- tests/unit/xactBooker.test.ts tests/unit/xactAugmenter.test.ts tests/unit/demoBookFlows.integration.test.ts`. `npm run verify` left to the user.

## Implementation steps

1. `src/lib/utils/xactBooker.ts` — new module: `isBookable`, `copyElidedAmounts`, `bookOne`, `bookXacts`.
2. `src/lib/utils/xactAugmenter.ts` — delete `calculateEmptyPostingAmounts` (lines 14-75) and the `Posting` import, make `calculateXactAmounts` async, `await bookXacts` in `adjustAccountBalances`.
3. Four call sites gain `await` (table under Findings); `DailyForecastChart` switches its import to `bookXacts`.
4. Tests: new `tests/unit/xactBooker.test.ts`; drop the heuristic block from `tests/unit/xactAugmenter.test.ts` and await `calculateXactAmounts` there; `await` in `tests/unit/demoBookFlows.integration.test.ts`.
5. Run the targeted unit files. `npm run verify` stays with the user.
6. Manual check on the dev server with a scheduled template shaped like the VGEM one: the console warning is gone, and the Upcoming Transactions card and the forecast show the EUR amount.

## Follow-up (not in this change)

1. **Store scheduled transactions as beancount text** — the long-term fix: `ScxRecord` would hold the text and book on read through the same path as `crdtXactStore`, so `bookXacts` only remains for the repayment path. Costs an `SCX_SCHEMA_VERSION` bump and a v1 reader that converts the stored model via `xactToBeancountText`; also removes the persisted derived `ScheduledTransaction.amount`. Deferred: `bookXacts` is required either way because `repaymentService` re-blanks a posting after load.
2. **`adjustAccountBalances`** — dead code kept only by tests; delete it and its block once `loadAccountTransactionsFor` is either implemented or dropped.
3. **Upstream** — an issue for the missing `@@`/`@` distinction in `PostingJson.price`, which would let `transactionParser` stop re-reading prices from the raw source.

## Open questions

- Should the scx editor's live validation block saving a template the engine cannot book (posting split), or warn? Today `scx-editor/[[id]]/+page.svelte` does not pass `onValidationChange` and saves regardless.
- Should `bookXacts` batch across all call sites on a page (journal card + forecast parse the same templates separately), or is per-call batching enough? Current numbers say per-call is fine.
- `repaymentService` could set both posting amounts itself instead of clearing one for the engine to fill — simpler, but duplicates the weight logic it would otherwise get from booking.
