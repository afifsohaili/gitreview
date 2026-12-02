# 26 — Focus mode

Branch: `wave6/focus`
Status: done. Module tested, app wired, all gates green, smoke extended.

## What shipped

| File | Lines | Change |
|---|---|---|
| `src/review/focus.ts` | 128 (new) | `hunkBlocks`, `focusQueue`, `focusProgress`, `focusBounds`, `focusWindow`, `nextFocus`, `previousFocus`, `focusKey`, `focusLeave`, `blockAt` |
| `test/focus.test.ts` | 310 (new) | 42 tests across 9 describes |
| `src/app.tsx` | +166/-10 | `Z`, `]h`, `[h`, focus header, window-only render, per-file seen set, palette commands |
| `scripts/smoke-herdr.sh` | +27/-4 | `Z`, focus header, `]h`, `[h`, search-in-focus, isolated state dir |

No new dependency. No `any`. No comments beyond the module JSDoc that names
the rule.

## Behaviour

- `Z` toggles focus mode on the block under the cursor. The header reads
  `focus 1/4 · hunk @@ -1,16 +1,27 @@  0/4 seen · ]h next · [h previous · Z off`.
- The body renders only `focusWindow(rows, block, 3)`: the block plus three
  rows of context each side, clamped to the file and to the viewport.
- `]h` / `[h` step by block in the unseen queue and wrap. They turn focus mode
  on when it is off, so the prefixes are useful from a cold start.
- A block is marked seen when the cursor leaves its `start..end` span, or when
  `]h` moves to a different block. The last unseen block is marked seen when
  `]h` wraps onto itself, so the count can reach `n/n`.
- The seen set is per file path, held in memory.
- `n` / `N` still step search matches. In focus mode a search jump moves the
  focus to the block that owns the hit, so search and focus compose.
- `r` (reviewed) is untouched. `z o/c/a` folds still work; `Z` never enters the
  `z` prefix.

## Red first

Module missing:

```
test/focus.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/focus' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w6-focus/test/focus.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [8.00ms]
```

First green attempt had one failure caused by a test bug, not the module:

```
(fail) focusWindow > context never spills past the last row [1.63ms]
 41 pass
 1 fail
 79 expect() calls
```

The assertion indexed the wrong window length; fixed the test, module unchanged.
Green: `42 pass, 0 fail, 79 expect()`.

## Test names

### hunkBlocks
- empty rows give no blocks
- splits at every hunk row and keeps file order
- a block with only context counts no additions or removals
- comment rows stay inside the span but are not counted as lines
- rows before the first hunk form a headerless block
- a hunk row with no lines is its own block

### focusQueue
- with nothing seen every block is queued in order
- skips a seen block and keeps the remaining order
- a fully seen file has an empty queue
- an empty file has an empty queue

### focusProgress
- counts a seen block and rounds the percent
- a fully seen file is one hundred percent
- no blocks is zero done, zero percent

### focusWindow
- context 0 returns exactly the block rows
- context 3 reaches into the neighbouring rows
- context never spills past the first row
- context never spills past the last row
- a negative context is treated as zero
- the block is never truncated by the context
- no rows give an empty window

### focusBounds
- clamps to the row range and keeps the block whole
- a block at the edge clamps to zero

### nextFocus and previousFocus
- next steps forward
- next wraps from the last block to the first
- next from a block that is not queued picks the next higher one
- next from a block past the queue wraps to the first
- previous steps back
- previous wraps from the first block to the last
- previous from a block that is not queued picks the next lower one
- previous from below the queue wraps to the last
- an empty queue has no next or previous

### focusKey
- is stable across two builds of the same rows
- differs when the header differs
- differs when the block moves to another start

### focusLeave
- a row inside the block leaves the seen set untouched
- a row before the block marks it seen
- a row after the block marks it seen
- marking a block twice keeps one entry
- an unknown block index changes nothing

### blockAt
- finds the block that owns a hunk row
- finds the block that owns a line or comment row
- returns minus one outside every block

## Mutation checks

| Mutation | Tests that went red |
|---|---|
| `focusLeave` treated any row before the block as inside (`if (row < block.start) return seen`) | `a row before the block marks it seen` |
| `previousFocus` wrapped forward (`(at + 1) % length`) | `previous steps back`; `previous wraps from the first block to the last` |
| `focusBounds` ignored trailing context (`to = block.end`) | `context 3 reaches into the neighbouring rows`; `clamps to the row range and keeps the block whole`; `a block at the edge clamps to zero` |

Each mutation restored; suite back to 846 pass.

## Gates

`bun run typecheck` — clean.

`bun test` — 846 pass, 0 fail, 3791 expect, 32 files.

