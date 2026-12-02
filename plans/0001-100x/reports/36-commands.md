# 36 — Command mode

Status: done. Branch `wave8/commands`. All gates green, smoke green.

## What shipped

- `src/ui/commands.ts` (440 lines, pure):
  - `CommandSpec { id, label, args?: "none" | "text" | "path" | "number", run? }`,
    `actionFor` (`run ?? id`).
  - `PALETTE_COMMANDS`: the 27 commands moved out of `src/app.tsx`, unchanged.
  - `DEFAULT_COMMANDS`: every palette command plus `:send`, `:theme <dark|light>`,
    `:mark <a-z>`, `:jump <a-z>`, `:open <path>`, `:line <number>`.
    `:filter <regex>`, `:search <text>`, `:export <md|json>` reuse palette ids
    and declare `text` arguments.
  - `parseCommandLine`: leading `:` and whitespace tolerated, single and double
    quotes, backslash escape inside quotes, `args`/`value`, `argumentMode` and
    `trailingSpace` (a space after the name opens argument mode), typed errors
    `empty`, `unknown`, `unclosed-quote`, `unexpected-args`, `missing-args`,
    `invalid-args`; unknown names carry `suggestion` from a Levenshtein search
    capped at distance 2.
  - `completeCommand`: prefix match on id, case-insensitive, appends a space for
    argument commands, returns nothing once whitespace is in the input.
  - `commandHistory` + `historyPush` / `historyUp` / `historyDown` /
    `historyValue` / `historyReset`: 100 entries, adjacent duplicates dropped,
    draft restored at the bottom of the stack.
  - `expandSequence`: `;` split outside quotes, empty parts dropped, cap 10 with
    `truncated` and a `too-many` error naming the dropped count.
- `test/commands.test.ts` (289 lines, 34 tests).
- `src/app.tsx`:
  - `COMMANDS` now reads `PALETTE_COMMANDS`; the list lives in one place.
  - A space after a command enters argument mode: `j`/`k` type instead of moving
    the cursor, arrows still move it.
  - Enter parses the line; commands with an argument and a trailing space run
    `applyArgument`, everything else runs the existing `runCommand` switch.
  - `:filter <regex>` sets the path filter (invalid regex is an error, no
    change), `:search <text>` jumps to the first match, `:theme dark|light`
    applies a palette, `:export md|json` writes, `:mark`/`:jump` take a letter,
    `:open` takes a file path (exact, then suffix), `:line` takes a line number,
    `:send` sends queued comments through the existing `send()`.
  - `;` sequences run in order; a bad part stops the sequence with its error;
    more than ten runs the first ten and reports the rest.
  - Up/down recall history when the query is empty (or while already recalling);
    typing edits and leaves history mode; Esc closes and resets the cursor.
  - Tab completes the command name and inserts the trailing space for argument
    commands.
  - The palette overlay is untouched.
- `scripts/smoke-herdr.sh`: two checks, `:filter ts$` and `:theme light`.

## Divergences and limits

1. Plain `j`/`k` still move the palette cursor, but only while the query is
   empty. Once a character is typed they become text, otherwise `:jump` and
   `:mark` could not be typed. Arrows and ctrl+n/ctrl+p always move the cursor.
2. `:filter` / `:search` / `:export` with no space keep their palette behaviour
   (open the filter overlay, open the search overlay, export markdown).
   With a space they take the argument path; `:filter ` with an empty argument
   clears the filter, `:search ` clears the query, `:export ` writes markdown.
3. `:open` and `:line` are additions beyond the briefed list. They exist so the
   `path` and `number` argument kinds are real registry entries rather than
   unused type members.
4. `:theme` mutates the shared `C` palette in place. Already painted rows may
   keep their old colours until their next render; the status line and newly
   painted rows change immediately. Smoke verifies the status line, not every
   cell.
5. Command history is in memory for the session. `Persisted` in `src/state.ts`
   has no history field and `state.ts` is outside this brief's files.
