# 28 — Memory budget

Status: complete, gates green, one commit on `wave6/memory`.

Commit: `feat(review): keep the review inside a memory budget` (the commit that
carries this report).

## What shipped

- `src/review/memory.ts` (294 lines), pure and framework-free.
  - `estimateFileBytes(file)` sums a fixed file floor, path bytes, a per-hunk
    floor and header, and a per-line floor and text length. No `JSON.stringify`,
    no traversal of the whole structure, no clock or randomness.
  - `estimateRowsBytes(rows)` does the same for rendered rows: hunk headers,
    line text, word runs, and attached comments.
  - `memoryReport({ files, rowBytes, budgetBytes })` returns
    `{ totalBytes, rowBytes, budgetBytes, files, largest, overBudget, headroom }`.
    `files` keeps input order; `largest` is the top ten heaviest, bytes
    descending then path ascending; `headroom = budgetBytes - totalBytes` and
    goes negative when over.
  - `shouldUnload(report)` and `unloadReason(report)`, the latter returning
    `within 96.0 MB budget` or
    `over budget by 24.0 MB (120.0 MB of 96.0 MB)`.
  - `planUnload(files, { currentPath, keepRecent, budgetBytes, fileBytes })`
    returns the paths to drop, farthest from the current file first. The current
    file and its `keepRecent` nearest neighbours are never dropped. It stops at
    the first path that brings the file bytes inside the budget. Default
    `keepRecent` is 2; `fileBytes` defaults to `estimateFileBytes`.
  - `formatBytes(n)` renders `980 B`, `12.4 MB`, `1.0 KB`, `1.5 GB`, keeps a
    sign for negatives, and returns `n/a` for a non-finite input.
  - `formatRatio(used, budget)` renders `50%`, clamps nothing, returns `n/a`
    when the budget is zero, negative or non-finite.
  - `LruMap<K, V>` and `LruSet<V>`: capacity bound, `get`/`has` hit and miss
    counters, `peek` without counting, `onEvict(value, key)` / `onEvict(value)`,
    `keys`/`values` oldest first, `stats()`, `clear()`. A capacity below one or
    a non-integer capacity throws with the class name and the input.
- `test/memory.test.ts` (424 lines), 47 cases.

### Estimate constants

| Component | Bytes |
|---|---|
| file object floor | 128 |
| hunk floor | 64 |
| line floor | 32 |
| row floor | 48 |
| word run floor | 24 |
| comment floor | 96 |
| path, header, text, quote, note, id | `length * 2` |

The `length * 2` term is the UTF-16 code-unit cost. These are estimates for
ranking and budgeting, not measured RSS.

## Divergences

- The report carries `budgetBytes` and `rowBytes` on top of the shape in the
  brief, so `unloadReason` can format the overage without a second argument.
- `planUnload` budgets **file** bytes only. Row bytes are not per-file; the
  caller must pass `budgetBytes - report.rowBytes` when it wants the whole
  session to fit. This is stated in the integrator section.
- "Nearest neighbour" is index distance in the `files` array, both directions.
  Ties are broken by input index. Drop order is distance descending, then input
  index ascending, so the result is deterministic for a given array.
- An unknown `currentPath` has no current file. Distance becomes
  `files.length - index`, so the last file drops first. No exception, no silent
  no-op.
- `keepRecent` protects the nearest files even when that makes the budget
  unreachable. `planUnload` then returns every droppable path and stops; it
  never drops the current file or a protected neighbour.
- `LruMap.has` counts as a hit or a miss, like `get`; `peek` does neither.
  `clear()` resets the counters because it empties the cache; `delete()` does
  not, and neither calls `onEvict`.
- `formatRatio` returns a bare percentage. The brief named the function but not
  the format; a percent is what the footer can show next to `formatBytes`.
- No RSS call. PLAN's acceptance line says "RSS report", the brief's deliverable
  list does not. `process.memoryUsage().rss` is impure and this module is pure.
  The app owner can sample RSS in the footer next to this report.
- No bench entry. `test/bench/bench.ts` belongs to workstream 02/20; estimating
  200 files is one linear pass.

## Tests

`test/memory.test.ts`, 47 cases.

