# Design

## Context

- `PostingEditor.svelte` binds `<input type="number">` directly to `$xact.postings[index].amount`. The Account field in the same component is already `readonly` + `onclick` — the established tap-to-select pattern this change extends to amounts.
- `/calculator/+page.svelte` contains a complete expression calculator (digits, decimal, `+ - × ÷`, parentheses, `+/-`, `%`, backspace, clear) with a safe-ish evaluator (regex whitelist + `Function` constructor). It participates in a `selectionMetadata` round-trip: callers set `selectionType: 'amount'` + `postingIndex` + `initialValue`, navigate to `/calculator`, and the page writes the result to `selectedId` before `history.back()`.
- `/postings/editor/+page.svelte` (advanced posting editor) has its own amount input plus a Calculator button that performs this round-trip.
- Other flows (`bal-adj`, `reconcile`, `budget`, `favourites`, `forecast-settings`, account groups) also route through `/calculator` via `selectionMetadata`; their contract must not change.
- The working set is a CRDT document synced across devices — every mutation propagates, which is why keystroke-level updates are unacceptable (see proposal.md).

## Goals / Non-Goals

**Goals:**
- One shared calculator implementation used by both the new keypad overlay and the existing `/calculator` page.
- Amount entry in both posting editors (inline + advanced) via tap-to-open fixed overlay with confirm-to-commit semantics.
- Full hardware keyboard support while the overlay is open.

**Non-Goals:**
- Converting the other `/calculator` callers (`bal-adj`, `reconcile`, `budget`, etc.) to the overlay — deferred to a future change.
- Changing the `selectionMetadata` contract or the `/calculator` page's external behavior.
- Any data model or working-set store changes.
- Replacing the sign-flip button; it stays as-is.

## Decisions

### 1. Extract the calculator into a shared `Calculator.svelte` component
Move the expression state machine (`currentExpression`, `displayValue`, `inputNumber`, `inputOperator`, `inputDecimal`, `toggleSign`, `inputPercent`, `backspace`, `clear`, `evaluateExpression`, `handleEquals`) and the keypad markup from `/calculator/+page.svelte` into `src/lib/components/Calculator.svelte`. The component exposes its current value/expression via bindable props and emits confirm/cancel events. Both the `/calculator` page and the new overlay consume it.

*Alternative considered:* duplicating the logic in the overlay — rejected; two copies of expression-evaluation code would drift. *Also considered:* embedding the existing page in an iframe — rejected; routing and store coupling make it fragile.

### 2. New `AmountKeypad.svelte` overlay component
A fixed bottom-sheet overlay (DaisyUI styling, `position: fixed`, high z-index) wrapping `Calculator.svelte` plus accept/cancel controls. Props: `initialValue`, `onConfirm(value: number)`, `onCancel()`. While open it installs a `keydown` listener mapping hardware keys to the calculator's input functions: `0-9`, `.`, `+ - * / ( ) %` → input functions; `Enter` → confirm; `Escape` → cancel; `Backspace` → backspace. `preventDefault()` on handled keys.

*Alternative considered:* anchored popover next to the field — deferred; bottom sheet is thumb-friendly on mobile (the primary target) and trivially satisfies the no-layout-shift requirement. An anchored variant can be added later for desktop if desired.

### 3. Read-only amount field, matching the Account field pattern
In `PostingEditor.svelte` and `/postings/editor/+page.svelte`, the amount input becomes `readonly` with `cursor-pointer` and `onclick` opening the overlay — identical to the existing Account field. Local component state tracks overlay visibility; `onConfirm` assigns `$xact.postings[index].amount = value` and invokes the existing `onAmountChanged` callback. The overlay initializes from the current amount.

*Alternative considered:* `inputmode="none"` on an editable input — rejected; a read-only field cannot accumulate half-typed states and exactly mirrors the proven Account interaction.

### 4. Commit only on confirm
The overlay keeps its expression state internally; nothing writes to `$xact` until `onConfirm` fires. Rationale: the working set is a synced CRDT document — intermediate keystrokes must never mutate it (spec: "Intermediate keystrokes do not touch the working set").

### 5. `/postings/editor` loses its Calculator button
With the overlay on that page's amount field, the button, `openCalculator()`, and the page's `selectionMetadata` return-handling for `selectionType: 'amount'` are removed. `XactEditor.svelte`'s `case 'amount'` in `handleEntitySelection` is retained for now (see Open Questions).

### 6. `/calculator` page keeps its external contract
The page is refactored to render the extracted `Calculator.svelte` but keeps the `selectionMetadata` round-trip (`initialValue` in, `selectedId` out, FAB + `history.back()`) byte-for-byte behaviorally identical, so `bal-adj`, `reconcile`, `budget` and other callers are unaffected.

## Risks / Trade-offs

- [Custom keypad accessibility] → buttons carry ARIA labels; the calculator display uses `aria-live` so screen readers announce entries; focus moves into the overlay on open and returns to the amount field on close.
- [Locale decimal separators] → the keypad emits `.`; map the hardware `,` key to `.` as well; display formatting stays consistent with the rest of the app. Full locale-aware input is out of scope.
- [Evaluator uses `Function` constructor] → pre-existing in `/calculator`; the regex whitelist is retained unchanged. This change does not weaken it; hardening it is a separate concern.
- [Overlay/page calculator divergence] → mitigated by the single extracted component; any future calculator fix lands in one place.
- [Mobile virtual keyboard appearing anyway] → read-only inputs do not trigger it; verify on iOS/Android during testing.

## Migration Plan

No data migration. Rollout is code-only; rollback is reverting the change's commits. The `/calculator` page contract is unchanged, so no caller migration is needed.

## Open Questions

- Does `XactEditor.svelte`'s `case 'amount'` become dead code once both posting editors use the overlay? Verify during implementation; if so, remove it in this change or file a cleanup task.
- Exact bottom-sheet height/positioning on small screens — implementation detail, defer to coding with a quick visual check in the browser.
