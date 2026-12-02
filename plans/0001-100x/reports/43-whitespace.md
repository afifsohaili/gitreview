# 43 — Whitespace

Status: complete, gates green, one commit on `wave9/whitespace`.
Date: 2026-12-02

## What shipped

`src/whitespace.ts` (new, 191 lines), pure, no JSX, no new dependency:

- `expandTabs(text, tabWidth, startColumn = 0)` -> spaces. Tabs advance to the
  next tab stop measured from `startColumn`; wide CJK/emoji count two columns and
  combining marks count zero, so a tab lands in the same terminal column at
  every start. `tabWidth` is floored; anything outside 1–8 (including `0`, `9`,
  `NaN`, `0.5`) falls back to 4. A negative or non-finite `startColumn` is 0.
- `visibleWhitespace(text, marks)` -> display text. `trailing` turns only the
  end-of-line spaces into `·`; `tabs` turns a tab into `→` plus padding to the
  next stop; `eol` appends `¶`. `ascii: true` swaps in `.`, `>`, `$`. A trailing
  `\r` is treated as the CRLF ending, not content. `tabWidth` may be overridden.
  Every non-whitespace character is copied through unchanged.
- `stripTrailing(text)` removes a trailing run of spaces and tabs only.
- `normalizeEol(text)` rewrites `\r\n` and lone `\r` to `\n`.
- `sameIgnoringWhitespace(a, b)` normalises EOL, collapses every whitespace run
  to one space and trims. `whitespaceOnlyChange(a, b)` is the same check plus
  `a !== b`.
- `ignoreWhitespaceFilter(files)` copies the file/hunk/line tree and turns each
  whitespace-only del/add pair into a context line carrying the del's `oldNo`
  and the add's `newNo`, with the add-side text. A block with no whitespace-only
  pair keeps its original del-then-add order. Line numbers, `additions`,
  `deletions`, hunk headers, hunk count and line count are preserved. The input
  array, files, hunks and lines are never mutated.
- `renderWidth(text, tabWidth)` -> terminal columns with tabs expanded and the
  same tab-width clamp, for horizontal scroll and wrap math.

`test/whitespace.test.ts` (new, 375 lines), 57 tests, 104 assertions.

## Tests

`expandTabs`:

- `expands a tab at column zero to a full tab stop`
- `expands to the next stop after text`
- `starts at the given column`
- `aligns every tab at every start column`
- `advances past text before the start column`
- `honours every tab width from 1 to 8`
- `falls back to four for an invalid tab width`
- `floors a fractional tab width inside the range`
- `treats a negative start column as zero`
- `counts a wide character as two columns`
- `leaves text without tabs untouched`

`renderWidth`:

- `counts one column per plain character`
- `counts an expanded tab`
- `clamps an invalid tab width like expandTabs`
- `counts wide characters twice`
- `is zero for an empty line`

`stripTrailing`:

- `removes trailing spaces`
- `removes trailing tabs and mixed runs`
- `keeps interior whitespace`
- `turns a whitespace-only line into an empty line`

`normalizeEol`:

- `rewrites CRLF and lone CR to LF`
- `leaves LF alone`
- `is empty for empty input`

`sameIgnoringWhitespace`:

- `treats a reindent as equal`
- `treats collapsed runs as equal`
- `treats a trailing-only difference as equal`
- `treats CRLF as a line ending, not content`
- `treats whitespace-only and empty lines as equal`
- `keeps a removed interior space as a difference`
- `keeps a changed word as a difference`
- `collapses a non-breaking space run`
- `keeps unicode text exact`

`whitespaceOnlyChange`:

- `is true for a reindent`
- `is false for identical lines`
- `is false for a real change`

`visibleWhitespace`:

- `leaves the line alone with no marks on`
- `marks every combination of trailing, tabs and eol`
- `marks trailing spaces only, never interior ones`
- `marks a whitespace-only line`
- `uses ASCII marks on request`
- `never alters non-whitespace characters`
- `aligns a tab after a wide character`
- `marks trailing whitespace before a CRLF ending`
- `keeps a tab when tabs are off but still aligns later tabs`
- `honours a custom tab width`
- `appends the eol mark to an empty line`

`ignoreWhitespaceFilter`:

