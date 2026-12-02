# Partial — memory unload executes

Status: complete, gates green, one commit on `partials/memory`.
Branch: `partials/memory`.
Worktree: `/Users/afifsohaili/Projects/gitreview/.worktrees/p-memory`.
Commit: `perf(cache): enforce a memory budget and evict by file` (the commit
that carries this report).

## The gap this closes

The wiring audit listed "memory unload plan (report only)". `planUnload`
computed paths and `LruMap` existed, but nothing ran: `createRowCache` used the
fixed `ROW_LIMIT = 256` / `PAIR_LIMIT = 4000` counters, no byte total was
tracked, `stats()` returned only counts, and the status line always passed
`rowBytes: 0`.

This partial makes the plan executable. Nothing is wired into `src/app.tsx`
here; the one-line integration call is at the end.

## What shipped

### `src/review/model.ts`

- `createRowCache(options?: { rowBudgetBytes?: number; pairLimit?: number })`.
- `DEFAULT_ROW_BUDGET_BYTES = 64 * 1024 * 1024`, `MIN_ROW_BUDGET_BYTES = 1 MB`.
- Every row insert measures the array with `estimateRowsBytes` and adds it to a
  running `rowsBytes`. `enforceRowBudget` drops the oldest (least recently used)
  entries until `rowsBytes <= budgetBytes`.
- A hit still deletes and re-inserts the key, so recency order is real LRU and
  the returned array keeps its identity.
- At least one entry is always kept, so a row set larger than the whole budget
  can still render the current file. The cache never evicts to zero rows.
- Pairs are measured with `estimatePairBytes`, tracked in `pairsBytes`, and
  bounded by `pairLimit` entries (default 4000, validated as a positive
  integer). A `pairLimit` below one throws `pair limit must be a positive
  integer, got N`.
- `stats()` is now `{ rows, pairs, rowsBytes, pairsBytes }`.
- `evictExcept(paths)` drops every cached row key whose path is not in `paths`.
  The path is recovered from the row key prefix before the first `\u0000`, so no
  second index is needed.
- `setBudget(bytes)` clamps non-finite and sub-1 MB values to
  `MIN_ROW_BUDGET_BYTES`, enforces the new budget immediately, and returns the
  clamped value.
- `clear()` resets both maps, both byte counters and the weak memo maps. The
  budget and pair limit survive `clear()`.

### `src/review/memory.ts`

- `estimatePairBytes(pair)` — the row estimator's run cost, exposed for the
  pair cache.
- `rowBudgetFor(files, { totalBudgetBytes })` returns
  `{ totalBytes, fileBytes, rowBytes }`. Parsed files take their measured
  estimate; rows get the remainder, floored at zero. A negative or non-finite
  total becomes zero.
- `formatMemory(report)` renders one line using `formatBytes` and
  `formatRatio`:
  `memory 1.1 KB · 29% of 4.0 KB · rows 1.0 KB · 1 file`, with
  `· over by 24.0 MB` appended when the report is over budget.

## Tests added

`test/model.test.ts`:

- `the cache stays bounded by bytes and clear empties it` (300 files stay under
  the default 64 MB; 10,001 lines bound the pair cache; `clear` zeroes both
  byte totals)
- `a custom pair limit bounds the pair cache`
- `budgeted row cache > a tiny budget evicts by bytes`
- `budgeted row cache > evicts the least recently used entry and keeps the touched one`
- `budgeted row cache > evictExcept keeps the current file and drops the rest`
- `budgeted row cache > stats reports the estimated bytes of rows and pairs`
- `budgeted row cache > setBudget clamps to one megabyte and evicts immediately`
- `budgeted row cache > ten thousand inserts stay under the budget`

`test/memory.test.ts`:

- `rowBudgetFor > splits the total between parsed files and rows`
- `rowBudgetFor > files over the total leave zero rows rather than a negative budget`
- `rowBudgetFor > no files gives rows the whole budget`
- `rowBudgetFor > a negative or non-finite total is zero`
- `formatMemory > one line shows used, ratio, budget and rows`
- `formatMemory > an over-budget report ends with the overage`
- `formatMemory > plural files and no rows`

## Red first

Before the implementation, the new tests failed on the missing exports:

```
$ bun test test/model.test.ts test/memory.test.ts
bun test v1.3.14 (0d9b296a)

test/model.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'MIN_ROW_BUDGET_BYTES' not found in module '/Users/afifsohaili/Projects/gitreview/.worktrees/p-memory/src/review/model.ts'.
-------------------------------


test/memory.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'formatMemory' not found in module '/Users/afifsohaili/Projects/gitreview/.worktrees/p-memory/src/review/memory.ts'.
-------------------------------


 0 pass
 2 fail
 2 errors
Ran 2 tests across 2 files. [70.00ms]
```