- `estimateFileBytes > an empty file still has a non-zero floor`
- `estimateFileBytes > the same file estimates the same bytes on every call`
- `estimateFileBytes > more lines estimate more bytes`
- `estimateFileBytes > more hunks estimate more bytes`
- `estimateFileBytes > longer text estimates more bytes than short text`
- `estimateFileBytes > a huge file stays finite and above a megabyte`
- `estimateRowsBytes > no rows estimate zero bytes`
- `estimateRowsBytes > more rows estimate more bytes`
- `estimateRowsBytes > a longer hunk header estimates more bytes`
- `estimateRowsBytes > word runs and comments add bytes to a line row`
- `estimateRowsBytes > a comment row estimates its body and id`
- `memoryReport > an empty diff with no rows totals the row bytes only`
- `memoryReport > totals every file estimate plus the row bytes`
- `memoryReport > largest lists the heaviest files first`
- `memoryReport > ties in largest are ordered by path`
- `memoryReport > headroom is what is left, and negative when over`
- `shouldUnload and unloadReason > under budget does not unload`
- `shouldUnload and unloadReason > over budget names the overage and the total`
- `planUnload > a review under budget drops nothing`
- `planUnload > an empty file list drops nothing`
- `planUnload > drops the farthest files first`
- `planUnload > never drops the current file`
- `planUnload > keeps the nearest neighbours`
- `planUnload > stops as soon as the budget fits`
- `planUnload > uses the supplied byte costs`
- `planUnload > an unknown current path still drops deterministically`
- `planUnload > leaves the input array untouched`
- `formatBytes > plain bytes keep no decimal`
- `formatBytes > kilobytes, megabytes and gigabytes use one decimal`
- `formatBytes > a negative estimate keeps its sign`
- `formatBytes > a non-finite value is not a number`
- `formatRatio > renders a percentage`
- `formatRatio > no budget has no ratio`
- `formatRatio > non-finite inputs have no ratio`
- `LruSet > keeps the most recent value last and evicts the oldest`
- `LruSet > has counts hits and misses and refreshes the entry`
- `LruSet > adding an existing value reports no change and refreshes it`
- `LruSet > delete removes without counting an eviction`
- `LruSet > clear empties the set and resets the counters`
- `LruSet > a capacity below one is rejected`
- `LruMap > get returns a hit and makes the entry newest`
- `LruMap > a miss returns undefined and counts`
- `LruMap > peek reads without counting or reordering`
- `LruMap > eviction calls onEvict with the value and key`
- `LruMap > updating an existing key keeps the size and does not evict`
- `LruMap > clear empties the map and resets the counters`
- `LruMap > a capacity below one is rejected`

### Red 1 — module did not exist

```
$ bun test test/memory.test.ts
bun test v1.3.14 (0d9b296a)

test/memory.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/memory' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w6-memory/test/memory.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

### Red 2 — test fixture bug and a real eviction bug

After the first implementation, 45 passed and 2 failed.

The first failure was a bad fixture: the case added 120 MB to the file estimate
instead of to `rowBytes`, so the report was never over budget.

```
211 |     expect(shouldUnload(report)).toBe(true)
                                       ^
error: expect(received).toBe(expected)

Expected: true
Received: false

      at <anonymous> (test/memory.test.ts:211:34)
(fail) shouldUnload and unloadReason > over budget names the overage and the total [0.15ms]
```

The second was the module: `LruSet` wrapped `LruMap`'s `onEvict(value, key)` as
`(value) => onEvict(value)`, so the set element received the map payload instead
of the evicted key.

```
314 |     expect(set.values()).toEqual(["b", "c"])
315 |     expect(evicted).toEqual(["a"])
                          ^
error: expect(received).toEqual(expected)

  [
-   "a",
+   true,
  ]

- Expected  - 1
+ Received  + 1

      at <anonymous> (test/memory.test.ts:315:21)
