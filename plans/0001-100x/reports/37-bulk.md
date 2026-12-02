# 37 — Multi-select + bulk

Status: done. Branch `wave8/bulk`. All gates green. No app wiring in this
workstream: `src/app.tsx` belongs to workstream 36.

## What shipped

- `src/review/bulk.ts` (165 lines): `Selection`, `BULK_LIMIT`, `togglePath`,
  `selectAll`, `clearSelection`, `isSelected`, `invertSelection`,
  `selectRange`, `bulkMarkReviewed`, `bulkUnmarkReviewed`, `bulkHide`,
  `bulkSend`, `bulkSummary`, `checkBulk`.
- `test/bulk.test.ts` (298 lines, 34 tests).

Semantics the integrator should rely on:

- `Selection.paths` is de-duplicated and ordered. `togglePath` appends and
  removes in place; it never reorders the rest.
- `selectRange(rows, anchor, cursor)` walks `TreeRow[]` render order in either
  direction. It picks `kind: "file"` rows only, crossing directory rows.
  Either unknown endpoint returns `{ paths: [] }`.
- `bulkMarkReviewed` / `bulkUnmarkReviewed` / `bulkHide` return new `Set`s and
  never touch the input set.
- `bulkHide` returns the union of the existing hidden set and the selection.
- `bulkSend` returns queued comments on selected paths, sorted by path, line,
  then id. Sent and detached comments are excluded.
- `bulkSummary(selection, files, comments = [])` returns
  `{ files, loc, comments }`. Unknown selection paths are ignored, duplicate
  paths count once, and `loc` is `additions + deletions`.
- `checkBulk(selection, { force })` returns `{ ok: true, count, paths }` or
  `{ ok: false, reason: "empty" | "too-large", count, message }`. Exactly 500
  unique paths pass; 501 fails unless `force: true`.

## Divergences and limits

1. `bulkSummary` takes comments as an optional third argument. The brief's
   two-argument signature cannot produce its own `comments` count, so the
   two-argument call is still valid and reports `comments: 0`.
2. `bulkSend` sorts by path, line, id rather than preserving input order. The
   sort is deterministic across resends.
3. `checkBulk` is a separate guard. The bulk mutators stay pure and total; the
   app must call `checkBulk` before any of them to enforce empty and 500-file
   limits.
4. `checkBulk` counts de-duplicated paths, so a selection holding the same path
   twice does not trip the limit.
5. `bulkHide` returns a `Set<string>`, not a path array, to match the reviewed
   set math. The app's current hidden state is a `hideReviewed` boolean plus
   `filter.ts`; an arbitrary hidden-path set is new state the integrator must
   add.
6. Keys collide with current bindings: `R` is reload, `S` is send-one, and `H`
   toggles syntax. The brief's `R` / `H` / `S` require remapping or a prefix.
   Not resolved here because `src/ui/keymap.ts` and `src/app.tsx` are outside
   this file set.

## Test names

- `togglePath`: appends a new path and removes an existing one; keeps insertion
  order and does not duplicate.
- `selectAll`: deduplicates while keeping first-seen order; is empty for no
  paths.
- `clearSelection`: returns a new empty selection.
- `isSelected`: reports membership.
- `invertSelection`: returns the universe minus the selection in universe order;
  ignores selected paths outside the universe.
- `selectRange`: selects file rows forwards across directories; selects the same
  files backwards; selects a single file when anchor and cursor match; returns
  empty when either path is unknown; skips directory rows between the endpoints.
- `bulkMarkReviewed`: returns a new set with the selection added; is a no-op for
  an empty selection.
- `bulkUnmarkReviewed`: returns a new set with the selection removed.
- `bulkHide`: merges the selection into the existing hidden set; does not
  duplicate an already hidden path.
- `bulkSend`: returns queued comments in selected files, sorted by path then
  line; ignores sent, detached and unselected paths; returns nothing for an
  empty selection; ignores selected paths with no comments; does not mutate the
  comments array or its order.
- `bulkSummary`: counts selected files, their changed lines and their comments;
  ignores unknown selection paths; counts each selected file once; is all zeroes
  for an empty selection.
- `checkBulk`: accepts an empty-free selection up to the limit; rejects an empty
  selection with a typed reason; rejects one over the limit with a typed reason;
  allows an oversized selection when forced; ignores duplicate paths when
  counting.
- `input immutability`: never mutates a `Selection` or its paths array; never
  mutates the rows passed to `selectRange`.

## Red output

First run, before `src/review/bulk.ts` existed:

```
test/bulk.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/bulk' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w8-bulk/test/bulk.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [74.00ms]
```

Mutation check: changed `next.delete(path)` to `next.add(path)` in
`bulkUnmarkReviewed`.

```
error: expect(received).toEqual(expected)

@@ -1,3 +1,4 @@
  [
+   "src/a.ts",
+   "src/b.ts",
    "src/z.ts",

- Expected  - 0
+ Received  + 2

      at <anonymous> (/Users/afifsohaili/Projects/gitreview/.worktrees/w8-bulk/test/bulk.test.ts:169:23)
(fail) bulkUnmarkReviewed > returns a new set with the selection removed [1.31ms]
 33 pass
 1 fail
```

Restored, suite green again.

## Gates

- `bun run typecheck`: clean, no output after `$ tsc --noEmit`.
- `bun test`: 1206 pass, 0 fail, 5193 expect() calls, 42 files, 4.73 s.
  Baseline was 1172; this workstream adds 34.
- `bun run test/bench/bench.ts --check`: every line `ok`.
  parse 3.79 ms / 40; rows one file 0.21 / 8; row set 22.67 / 60; keystroke
  0.00 / 4; rows + 2 comments 0.07 / 80; maxLineWidth 0.18 / 20; commentIndex
  0.08 / 5; fuzzy 0.41 / 12; tree 0.16 / 10.

## Wiring the integrator must do

1. Add `selection` state in `src/app.tsx`: space or tab toggles the current
   file row with `togglePath`; shift-space or the visual range can call
   `selectRange(tree(), anchorPath, cursorPath())`.
2. `R` runs `checkBulk(selection())` first, then `bulkMarkReviewed`. Remap the
   current `R` reload or move bulk to a prefix; the key is taken.
3. `H` runs `bulkHide` and stores the returned set as a new hidden-path state,
   then filters rows by it. `H` currently toggles syntax.
4. `S` runs `bulkSend(comments(), selection())` and sends that list. `S`
   currently sends one comment.
5. Paint selected rows from `isSelected(selection(), path)` and show
   `bulkSummary(selection(), files(), comments())` in the status line.
6. `src/filter.ts` needs an arbitrary hidden-path filter; the existing
   `applyReviewedFilter` only knows the reviewed set.
