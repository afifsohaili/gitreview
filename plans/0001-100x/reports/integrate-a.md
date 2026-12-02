# Integration A — binary, submodule and diff-quality metadata

Status: done, gates green, one commit on `integrate/a`. `src/app.tsx` untouched.

## What shipped

| File | Change |
|---|---|
| `src/types.ts` | `DiffMeta = { note?, binary?, submodule? }`; `DiffFile.meta?: DiffMeta`. Type-only imports, no runtime cycle. |
| `src/submodule.ts` | `SubmoduleInfo` (pointer pair, status, optional range). `describeSubmodule` accepts no range and prints the bare pair. |
| `src/git.ts` | `loadDiff` now uses `parsePatchDetailed`, keeps untracked binaries, describes every binary through an injectable `BinaryReader`, attaches submodule pointer info, and composes the note with warning/binary counts. |
| `src/review/model.ts` | `pairRuns` picks `charRuns` at or below `CHAR_DIFF_CAP`, `changeRuns` above; `movedLineKeys(file)` plus a cached `rowCache.movedLineKeys(file)`. |
| `test/git.test.ts` | 6 new or rewritten tests; `composeNote` unit tests. |
| `test/model.test.ts` | char/word choice at the cap boundary, `movedLineKeys`, input immutability. |
| `test/submodule.test.ts` | `describeSubmodule` without a range. |
| `test/snapshot/fixtures/basic.rows.json` | Regenerated (`UPDATE_SNAPSHOTS=1`) because row runs are now char-level. Data only; no test logic changed. |

`loadDiff` behaviour:

- `parsePatchDetailed(patch).diagnostics.warnings.length` and the total binary
  count reach `GitResult.note` through `composeNote`.
- An untracked binary is returned as a normal file with `binary: true`, not
  dropped. Its after-side bytes come from the working tree.
- Every binary file gets `meta.binary = describeBinary(...)` and
  `meta.note = binaryNote(...)`. The default reader uses `git show <base>:<oldPath>`
  for the before side and `fs.readFile` for the working tree. `DiffOptions.readBinary`
  replaces both reads in tests.
- A binary whose reader or description throws keeps the file, sets
  `meta.note = "binary metadata unavailable"`, and adds
  `"<n> binary metadata failed"` to the global note.
- A patch block with `Subproject commit` (or a gitlink in the parsed file) gets
  `meta.submodule = { path, oldSha, newSha, status }` and
  `meta.note = "vendor/lib b1772fe → 7e0ffba"`. No `git log` runs by default;
  `readSubmoduleRange` stays opt-in.
- Metadata failures never reject `loadDiff`.

`movedLineKeys(file)` returns `{ added: Map<newLine, oldLine>, deleted: Map<oldLine, newLine> }`.
Cross-file moves are out of scope, matching `movedLines([file])`.

## Red output (before implementation)

```
$ bun test test/model.test.ts test/git.test.ts test/submodule.test.ts
bun test v1.3.14 (0d9b296a)

test/model.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'movedLineKeys' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/integrate-a/src/review/model.ts'.
-------------------------------

test/submodule.test.ts:
171 |   path: string
172 |   oldSha: string | null
173 |   newSha: string | null
174 |   range: SubmoduleRange
175 | }): string {
176 |   const noun = input.range.count === 1 ? "commit" : "commits"
                           ^
TypeError: undefined is not an object (evaluating 'input.range.count')
      at describeSubmodule (/Users/afifsohaili/Projects/gitreview/.worktrees/integrate-a/src/submodule.ts:176:22)
      at <anonymous> (/Users/afifsohaili/Projects/gitreview/.worktrees/integrate-a/test/submodule.test.ts:264:18)
(fail) describeSubmodule > omits the count when no range was read [1.25ms]

test/git.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'composeNote' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/integrate-a/src/git.ts'.
-------------------------------

 23 pass
 3 fail
 2 errors
 33 expect() calls
Ran 26 tests across 3 files. [147.00ms]
```

After the first implementation, two tests were red for test-side reasons, not
product reasons:

- the injected reader receives `status: "binary"` (the parser's file status for
  every binary file), not `"modified"`;
- the submodule fixture committed with `git add -A`, which restaged the missing
  gitlink as a deletion. The fixture now commits with `git commit` directly.

Both were corrected in the tests before the green run.

## Test names

`composeNote`:
- appends the diagnostics and binary counts after the untracked parts
- returns an empty note when nothing happened

`loadDiff`:
- keeps untracked binary files and notes them as binary
- describes a tracked binary through the injected reader
- keeps the diff when binary metadata fails and notes the failure
- describes a submodule pointer change without shelling out

`describeSubmodule`:
- omits the count when no range was read

`movedLineKeys`:
- maps a moved addition to the deleted line and back
- returns empty maps for no file
- caches the keys per file
- reads the file without mutating it

