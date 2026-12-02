# 25 — Vim operators + visual

Branch: `wave5/operators`
Status: done. Module tested, app wired, all gates green.

## What shipped

| File | Lines | Change |
|---|---|---|
| `src/ui/operators.ts` | 161 (new) | `Operator`, `parseOperator`, `operatorTarget`, `yankPayload`, `deleteCommentsInRange`, `operatorSummary`, `osc52Sequence` |
| `test/operators.test.ts` | 267 (new) | 30 tests across 7 describes |
| `src/app.tsx` | +71/-3 | visual `y` / `d`; browse `y` / `Y`; OSC52 write with `yank.txt` fallback |
| `scripts/smoke-herdr.sh` | +20 | `V`, `y`, `Y`, visual `d` |

No comments added beyond the existing JSDoc style. No `any`. No new dependency.

## Behaviour

- Visual: `y` copies `path:start-end`, `d` removes queued comments whose span
  overlaps the range, `c` still opens the range composer, `esc` cancels.
- Browse: `y` copies `path:line` at the nearest diff line, `Y` copies the file
  path. `d` still opens the `dd` prefix; visual `d` never reaches it.
- Clipboard: OSC52 escape written to stdout when there is a TTY and `TERM` is
  not `dumb`; tmux/screen get the device-control wrapper. Otherwise the status
  line carries the payload and the text is written to
  `<stateDir>/yank.txt` (`GITREVIEW_STATE_DIR` honoured).
- No clipboard package, no `pbcopy`, no platform branch.

## Red first

Module missing:

```
test/operators.test.ts:
# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/operators' from '.../test/operators.test.ts'
-------------------------------
 0 pass
 1 fail
 1 error
```

Green after implementation: `30 pass, 0 fail, 47 expect()`.

## Test names

### parseOperator
- reads y as a complete yank
- reads yy as a completed yank prefix
- holds d until the second d, so dd keeps working
- reads c as a complete comment
- returns null for an unknown key and for a mismatched pending
- leaves shift keys to the caller

### operatorTarget
- builds a range from a forward visual span
- builds a line target when anchor and cursor are the same row
- skips hunk headers and comment rows but keeps both sides
- names the comment kind for a delete
- returns null when the span holds no line rows

### yankPayload
- prints path:line for one line
- prints path:start-end for a range
- quotes every line
- builds a minimal unified hunk
- returns an empty payload when there is no text
- drops a trailing newline instead of emitting a blank quoted line

### deleteCommentsInRange
- returns only queued comments inside the range
- uses the multi-line span of a comment
- returns no ids when the range is empty or nothing matches

### operatorSummary
- summarises a line yank
- summarises a range yank with its line count
- counts deleted comments, including none
- summarises comment and jump
- leaves out the colon when there is no path

### osc52Sequence
- wraps the base64 text in an OSC52 clipboard sequence
- wraps for tmux so the outer terminal sees it
- returns null when there is no tty, no text, or a dumb terminal

### keymap conflicts
- leaves y and Y free for the operator keys
- keeps dd as the only delete-comment binding

## Mutation checks

| Mutation | Tests that went red |
|---|---|
| `deleteCommentsInRange` ignored `status !== "queued"` (`return false` → `return true`) | `returns only queued comments inside the range` |
| `parseOperator("d", "")` completed immediately instead of holding the prefix | `holds d until the second d, so dd keeps working`; `returns null for an unknown key and for a mismatched pending` |
| `operatorTarget` used `Math.max(...lines)` for `start` | `builds a range from a forward visual span`; `skips hunk headers and comment rows but keeps both sides` |

Each mutation restored; suite back to 648 pass.

## Gates

`bun run typecheck` — clean.

`bun test` — 648 pass, 0 fail, 3371 expect, 27 files.

