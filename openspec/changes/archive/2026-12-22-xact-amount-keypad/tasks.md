# Tasks

## 1. Extract shared Calculator component

- [x] 1.1 Create `src/lib/components/Calculator.svelte` containing the expression state machine and keypad markup moved from `src/routes/calculator/+page.svelte` (display, digit/operator/parenthesis/percent/sign/backspace/clear inputs, evaluator); expose bindable value/expression and confirm/cancel events. Verify: component renders and compiles standalone (`npm run check` shows no new errors for this file).
- [x] 1.2 Add unit tests for the extracted expression logic (digit entry, operators, parentheses, sign toggle, percent, backspace, evaluation of `12.50*3` = 37.5, invalid expression handling). Verify: `npx vitest run` on the new test file passes.

## 2. Refactor /calculator page onto the shared component

- [x] 2.1 Rewrite `src/routes/calculator/+page.svelte` to render `Calculator.svelte` while preserving the `selectionMetadata` contract exactly (`initialValue` in, result to `selectedId`, FAB confirm, `history.back()`). Verify: `npm run check` passes for the page; manual smoke test of the page still calculates and returns a value in selection mode.
- [x] 2.2 Confirm no other caller of `/calculator` changed behavior (bal-adj, reconcile, budget, favourites, forecast-settings, account groups). Verify: `rg` for `selectionType`/`initialValue` usages shows untouched call sites; user smoke-tests one existing flow (e.g. bal-adj) in the browser.

## 3. Build the AmountKeypad overlay

- [x] 3.1 Create `src/lib/components/AmountKeypad.svelte`: fixed bottom-sheet overlay wrapping `Calculator.svelte` with accept/cancel controls; props `initialValue`, `onConfirm(value)`, `onCancel()`; initializes from `initialValue`. Verify: component compiles; story-free render check via a unit test that mounts it with an initial value.
- [x] 3.2 Add hardware keyboard handling while open: `0-9`, `.`, `,`, `+ - * / ( ) %` map to calculator inputs, `Enter` confirms, `Escape` cancels, `Backspace` deletes; `preventDefault()` on handled keys; focus moves into the overlay on open and back on close. Verify: unit tests dispatching keyboard events confirm each mapping and that cancel leaves the value untouched.
- [x] 3.3 Add accessibility basics: ARIA labels on keypad buttons, `aria-live` on the display. Verify: unit test asserts labels/ live region exist.

## 4. Wire the inline PostingEditor

- [x] 4.1 In `src/lib/components/PostingEditor.svelte`, make the amount input `readonly` with `cursor-pointer` and `onclick` opening `AmountKeypad` (mirroring the Account field); on confirm assign `$xact.postings[index].amount` and call `onAmountChanged`; keep the sign-flip button and currency field unchanged. Verify: `npm run check` passes; unit test mounts the editor, taps the amount field, enters digits, confirms, and asserts the posting amount updated only after confirm.
- [x] 4.2 Verify no layout shift: overlay is `position: fixed` and editor content position is unchanged when open. Verify: browser check via `agent-browser` against `http://localhost:5173/` with demo data (Settings → Demo Data → Load demo data).
- [x] 4.3 Update the e2e helper `addTransaction` (`tests/e2e/fixtures.ts`) to enter amounts via the keypad overlay — Playwright `fill()` throws on read-only inputs. Verify: `npm run check` and oxlint pass; user runs `npm run test:e2e`.

## 5. Wire the advanced posting editor and remove the old round-trip

- [x] 5.1 In `src/routes/postings/editor/+page.svelte`, give the amount field the same read-only + overlay treatment; remove the Calculator button, `openCalculator()`, and the page's `selectionMetadata` return-handling for `selectionType: 'amount'`. Verify: `npm run check` passes; `rg openCalculator` returns nothing.
- [x] 5.2 Check whether `XactEditor.svelte`'s `case 'amount'` in `handleEntitySelection` is now unreachable; remove it if dead, keep it if any caller still needs it. Verify: `rg "selectionType = 'amount'"` shows remaining callers, if any; `npm run check` passes.

## 6. Integration verification

- [x] 6.1 Run the full unit suite for touched areas: `npx vitest run` on all new/updated test files from groups 1-5. Verify: all pass.
- [x] 6.2 Browser walkthrough with demo data: open xact editor, tap amount on a posting, enter `12.50*3` via keypad, confirm → 37.50 committed; reopen, press Escape → unchanged; type on hardware keyboard → works; sign-flip button still flips the committed amount. Verify: each behavior matches the spec scenarios in `specs/xact-editor/spec.md`.

## 7. Review fixes (two independent reviews folded back into this change)

- [x] 7.1 Replace the `new Function` evaluator with a big.js recursive-descent parser (exact decimal math, division rounded to 6 dp via local `.round(6)`, division-by-zero/non-finite → error path, no legacy octal parsing). Verify: calculator tests for `0.1+0.2`→0.3, `10÷3`→3.333333, `5÷0`→Error, `5+010`→15 pass.
- [x] 7.2 Fix leading hardware minus (starts a negative entry on empty) and Enter-always-confirms (except Cancel) in the overlay; ignore Ctrl/Meta/Alt combos. Verify: amountKeypad tests for focused-button Enter, Cancel-Enter, modifier guard, leading minus pass.
- [x] 7.3 Empty entry confirms as blank (`null` → `amount = undefined`); standalone `/calculator` page rejects empty confirm as invalid. Verify: PostingEditor/amountKeypad tests for empty confirm pass.
- [x] 7.4 Backspace edits prefill/result digit-by-digit instead of wiping. Verify: calculator backspace tests pass.
- [x] 7.5 Accessibility: focus trap (Tab cycles in overlay), amount field keyboard-openable (Enter/Space), `readonly` asserted in tests, sign-flip no-op on blank amounts. Verify: focus-trap, keyboard-open, readonly, and blank-sign-flip tests pass.
- [x] 7.6 Small screens: sheet `max-h-[85dvh]` with internal scrolling. Verify: code review + user browser check.
- [x] 7.7 Spec delta amended with scenarios for all of the above (empty confirm, invalid/non-finite, leading minus, Enter behavior, backspace, exact math/DP, result state, a11y, named surfaces, draft wording). Verify: `openspec validate` passes with no warnings.
- [x] 7.8 Artifact hygiene: design.md contradictions fixed (CRDT rationale, byte-for-byte claim, retained/removed), proposal.md outdated claim fixed, help docs updated. Verify: `rg` shows no stale claims.

## Workflow follow-up

- Ask the user to run `npm run verify` (lint, check, unit, e2e) for overall confidence — per project convention the user runs full verification.
- Re-archive the change after the review fixes are verified; the sync recreates the main `openspec/specs/xact-editor/spec.md` from the amended delta.
- File a follow-up change to convert the remaining `/calculator` callers (bal-adj, reconcile, budget, etc.) to the overlay, if desired.
