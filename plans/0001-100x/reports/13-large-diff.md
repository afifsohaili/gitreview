# 13 — Large-diff mode

Status: done. Branch `wave3/large-diff`. Commit `feat(diff): fold unchanged runs and guard a huge branch`.

## What shipped

| File | Lines | What |
|---|---|---|
| `src/diff.ts` | 185 | Pure fold, hunk/file summary, file guard, next-unreviewed, weight sort |
| `test/diff.test.ts` | 362 | 37 tests |

No JSX, no `app.tsx`, no `src/patch.ts` edits. `src/diff.ts` imports only the
`DiffFile` / `DiffLine` / `FileStatus` / `Hunk` types.

### API

| Function | Returns |
|---|---|
| `foldUnchanged(lines, { context })` | `{ lines, folds: { hidden, afterLine }[] }` |
| `hunkSummary(hunk)` | `{ additions, deletions, context, functions }` |
| `fileSummary(file)` | `{ path, status, additions, deletions, hunks, foldedLoc, binary, large }` |
| `limitFiles(files, max)` | `{ files, omitted, loc }` |
| `nextUnreviewed(files, reviewed, current?)` | nearest unreviewed `DiffFile`, wrapping, or `null` |
| `fileWeight(file)` / `sortByWeight(files)` | changed-line weight / stable biggest-first copy |

`DEFAULT_CONTEXT = 3` and `LARGE_CHANGED_LINES = 5_000` are exported.

`foldUnchanged` folds one hunk. Every context run keeps `min(context, length)`
at the left and the rest of the allowance at the right, so both hunk ends and
both sides of every change survive. `afterLine` is the **0-based index into the
input** of the last kept line before the fold; `-1` means the fold starts the
hunk. The invariant `kept.length + sum(folds.hidden) === input.length` holds for
every case, and a test rebuilds the input by skipping each fold's hidden range.

## Divergences

- `functions` is `string | null`, not an array. Git emits one function context
  per hunk header; a list would always be 0 or 1 long. The brief's plural name is
  kept for the field, the value is the single trimmed name.
- `large` is strictly `additions + deletions > 5_000`. Tests pin 4,999 false,
  5,000 false, 5,001 true. If the integrator wants 5,000 inclusive, change the
  constant comparison in one place.
- `nextUnreviewed` needs the current path, which the two-argument signature in
  the brief does not carry. Implemented as an optional third parameter:
  `nextUnreviewed(files, reviewed)` starts at the first unreviewed file, and
  `current` that is absent from the list does the same. The current file is
  returned only when it is the last unreviewed file (full circle).
- `foldedLoc` is defined as lines hidden at `DEFAULT_CONTEXT` (3).
  `fileSummary` takes no options, so a fixed default is the only deterministic
  definition. It is not "all context lines".
- `limitFiles().loc` is the changed-LOC total of the **dropped** files, so the
  UI can say "12 files, 3,400 LOC hidden". `max <= 0` and `max >= length` both
  return every file, `omitted: 0`, `loc: 0`.
- `foldUnchanged` treats a non-finite context (including `Infinity`) as 0. To
  disable folding, pass a finite context at least as large as the run
  (e.g. `1_000_000`) or skip the call.
- `fileSummary` recomputes additions/deletions from the hunk lines instead of
  trusting `DiffFile.additions/deletions`, so the summary always matches counts.

## Test names

`bun test test/diff.test.ts` — 37 pass, 98 expect() calls.

foldUnchanged (11):
- keeps context at both hunk ends and folds the middle
- keeps context after a change at the hunk start
- keeps context before a change at the hunk end
- does not fold when two changes are closer than twice the context
- folds every context run at context 0
- keeps one line at each side at context 1
- folds each long run of a multi-change hunk
- keeps a run of exactly twice the context
- returns empty lines and folds for an empty hunk
- clamps a negative context to zero
- keeps the preserved-line plus hidden-count invariant and rebuilds the input
- does not fold across a hunk boundary

hunkSummary (4):
- counts additions, deletions and context
- reads the function context from the hunk header
- returns null function context when the header has no name
- handles a hunk with no lines

fileSummary (5):
- summarises a parsed file and its folded context
- leaves a 4,999-line change below the large threshold
- leaves a 5,000-line change below the large threshold
- marks a 5,001-line change large
- summarises a binary file without hunks

limitFiles (4):
- returns every file for a zero or negative limit
- keeps only the first file at max 1 and reports the dropped LOC
- keeps every file when max exceeds the list
- does not split or reorder files

nextUnreviewed (8):
- returns the next file after the current one
- skips reviewed files
- wraps to the start of the list
- returns the current file when it is the only unreviewed one
- returns null when every file is reviewed
- returns null for an empty list
- starts at the first unreviewed file without a current path
- starts at the first unreviewed file when the current path is missing

