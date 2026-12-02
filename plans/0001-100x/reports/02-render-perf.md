# 02 — Render performance

Status: shipped on `wave1/render-perf`, awaiting integration.
Date: 2026-12-02.

## What shipped

- `createRowCache()` in `src/review/model.ts`: explicit row cache with `rowsForFile`, `maxLineWidth`, `stats`, `clear`.
- Row keys are `path` + a content revision (two 32-bit hashes over hunk headers, line kinds, line numbers and text) + a per-path comment signature. A hit returns the exact same array reference.
- `changeRuns(before, after)` is cached per pair in the same cache, bounded at 4000 entries, LRU by last use.
- Row entries are bounded at 256, LRU by last use. File revisions and comment-signature maps are `WeakMap`s, so replaced file objects and dropped comment arrays are collectable.
- `maxLineWidth` is memoized per file object (`WeakMap`); replacing the file object recomputes it.
- `src/app.tsx` builds rows through the cache. Rows now depend on the current file (path + revision) and that file's comment signature only. Cursor moves, horizontal scroll, filter typing and overlays do not rebuild rows; a comment on another file does not rebuild this file.
- `test/bench/bench.ts` gains `keystroke: cached rebuild, 48k lines` (budget 4 ms) and `rows: every file with 2 comments` (budget 80 ms). Existing budgets unchanged.

## Tests added

All in `test/model.test.ts`, `describe("createRowCache")`:

1. `returns the same array for the same file and comments`
2. `returns the same array for an equal comment set in a new array`
3. `rebuilds when the file content changes`
4. `rebuilds when a comment is added to that file`
5. `a comment on another file does not rebuild this file`
6. `word runs match uncached changeRuns for a table of pairs` (empty, missing side, unicode, emoji, repeated words, whitespace)
7. `maxLineWidth is recomputed when the file is replaced`
8. `the cache stays bounded and clear empties it` (300 files, 5000 word pairs)

### Red output before implementation

```text
test/model.test.ts:

# Unhandled error between tests
-------------------------------
1 | })
2 | {
    ^
SyntaxError: Export named 'createRowCache' not found in module '/Users/afifsohaili/Projects/gitreview/.worktrees/w1-perf/src/review/model.ts'.
      at loadAndEvaluateModule (2:1)
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

### Mutation check

Removed the comment signature from the row key:

```text
148 |   test("rebuilds when a comment is added to that file", () => {
(fail) createRowCache > rebuilds when a comment is added to that file [0.39ms]
 1 fail
```

Restored; suite green.

## Bench

Machine: local macOS, Bun 1.3.14. Medians from `bun run test/bench/bench.ts`.

| Benchmark | Before | After | Budget | Detail |
|---|---:|---:|---:|---|
| parse 3.6 MB patch | 3.57 ms | 3.83 ms | 40 ms | 3.18 MB, 200 files |
| rows: one file with 20 comments | 0.24 ms | 0.20 ms | 8 ms | 8 hunks |
| row set: every file | 22.07 ms | 21.92 ms | 60 ms | 200 files |
| keystroke: cached rebuild, 48k lines | 0.139 ms (uncached path) | 0.0002 ms (0.2 µs) | 4 ms | 48,000 lines, one file |
| rows: every file with 2 comments | 22.44 ms (uncached path) | 0.09 ms | 80 ms | 200 files |
| maxLineWidth: every file | 0.16 ms | 0.16 ms | 20 ms | 200 files |
| commentIndex: 2,000 comments | 0.08 ms | 0.07 ms | 5 ms | one pass |
| fuzzy: 1,000 paths, 3 chars | 0.38 ms | 0.38 ms | 12 ms | rankFiles |
| tree: every file | 0.17 ms | 0.16 ms | 10 ms | 200 files |

Notes:

- No budget was raised. Parse and `row set` vary by ±10–15% between runs; the after run happened to be slower on parse, which is unrelated to this change.
- `keystroke` and `rows: every file with 2 comments` did not exist before. Their "before" numbers are the same workload measured through the uncached `rowsForFile`.
- Keystroke only rebuilds the current file, so its baseline is the current file's build time (0.139 ms), not the full 48k-line set. Measured over 2000 iterations for precision; the bench prints `0.00 ms` at two decimals.
- First render after a comment edit is a row-cache miss but a word-run hit: 0.151 ms uncached vs 0.082 ms cached (100 iterations, each with a new note).

## Divergences

- Row cache bound is 256 entries (the brief did not name one). This keeps the 200-file bench fully warm while still bounded; 300 files evict to 256, proven by test.
- Comment keys are per path, so a comment on file B does not rebuild file A. The brief said "comment set revision"; this is stricter and cheaper.
- Content revision is hashed once per file object, not once per call. The hash covers all line text, so a same-length text change still invalidates; the cost is paid only when a new `DiffFile` object appears.

## Not done

- No Solid component test for `App`; the memo wiring is covered by the cache contract, not by rendering a component.
- No real TUI p99 measurement. The bench measures the row-build path only.
- No change to `maxLineWidth`'s exported pure function; only `app.tsx` uses the cached method.
- Did not touch `PLAN.md`.

## Wiring for the integrator

- `src/app.tsx` is the shared collision file. Change is 10 lines: one import, one `createRowCache()` call, `maxLine` and `rows` use the cache. Resolve conflicts in favour of this version: `rows = createMemo(() => rowCache.rowsForFile(currentFile(), comments()))`.
- Nothing else needs manual wiring.
