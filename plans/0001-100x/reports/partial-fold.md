# Partial — large-diff fold emits rows

Status: complete, gates green, one commit on `partials/fold`.
Branch: `partials/fold`.
Worktree: `/Users/afifsohaili/Projects/gitreview/.worktrees/p-fold`.
Commit: `feat(diff): fold long unchanged runs into one row` (the commit that
carries this report).

## The gap this closes

The wiring audit listed "large-diff fold (10k limit wired, fold not)."
`foldUnchanged` in `src/diff.ts` computed `{ hidden, afterLine }` and had tests,
but the row model never emitted a fold row. `rowsForFile` only produced hunk,
line and comment rows, so every unchanged line still occupied a screen row.

This partial gives the row model a fold row and a fold-aware builder. No
`src/app.tsx`, component or keymap change is included; the exact wiring is at
the end.

## What shipped

### `src/review/model.ts`

| Export | Shape |
|---|---|
| `FoldRow` | `{ kind: "fold"; hidden: number; afterLine: number }` |
| `FoldedRow` | `Row \| FoldRow` (the `Row` union is unchanged) |
| `FoldedRowsOptions` | `{ context?: number; expanded?: ReadonlySet<string> }` |
| `foldKey(path, fold)` | `path + ":" + afterLine + ":" + hidden` |
| `rowsForFileFolded(file, comments, options)` | `(Row \| FoldRow)[]` |
| `foldIndex(rows)` | `IndexedFoldRow[]` |
| `toggleFold(expanded, key)` | a new `Set<string>` |
| `foldStats(rows)` | `{ rows, folds, hidden }` |

- `rowsForFileFolded` calls `foldUnchanged` per hunk. The default context is
  `DEFAULT_CONTEXT` (3) imported from `src/diff.ts`, so the fold and summary
  defaults cannot drift.
- `afterLine` keeps the `foldUnchanged` meaning: the 0-based index into the
  hunk's line array of the last visible line before the fold. `-1` means the
  fold starts the hunk. It is not a row index and not a file line number.
- A fold row is emitted immediately after the line named by `afterLine`, and
  therefore after that line's comment rows. A fold at `-1` follows the hunk
  header.
- `expanded` is checked against the final fold key. When the key is present the
  fold row is omitted and its lines are emitted normally.
- A context line carrying any comment is pinned. A hidden run that contains a
  pinned line is split around it, so a commented line is never hidden. The split
  pieces get their own `afterLine`/`hidden`, and therefore their own keys.
- `rowsForFile` is byte-for-byte the same behavior. `buildRows` was split into
  `commentsByLine` and `lineRowAt` so the plain and folded builders share code;
  the plain path still returns the same row references and shape.
- `foldIndex` returns `FoldRow & { index }` named `IndexedFoldRow`. `index` is
  the row position in the supplied array.
- `toggleFold` never mutates its input set. `foldStats.rows` is the total row
  count including fold rows; `hidden` is the sum of `hidden`.

No new dependencies. `src/review/model.ts` already imported from `../highlight`
and `./memory`; the only new import is `DEFAULT_CONTEXT`, `foldUnchanged` and
the `Fold` type from `../diff`.

## Tests added

`test/model.test.ts` — 21 new tests, 53 in the file.

`foldUnchanged rows` (12):

- context 3 folds the middle of a long unchanged hunk
- context 0 folds a run at the hunk start
- context 0 folds a run at the hunk end
- context 1 keeps one line at each side of the fold
- an expanded key restores the hidden lines and drops the fold row
- expanding one fold leaves the other folded
- a comment inside a hidden run splits the run around it
- a comment on a visible context line does not add a fold
- a run of exactly twice the context does not fold
- keeps folds inside their own hunk
- no file yields no rows
- does not mutate the file, its lines, comments, or the expanded set

`foldIndex` (3):

- returns each fold with its row index
- returns no folds for rows without fold rows
- keys are stable for the same path and fold

`toggleFold` (3):

- adds a key without mutating the input set
- removes a key that is already expanded
- toggling twice restores the original set

`foldStats` (3):

- counts rows, folds and hidden lines
- counts every fold of a multi-fold file
- reports zero for rows without folds

The line-number assertions run against `numberOf(row.line)`, so a fold that
hides the wrong range fails the test. The immutability test serialises the file
and comment array before and after, and checks the `expanded` set stays empty.

## Red first

Before `src/review/model.ts` exported the new names:

