# 17 — Side by side + mouse

Status: done. Branch `wave4/side-by-side`.

## What shipped

| File | Lines | What |
|---|---|---|
| `src/ui/view.tsx` | 363 | `pairLines`, `splitRows`, `columnWidths`, `sideBySide`, `wrapLine`, `visibleWhitespace`, `displayWidth`, `SideBySideView` |
| `src/ui/mouse.ts` | 136 | `hitTest`, `hitTestSplit`, `wheelDelta`, `rangeFromDrag`, `mouseHandler` |
| `test/view.test.ts` | 354 | 35 tests |
| `src/app.tsx` | +117 −21 | `ctrl+s`, `W`, mouse down/drag/up/scroll, split branch |

- `ctrl+s` toggles the split diff. The cursor and `top` stay in model-row
  space; `splitRows` carries the original row index on each cell, so comments,
  selection and `dd` keep working.
- `W` toggles wrap. Wrapped rows are capped at 8 with an ellipsis, tabs expand at
  1–8 columns, and continuation rows repeat the original indent.
- Mouse uses the real OpenTUI 0.3.1 API: `onMouseDown` / `onMouseDrag` /
  `onMouseUp` / `onMouseScroll` on the shared row box, which receives bubbled
  events with global `x`/`y`. `renderer.useMouse` defaults to true, so no
  `--no-mouse` flag was needed.
- A click on a tree row selects that file. A click on a diff row moves the
  cursor. The wheel scrolls the viewport and drags start a range selection
  through the existing `selecting` signal.
- Palette commands `split` and `wrap` were added next to `syntax`.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | clean |
| `bun test` | 503 pass, 0 fail, 2,836 expect calls, 23 files |
| `bun run test/bench/bench.ts --check` | all inside budget; parse 3.23 ms / 40, row set 21.82 ms / 60, keystroke 0.00 ms / 4 |
| `./scripts/smoke-herdr.sh` | passed, 18 checks |

## Red output

Before `src/ui/view.tsx` and `src/ui/mouse.ts` existed:

```
test/view.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/view' from '.../test/view.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
```

The first implementation run failed 3 mouse tests because `mouseHandler` read
`x`/`y` from the view instead of the event:

```
(fail) mouseHandler > a tree click dispatches the file path
(fail) mouseHandler > a diff click moves the row
(fail) mouseHandler > a drag dispatches the anchor and the current row
```

Fixed by `hitTest({ ...view, x: event.x, y: event.y })`.

## Tests

`pairLines`: pairs on index; extra deletions; extra additions; mixed context;
empty run.

`sideBySide` / `columnWidths`: 80 / 81 / 120 columns; minimum column at width
10; wide characters count as two columns.

`wrapLine`: fits untouched; wraps at the last space; keeps indent on
continuation; hard-breaks long words; tab width, including the 8-column clamp;
8-row cap with ellipsis; non-positive width returns no rows.

`visibleWhitespace`: trailing spaces and EOL mark; tab to the next tab stop.

`splitRows`: pairs adjacent del/add rows after a hunk header; keeps original row
indexes.

`hitTest`: tree row left of the divider; diff row with `top`; border and
below-viewport are footer; hunk and comment rows.

`hitTestSplit`: left half picks the deletion; right half picks the addition;
`splitStart` offsets the visible row.

`wheelDelta`: up negative, down positive; horizontal zero. `rangeFromDrag`:
reverse drag ordered.

`mouseHandler`: tree click dispatches a path; diff click dispatches the row;
wheel dispatches the delta; drag dispatches anchor and current row; right click
ignored.

## Mutation checks

| Mutation | Test that caught it |
|---|---|
| `hitTest` footer bound `>=` → `>` | `hitTest > the row below the viewport is the footer` |
| `MIN_COLUMN` 8 → 4 | `sideBySide > keeps the minimum column on a narrow terminal` |

Both restored, suite green.

## Divergences

- **Wrap is wired in the split view only.** Single-column wrap needs variable
  row heights (the viewport slices `rows()` by index), so it is not wired.
  `wrapLine` is ready for it.
- **Split rows use plain text.** No syntax tokens or word-run backgrounds in
  the split cells; the component is presentational and the app passes no
  language. Unified mode is unchanged.
- **Horizontal scroll (`h`/`l`, `left`) does not move the split cells.**
- **`top` and `cursor` stay in model-row space.** `splitStart` finds the first
  split row whose last model row is at or past `top`; a pair straddling `top` is
  included. Wheel deltas count model rows, not screen rows.
- **`W` was effectively `w` before this change.** It fell through to
  `toggleWatch`. The brief assigns `W` to wrap, so that is an intentional change
  to a key that had no distinct action.
- **`visibleWhitespace` is not wired.** It ships tested for the whitespace
  workstream; the split cells do not paint marks.
- **`hitTestSplit` is an extra export** beyond the brief: split mode collapses
  del/add into one screen row, so a split-index map is required for correct
  clicks. `hitTest` itself keeps the brief's signature.
- **Split and wrap do not persist.** `state.ts` is not this workstream's file.

## Pre-existing defect found

The file header never repaints its path when the current file changes, with the
keyboard (`]f`) or the mouse. Status and `+/-` counts on the same line do
update. Cause: `Span` in `src/ui/components.tsx` destructures `props`, so
`children` is read once. Not fixed here (file outside this workstream). The
integrator should make `Span` read `props.children` lazily, or have
`components.tsx`'s owner fix it.

## Integrator must wire

1. Add `split` / `wrap` to `src/ui/help-model.ts` so `?` and the footer know
   `ctrl+s` and `W`.
2. Optional: persist `split` and `wrap` once `state.ts` gains fields.
3. Fix the `Span` reactivity defect above so the header path tracks `currentFile`.

## Smoke run

`./scripts/smoke-herdr.sh` passed unchanged (18 checks). Extra manual runs in a
Herdr pane against `HEAD~20`:

- `ctrl+s` painted two columns with a `│` divider and the paired
  `bin/gitreview.ts` hunk: old line 8 on the left, new lines 8–9 on the right.
- `W` wrapped a long import onto a continuation row with the indent kept.
- Mouse press on a tree row switched files (content and footer
  `n/rows` changed), press on a diff row moved the cursor from `1/20` to
  `5/20`, a drag showed the `range` panel at
  `.gitreview/checklist.md:2`, and wheel down scrolled the hunk header off.
- `w` still toggled watch after `W` took wrap; `q` quit to the shell.
