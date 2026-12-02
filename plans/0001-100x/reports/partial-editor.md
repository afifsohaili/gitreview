# Partial — `g e` editor handoff

Status: complete, gates green, one commit on `partials/editor`.
Branch: `partials/editor`.
Worktree: `/Users/afifsohaili/Projects/gitreview/.worktrees/p-editor`.
Commit: `feat(ui): open the current line in the editor and come back` (the commit
that carries this report).

## The gap this closes

The wiring audit lists "`g e` editor handoff not wired" (`PLAN.md:203`) and counts
it under Partial (5) at `PLAN.md:241`. `src/resolve.ts` could build an editor
command (`editorCommand`) and run it through a seam (`openInEditor`), but no key
called it. `g` + `e` did nothing and no status said so.

This partial adds the key, the environment precedence, the terminal handoff, the
reload, and a live smoke check. No keymap, memory, whitespace or fold code is
touched.

## What shipped

### `src/resolve.ts`

| Export | Shape |
|---|---|
| `EditorSource` | `"GITREVIEW_EDITOR" \| "VISUAL" \| "EDITOR" \| "fallback"` |
| `EditorChoice` | `{ ok: true; editor; source } \| { ok: false; code: "empty-editor"; message }` |
| `editorFromEnv(env)` | picks the first set variable, trims it, falls back to `vi` |
| `EditorTarget` | `{ path: string; line: number }` |
| `editorTarget(file, row)` | `EditorTarget \| null` for a new-side line row |
| `spawnInheritedEditor(command)` | spawns with `stdin/stdout/stderr: "inherit"`, awaits exit |

- Precedence is `GITREVIEW_EDITOR`, `VISUAL`, `EDITOR`, then `vi` with source
  `fallback`. A value is trimmed but flags survive, so `"code --wait"` stays one
  string and `editorCommand` splits it.
- An empty or whitespace-only value is rejected with `code: "empty-editor"` and
  a message naming the variable. It does not fall through to the next variable:
  `GITREVIEW_EDITOR=` is a deliberate clear, and silently opening `vi` would hide
  it. An unset (undefined) variable is skipped, not rejected.
- `editorTarget` returns the `path` and `newNo` of a `line` row. A deleted line
  has `newNo === null`, so it returns null; a `fold` row, hunk row or comment row
  returns null; a missing file or row returns null. Context and added lines
  resolve to their new-side number.
- `spawnInheritedEditor` shares `resolveExecutable` with the existing background
  spawner. `resolveExecutable` checks a path with `/` directly instead of going
  through `Bun.which`: `Bun.which("/usr/bin/true")` returns `null`, so an absolute
  `GITREVIEW_EDITOR` would have failed as "not installed". A bare name still uses
  `Bun.which` and `PATH`.

### `src/app.tsx`

- `withTerminalHandedOff(work)` calls `renderer.suspend()`, awaits the work, and
  calls `renderer.resume()` in `finally`, so a throw from the spawn still puts
  the TUI back on the tty.
- `openCurrentLine()`:
  1. `editorTarget(currentFile(), rows()[cursor()])`; null sets status
     `nothing to open on this line` and returns before any env or spawn.
  2. `editorFromEnv(process.env)`; a rejected choice sets its message as status.
  3. Host check: `detectMultiplexer(process.env)` plus `basename` of the first
     editor token. If the editor is the multiplexer hosting this TUI (`tmux`
     under tmux, `screen` under screen), it sets
     `tmux is this TUI's multiplexer; open a pane instead` and returns. No editor
     name other than the detected host is special-cased.
  4. `openInEditor` with `path.resolve(props.repo, target.path)`, `line`, and
     `run: spawnInheritedEditor`, wrapped by `withTerminalHandedOff`.
  5. A typed failure sets `result.message` as status; success awaits
     `reload("edited")`, then sets status `editor exited`.
- Dispatch: `if (name === "e" && !upper) return void openCurrentLine()` inside the
  `pending() === "g"` block, after `g d` and before `g t`. `gE` is left alone
  (`E` is export when no prefix is pending).

### `scripts/smoke-herdr.sh`

- New pane with `GITREVIEW_EDITOR=/usr/bin/true`, `j j`, `g e`.
- Checks: the pane paints, `g e` reaches status `editor exited`, the footer still
  paints `files ·` after resume, and `j` still moves the cursor after the editor
  exits (the TUI is alive and taking keys).
- Reuses the fold pane to check the guard: `g e` on a fold row reports
  `nothing to open on this line`. That pane also gets `GITREVIEW_EDITOR=/usr/bin/true`
  so a wrong cursor position fails loudly instead of trapping vim in the tab.
- Cleanup closes the editor tab and removes its state directory.
- No real editor is launched anywhere in the smoke.

## Tests added

`test/resolve.test.ts` — 16 new tests, 67 in the file.

`editorFromEnv` (8):