fileWeight / sortByWeight (4):
- weighs a file by changed lines
- sorts biggest change first without mutating the input
- keeps equal weights in input order
- puts a binary file with no changed lines last

## Red first

Before `src/diff.ts` existed:

```
$ bun test test/diff.test.ts
bun test v1.3.14 (0d9b296a)

test/diff.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/diff' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w3-large/test/diff.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [8.00ms]
```

## Mutation check

Changed `planRun` from `hidden: length - leading - trailing` to
`hidden: length - leading` (drops the trailing keep), ran the file, restored.

```
216 |     expect(fileSummary(parsed)).toEqual({
                                      ^
error: expect(received).toEqual(expected)

@@ -4,3 +4,3 @@
    "deletions": 1,
-   "foldedLoc": 8,
+   "foldedLoc": 14,
    "hunks": 1,
(fail) fileSummary > summarises a parsed file and its folded context [0.58ms]

 28 pass
 9 fail
 60 expect() calls
Ran 37 tests across 1 file. [13.00ms]
```

Restored; 37 pass, 0 fail.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | pass, no output |
| `bun test` | 374 pass, 0 fail, 2334 expect() calls, 18 files, 3.64 s |
| `bun run test/bench/bench.ts --check` | all 9 benchmarks ok |

Bench numbers for this run:

| Benchmark | Median | Budget |
|---|---|---|
| parse 3.6 MB patch | 3.66 ms | 40 ms |
| rows: one file with 20 comments | 0.21 ms | 8 ms |
| row set: every file | 22.89 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.16 ms | 20 ms |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.41 ms | 12 ms |
| tree: every file | 0.18 ms | 10 ms |

Baseline before this workstream: 337 tests. Now 374.

## Wiring the integrator must do

All of this is in `src/app.tsx` and `src/review/model.ts`; this workstream
edited neither.

1. **10k guard at boot** (`src/app.tsx` line 70):

```ts
import { fileSummary, limitFiles, nextUnreviewed, sortByWeight } from "./diff"

const limited = limitFiles(props.initialFiles, 10_000)
const [allFiles, setAllFiles] = createSignal<DiffFile[]>(limited.files)
```

Set the status once when the guard fires:
`setStatus(`${limited.omitted} files hidden (${limited.loc} LOC); reviewing ${limited.files.length}`)`.
`limitFiles` never splits a file, so a later reload can re-use it.

2. **Fold markers** need a row kind. `src/review/model.ts` is owned by
   workstreams 02/18, so this is a collision to settle there. Add:

```ts
| { kind: "fold"; hidden: number; afterLine: number }
```

and in `buildRows`, per hunk:

```ts
const folded = foldUnchanged(hunk.lines, { context: foldContext() })
out.push({ kind: "hunk", header: hunk.header })
let inputIndex = -1
for (const line of folded.lines) {
  inputIndex++
  out.push({ kind: "line", line, runs: null, comments: [] })
  const fold = folded.folds.find((item) => item.afterLine === inputIndex)
  if (fold) out.push({ kind: "fold", ...fold })
}
```

A correct loop must use the original input index, not the output position: walk
the hunk lines and skip the hidden range, pushing a fold row when the last kept
index equals `fold.afterLine`. Keep the row cache key including the context
setting.

3. **Footer / header**: `fileSummary(currentFile())` gives the per-file
   `additions`, `deletions`, `foldedLoc` and `large` badge without touching the
   row model. `hunkSummary(hunk).functions` gives the function name for a hunk
   header or an outline.

4. **Next unreviewed** (`src/app.tsx` line 692): replace the linear advance with

```ts
const advanceTo = nextUnreviewed(files(), reviewed(), file.path)?.path
```

`reviewed()` at that point does not yet include the current file, and the scan
starts after `file.path`, so the result is the same regardless.

5. **Biggest first**: a tree-sort toggle can wrap the file list with
   `sortByWeight(files())`. Keep `buildTree` unchanged; feed it the sorted array.
   Do not use it for `moveFile`, or `j` stops following the visible tree order.

6. **Fold toggle**: one signal, default 3. `0` shows changes only; a big finite
   value (e.g. `1_000_000`) shows everything. `foldUnchanged` must be called per
   hunk or a fold will span two hunks.

## Deliberately not done

- No `app.tsx`, `src/review/model.ts` or `src/ui/*` edits. The fold row type and
  the row-cache plumbing are listed above.
- No persistent fold setting; this is a view preference, not review state.
- No byte-size guard, only a file-count guard. `limitFiles` counts files and
  dropped LOC; a 10k-file branch of tiny files still passes.
- No bench entry for `foldUnchanged` / `fileSummary`; the bench file is shared
  with other waves and the brief did not assign it to this workstream.
- `hunkSummary` overlaps with workstream 18's "function context" line. This
  module reads the header only; 18 should call it rather than duplicate the
  parse.
