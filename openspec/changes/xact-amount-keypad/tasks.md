# Tasks

## 1. Extract shared Calculator component

- [ ] 1.1 Create `src/lib/components/Calculator.svelte` containing the expression state machine and keypad markup moved from `src/routes/calculator/+page.svelte` (display, digit/operator/parenthesis/percent/sign/backspace/clear inputs, evaluator); expose bindable value/expression and confirm/cancel events. Verify: component renders and compiles standalone (`npm run check` shows no new errors for this file).
- [ ] 1.2 Add unit tests for the extracted expression logic (digit entry, operators, parentheses, sign toggle, percent, backspace, evaluation of `12.50*3` = 37.5, invalid expression handling). Verify: `npx vitest run` on the new test file passes.

## 2. Refactor /calculator page onto the shared component

- [ ] 2.1 Rewrite `src/routes/calculator/+page.svelte` to render `Calculator.svelte` while preserving the `selectionMetadata` contract exactly (`initialValue` in, result to `selectedId`, FAB confirm, `history.back()`). Verify: `npm run check` passes for the page; manual smoke test of the page still calculates and returns a value in selection mode.
- [ ] 2.2 Confirm no other caller of `/calculator` changed behavior (bal-adj, reconcile, budget, favourites, forecast-settings, account groups). Verify: `rg` for `selectionType`/`initialValue` usages shows untouched call sites; user smoke-tests one existing flow (e.g. bal-adj) in the browser.

## 3. Build the AmountKeypad overlay

- [ ] 3.1 Create `src/lib/components/AmountKeypad.svelte`: fixed bottom-sheet overlay wrapping `Calculator.svelte` with accept/cancel controls; props `initialValue`, `onConfirm(value)`, `onCancel()`; initializes from `initialValue`. Verify: component compiles; story-free render check via a unit test that mounts it with an initial value.
- [ ] 3.2 Add hardware keyboard handling while open: `0-9`, `.`, `,`, `+ - * / ( ) %` map to calculator inputs, `Enter` confirms, `Escape` cancels, `Backspace` deletes; `preventDefault()` on handled keys; focus moves into the overlay on open and back on close. Verify: unit tests dispatching keyboard events confirm each mapping and that cancel leaves the value untouched.
- [ ] 3.3 Add accessibility basics: ARIA labels on keypad buttons, `aria-live` on the display. Verify: unit test asserts labels/ live region exist.

## 4. Wire the inline PostingEditor

- [ ] 4.1 In `src/lib/components/PostingEditor.svelte`, make the amount input `readonly` with `cursor-pointer` and `onclick` opening `AmountKeypad` (mirroring the Account field); on confirm assign `$xact.postings[index].amount` and call `onAmountChanged`; keep the sign-flip button and currency field unchanged. Verify: `npm run check` passes; unit test mounts the editor, taps the amount field, enters digits, confirms, and asserts the posting amount updated only after confirm.
- [ ] 4.2 Verify no layout shift: overlay is `position: fixed` and editor content position is unchanged when open. Verify: browser check via `agent-browser` against `http://localhost:5173/` with demo data (Settings → Demo Data → Load demo data).

## 5. Wire the advanced posting editor and remove the old round-trip

- [ ] 5.1 In `src/routes/postings/editor/+page.svelte`, give the amount field the same read-only + overlay treatment; remove the Calculator button, `openCalculator()`, and the page's `selectionMetadata` return-handling for `selectionType: 'amount'`. Verify: `npm run check` passes; `rg openCalculator` returns nothing.
- [ ] 5.2 Check whether `XactEditor.svelte`'s `case 'amount'` in `handleEntitySelection` is now unreachable; remove it if dead, keep it if any caller still needs it. Verify: `rg "selectionType = 'amount'"` shows remaining callers, if any; `npm run check` passes.

## 6. Integration verification

- [ ] 6.1 Run the full unit suite for touched areas: `npx vitest run` on all new/updated test files from groups 1-5. Verify: all pass.
- [ ] 6.2 Browser walkthrough with demo data: open xact editor, tap amount on a posting, enter `12.50*3` via keypad, confirm → 37.50 committed; reopen, press Escape → unchanged; type on hardware keyboard → works; sign-flip button still flips the committed amount. Verify: each behavior matches the spec scenarios in `specs/xact-editor/spec.md`.

## Workflow follow-up

- Ask the user to run `npm run verify` (lint, check, unit, e2e) for overall confidence — per project convention the user runs full verification.
- Archive the change with `openspec archive` after implementation is reviewed; this creates the main `openspec/specs/xact-editor/spec.md`.
- File a follow-up change to convert the remaining `/calculator` callers (bal-adj, reconcile, budget, etc.) to the overlay, if desired.