- `collapses a reindent pair to context and keeps line numbers`
- `collapses a trailing-space pair to context`
- `keeps a real change as a del/add pair`
- `keeps the hunk header, counts and file counts`
- `collapses each whitespace-only pair inside a block and keeps the real one`
- `keeps an unpaired deletion`
- `keeps an addition without a deletion`
- `does not mutate the input`
- `returns an empty list for an empty diff`
- `passes a binary file through unchanged`
- `keeps every file when nothing is whitespace-only`

## Red output

Before `src/whitespace.ts` existed:

```
test/whitespace.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/whitespace' from '.../test/whitespace.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [7.00ms]
```

Mutation checks after green:

1. `expandTabs` tab math changed from `width - (column % width)` to `width`:
   `53 pass, 4 fail`, caught by `aligns every tab at every start column`,
   `advances past text before the start column` and `counts a wide character as
   two columns`.
2. `whitespaceOnlyChange` forced to `false`: `51 pass, 6 fail`, caught by
   `collapses a reindent pair to context`, `collapses a trailing-space pair to
   context`, `collapses each whitespace-only pair inside a block`, `keeps an
   unpaired deletion`, and the two `whitespaceOnlyChange` true cases.

Both restored; suite green again.

## Gates

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1385 pass, 0 fail, 6660 expect calls, 47 files (base 1328 plus
  the 57 new tests here).
- `bun run test/bench/bench.ts --check`: all inside budget — parse 3.79/40,
  rows one file 0.23/8, row set every file 22.27/60, cached keystroke 0.00/4,
  rows every file with comments 0.07/80, maxLineWidth 0.17/20, commentIndex
  0.08/5, fuzzy 0.45/12, tree 0.16/10. No budget changed.

## Divergences

- `visibleWhitespace` marks **trailing** spaces, not every interior space.
  Marking all spaces would make code unreadable and the brief names trailing
  spaces as the invisible case. This matches the existing private helper in
  `src/ui/view.tsx`.
- The options object gained `ascii` and `tabWidth` beyond `{ trailing, tabs,
  eol }`. Without them ASCII mode and non-4 tab stops could not be requested.
- A `tabWidth` of 9 is treated as invalid and becomes 4, not clamped to 8.
  The brief says 1–8 valid, invalid falls back to 4.
- `sameIgnoringWhitespace` collapses every JS whitespace run, including NBSP.
  A removed interior space (`a b` vs `ab`) is still a real difference.
- A collapsed pair keeps the add-side text, so the displayed line is the new
  content; trailing spaces remain in that text for `visibleWhitespace` to show.
- `additions` and `deletions` on the file are left as git reported them even
  when lines collapse to context, per "preserve line numbers, counts and hunks".
- `src/ui/view.tsx` already has private `expandTabs` and `visibleWhitespace`
  with a hardcoded tab stop of 4. They are not mine to edit; the integrator
  should delete them and import from `src/whitespace.ts` so tab width cannot
  drift between the single-column and split views.

## What the integrator must wire

`W` is already "toggle line wrap"; do not reuse it.

1. `src/ui/commands.ts`: add to `PALETTE_COMMANDS`
   `{ id: "ignore-whitespace", label: "ignore whitespace-only changes", keys: "" }`
   and `{ id: "whitespace", label: "show trailing spaces, tabs and EOL", keys: "" }`;
   add `whitespace: "text"` to `PALETTE_ARGUMENTS` so `:whitespace trailing,tabs,eol`
   parses. `DEFAULT_COMMANDS` picks both up automatically.
2. `src/app.tsx`: hold `ignoreWhitespace` and `whitespaceMarks` signals. When
   `ignoreWhitespace` is on, pass the loaded files through
   `ignoreWhitespaceFilter(files)` before row building and rebuild rows on
   toggle; clear derived caches so the cached rows do not outlive the filter.
   The palette actions are `ignore-whitespace` and `whitespace`; the latter
   parses its argument list (`trailing`, `tabs`, `eol`, `ascii`, `off`).
3. `src/ui/components.tsx` (owned by its wave owner, not edited here): give
   `LineView` a `whitespace?: WhitespaceMarks` prop and render
   `visibleWhitespace(line.text, props.whitespace)` before `sliceText` /
   `composeLine`. Keep `renderWidth` in the scroll math so a marked tab still
   occupies its stop.
4. `src/ui/view.tsx`: replace the private `expandTabs` / `visibleWhitespace`
   with imports; pass the marks through to the split cells.
5. No key binding was claimed. `:whitespace` with no argument can turn marks on
   with all three flags, matching the palette-first wording in the brief.
