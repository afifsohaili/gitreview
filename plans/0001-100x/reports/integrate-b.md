# Integration B — metadata, moves, outline, commits, streaming reload

Status: done. One commit on `integrate/b`, based on `integrate/a` (`23c80ba`).
All four gates green. The TUI checks ran in a real Herdr pane.

## What shipped

| File | Change |
|---|---|
| `src/app.tsx` | Header note and `commit <short>` label; `moves` memo and `movedTo` on every line; `O` outline column with `enter` jump; `:commits` list and commit review; streaming `reload`. |
| `src/ui/components.tsx` | `notePreview` (whitespace collapsed, 80 cells); `TreeFileView` note; `LineView.movedTo` paints `⇄{n}` after the new-line number. |
| `src/git.ts` | `diffArgs`, `DiffSpawn`, `diffStream`, `resolveDiffBase`, `finishStreamedDiff`; `loadDiff` now uses the shared argv and base resolution. |
| `src/ui/outline-model.ts` | `OUTLINE_COLUMN_WIDTH` (10), `OUTLINE_MIN_WIDTH` (100), `outlineVisible(width, split)`. |
| `test/git.test.ts` | 5 new tests (argv, staged argv, injected spawn, real repo stream, untracked finish). |
| `test/outline.test.ts` | 2 new tests (column constants, visibility). |
| `scripts/smoke-herdr.sh` | `R` stream reload (asserts no fallback), `O` column and enter jump, `:commits` list and one commit, binary-note skip. |
| `plans/0001-100x/reports/integrate-b.md` | This report. |

`loadDiff` still builds the first frame. Only `reload` (`R`, watch, `:reload`)
uses the stream. On any stream error it runs `loadDiff` and appends
`(fallback)` to the status.

## Red output (before implementation)

```
$ bun test test/git.test.ts test/outline.test.ts
bun test v1.3.14 (0d9b296a)

test/outline.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'OUTLINE_MIN_WIDTH' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/integrate-b/src/ui/outline-model.ts'.
-------------------------------

test/git.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'diffArgs' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/integrate-b/src/git.ts'.
-------------------------------

 0 pass
 2 fail
 2 errors
Ran 2 tests across 2 files. [230.00ms]
```

The first live smoke after the green unit suite was red for a UI-shape reason,
not product logic: the outline box title `outline · 1` is 13 cells and the
column is 10, so the border dropped it. The title is now `outline` and the smoke
counts two occurrences ("outline on" in the status plus the border title).

## Test names

`diffArgs`:
- builds the tracked diff argv the loader already uses
- adds `--cached` for a staged review and never a pathspec separator without paths

`diffStream`:
- spawns one git diff and returns the spawned stdout stream
- streams a patch that `chunkReader` and `streamDiff` turn into files
- reads a real repository through the default spawner

`finishStreamedDiff`:
- appends the untracked pass and reports it in the note

`outline visibility`:
- is a ten-cell column that needs a hundred columns
- hides below a hundred columns, in split view, and on a broken width

## Gates

- `bun run typecheck`: clean, no output.
- `bun test`: 1759 pass, 0 fail, 7640 assertions, 60 files. Baseline after
  wave 10 was 1751; this branch adds 8.
- `bun run test/bench/bench.ts --check`: all ok.

  | Benchmark | Median | Budget |
  |---|---|---|
  | parse 3.6 MB patch | 3.57 ms | 40 ms |
  | rows: one file with 20 comments | 0.49 ms | 8 ms |
  | row set: every file | 45.59 ms | 60 ms |
  | keystroke: cached rebuild | 0.00 ms | 4 ms |
  | rows: every file with 2 comments | 0.07 ms | 80 ms |
  | maxLineWidth: every file | 0.16 ms | 20 ms |
  | commentIndex: 2,000 comments | 0.09 ms | 5 ms |
  | fuzzy: 1,000 paths | 0.42 ms | 12 ms |
  | tree: every file | 0.18 ms | 10 ms |

