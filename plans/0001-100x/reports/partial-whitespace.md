# Partial — whitespace marks

Branch: `partials/whitespace`
Commit: one commit on this branch, `feat(ui): draw whitespace instead of hiding it`
(`git show --stat` prints it; a report cannot name its own hash).
Status: done. Closes the "whitespace marks (filter only)" partial from the
wiring audit. No new features.

## What shipped

| File | Change |
|---|---|
| `src/whitespace.ts` | `WhitespaceMode`, `WhitespaceModeParse`, `parseWhitespaceMode`, `lineWhitespaceText` |
| `src/ui/components.tsx` | `LineView` gains `whitespace?`; marks mode paints `lineWhitespaceText` as plain text and skips syntax and word runs |
| `src/ui/commands.ts` | palette entry `whitespace`; `PALETTE_ARGUMENTS.whitespace = "text"` |
| `src/app.tsx` | `whitespaceMode` signal (default `off`); `:whitespace off\|trailing\|all` applies it; every `LineView` receives it |
| `test/whitespace.test.ts` | parse modes, scroll-window composition, ascii marks |
| `test/commands.test.ts` | completion pads `whitespace ` and registry kind is `text` |
| `scripts/smoke-herdr.sh` | temp repo pane with a tab-indented line and a trailing-space line; `:whitespace all` draws both marks |

`parseWhitespaceMode` returns `{ ok: true, mode }` or
`{ ok: false, code: "invalid-mode", error }`. An empty or all-space argument
defaults to `all`. `:ignore-whitespace` is unchanged.

Marks mode deliberately paints one plain span. `composeLine` splits text into
syntax and word-change segments, and a mark could land on a segment boundary
with the wrong colour or be dropped by a run that was not rebuilt. Plain text
keeps every mark exact; the cost is that syntax colour and word-change
background are suppressed while marks are on. Backgrounds for add/del lines
stay because they come from `LineView`, not the segments.

## Red first

The new tests were written against exports that did not exist. The red run
against the pre-change source:

```
test/whitespace.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'lineWhitespaceText' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/p-white/src/whitespace.ts'.
-------------------------------


 33 pass
 3 fail
 1 error
 199 expect() calls
Ran 36 tests across 2 files. [10.00ms]
```

The command test failed on the missing registry kind:

```
error: expect(received).toBe(expected)
Expected: "text"
Received: undefined
(fail) registry parity > every argument command declares its argument kind
```

## Tests added

### parseWhitespaceMode
- empty and all-space input defaults to `all`
- every mode is case-insensitive
- surrounding whitespace is trimmed
- `tabs` returns `invalid-mode` with the accepted values and the `:whitespace all` hint

### lineWhitespaceText
- `all` marks tabs and trailing spaces
- `trailing` marks trailing spaces and leaves the tab raw
- `off` returns the raw slice
- the scroll window is applied before marking
- ascii glyphs are used on request

### commands
- `completeCommand("whites")` returns `whitespace` with `args: "text"` and a padded completion
- the registry declares `whitespace` as a `text` argument

## Mutation checks

| Mutation | Test that went red |
|---|---|
| `lineWhitespaceText` passes `trailing: false` | `lineWhitespaceText > uses ascii marks on request` — `Expected: ">   value..", Received: ">   value  "` (4 tests red) |
| remove `whitespace: "text"` from `PALETTE_ARGUMENTS` | `registry parity > every argument command declares its argument kind` — `Expected: "text", Received: "none"` |

Both restored; the suite returned to green.

## Gates

`bun run typecheck` — clean.

`bun test` — 1796 pass, 0 fail, 7780 expect, 60 files (was 1739).

`bun run test/bench/bench.ts --check`:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 3.50 ms | 40 ms ok |
| rows: one file with 20 comments | 0.43 ms | 8 ms ok |
| row set: every file | 43.21 ms | 60 ms ok |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms ok |
| rows: every file with 2 comments | 0.05 ms | 80 ms ok |
| maxLineWidth: every file | 0.15 ms | 20 ms ok |
| commentIndex: 2,000 comments | 0.09 ms | 5 ms ok |
| fuzzy: 1,000 paths, 3 chars | 0.37 ms | 12 ms ok |
| tree: every file | 0.15 ms | 10 ms ok |

No budget raised.

`./scripts/smoke-herdr.sh` — passed, including the new step:

```
ok: the whitespace pane paints
ok: :whitespace all sets the mode
ok: the tab is drawn as a mark
ok: trailing spaces are drawn
ok: q quits to the shell
smoke passed
```

The whitespace pane uses a temporary git repo whose diff contains
`\tindented` and `spaced  `, so the marks are asserted on known content. The
existing 60-odd steps ran unchanged and green.

## Divergences

1. **`:whitespace` with no trailing space reports the current mode instead of
   setting `all`.** Vim-style parsing only enters argument mode on a space, so
   `:whitespace` is a no-arg invocation and the palette path runs
   `runCommand("whitespace")`, which prints `whitespace off` or the current
   mode. `:whitespace ` (trailing space) and `:whitespace all` both set `all`.
   This keeps the parser's existing rule intact.
2. **The `?` overlay does not gain a row.** Help rows come from `KEYMAP` and
   `EXTRA_ACTIONS` in `src/ui/help-model.ts`, which is outside this partial's
   file set. `whitespace` is a palette-only command, and the existing `palette`
   row ("run a command") already covers it. Completion and the registry agree
   through the shared `DEFAULT_COMMANDS` entry.
3. **Side-by-side view stays plain.** `SideBySideView` renders its own cells and
   does not use `LineView`; the mode reaches only the unified `LineView`. The
   brief asked for every `LineView`, and there is one.
4. **`off` is the default, not `all`.** The brief says default `off`, while an
   empty `:whitespace` argument means `all`. Both are implemented as written.
5. **Marks follow the scroll slice.** `lineWhitespaceText` slices by characters
   first, then expands tabs. A horizontally scrolled view can therefore show a
   tab mark at the left edge even when the tab's real column is off-screen. That
   matches the old `sliceText` behaviour for plain lines.

## Not verified

- No manual glyph comparison against a real terminal at 8-column tab stops; the
  smoke only asserts the arrow and the trailing dot exist.
- The smoke's mark glyphs are unicode on this machine. The ascii path is unit
  tested but not smoke tested.