- prefers `GITREVIEW_EDITOR` over `VISUAL` and `EDITOR`
- prefers `VISUAL` over `EDITOR` when `GITREVIEW_EDITOR` is unset
- uses `EDITOR` when the two higher variables are unset
- falls back to `vi` with source `fallback`
- trims whitespace around a value that carries flags
- rejects an empty `GITREVIEW_EDITOR` instead of falling through to `VISUAL`
- rejects a whitespace-only `VISUAL` and names the variable
- treats `undefined` as missing, not empty

`editorTarget` (6):

- returns the path and new-side line for an added line
- returns the new-side number for a context line
- returns null for a deleted line
- returns null for a fold row
- returns null for a hunk header row
- returns null when there is no file or no row

`spawnInheritedEditor` (2):

- runs an absolute executable path and reports its exit code (`/usr/bin/true` → 0)
- reports 127 for a missing absolute path

`editorCommand` is unchanged and still green (11 tests).

## Red first

Before `src/resolve.ts` exported the new names:

```
$ bun test test/resolve.test.ts
bun test v1.3.14 (0d9b296a)

test/resolve.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'editorTarget' not found in module '/Users/afifsohaili/Projects/gitreview/.worktrees/p-editor/src/resolve.ts'.
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [69.00ms]
```

The same run was red for `editorFromEnv`. After the implementation: 65 pass, then
67 pass once the spawn tests were added.

## Mutation check

1. Removed the `newNo === null` guard in `editorTarget` and coerced with `?? 0`:

```
(fail) editorTarget > returns null for a deleted line [1.03ms]
 64 pass
 1 fail
```

2. Disabled the empty-value branch in `editorFromEnv` (compared against `"\0"`):

```
(fail) editorFromEnv > rejects an empty GITREVIEW_EDITOR instead of falling through to VISUAL [0.26ms]
(fail) editorFromEnv > rejects a whitespace-only VISUAL and names the variable [0.05ms]
 63 pass
 2 fail
```

Restored both; 67 pass, 0 fail in `test/resolve.test.ts`, 1842 pass overall.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/p-editor`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1842 pass, 0 fail, 7853 expect calls, 60 files.
- `bun run test/bench/bench.ts --check`: exit 0, no budget raised.

| Benchmark | Median | Budget | Detail |
|---|---:|---:|---|
| parse 3.6 MB patch | 4.09 ms | 40 ms | 3.18 MB, 200 files |
| rows: one file with 20 comments | 0.42 ms | 8 ms | 8 hunks |
| row set: every file | 42.61 ms | 60 ms | 200 files |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms | 48,000 lines |
| rows: every file with 2 comments | 0.05 ms | 80 ms | 200 files |
| maxLineWidth: every file | 0.15 ms | 20 ms | 200 files |
| commentIndex: 2,000 comments | 0.06 ms | 5 ms | one pass |
| fuzzy: 1,000 paths, 3 chars | 0.38 ms | 12 ms | rankFiles |
| tree: every file | 0.16 ms | 10 ms | 200 files |

- `./scripts/smoke-herdr.sh`: exit 0, `smoke passed`, 86 `ok:` lines, 1 `skip:`
  (no binary file in the diff). Every check up to the editor section passed,
  then:

```
ok: g e on a fold row says there is nothing to open
ok: the editor pane paints
ok: g e reports editor exited
ok: the footer still paints after the editor exits
ok: keys still move after the editor exits
ok: the keymap pane paints
ok: a custom keymap moves down on n
ok: q quits to the shell
smoke passed
```

The keymap checks and `q` quit are after the editor section, so the run also
shows the multiplexer-free TUI still quits normally after a handoff.

## Divergences

- The smoke uses `GITREVIEW_EDITOR=/usr/bin/true`, not `/bin/true`: macOS has no
  `/bin/true`, and the brief's path would report 127 instead of exercising the
  handoff. Same intent (an executable that exits 0 immediately).
- `Bun.which` returns null for an absolute path. `resolveExecutable` now checks
  any value containing `/` with `fs.existsSync` before spawning. This is a fix in
  the existing background spawner's path (`spawnEditor` shares it), not a new
  feature.
- The final status is `editor exited`; it replaces the reload's own
  `edited · <note>` status. The diff was reloaded, but the note from the reload is
  not shown. The brief asked for `editor exited` as the status.
- The host-multiplexer case sets a status only. It does not offer to open a pane,
  and it does not treat any other editor name as special.
- `g e` inside the commit/history overlay uses the overlay file's path. If that
  path is absent at `props.base`, the editor opens a missing file; no guard was
  added.

## Not verified

- Real `nvim` and `code` behavior. No interactive editor was started in any gate.
  The inherited-stdio path is proven only with `/usr/bin/true` and a missing
  absolute path; terminal state restore after a full-screen editor is unverified.
- Resize during suspension. No `SIGWINCH` was sent while the renderer was
  suspended; the resume path repaints at the pre-suspend dimensions.
- Ctrl-C, Ctrl-Z and job control while the editor holds the tty.
- The `tmux`/`screen` host branch has no test. `detectMultiplexer` is tested
  elsewhere; the `g e` branch that consumes it is not.
- `editorFromEnv` reads `process.env` at keypress time, so changing the variable
  during a session takes effect on the next `g e`. Untested in the smoke.
