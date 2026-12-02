# 38 — Outline

Status: done. Branch `wave8/outline`. All gates green. No `src/app.tsx` change.

## What shipped

- `src/ui/outline-model.ts` (194 lines): `OutlineEntry`, `OutlineCell`,
  `OutlineCellKind`, `OutlinePanelProps`, `OutlineRow`, `OUTLINE_LIMIT` (200),
  `OUTLINE_GLYPHS`, `outlineRows`, `outlineScale`, `outlineCells`,
  `nearestEntry`, `entriesWithComments`, `outlineModel`.
- `src/ui/outline.tsx` (37 lines): `OutlinePanel`, a presentational Solid
  component. It owns no state; it paints `outlineModel(props)` rows.
- `test/outline.test.ts` (363 lines, 33 tests).

Boundary behaviour: `outlineRows(rowsForFile(file, comments))` gives one entry
per hunk with its row span, add/remove/comment counts and the function name from
the hunk header. `outlineScale` maps every rendered row to exactly one cell.
`outlineCells` turns entries into a fixed-height column of
`change | comment | both | empty` cells, each carrying the hunk a jump should
land on. `nearestEntry` resolves a row to a hunk. `entriesWithComments` is the
comment-only subset for cycling.

Measured on a synthetic 920-row, 40-hunk file: `outlineRows` 0.014 ms,
`outlineRows` + `outlineCells` at height 120 0.040 ms. Not added to
`test/bench/bench.ts`; that file is outside this brief.

## Divergences and limits

1. Comment cells are per hunk, not per comment row. `OutlineEntry` carries
   `comments` as a count (the brief's shape), so a hunk with comments marks every
   cell it overlaps as `comment`/`both`. At height 120 over 40 hunks each cell is
   narrower than a hunk, so the marker is precise about where the hunk sits, not
   which comment row. Adding comment row positions to the entry would fix it;
   the brief fixed the entry shape.
2. `outlineScale(totalRows, height)` returns `number[]` of length `totalRows`
   (`scale[row] = cell`), not a function. `totalRows <= 0` or `height <= 0`
   returns `[]`.
3. `outlineCells(entries, 0, height)` returns `height` empty cells so the panel
   keeps a fixed block on an empty file. `height <= 0` returns `[]`.
4. Shared cells pick the entry with the most overlapping rows; a tie goes to the
   lower `index`.
5. `functionName` is the text after the closing `@@`, trimmed. A header without
   trailing context gives `""`. Unicode and tabs are preserved.
6. `outlineRows` caps at 200 hunks and finishes counting the 200th hunk before
   it stops. Hunks past 200 are not shown and not counted.
7. Glyphs are `│` change, `•` comment, `┃` both, space empty. All one code
   point wide. There is no ASCII fallback: `resolveGlyphs` in
   `src/ui/theme-detect.ts` has no outline entries and the theme files are
   outside this brief's file set. Shape still differs under `NO_COLOR`.
8. At `width < 2` the cursor column is dropped; the active cell is then carried
   by `active`/background only. `width 0` renders empty rows.

## App wiring (integrator)

`O` toggles the panel. `O` is unused in `src/ui/keymap.ts` (`o` is
`pick-session`); this brief did not allow editing the keymap, so add:

- `keymap.ts`: `{ action: "outline", keys: ["O"], label: "outline", hint: false }`
  plus an `ActionId`. Confirm `actionFor("O")` is free first.
- `app.tsx`:
  - state: `const [outline, setOutline] = createSignal(false)`.
  - toggle on the `outline` action.
  - rows: reuse the current file's existing `rows()` (the same array the diff
    view paints) and `rowsForFile(file, comments)`.
  - entries: `const entries = () => outlineRows(rows())`.
  - active: `nearestEntry(entries(), cursor())?.index ?? -1`.
  - render: `<OutlinePanel entries={entries()} totalRows={rows().length}
    height={viewportHeight()} activeIndex={active()} width={8} />`. Put it in
    the diff area as a right column; the component has no border or title and
    paints exactly `height` text rows of `width` cells.
  - click: `const cell = Math.floor((y - panelTop) * height / ...)` is already
    solved — call `outlineCells(entries(), rows().length, height)[y]`; when
    `index >= 0`, set the cursor to `entries()[cell.index].start`.
  - `enter`: jump to `nearestEntry(entries(), cursor())?.start`.
  - comment cycling: `entriesWithComments(entries())`.
