# 11 — Range comments and suggestions

Branch: `wave3/selection`
Status: done, gates green

## What shipped

- `Comment` gains optional `endLine` (inclusive) and `suggestion`. Comments
  saved before this change load unchanged; the fields are absent, not null.
- `makeComment` accepts both, drops an `endLine` that does not extend past
  `line`, and keeps a suggestion with trailing whitespace trimmed.
- `reanchor` moves the start line as before, shifts `endLine` by the same
  delta, clamps it to the file's line range on the comment's side, keeps the
  suggestion, and never lets `endLine` fall below the start.
- `buildPrompt` prints `path:start-end` (side suffix once) and a fenced
  `suggestion` block after the note. An empty note prints no blank line, so a
  suggestion-only comment reads cleanly.
- `src/review/selection.ts` is pure: `selectionRange`, `validateSelection`,
  `isSelected`, `rangeLoc`, `SelectionRange`, `SelectionFailure`.
- `src/ui/selection.tsx` adds `SelectionBar`, the visual-mode footer: locator,
  hint or typed error, and a `✎` marker for suggestion mode.
- `src/app.tsx`: `V` starts a selection at the nearest line, `j`/`k` extend,
  `esc` cancels, `c`/`enter` opens the composer for the range, `ctrl+y` in the
  composer toggles suggestion mode (draft is the replacement; empty draft
  cancels on save). Existing keys unchanged.

## Divergences

- `validateSelection(rows, range)` takes the row array again. `SelectionRange`
  is exactly `{ side, start, end, rows }` as briefed; hunk-boundary detection
  needs the hunk header rows, which are deliberately not in `range.rows`.
- `endLine` is inclusive and dropped when `<= line`, so a one-line selection
  produces the same comment an old single-line `c` did.
- Suggestion mode uses the draft as the replacement and leaves the note empty.
  The composer cannot hold both a note and a replacement in one pass; the
  prompt renders a suggestion-only comment without a blank note line.
  Split note + suggestion needs a second draft field in a later phase.
- `ComposerOverlay` still knows only the start line. The range is shown in the
  new `SelectionBar` one row above it. `src/ui/overlays.tsx` was not in this
  workstream's files.
- `V` is deliberately absent from `KEYMAP`; the test asserts it stays free.
  `keys.ts` (wave 4) can register a `visual-range` action without a collision.
- Context lines keep the existing `sideOf` rule: they count as `new`. A
  context + add selection is valid; del + add is `mixed-side`.

## Next-phase must-know

- `commentKey` in `src/review/model.ts` does not include `endLine` or
  `suggestion`. Rows do not paint either today, so the cache is correct. Add
  both if a row ever shows a range badge or suggestion marker.
- `reanchor` moves a range as one block. It does not split a range whose start
  line moved into another hunk, and it detaches only when the quoted start
  line disappears.
- `selectionRange` scans the span on every keystroke and `validateSelection`
  uses `indexOf` on the row array. For a 48k-line file this is well inside the
  keystroke budget, but a long-lived visual mode over a huge file could cache
  the anchor index.

## Tests

New, `test/selection.test.ts`:

- `selectionRange > selects a forward run of new-side lines`
- `selectionRange > orders a reverse selection (cursor above anchor)`
- `selectionRange > skips hunk headers and comment rows`
- `selectionRange > selects a single old-side line`
- `selectionRange > returns null when the span holds no line rows`
- `validateSelection > accepts one side inside one hunk`
- `validateSelection > rejects a mixed add/del selection`
- `validateSelection > rejects a range that crosses a hunk boundary`
- `validateSelection > reports an empty selection`
- `isSelected > matches only line rows on the range's side and numbers`
- `rangeLoc > names one line without a dash`
- `rangeLoc > names a range as start-end`
- `keymap > leaves shift+V free for starting a selection`

New, `test/comments.test.ts`:

- `range and suggestion fields > keeps endLine and suggestion from makeComment`
- `range and suggestion fields > drops an endLine that does not extend past the start line`
- `range and suggestion fields > drops a whitespace-only suggestion`
- `range and suggestion fields > loads a comment saved before ranges unchanged`
- `reanchor of a range comment > shifts endLine by the same delta as the start line`
- `reanchor of a range comment > clamps endLine to the last line on its side`
- `reanchor of a range comment > keeps the suggestion when the line moves`
- `buildPrompt > prints a range as path:start-end with one side suffix`
- `buildPrompt > prints a suggestion as a fenced block after the note`
- `buildPrompt > prints a suggestion-only comment without an empty note line`

## Red output (before implementation)

```
test/selection.test.ts:
error: Cannot find module '../src/review/selection' from
'/Users/afifsohaili/Projects/gitreview/.worktrees/w3-selection/test/selection.test.ts'

 31 pass
 7 fail
 1 error
 92 expect() calls
Ran 38 tests across 2 files.
```

Representative failures:

```
(fail) buildPrompt > prints a suggestion as a fenced block after the note
@@ -4,5 +4,3 @@
     > new value
-    ```suggestion
-    const value = 1
-    ```
(fail) buildPrompt > prints a suggestion-only comment without an empty note line
```

## Mutation checks

- Removing the `endLine` suffix from `buildPrompt` turned
  `buildPrompt > prints a range as path:start-end with one side suffix` red.
- Making `validateSelection` return `null` for mixed sides turned
  `validateSelection > rejects a mixed add/del selection` red.
Both restored; suite green again.

## Gates (from the worktree root)

```
bun run typecheck                                  clean
bun test                                           360 pass, 0 fail, 2284 expect() calls, 18 files
bun run test/bench/bench.ts --check                all inside budget
```

Bench medians: parse 3.27 ms/40, one-file rows 0.22 ms/8, every-file rows
21.95 ms/60, cached keystroke 0.00 ms/4, maxLineWidth 0.18 ms/20,
commentIndex 0.09 ms/5, fuzzy 0.40 ms/12, tree 0.17 ms/10.

## Integrator wiring

- Nothing to wire in `src/app.tsx`; this workstream owned it and the keys are
  live.
- Optional: extend `ComposerOverlay` to take an `endLine` and print
  `path:start-end` in its title. `SelectionBar` already shows the range.