`bun run test/bench/bench.ts --check`:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 3.71 ms | 40 ms ok |
| rows: one file with 20 comments | 0.19 ms | 8 ms ok |
| row set: every file | 21.70 ms | 60 ms ok |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms ok |
| rows: every file with 2 comments | 0.07 ms | 80 ms ok |
| maxLineWidth: every file | 0.18 ms | 20 ms ok |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms ok |
| fuzzy: 1,000 paths, 3 chars | 0.35 ms | 12 ms ok |
| tree: every file | 0.16 ms | 10 ms ok |

No budget raised.

## Smoke (`HERDR_ENV=1 ./scripts/smoke-herdr.sh`)

```
ok: V starts a range
ok: y yanks the selected range
ok: Y yanks the file path
ok: dd deletes the comment under the cursor
ok: visual d deletes the comment in the range
[... all prior steps ...]
smoke passed
```

## Divergences

1. **`operatorTarget` takes `{ path, rows }`, not bare `rows`.** `Row` carries no
   file path and no side, and the 4-argument signature had nowhere else to get
   the path. `OperatorSource` keeps the argument count; callers pass
   `{ path: currentFile()?.path ?? "", rows: rows() }`.
2. **`operatorSummary(operator, target, count?)` has an optional third
   argument.** The target has no notion of how many comments matched, so a
   delete summary computed from `target.lines.length` would lie. The app passes
   the real id count.
3. **`parseOperator("d", "")` returns `pending: "d"`, not a ready delete.**
   Outside a selection `d` must keep the `dd` prefix; the app only treats the
   visual branch as an immediate delete. This is what keeps `dd` working.
4. **`Y` is resolved in `src/app.tsx`, not in `parseOperator`.** Shift
   detection already lives in the app (`upper`); a pure module would need the
   shift flag as another argument. `parseOperator` returns null for `"Y"`.
5. **`yankPayload(..., "patch")` builds a context-only hunk.** The module only
   receives `quote`, the visible source text; it cannot produce `-`/`+` lines
   without the pre-image. The output is a valid pasted-into-a-diff hunk.
6. **OSC52 lives inline in `src/app.tsx`.** `osc52Sequence` is pure and tested;
   the write and fallback are three lines in `writeYank`. No clipboard module
   was added because the brief owns only `operators.ts`, `app.tsx` and the test.
7. **Fallback path not exercised by the smoke.** The smoke runs in a real TTY,
   so `osc52Sequence` returns a sequence and `yank.txt` is not written. The
   fallback is unit-tested only at the sequence level (`null` for no TTY).
   Unverified: the `Bun.write` to `stateDir()/yank.txt` on a non-TTY.
8. **`scripts/smoke-herdr.sh` extended.** Explicitly allowed by the brief; new
   steps are `V`/`j`/`y`, `Y`, and visual `d` after a fresh comment.
9. **Visual `d` cancels the selection even when no comment matched.** A range
   with nothing to delete should not leave the user in visual mode.
10. **`src/ui/keymap.ts` untouched (not my file).** `y`/`Y` and visual `d` do
    not appear in the help table or footer hints yet; visual hints inside the
    range bar were updated in `app.tsx`.

## Not done

- No `>` indent operator (the brief says there is no indent concept in this
  tool).
- No visual count (`3y`); counts landed in wave 4 and are not applied to
  operators.
- `yankPayload` `quote` and `patch` kinds are exported and tested but the app
  only uses `path`. Wiring `quote`/`patch` needs the source text of a range and
  a key to choose the payload.
- `keymap.ts` entries for `y`, `Y`, and visual `d`.

## Integrator wiring

- Merge `src/ui/operators.ts`, `test/operators.test.ts`, the `src/app.tsx` block
  (imports at lines ~25 and ~54, helpers after `openSelectionComposer`, key
  branches in the visual block and after the `z` prefix), and the smoke steps.
- Optional: add `yank` / `yank-path` / `delete-range` entries to
  `src/ui/keymap.ts` so help and footer list them. Visual-only `d` cannot be a
  single keymap entry without an action id.
- No config, CLI, or state-schema change.