## Mutation checks

### 1 — eviction disabled

Changed `while (rowsBytes > budgetBytes && rows.size > 1)` to
`while (rowsBytes > budgetBytes * 100 && rows.size > 1)`.

```
(fail) budgeted row cache > a tiny budget evicts by bytes [10.66ms]
(fail) budgeted row cache > evicts the least recently used entry and keeps the touched one [4.24ms]
(fail) budgeted row cache > setBudget clamps to one megabyte and evicts immediately [3.72ms]
(fail) budgeted row cache > ten thousand inserts stay under the budget [157.80ms]
 28 pass
 4 fail
```

Restored; re-ran: 86 pass, 0 fail.

### 2 — LRU recency ignored

Changed the row-cache hit block to `if (hit) return hit` without moving the key
to the newest position.

```
(fail) budgeted row cache > evicts the least recently used entry and keeps the touched one [5.88ms]
 31 pass
 1 fail
```

Restored; re-ran: 1773 pass, 0 fail.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/p-memory`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1773 pass, 0 fail, 7720 expect calls, 60 files.
- `bun run test/bench/bench.ts --check`: exit 0, no budget raised.

| Benchmark | Median | Budget | Detail |
|---|---:|---:|---|
| parse 3.6 MB patch | 3.65 ms | 40 ms | 3.18 MB, 200 files |
| rows: one file with 20 comments | 0.42 ms | 8 ms | 8 hunks |
| row set: every file | 47.27 ms | 60 ms | 200 files |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms | 48,000 lines |
| rows: every file with 2 comments | 0.06 ms | 80 ms | 200 files |
| maxLineWidth: every file | 0.16 ms | 20 ms | 200 files |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms | one pass |
| fuzzy: 1,000 paths, 3 chars | 0.37 ms | 12 ms | rankFiles |
| tree: every file | 0.18 ms | 10 ms | 200 files |

`row set: every file` reads 47 ms here against 21.92 ms in the wave-1 report.
The benchmark calls the uncached `rowsForFile`, which this diff does not touch.
The same workload reads 47.89 ms on `main` and 46.67 ms on the `p-keymap`
worktree at the same time, so the delta is machine load, not this change. The
budget stays at 60 ms.

## Divergences

- The 64 MB row budget is new and the old `ROW_LIMIT = 256` is gone. The old
  test asserted `rows <= 256` after 300 tiny files. Under a byte budget those
  300 files (about 100 KB) all fit, so the test now asserts 300 rows under the
  default budget and a separate test exercises eviction at the 1 MB floor.
- `rowBudgetBytes` is clamped in the constructor too, not only in `setBudget`.
  A cache that cannot hold one row set is useless; both paths share
  `clampBudget`.
- `setBudget` returns the clamped number. The brief named no return, but that
  return is the only way a test (or the app) can observe the clamp without a
  new getter.
- `evictExcept` keeps every cached revision and comment-signature variant for a
  kept path. It evicts by path, not by key.
- Pairs are bounded by entry count only. `rowBudgetBytes` governs rows, and
  `pairsBytes` is reported so the next pass can decide whether pairs need their
  own budget.
- The estimator double-counts runs: `estimateRowsBytes` includes run text and
  `pairsBytes` counts the cached pair again. This is deliberate over-counting
  for a budget, not a byte-exact RSS figure.

## Integrator wiring (exact one line)

On file switch, in `selectFile` in `src/app.tsx`, immediately after
`setCurrentPath(path)`:

```ts
rowCache.evictExcept([path])
```

That is the whole change: the cache drops every row set for another file, and
the newly selected file stays warm. If the app also wants to keep the nearest
neighbours, pass their paths in the same array; the signature is
`evictExcept(paths: string[])`.

Two supporting lines, not the requested file-switch call, when the wiring pass
touches `src/app.tsx`:

- Report row bytes instead of zero:
  `rowBytes: rowCache.stats().rowsBytes` in the existing `memoryReport(...)`
  call.
- Size the cache from the same budget once files are loaded:
  `rowCache.setBudget(rowBudgetFor(allFiles(), { totalBudgetBytes: 512 * 1024 * 1024 }).rowBytes)`.

Commit view and branch-diff switch (`applyReload`, and the "back to the branch
diff" path) call `setAllFiles(next)`; follow it with
`rowCache.evictExcept([currentPath()])`.

## Not done / unverified

- No `src/app.tsx` change, as required. The one-line call above is unverified
  until the integrator applies it.
- No measurement of real RSS. All bytes are estimates from
  `src/review/memory.ts`.
- No unload of parsed `DiffFile` arrays; this partial evicts rendered rows only.
  Re-fetching dropped diff text is still a git/parse seam.
- `rowBudgetFor` and `formatMemory` have no call site yet.
