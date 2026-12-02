# Partial — large-diff fold, UI half

Status: complete, gates green, one commit on `partials/fold-ui`.
Branch: `partials/fold-ui`.
Worktree: `/Users/afifsohaili/Projects/gitreview/.worktrees/p-foldui`.
Commit: `feat(ui): fold unchanged runs into one row` (the commit that carries
this report).

## The gap this closes

`rowsForFileFolded`, `FoldRow`, `foldKey` and `toggleFold` shipped and were
tested in `partials/fold`, but `src/app.tsx` still built the screen from
`rowCache.rowsForFile`. Every unchanged line kept its own row; no fold row was
ever drawn.

This change makes the screen use the folded builder, teaches every row helper
that a fold row is not a line and not a comment, renders the fold row, and wires
`za` / `zc`.

## What shipped

| File | Change |
|---|---|
| `src/app.tsx` | `rows` memo now calls `rowsForFileFolded(..., { context: 3, expanded })`; `expandedFolds` signal; clear on reload and file-set change; fold render branch; `za` / `zc`; search and mark jumps open the fold hiding their target; comment save re-finds the cursor line |
| `src/ui/components.tsx` | `FoldView`: one muted row, `⋯ N hidden line(s)`, selected background, no border |
| `src/ui/fold.ts` | new pure helpers `foldIntent` and `foldHidingRow` |
| `src/ui/outline-model.ts` | `outlineRows` accepts folded rows; a fold extends the hunk span and is never counted as a comment |
| `src/review/focus.ts` | `hunkBlocks`, `focusQueue`, `focusWindow` accept folded rows |
| `src/review/selection.ts` | `selectionRange`, `validateSelection`, `isSelected` accept folded rows; a fold is a gap |
| `src/ui/operators.ts` | `OperatorSource.rows` accepts folded rows; only line rows contribute numbers |
| `src/ui/mouse.ts` | hit-test rows accept folded rows; a fold hit lands on its row |
| `src/ui/view.tsx` | `splitRows` emits a `fold` row so side-by-side keeps model row indexes |
| `test/model.test.ts` | 9 new tests: 5 `foldIntent`, 4 `foldHidingRow` |
| `scripts/smoke-herdr.sh` | fold pane with a deterministic long unchanged run |

### Behaviour

- `za` on a fold row opens that fold (`fold opened`). `za` on any other row
  keeps the directory toggle.
- `zc` clears every expanded fold for the current file (`folds cleared`). When
  the file has none, it falls back to the old directory close.
- `zo` stays the directory-open key on every row, as briefed.
- `j` / `k`, `gg` / `G`, selection, focus, outline and operators all run against
  the folded row list. A fold row can hold the cursor.
- A search hit or a mark inside a collapsed run opens the one fold that hides
  it, then lands on the line. `:line N` does the same.
- Adding a comment to a line inside a revealed run re-finds that line after the
  rows rebuild. Pinning the comment splits the old fold into new keys, so the
  old row index would otherwise land on a fold row.
- Reload and any change to the diff file set clear `expandedFolds`.

## Red first

Before `src/ui/fold.ts` existed:

```
$ bun test test/model.test.ts
bun test v1.3.14 (0d9b296a)

test/model.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/fold' from '.../test/model.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

Green after the helper: 62 pass, 0 fail.

The app wiring itself is covered by the smoke checks below, not by a unit test.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/p-foldui`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1826 pass, 0 fail, 7830 expect calls, 60 files.
  Before this change: 1817 pass. The 9 new tests are the only additions.
- `bun run test/bench/bench.ts --check`: exit 0, no budget raised.

| Benchmark | Median | Budget | Detail |
|---|---:|---:|---|
| parse 3.6 MB patch | 3.61 ms | 40 ms | 3.18 MB, 200 files |
| rows: one file with 20 comments | 0.41 ms | 8 ms | 8 hunks |
| row set: every file | 43.66 ms | 60 ms | 200 files |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms | 48,000 lines |
| rows: every file with 2 comments | 0.05 ms | 80 ms | 200 files |
| maxLineWidth: every file | 0.16 ms | 20 ms | 200 files |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms | one pass |
| fuzzy: 1,000 paths, 3 chars | 0.37 ms | 12 ms | rankFiles |
| tree: every file | 0.16 ms | 10 ms | 200 files |

No benchmark covers `rowsForFileFolded`; the bench file belongs to workstream
02 and was not touched. The folded path adds one `foldUnchanged` pass per hunk
on a memo that only reruns on file, comment or fold change.

### Smoke

`./scripts/smoke-herdr.sh` exit 0. All previous checks still pass. New checks:

```
ok: the fold pane paints
ok: a long unchanged run is one fold row
ok: za on a fold row opens that fold
ok: zc clears the current file's folds
ok: zc restores the fold row
ok: F finds a line hidden by a fold
ok: search jumps to the line hidden by a fold
ok: search opens the fold hiding the match
smoke passed
```

The fold pane builds a 30-line file, changes line 1, commits, then changes line
1 again. The default `-U12` hunk holds 12 unchanged lines; `context: 3` folds 6
of them into one row. `gg` + six `j` lands on that row deterministically.

## Mutation check

Changed `foldIntent` so `zc` never clears folds:

```
src/ui/fold.ts: if (mode === "close") return "directory"
$ bun test test/model.test.ts
(fail) foldIntent > zc clears the file's folds before the directory [2.75ms]
 61 pass
 1 fail
```

Restored; re-ran: 62 pass, 0 fail.

A second attempted mutation (`foldHidingRow` returning on `target + 1`) stayed
green because the mapping is still correct for targets in the middle of a fold.
That mutation was not used as evidence.

## Divergences

- `zc` falls back to the old directory close when the current file has no
  expanded folds. The brief only defined the fold branch; keeping the old
  behaviour avoids a dead key.
- `zo` stays directory-open even when the cursor is on a fold row, as briefed.
  Opening a fold under the cursor with `zo` would be a second way to do `za`.
- `fold closed` is implemented in `openFold` via `toggleFold`. A fold row only
  exists while collapsed, so no key path can reach the remove branch today; the
  status string exists for the toggle contract.
- `fileFoldCount` and `clearFileFolds` match keys by `path + ":"`. A path that
  contains `:` and shares another path's prefix could match the wrong key. The
  fold key format is unchanged from `partial-fold`.
- The split view gets a `fold` row in `SideBySideView` (full width, muted, no
  border) instead of reusing `FoldView`. The brief named the unified render.
- The cursor is re-found by side and line after a comment save. Without that,
  pinning a comment inside a revealed run re-keys the folds and `j` lands on a
  fold row. The old smoke check (`c`, note, enter, `j`, `dd`) caught this.
- `expandedFolds` is not persisted. A restart, `R`, a watched reload, opening a
  commit or a history view collapses every run again.

## Files outside the brief's exclusive list

`src/review/focus.ts`, `src/review/selection.ts`, `src/ui/operators.ts`,
`src/ui/mouse.ts`, `src/ui/outline-model.ts` and `src/ui/view.tsx` were widened
to accept `Row | FoldRow`. The `rows()` memo now returns `FoldedRow[]`, so the
call sites do not typecheck without it. The only behaviour change in those files
is that a fold row is skipped or extends a span; no line or comment logic moved.

## Not verified

- No render test for `FoldView`. The smoke check is the visual evidence.
- `zo` on a fold row (directory open) is not smoke-checked.
- Folded-row benchmarks are unmeasured.
- Mouse click on a split fold row is wired but not smoke-checked.