(fail) LruSet > keeps the most recent value last and evicts the oldest [0.27ms]
```

Fix: `LruSet` passes `(_value, key) => onEvict(key)`. The fixture was corrected
to put 120 MB in `rowBytes`. Re-ran: 47 pass, 0 fail.

### Mutation check 1 — keepRecent ignored

Changed `.slice(0, keepRecent)` to `.slice(0, 0)` in `planUnload`.

```
236 |   test("keeps the nearest neighbours", () => {
(fail) planUnload > keeps the nearest neighbours [0.21ms]
 46 pass
 1 fail
```

Restored, re-ran: 47 pass, 0 fail.

### Mutation check 2 — formatter precision

Changed `value.toFixed(1)` to `value.toFixed(0)` in `formatBytes`.

```
273 |     expect(formatBytes(1024)).toBe("1.0 KB")
(fail) formatBytes > kilobytes, megabytes and gigabytes use one decimal [0.04ms]
274 |     expect(formatBytes(12.4 * 1024 * 1024)).toBe("12.4 MB")
275 |     expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB")
279 |     expect(formatBytes(-2048)).toBe("-2.0 KB")
(fail) formatBytes > a negative estimate keeps its sign [0.04ms]
 43 pass
 4 fail
```

Restored, re-ran: 47 pass, 0 fail.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/w6-memory`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 851 pass, 0 fail, 3807 expect calls, 32 files. Suite 804 → 851.
- `bun run test/bench/bench.ts --check`: all under budget, exit 0.
  - parse 3.6 MB patch: 4.51 ms / 40
  - rows one file, 20 comments: 0.20 ms / 8
  - row set every file: 21.85 ms / 60
  - keystroke cached rebuild: 0.00 ms / 4
  - rows every file, 2 comments: 0.07 ms / 80
  - maxLineWidth every file: 0.20 ms / 20
  - commentIndex 2,000: 0.07 ms / 5
  - fuzzy 1,000 paths: 0.41 ms / 12
  - tree every file: 0.16 ms / 10

## Integrator wiring

`src/app.tsx` is owned by workstream 26 this wave, so this branch does not touch
it. Nothing in `src/review/model.ts` is changed either; the row cache still uses
plain `Map`s with `ROW_LIMIT = 256` and `PAIR_LIMIT = 4000`.

Imports:

```ts
import {
  estimateFileBytes,
  estimateRowsBytes,
  formatBytes,
  formatRatio,
  memoryReport,
  planUnload,
  shouldUnload,
  unloadReason,
} from "./review/memory"
```

Status line (inside the existing `<text wrapMode="none">` block around line
1420 of `src/app.tsx`):

```ts
const MEMORY_BUDGET = 512 * 1024 * 1024
const memory = createMemo(() =>
  memoryReport({ files: allFiles(), rowBytes: 0, budgetBytes: MEMORY_BUDGET }),
)
```

- Append ` · ${formatBytes(memory().totalBytes)} ${formatRatio(memory().totalBytes, MEMORY_BUDGET)}`.
- When `shouldUnload(memory())`, set the status text to `unloadReason(memory())`.
- `rowBytes: 0` is honest for now: `createRowCache` does not expose a byte
  total. To fill it, workstream 02 adds either `stats().bytes` to the cache or
  an `estimateRowsBytes` call per cached row set. Until then the report covers
  parsed files only.
- On file switch, compute
  `planUnload(files(), { currentPath: currentPath(), keepRecent: 2, budgetBytes: MEMORY_BUDGET - memory().rowBytes })`.
  The return is paths only. Dropping a parsed `DiffFile` from `allFiles` loses
  the diff text, so the app must re-parse the patch or re-fetch that file before
  the user can revisit it. That reload path is not part of this branch.
- `LruMap` is ready for the row cache: replace the `rows` and `pairs` maps in
  `createRowCache` with `LruMap` and keep `ROW_LIMIT`/`PAIR_LIMIT` as capacities.
  `stats()` then exposes `hits` and `misses` for the status line. Editing
  `model.ts` was outside this brief.
- A budget setting does not exist in `src/config.ts`. Either hardcode 512 MB at
  the call site or add `GITREVIEW_MEMORY_MB` when config is next touched.
- RSS is available only in the app, not this module:
  `process.memoryUsage().rss`. Show it beside `formatBytes(memory().totalBytes)`
  if the "RSS report" line in PLAN is required.

## Not done

- No UI, no `src/app.tsx`, no `src/review/model.ts` changes: outside the brief.
- No unload execution, only the ordered plan; reloading a dropped file needs a
  git/parse seam.
- No RSS sampling inside the module; it would break purity and determinism.
- No bench entry for the new module.
- No edit to `plans/0001-100x/PLAN.md`.
