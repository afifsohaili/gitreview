# 18 — Diff quality

Status: done. Branch `wave4/diff-quality`. Commit
`feat(diff): show the character that changed and where a line moved`.

## What shipped

| File | Lines | Delta | What |
|---|---|---|---|
| `src/highlight.ts` | 253 | +208 | `charRuns`, `movedLines`, `hunkContext`; `changeRuns` and `Run` untouched |
| `src/patch.ts` | 242 | +100 / −22 | `parsePatchDetailed`, CRLF, quoted header paths, mode-only, binary payload skip; `parsePatch` delegates |
| `test/highlight.test.ts` | 292 | +260 / −1 | 23 new tests |
| `test/patch.test.ts` | 251 | +122 / −1 | 12 new tests |

`DiffLine` is unchanged. No `src/app.tsx`, `src/review/model.ts`, `src/git.ts`
or `src/types.ts` edits.

### API

| Function | Returns |
|---|---|
| `charRuns(before, after)` | `[Run[], Run[]]`, code-point safe, always concatenates to the inputs |
| `movedLines(files, { crossFile? })` | `{ path, line, otherPath, otherLine }[]` |
| `hunkContext(header, lines)` | `{ functionName, contextBefore, contextAfter }` |
| `parsePatchDetailed(patch)` | `{ files, diagnostics: { warnings, unknownHeaders, binaryFiles } }` |

Exports: `CHAR_DIFF_CAP = 2_000`, plus the types `MovedLine`,
`MovedLinesOptions`, `HunkContext`, `PatchDiagnostics`, `DetailedPatch`.
`parsePatch` now returns `parsePatchDetailed(patch).files`.

## How the new pieces behave

**`charRuns`** trims the shared prefix and suffix by code point
(`Array.from`), then runs an LCS over the middle and walks it into runs on both
sides. Identical input returns one plain run per side. Empty input returns
`[[], []]`. When either whole input exceeds `CHAR_DIFF_CAP` (2,000 chars), or
the middle needs more than `CHAR_DIFF_CELLS` (1,000,000) table cells, the whole
middle is one changed run and no table is built. The fallback is the cap: it
keeps the call linear in the line length.

**`movedLines`** keys deleted lines by trimmed text and pairs each added line
with at most one deletion, per file by default, globally with `crossFile`.
Whitespace-only text is dropped before keying, so an added blank line never
matches a deleted one. Order is file order then add-line order.

**`hunkContext`** parses the name after the closing `@@` and walks the provided
lines from the first and last non-context line. A hunk that starts with a change
has `contextBefore: []`; a hunk that ends with one has `contextAfter: []`. No
line outside the passed array is read.

**`parsePatchDetailed`** strips one trailing `\r` per line, splits `diff --git`
paths as two quoted tokens (with escapes) or two whitespace-free tokens, then
strips `a/` / `b/`. It recognises `index`, `old mode`, `new mode`,
`similarity index`, `dissimilarity index`, `copy from`, `copy to`, `---`,
`+++`, `\ No newline at end of file`, and the binary markers. Anything else is
one `unknownHeaders` increment and one warning string. Once a file is marked
binary its payload lines are skipped, so `GIT binary patch` data is not counted
as unknown. A malformed `diff --git` still yields a file named from the rest of
the line.

## Divergences

1. **`movedLines` compares trimmed text, not raw text.** The brief says
   "identical"; trimming treats a re-indented move as a move and is what makes
   the whitespace-only exclusion total. Raw text is still the exact tie-break
   for everything that is not whitespace-leading/trailing.
2. **Second cap constant.** `CHAR_DIFF_CAP` alone caps each side at 2,000, but
   two 2,000-char middles would be a 4M-cell table. `CHAR_DIFF_CELLS = 1_000_000`
   is the internal guard. Both are exported/reported; the brief asked for one
   example number, not exactly one constant.
3. **`hunkContext` context fields are `string[]`, not `string`.** The brief
   names the fields but not the type. Arrays keep individual lines and let the
   caller join or truncate, and they make the "never past the hunk" invariant
   testable line by line.