`bun run test/bench/bench.ts --check`:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 4.38 ms | 40 ms ok |
| rows: one file with 20 comments | 0.22 ms | 8 ms ok |
| row set: every file | 21.11 ms | 60 ms ok |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms ok |
| rows: every file with 2 comments | 0.08 ms | 80 ms ok |
| maxLineWidth: every file | 0.15 ms | 20 ms ok |
| commentIndex: 2,000 comments | 0.07 ms | 5 ms ok |
| fuzzy: 1,000 paths, 3 chars | 0.39 ms | 12 ms ok |
| tree: every file | 0.15 ms | 10 ms ok |

No budget raised.

## Smoke (`HERDR_ENV=1 ./scripts/smoke-herdr.sh`)

```
ok: Z turns focus mode on
ok: the focus header names the hunk
ok: ]h steps hunks
ok: [h steps back
ok: F search still works in focus mode
ok: focus follows a search jump
ok: Z turns focus mode off
[... all prior steps ...]
smoke passed
```

Real capture of the header on `src/patch.ts`, block 1 of 4:

```
focus 1/4 · hunk @@ -1,16 +1,27 @@  0/4 seen · ]h next · [h previous · Z off
```

Stepping on the same file:

```
focus 1/4 · hunk @@ -1,16 ...   0/4 seen
focus 2/4 · hunk @@ -25,62 ...  1/4 seen
focus 3/4 · hunk @@ -88,26 ...  2/4 seen
```

## Divergences

1. **Seen set is in memory only.** `src/state.ts` `Persisted` has no hunk field
   and is not mine this wave. The app keeps
   `Map<filePath, Set<blockIndex>>` in a signal. A restart forgets it. To
   persist, add `seenHunks?: Record<string, number[]>` to `Persisted`, migrate,
   and hydrate the signal from `props.state`.
2. **Seen keys are block indices, not `focusKey`.** Comment insertion does not
   add or remove hunk rows, so indices stay put for the life of a file. `focusKey`
   (`header + "\u0000" + start`) is exported for a future persisted key.
3. **`]h` / `[h` turn focus mode on.** The brief described them as focus-mode
   keys. Enabling on first use makes them discoverable and avoids a silent jump
   from a non-focus viewport.
4. **`]h` on the last unseen block marks it seen.** Otherwise the count can
   never reach `n/n` by stepping alone: `nextFocus` wraps onto the block, and
   the cursor never leaves it. The message is `every hunk in this file is seen`.
5. **Split view is suppressed in focus mode** (`when={split() && !focusMode()}`).
   `splitViewRows` is built over the whole file and its rows carry absolute
   indices; re-indexing it for the window is a second renderer. Focus mode is
   unified.
6. **Trailing context can show the next hunk's header.** In the row model a
   block ends one row before the next hunk row, so three rows of context after a
   block include `@@ ... @@` and two of its lines. The focused block is always
   whole (tested); the peek is what the context parameter buys. If that is not
   wanted, stop the trailing pad at a `hunk` row in `focusBounds`.
7. **The focus header costs one body row.** Focus mode renders `view() - 1`
   rows and clamps `top` inside `[bounds.from, bounds.to - height + 1]`, so a
   hunk taller than the screen still scrolls.
8. **`V` selection is not clamped to the focus window.** Visual `j`/`k` can
   extend beyond the visible block while focused. Not changed; selection over a
   focus window is an edge case.
9. **Smoke now isolates `GITREVIEW_STATE_DIR`.** Without it the previous run's
   persisted `syntax: false` made the `H` step report `syntax on` on the second
   run. The new temp state dir makes the smoke deterministic; the smoke still
   exercises persistence through the app's own save path.
10. **`src/ui/keymap.ts` / `src/ui/help-model.ts` untouched (not my files).**
    `Z`, `]h`, `[h` are in the command palette (`COMMANDS` in `app.tsx`) but not
    in `?` help or footer hints.

## Not done

- No persistence of the seen set (needs `state.ts`).
- No help-table or footer rows for the three keys.
- No split-view focus window.
- No "focus the next unreviewed hunk across files" — stepping is per file.
  The playlist still owns file order.

## Integrator wiring

- Merge `src/review/focus.ts`, `test/focus.test.ts`, the `src/app.tsx` blocks
  (import after `./review/playlist`, `EMPTY_SEEN` before `App`, signals next to
  `dragAnchor`, focus memos/helpers after `rows`, palette entries, three
  `runCommand` cases, `move`/`scrollRows`, `selectFile`, `jumpToMatch`, the
  `]`/`[` prefix branch, `Z` before the `z` prefix, `focusHeight`/`focusView`/
  `bodyRows`/`bodyTop`, and the JSX header plus `bodyRows`/`bodyTop` render).
- Merge the smoke steps and the `state_dir` isolation.
- Optional: add `Z`, `]h`, `[h` to `src/ui/help-model.ts` `EXTRA_ACTIONS`
  (`view` group) so `?` and the footer list them.
- Optional: add `seenHunks` to `src/state.ts` `Persisted` and hydrate from
  `props.state`.