```
$ bun test test/model.test.ts
bun test v1.3.14 (0d9b296a)

test/model.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'foldIndex' not found in module '/Users/afifsohaili/Projects/gitreview/.worktrees/p-fold/src/review/model.ts'.
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [68.00ms]
```

## Mutation check

Removed the pinning rule in `pinnedIndexes` (replaced the `pinned.add(index)`
guard with `void byLine`), so comments no longer split a run.

```
(fail) foldUnchanged rows > a comment inside a hidden run splits the run around it [1.17ms]
 52 pass
 1 fail
```

Restored; re-ran: 53 pass, 0 fail.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/p-fold`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1807 pass, 0 fail, 7793 expect calls, 60 files.
- `bun run test/bench/bench.ts --check`: exit 0, no budget raised.

| Benchmark | Median | Budget | Detail |
|---|---:|---:|---|
| parse 3.6 MB patch | 3.74 ms | 40 ms | 3.18 MB, 200 files |
| rows: one file with 20 comments | 0.47 ms | 8 ms | 8 hunks |
| row set: every file | 44.02 ms | 60 ms | 200 files |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms | 48,000 lines |
| rows: every file with 2 comments | 0.05 ms | 80 ms | 200 files |
| maxLineWidth: every file | 0.17 ms | 20 ms | 200 files |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms | one pass |
| fuzzy: 1,000 paths, 3 chars | 0.36 ms | 12 ms | rankFiles |
| tree: every file | 0.16 ms | 10 ms | 200 files |

No benchmark covers `rowsForFileFolded`; the bench file belongs to workstream
02 and was not touched. The folded path is one `foldUnchanged` pass per hunk
plus the same row build as `rowsForFile`, so it should stay linear, but that is
unmeasured.

## App wiring the UI agent must do

All of this is in `src/app.tsx` (and the helper signatures listed in step 4).
Nothing below is applied in this branch.

### 1. Import

Extend the existing model import at `src/app.tsx:59`:

```ts
import {
  commentIndex,
  createRowCache,
  foldKey,
  foldStats,
  numberOf,
  rowsForFileFolded,
  sideOf,
  toggleFold,
  type FoldedRow,
  type FoldRow,
  type LineRow,
} from "./review/model"
```

`foldIndex` is only needed if the UI wants the fold list for a footer count;
`foldStats` covers that.

### 2. Folder state

Next to the other view signals (near `const rowCache = createRowCache()`):

```ts
const [foldContext, setFoldContext] = createSignal(3)
const [expandedFolds, setExpandedFolds] = createSignal<ReadonlySet<string>>(new Set())
```

`foldContext` is the number of context lines kept on each side, not the diff
`-U` value. The diff default is 12; folding to 3 is the point. Do not persist
`expandedFolds` as review state. Clear it in the reload handler that calls
`setAllFiles(next)` so a new diff cannot inherit old keys.

### 3. Replace the rows memo

At `src/app.tsx:370`, replace:

```ts
const rows = createMemo(() => rowCache.rowsForFile(currentFile(), comments()))
```

with:

```ts
const rows = createMemo<FoldedRow[]>(() =>
  rowsForFileFolded(currentFile(), comments(), {
    context: foldContext(),
    expanded: expandedFolds(),
  }),
)
```

Keep `rowCache.rowsForFile` for `movedLineKeys`, `maxLineWidth`, and the cache
stats. Only the display row array changes. `rowCache` does not cache folded
rows; the memo is the cache for now.

### 4. Teach the row helpers about `fold`

These currently take `Row[]` and are called with `rows()`:

| Helper | File | Call site |
|---|---|---|
| `outlineRows(rows)` | `src/ui/outline-model.ts` | `src/app.tsx:372` |
| `hunkBlocks(rows)` | `src/review/focus.ts` | `src/app.tsx:397` |
| `focusWindow(rows, block, context)` | `src/review/focus.ts` | `src/app.tsx:2390` |
| `selectionRange(rows, anchor, cursor)` | `src/review/selection.ts` | `src/app.tsx:471` |
| `splitRows(rows)` | `src/ui/view.tsx` | `src/app.tsx:2396` |

Widen each parameter to `readonly (Row | FoldRow)[]` and skip `kind ===
"fold"` rows. Focus blocks and selection ranges should treat a fold as a gap,
not as a line. `splitRows` needs a decision: either render a fold row as a
full-width row or emit it on the left only. The simplest correct result is one
row with `kind: "pair"` and a `fold` marker on both sides.

### 5. Render the fold row

In the `<For each={bodyRows()}>` body at `src/app.tsx:2509`, add a branch before
the line fallback:

```tsx
row.kind === "fold" ? (
  <FoldView
    hidden={row.hidden}
    afterLine={row.afterLine}
    selected={bodyTop() + index() === cursor()}
  />
) : row.kind === "comment" ? (
  ...
```

A minimal `FoldView` in `src/ui/components.tsx`:

```tsx
export function FoldView(props: { hidden: number; afterLine: number; selected: boolean }) {
  return (
    <text wrapMode="none" bg={props.selected ? C.selected : C.hunkBg}>
      <Span fg={C.dim}>{"      "}</Span>
      <Span fg={C.hunk}>{`⋯ ${props.hidden} unchanged line${props.hidden === 1 ? "" : "s"}`}</Span>
      <Span fg={C.muted}>{`  za to expand`}</Span>
    </text>
  )
}
```

The fold row is a normal row: it can hold the cursor, so `j`/`k`, `gg`/`G`,
selection and the outline all keep working against the folded list.

### 6. Toggle

A fold row exists only while collapsed, so there are two actions:

- **Open under cursor** — when `rows()[cursor()]?.kind === "fold"`:

```ts
const row = rows()[cursor()]
if (row?.kind === "fold") {
  const path = currentFile()?.path ?? ""
  setExpandedFolds((set) => {
    const next = new Set(set)
    next.add(foldKey(path, row))
    return next
  })
  setStatus(`expanded ${row.hidden} lines`)
}
```

`toggleFold(set, key)` from the model does the add/remove and never mutates.

- **Collapse the current file** — remove every key with the current path prefix,
  because the fold row that carried the key is gone once expanded:

```ts
const path = currentFile()?.path ?? ""
setExpandedFolds((set) => new Set([...set].filter((key) => !key.startsWith(`${path}:`))))
```

Wire them into the existing `foldDir(mode)` at `src/app.tsx:1274` before the
directory logic:

```ts
const row = rows()[cursor()]
if (row?.kind === "fold") return openFold(row)
if (mode === "close" || mode === "toggle") collapseCurrentFileFolds()
```

That keeps the existing `zo` / `zc` / `za` bindings (`fold-open`,
`fold-close`, `fold-toggle` in `src/ui/keymap.ts`). `za` on a fold opens it;
`za` elsewhere collapses the file's folds. `zc` collapses; `zo` opens.

Do not reuse `foldContext` for the diff `-U` value passed to `loadDiff`.

### 7. Optional status

`foldStats(rows())` returns `{ rows, folds, hidden }`; the footer can append
`· ${hidden} folded` without another pass over the file.

## Divergences

- `foldIndex` returns `FoldRow & { index }` (`IndexedFoldRow`), not a bare
  `FoldRow[]`. The brief said "`FoldRow[]` with indexes"; an extra `index`
  property on each row satisfies both readings without a second array shape.
- Fold keys are exactly `path:afterLine:hidden`. Two hunks in one file can
  produce the same key (same hunk-local `afterLine` and `hidden`). Per the
  brief's formula they expand together. If that becomes wrong, the key needs a
  hunk ordinal, which changes the documented formula.
- A comment inside a hidden run can leave a one-line fold on each side
  (`hidden: 1`). It is emitted rather than dropped: dropping it would still show
  the line, but the two shapes would differ by a row and the fold list would no
  longer account for every hidden line.
- A run of `2 * context` lines or fewer never folds; that threshold comes from
  `foldUnchanged`, so `context: 3` needs a run of at least 7 lines to fold.
- `afterLine` is hunk-local. It matches `foldUnchanged` and the earlier
  workstream-13 report, but it is not stable across hunks and is not a file line
  number.
- Folded rows are not in `createRowCache`. Adding them would need the fold
  context and the expanded set in the cache key; that belongs to the wiring
  pass.

## Not done / unverified

- No `src/app.tsx`, `src/ui/*`, keymap or persistence change, as required. Every
  wiring step above is unverified until the UI agent applies it.
- No render test for a fold row. The model is tested; the visual result is not.
- No benchmark for `rowsForFileFolded`. Correctness is tested on small fixtures;
  the 48k-line keystroke path still uses `rowsForFile`.
- Expanded folds are not persisted. A restart collapses every run again.
- The split view does not yet define where a fold row goes. That is called out
  in step 4 rather than guessed here.