- Optional: add a bench entry for `outlineRows` on the 48k-row set. Measured
  here at 0.014 ms for 920 rows; expect well under 1 ms at 48k.

## Test names

Hunk splitting: one entry per hunk, each spanning its header and lines; counts
adds, removes and comments inside their own hunk; a comment attaches to the hunk
it sits under, not the previous one; caps a huge file at the outline limit and
still finishes the last hunk; reads a unicode function name and a bare header;
an empty row set has no entries; rows before the first hunk are ignored.

Scale: height 1 puts every row in cell 0; height 10 gives 90 rows per cell;
height 100 gives 9 rows per cell; a file shorter than the panel leaves the tail
cells unused; never returns a cell at or past height; an empty file or a
zero-height panel has no mapping.

Cells: marks change, comment, both and empty cells; returns exactly one cell
object per outline row; a non-empty cell points at an entry that overlaps it;
the entry with the most rows wins a shared cell; an empty row set is all empty
cells; a zero-height panel has no cells.

Nearest: returns the entry that contains the row; returns the closest entry
before, between and after; a tied distance picks the earlier entry; nothing to
jump to is null.

Comments subset: keeps only entries that carry a comment; an empty list stays
empty.

Model: matches outlineCells one for one; every glyph is a single code point;
marks only the active entry's cell; every row is exactly the requested width; a
width of one keeps the glyph and drops the cursor column; a width of zero
renders empty rows; an unknown active entry marks nothing.

Panel: is a component that exists without touching app state.

## Red output

First run, before `src/ui/outline-model.ts` existed:

```
test/outline.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/outline-model' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w8-outline/test/outline.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [98.00ms]
```

Second red, after the first implementation, caught the width-0 bug:

```
(fail) outline model > a width of zero renders empty rows [1.54ms]
error: expect(received).toEqual(expected)
  [
-   "",
...
+   "│",
...
 32 pass
 1 fail
 1035 expect() calls
```

Mutation checks:

1. `OUTLINE_LIMIT` 200 → 250: first version of the cap test still passed
   because it built its input from the constant. The test now pins the number
   (`expect(OUTLINE_LIMIT).toBe(200)`, 250 hunks in, 200 out, `end === 399`).
   Re-run after the fix:
   `(fail) outlineRows > caps a huge file at the outline limit and still finishes the last hunk` — 32 pass, 1 fail.
2. `outlineScale` bucket changed to `floor(row * (cells - 1) / total)`:
   `(fail) outlineScale > height 10 gives 90 rows per cell`,
   `(fail) outlineScale > height 100 gives 9 rows per cell`,
   `(fail) outlineScale > a file shorter than the panel leaves the tail cells unused`,
   `(fail) outline model > marks only the active entry's cell` — 29 pass, 4 fail.
   Restored, 33 pass / 0 fail.

## Gates

- `bun run typecheck`: clean, no output.
- `bun test`: 1205 pass, 0 fail, 6186 expect() calls, 42 files (was 1172;
  +33 from this workstream).
- `bun run test/bench/bench.ts --check`: all inside budget.

```
parse 3.6 MB patch                        3.82 ms   40 ms ok  3.18 MB, 200 files
rows: one file with 20 comments           0.20 ms   8 ms  ok  8 hunks
row set: every file                       22.50 ms  60 ms ok  200 files
keystroke: cached rebuild, 48k lines      0.00 ms   4 ms  ok  48000 lines, one file
rows: every file with 2 comments          0.07 ms   80 ms ok  200 files
maxLineWidth: every file                  0.17 ms   20 ms ok  200 files
commentIndex: 2,000 comments              0.08 ms   5 ms  ok  one pass
fuzzy: 1,000 paths, 3 chars               0.38 ms   12 ms ok  rankFiles
tree: every file                          0.16 ms   10 ms ok  200 files
```

## Deliberately not done

- No `src/app.tsx` edit and no keymap entry; both are wiring, listed above.
- No bench entry; `test/bench/bench.ts` is outside the file set.
- No ASCII glyph fallback; the theme modules are outside the file set.
- No click handling inside the component, by design: it is presentational and
  stateless.