- `./scripts/smoke-herdr.sh` (`HERDR_ENV=1`): `smoke passed`. New checks:

  ```
  ok: R reloads the diff through the stream
  ok: the reload used the stream, not the fallback
  ok: O opens the outline column
  ok: the outline column is titled
  ok: enter jumps to the nearest hunk
  ok: O closes the outline column
  ok: :commits opens the commit list
  ok: the commit overlay lists its keys
  ok: enter loads one commit as the review set
  ok: the commit view says how to leave
  ok: esc returns to the branch diff
  skip: no binary file in HEAD~20..working tree, metadata note not shown
  ok: q quits to the shell
  ```

  Every pre-existing smoke check still prints `ok`.

## Divergences

- `:commits` is intercepted at the top of `runCommandLine`, not registered in
  `src/ui/commands.ts` (outside this brief's file set). It runs from `:commits`,
  but it is absent from palette completion and `?` help.
- `O` now toggles the outline. Before, the `o` branch ignored shift, so shift+O
  also opened the session picker. The brief reserves `O`.
- While the outline column is visible, `enter` jumps to the nearest hunk start
  and no longer opens the composer. `c` still opens it, and `O` restores
  `enter`. This is the only key behaviour changed.
- The outline toggle refuses in split view and below 100 columns with a status
  line instead of painting an empty column. `outlineVisible` also hides the
  column if the terminal shrinks after it was opened.
- The outline title is exactly `outline`: the 10-cell border cannot hold a
  longer title.
- `⇄{n}` is appended after the new-line number, so a moved row's text starts
  three cells later than its neighbours. `SideBySideView` does not take
  `movedTo` yet.
- `diffStream` is synchronous and takes an already resolved base.
  `resolveDiffBase` is new and shared with `loadDiff`; `loadDiff` behaviour is
  unchanged (its existing `--since` and merge-base tests pass).
- `finishStreamedDiff` re-runs the untracked pass and binary description for the
  streamed set. It rediscovers gitlinks from hunk lines instead of the full
  `parseSubmodulePatch` map, and it cannot report parse warnings because the
  streamed parser does not expose diagnostics. Submodule status is still
  derived from the pointer pair.
- Streaming reload repaints every 16 files (`RELOAD_BATCH`) and 64 KiB chunks.
  The final frame always comes from `finishStreamedDiff`.
- Commenting inside a commit view is allowed and stays `queued`. The status
  reads `comment queued · <severity>/<category> · commit <short> · sends
  against <base>`. The prompt builder and `send` still use the branch base.
- The binary metadata smoke is skipped: this repository has no binary file in
  `HEAD~20..working tree`. With a binary in the diff the smoke clears the path
  filter, opens it with `:open`, and looks for a size or image note.

## Still unwired

- Binary and submodule note rendering has no live fixture in this repo. Agent A's
  tests cover the loader; the header and tree note paths are only typechecked
  and smoke-tested for absence of output.
- Outline clicking is not implemented (the brief made it optional). Only the
  column, active-cell marker and `enter` jump are wired.
- The outline state is not persisted, and `O` is not in the keymap or help.
- Commit-by-commit has no progress counter or reviewed-commit tracking; it is a
  list, one diff view, and `esc` back to the branch.
- The review prompt does not name the commit being reviewed when a comment was
  queued inside a commit view.

## Next-phase must-know

- One owner per file still matters for `src/app.tsx`: this branch adds ~40 lines
  of signals near the history signals, the commit helpers after
  `leaveHistoryView`, the outline memos after `rows`, and the commit overlay
  after the history overlay.
- `finishStreamedDiff` and `loadDiff` share `diffArgs` and `resolveDiffBase`.
  Change the argv in one place only.
- The smoke's `(fallback)` assertion is deliberate: keep that suffix if the
  fallback wording changes, or the stream path stops being proven.