4. **`hunkContext` duplicates `functionsOf` from `src/diff.ts`** because that
   helper is private. Workstream 13's report already flagged this overlap:
   `hunkSummary(hunk).functions` is the other reader. The integrator should pick
   one for the UI; the implementations agree on `@@ ... @@ name`.
5. **Mode-only changes produce no warning.** They are an understood shape: one
   file, `status: "modified"`, zero hunks, `additions/deletions: 0`. Only really
   unknown header lines warn.
6. **Warning strings are free-form, not a code enum.** They always name the
   shape and the path, e.g. `malformed hunk header in src/a.ts: @@ not a hunk @@`.
   Tests pin the counts, not every string.
7. **Binary payload skip is file-wide.** After a binary marker, every line until
   the next `diff --git` is ignored, including any later `---`/`+++`. Real git
   output puts the marker last, so nothing is lost.
8. **`parsePatch` no longer has a private loop.** The old implementation is
   replaced by delegation. Existing `parsePatch` tests pass unchanged, including
   the "two files apart after a no-newline marker" case.

## Test names

`bun test test/highlight.test.ts test/patch.test.ts` — 47 pass, 0 fail,
130 `expect()` calls.

charRuns (11):
- marks an inserted character on the after side only
- marks a deleted character on the before side only
- marks a one-character replacement
- diffs the middle instead of marking all of it changed
- keeps a unicode character whole
- keeps an astral emoji code point whole
- returns empty runs for two empty sides
- puts a one-sided whole insertion in a single changed run
- returns one plain run for identical input
- falls back to whole-change runs past the cap
- always concatenates back to the inputs

movedLines (7):
- finds a line deleted in one hunk and added in another of the same file
- ignores a match in another file by default
- matches across files when asked
- does not report repeated blank lines as moves
- ignores whitespace-only lines that match exactly
- reports nothing when the changed text differs
- pairs repeated identical moves one to one

hunkContext (5):
- reads the function name and the context on both sides of a change
- returns a null name when the header has none
- does not reach before a hunk that starts with a change
- does not reach after a hunk that ends with a change
- returns empty context for a hunk with no change

parsePatchDetailed (12):
- returns the same files as parsePatch
- returns empty files and clean diagnostics for empty input
- reads CRLF patches without carriage returns in the lines
- reads a patch with no trailing newline
- skips the no-newline marker without a warning
- unquotes a path with spaces and reports no warning
- reads a rename with a similarity score
- keeps a mode-only change as a file with no hunks
- counts binary files in the diagnostics
- does not treat literal binary payload lines as unknown headers
- keeps a malformed patch's files and warns instead of throwing
- warns when a diff header has no two paths

## Red first

Before either module exported the new names:

```
$ bun test test/highlight.test.ts test/patch.test.ts
bun test v1.3.3 (274e01c7)

test/patch.test.ts:

# Unhandled error between tests
-------------------------------
1 | })
2 | {
    ^
SyntaxError: Export named 'parsePatchDetailed' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/w4-diffq/src/patch.ts'.
-------------------------------

test/highlight.test.ts:

# Unhandled error between tests
-------------------------------
1 | })
2 | {
    ^
SyntaxError: Export named 'hunkContext' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/w4-diffq/src/highlight.ts'.
-------------------------------

 0 pass
 2 fail
 2 errors
Ran 2 tests across 2 files. [9.00ms]
```

Adding exports always starts with a module error; the mutation checks below are
the assertion-level red proof.

## Mutation checks

| Mutation | Test that caught it |
|---|---|
| `charRuns`: `while (prefix < limit && left[prefix] === right[prefix])` → `while (prefix < limit)` | `charRuns > falls back to whole-change runs past the cap` (7 fail) |
| `parsePatchDetailed`: drop the trailing-`\r` strip | `parsePatchDetailed > reads CRLF patches without carriage returns in the lines` |
| `moveKey`: return raw text instead of the trimmed key | `movedLines > ignores whitespace-only lines that match exactly` |