`createRowCache`:
- runs match the chosen run function for a table of pairs
- chooses char runs for a pair at the cap
- uses word runs for a pair one character over the cap

All pre-existing tests still pass unchanged except the snapshot data and the old
"skips untracked binary files" test, which the brief replaces with retention.

## Gates

- `bun run typecheck`: clean, no output.
- `bun test`: 1751 pass, 0 fail, 7618 assertions, 60 files. Baseline before this
  branch was 1739 tests.
- `bun run test/bench/bench.ts --check`: all ok.
  - parse 3.6 MB patch: 3.73 ms / 40 ms
  - rows: one file with 20 comments: 0.49 ms / 8 ms
  - row set: every file: 46.83 ms / 60 ms
  - keystroke: cached rebuild: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.08 ms / 80 ms
  - maxLineWidth: every file: 0.17 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths: 0.39 ms / 12 ms
  - tree: every file: 0.19 ms / 10 ms

The row-set benchmark rose from 22.1 ms to 46.8 ms. Char runs are O(n·m) per
pair; it is inside the 60 ms budget but is the closest number in the suite. The
cached keystroke path is unchanged at 0.00 ms.

## Divergences

- `describeSubmodule`'s `range` is optional now. Without it the count is omitted
  rather than claiming `(0 commits)`. Existing callers pass a range and keep the
  old string.
- `composeNote` is a new export. Real `git diff` with a base ref never emits an
  unknown header, so the warnings path is pinned at the composer boundary plus
  the binary-count assertion through `loadDiff`. The conflicted-worktree shape
  (`diff --cc`, `@@@`) warns, but `loadDiff` diffs against a base and does not
  produce that shape.
- Binary files always carry `status: "binary"`, so the default reader cannot use
  `status === "added"` to skip the before-side `git show`; it attempts the show
  and treats a failed ref as absent bytes. This costs one failed spawn per added
  binary and no extra spawns for modified or deleted binaries.
- Binary note and submodule note share `meta.note` and are joined with ` · ` if
  both ever apply to one file.
- The note order is fixed: untracked, large skipped, failed to load, warnings,
  binary, binary metadata failed. Existing tests pin the first two.
- `test/snapshot/fixtures/basic.rows.json` is outside the brief's file list, but
  item 3 changes the runs every snapshot contains. Regenerated with
  `UPDATE_SNAPSHOTS=1 bun test test/snapshot`; no snapshot test code changed.

## What agent B must render

`src/app.tsx` (one owner for this wave) and `src/ui/components.tsx`:

1. **File header** — `src/app.tsx` around line 2119, inside the existing
   `<Show when={currentFile()}>` block after `-{deletions}`:

   ```tsx
   <Show when={currentFile()?.meta?.note}>
     <Span fg={C.muted}> · {currentFile()!.meta!.note}</Span>
   </Show>
   ```

   This paints `PNG 1200×800 → 1240×800, +12.4 KB` for binary files and
   `vendor/lib b1772fe → 7e0ffba` for submodules.

2. **Tree row** — `TreeFileView` in `src/ui/components.tsx` already receives
   `row.file: DiffFile`; no new prop. After `-{file.deletions}` add:

   ```tsx
   <Show when={file.meta?.note}>
     <Span fg={C.muted}> {file.meta!.note}</Span>
   </Show>
   ```

   Wrap the note at the row width or show it only for the current row if the
   tree gets too wide.

3. **Moved lines** — in `src/app.tsx` add one memo near `rows` (line 328):

   ```ts
   const moves = createMemo(() => rowCache.movedLineKeys(currentFile()))
   ```

   In the line renderer (around line 2162), compute before `<LineView>`:

   ```ts
   const movedTo = row.line.kind === "del"
     ? moves().deleted.get(row.line.oldNo ?? -1)
     : moves().added.get(row.line.newNo ?? -1)
   ```

   Pass `movedTo={movedTo}`.

   In `LineView` (`src/ui/components.tsx`, line 94) add the prop
   `movedTo?: number` and render it after the new-line number, before the
   `+`/`-` glyph:

   ```tsx
   {props.movedTo !== undefined ? <Span fg={C.hunk}>{` ⇄${props.movedTo}`}</Span> : null}
   ```

   `Row` is unchanged; the marker is a prop, so `SideBySideView` can pass the
   same value once it threads the prop through.

4. **Do not** compute `movedLines(files(), ...)` in the render path; the cached
   `rowCache.movedLineKeys` is the single source.

## Deliberately not done

- No app or component edit (agent B owns the wave's `src/app.tsx`).
- No submodule range read at load time; `readSubmoduleRange` remains opt-in and
  would need the submodule checked out at both revisions.
- No cross-file move markers; `movedLineKeys` is per file.
- No change to `src/patch.ts`, `src/highlight.ts` or `src/binary.ts`.
- No new dependency.
