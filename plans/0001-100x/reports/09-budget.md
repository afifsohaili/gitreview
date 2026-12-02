# 09 — Review budget

Status: complete, gates green, one commit on `wave2/budget`.

Commit: `feat(review): show the review budget and the next chunk` (the commit
that carries this report).

## What shipped

- `src/review/budget.ts` (130 lines), pure and framework-free:
  - `reviewSize(files)` returns `files`, `additions`, `deletions`, `loc`
    (every diff line, context included) and `changedLoc` (added + deleted only).
  - `fileSize(file)` counts added and deleted hunk lines only.
  - `elapsed(startedAt, now)` is clamped at zero.
  - `inspectionRate(loc, elapsedMs)` returns LOC/hour and returns `0` for zero
    or negative elapsed time, so `Infinity` never reaches the UI.
  - `budgetState({ loc, elapsedMs, targetLoc?, targetMinutes? })` returns
    `locVerdict`, `timeVerdict`, `remainingLoc`, `remainingMinutes` and a
    one-line `message`. Defaults: 300 LOC, 60 minutes. Sweet spot is 200–400
    inclusive; 60 minutes is `tiring`; 90 minutes is `stop`.
  - `chunkPlan(files, maxLoc)` splits at file boundaries only, keeps order and
    indices sequential from `0`, never emits a fileless chunk, and leaves a
    file bigger than `maxLoc` as one unsplit chunk.
- `src/ui/budget.tsx` (117 lines), presentational only:
  - `BudgetLine` renders `budget <LOC> · <elapsed> · <LOC/h>` as spans, so it
    can sit inside the existing footer `<text>` without a fourth footer row.
  - `BudgetPanel` renders the verdict message, remaining LOC and minutes, read
    rate, the next chunk (count, files, LOC, first three paths) and a hint.
  - Both use `C` palette tokens from `src/ui/theme.ts`; no data fetching.
- `src/app.tsx` (46 insertions, 2 deletions):
  - one `startedAt` signal, reset in `onMount`, plus a one-second `now` signal
    (interval cleared with `onCleanup`).
  - footer readout uses `changedLoc` (the lines a reviewer must judge).
  - `t` toggles `BudgetPanel`.
  - next chunk is planned over `allFiles()` minus `reviewed()`, capped at 400
    LOC, so marking files reviewed advances the chunk.
  - footer hint gained `t budget`; no existing key changed.

## Divergences

- `reviewSize.loc` counts every hunk line including context; `changedLoc` is
  the budgeted number. The brief listed both fields without defining `loc`, so
  the module states the split explicitly. `fileSize` is hunk-derived, not
  `additions + deletions`, so a binary file and a hand-built file with no
  metadata both report `0`.
- `BudgetLine` returns spans, not its own `<text>`. The footer box is fixed at
  three rows; a second `<text>` would need a layout change outside this
  workstream's acceptance.
- The `app.tsx` change is not literally one contiguous block: it needs the
  import block plus five small hunks (signals, memos, key branch, mount timer,
  footer and panel). No existing line was reformatted or reordered.
- `chunkPlan` uses 0-based `index`, matching array order. The panel prints
  `index + 1` for humans.
- `chunkPlan(files, maxLoc)` with `maxLoc <= 0` gives one chunk per file: the
  natural result of "a file bigger than the limit is never split". There is no
  explicit guard or test for negative limits.

## Tests

`test/budget.test.ts`, 26 tests. Suite 190 → 216.

New test names:

- `fileSize > counts only added and deleted lines`
- `fileSize > counts a larger hunk without context`
- `fileSize > a file with no hunks is zero`
- `reviewSize > an empty diff is all zeros`
- `reviewSize > totals files, additions, deletions and both LOC counts`
- `reviewSize > totals equal the sum of the input`
- `elapsed > is the difference in milliseconds`
- `elapsed > zero for the same instant`
- `elapsed > never negative when the clock goes back`
- `inspectionRate > is LOC per hour`
- `inspectionRate > is zero when no time has passed`
- `inspectionRate > is zero when nothing has been read`
- `budgetState > 199 LOC is under and 200 is in the sweet spot`
- `budgetState > 400 LOC stays sweet and 401 is over`
- `budgetState > 59 minutes is fresh, 60 is tiring and 90 is stop`
- `budgetState > defaults leave 300 LOC and 60 minutes of budget`
- `budgetState > custom targets move the remaining budget`
- `budgetState > remaining values go negative when the budget is gone`
- `budgetState > the message names each verdict`
- `chunkPlan > an empty diff plans no chunks`
- `chunkPlan > splits at file boundaries and preserves order`
- `chunkPlan > a file bigger than the limit becomes one chunk and is never split`
- `chunkPlan > a file exactly on the limit closes the chunk`
- `chunkPlan > totals equal the input and no chunk is empty`
- `chunkPlan > zero-loc files join a chunk instead of creating empty ones`
- `budget key > t is free for the budget panel`

### Red 1 — module did not exist

```
$ bun test test/budget.test.ts
bun test v1.3.14 (0d9b296a)

test/budget.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/budget' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w2-budget/test/budget.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [8.00ms]
```

### Mutation check — 400 boundary

Changed `input.loc <= SWEET_MAX` to `input.loc < SWEET_MAX`.

```
(fail) budgetState > 400 LOC stays sweet and 401 is over [0.43ms]
error: expect(received).toBe(expected)

Expected: "sweet"
Received: "over"

 25 pass
 1 fail
Ran 26 tests across 1 file. [10.00ms]
```

Restored the boundary, re-ran: 26 pass, 0 fail.

## Gates

Run from the worktree, in this order:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 216 pass, 0 fail, 588 expect calls, 12 files.
- `bun run test/bench/bench.ts --check`: all under budget.
  - parse 3.6 MB: 3.13 ms / 40
  - rows one file, 20 comments: 0.22 ms / 8
  - row set every file: 22.58 ms / 60
  - keystroke cached rebuild: 0.00 ms / 4
  - rows every file, 2 comments: 0.07 ms / 80
  - maxLineWidth every file: 0.17 ms / 20
  - commentIndex 2,000: 0.08 ms / 5
  - fuzzy 1,000 paths: 0.36 ms / 12
  - tree every file: 0.17 ms / 10

## Integrator wiring

None. `src/app.tsx` is wired on this branch (this workstream owns the app in
wave 2). The key to preserve during later merges is `t`; it is absent from
`src/ui/keymap.ts` and asserted free by the test.

## Not done

- No component render test for `BudgetLine` / `BudgetPanel`; the harness has no
  Solid renderer and the brief scoped tests to `test/budget.test.ts`.
- Did not persist `showBudget`, `startedAt` or `now` in `src/state.ts`; a review
  timer resets per launch.
- Did not add `budget` to `src/ui/keymap.ts`; the table is not the dispatcher
  today and adding it would edit a shared file outside the brief.
- Did not edit `plans/0001-100x/PLAN.md`.