6. A sequence over ten commands refuses nothing: the first ten run, then the
   error reports the dropped count. The alternative (refuse all) hides work the
   user asked for.
7. `parseCommandLine("line")` with no argument is `missing-args`; the other
   `text`/`path` kinds allow zero arguments so the UI can distinguish `:filter`
   from `:filter `.
8. The parity test proves the registry covers `PALETTE_COMMANDS` and that every
   extra id is in the documented argument-action set. It cannot statically
   prove the app's `switch` has a branch for each id; the smoke run covers
   `:filter` and `:theme`, and the rest is a read of `runCommand`/`applyArgument`.

## Test names

Parse: parses a command that takes no arguments; parses a text argument and
strips double quotes; strips single quotes around a path with a space; parses a
number argument and rejects a non-number; a number command with no argument is a
typed error; a trailing space opens argument mode without arguments; accepts a
leading colon and surrounding whitespace; looks commands up case-insensitively;
an empty line is a typed error; an unknown command suggests the nearest name
within two edits; nearestCommand only suggests names within two edits; an
unterminated quote is a typed error; a command that takes no arguments rejects
arguments; an empty quoted argument is kept as one empty value.

Completion: completes a prefix and appends a space for an argument command; does
not pad a command that takes no arguments; completion is case-insensitive; an
empty input completes every command; a miss and a typed argument both complete
nothing.

History: pushes entries and ignores blanks; drops consecutive duplicates but
keeps a later repeat; bounds the history at one hundred entries; walks up, then
down, and restores the draft; stops at both ends.

Sequence: splits on semicolons outside quotes; drops empty parts and trims each
command; an empty sequence is empty, not an error; caps a sequence at ten
commands and reports the cap; an unterminated quote in a sequence is a typed
error.

Parity: every palette command has a registry entry; every registry id maps to a
palette command or a documented argument action; registry ids are unique and
every command has a label; every argument command declares its argument kind; a
spec can point at a different dispatch target.

## Red output

First run, before `src/ui/commands.ts` existed:

```
test/commands.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/commands' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w8-commands/test/commands.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
```

First implementation run caught two real bugs:

```
error: expect(received).toBe(expected)
Expected: "theme"
Received: ":theme"
(fail) parseCommandLine > accepts a leading colon and surrounding whitespace

error: expect(received).toBe(expected)
Expected: "draft"
Received: ""
(fail) commandHistory > stops at both ends

 32 pass
 2 fail
 182 expect() calls
```

Both fixed: `stripPrefix` trims whitespace before the colon, and `historyUp` on
an empty history returns the draft instead of ignoring it.

Mutation check: changed `bestDistance <= 2` to `bestDistance <= 0` in
`nearestCommand`.

```
error: expect(received).toBe(expected)
Expected: "filter"
Received: null
(fail) parseCommandLine > nearestCommand only suggests names within two edits

 32 pass
 2 fail
```

Restored, suite green again.

## Gates

- `bun run typecheck`: clean, no output after `$ tsc --noEmit`.
- `bun test`: 1206 pass, 0 fail, 5337 expect() calls, 42 files, 4.72 s.
  Baseline was 1172; this workstream adds 34.
- `bun run test/bench/bench.ts --check`: every line `ok`.
  parse 3.72 ms / 40; rows one file 0.21 / 8; row set 22.38 / 60; keystroke
  0.00 / 4; rows + 2 comments 0.08 / 80; maxLineWidth 0.16 / 20; commentIndex
  0.08 / 5; fuzzy 0.37 / 12; tree 0.17 / 10.
- `HERDR_ENV=1 ./scripts/smoke-herdr.sh`: `smoke passed`, 48 checks.
  New lines:
  `ok: :filter applies a path regex from the command line`,
  `ok: :theme light applies the palette`.

## Wiring the integrator must do

1. Nothing to wire: `src/app.tsx` imports `PALETTE_COMMANDS` from
   `src/ui/commands.ts` and dispatches every registry id.
2. Optional: persist `commandHistoryState` through `Persisted` if history should
   survive a restart. Not done here; `src/state.ts` is outside the file set.