Restored after each; 47 pass, 0 fail.

The first whitespace mutation attempt (return `trimmed` instead of `null` for
empty text) survived because the caller's `!key` check still dropped `""`. The
test was strengthened to use identical whitespace-only text on both sides, and
the raw-text mutation then went red. The stronger test is the one in the file.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | pass, no output |
| `bun test` | 503 pass, 0 fail, 2,859 `expect()` calls, 22 files, 3.68 s |
| `bun run test/bench/bench.ts --check` | all 9 benchmarks ok |

Bench numbers for this run:

| Benchmark | Median | Budget |
|---|---|---|
| parse 3.6 MB patch | 4.55 ms | 40 ms |
| rows: one file with 20 comments | 0.71 ms | 8 ms |
| row set: every file | 21.92 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.09 ms | 80 ms |
| maxLineWidth: every file | 0.18 ms | 20 ms |
| commentIndex: 2,000 comments | 0.07 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.38 ms | 12 ms |
| tree: every file | 0.18 ms | 10 ms |

Baseline before this workstream: 468 tests. Now 503 (+35).

The three new pure functions are not in `test/bench/bench.ts`; that file is
shared and no budget was allocated for them. `charRuns` on a pair under the cap
is O(n·m) over the trimmed middle only, bounded by `CHAR_DIFF_CELLS`.

## Wiring the integrator must do

This workstream edited no app file. Suggested wiring:

1. **Character runs** — `src/review/model.ts` lines 143–158 build `wordRuns`
   from `changeRuns`. Add a second path that chooses `charRuns` when the pair is
   short and the word diff marks both whole words changed:

   ```ts
   import { changeRuns, charRuns } from "../highlight"

   const runs = before.length <= 200 && after.length <= 200
     ? charRuns(before, after)
     : changeRuns(before, after)
   ```

   Keep the existing LRU key (it already includes both full texts); cache the
   char runs in a separate map if both are kept behind a setting. `Run` is
   unchanged, so `src/text.ts`, `src/ui/line-runs.ts` and
   `src/ui/components.tsx` need no edits.

2. **Moved-line markers** — `src/app.tsx` holds `files()`. Compute once per
   load:

   ```ts
   import { movedLines } from "./highlight"
   const moves = movedLines(files(), { crossFile: false })
   const movedTo = new Map(moves.map((move) => [`${move.path}:${move.line}`, move]))
   ```

   Use `movedTo` in the gutter for an add line, and a reverse map
   (`${otherPath}:${otherLine}`) for the deletion, e.g. a `⇄ 21` annotation.
   Recompute on reload, not per keystroke.

3. **Hunk context** — `src/review/model.ts` line 29 emits `{ kind: "hunk",
   header }`; `src/ui/components.tsx` `HunkView` renders only the header. Either
   extend the hunk row with the parsed name or call
   `hunkContext(hunk.header, hunk.lines)` in `HunkView`. Pick
   `hunkSummary(...).functions` **or** `hunkContext(...).functionName` as the
   single source; they agree today.

4. **Parser diagnostics** — `src/git.ts` calls `parsePatch` at lines 125 and
   165. Switch `loadDiff` to `parsePatchDetailed` and add
   `diagnostics.warnings.length` to the existing `note` string, e.g.
   `"2 unknown headers"`, and keep `diagnostics.binaryFiles` for the tree
   summary. `loadUntracked` can stay on `parsePatch`; a malformed untracked
   diff is already dropped.

## Deliberately not done

- No app or model wiring (owned by workstream 17 / the wave-4 app owner).
- No bench entry, as above.
- No `DiffLine` or `DiffFile` shape change.
- No syntax-token interaction: `charRuns` returns plain `Run[]`; composing with
  `src/ui/line-runs.ts` is the caller's job.
- No move detection for modified-in-place lines (a deletion whose text changed)
  or for moves between hunks with renamed indentation beyond trimming.
- No hunk-context cap; the caller sees every context line in the hunk.
