# 39 — quickfix list

Status: done
Branch: `wave8/quickfix`
Date: 2026-12-02

## What shipped

- `src/ui/quickfix-model.ts` — `QuickfixItem`, `buildQuickfix`, `filterQuickfix`,
  `nextItem` / `prevItem` / `itemAt`, `quickfixSummary`, `quickfixRows`,
  `QUICKFIX_GLYPH`, `MAX_QUICKFIX_ITEMS = 500`.
- `src/ui/quickfix.tsx` — `QuickfixPanel` (props `items`, `cursor`, `start`,
  `height`, `width`): kind glyph, `path:line`, label, selected row, summary title,
  empty state, hint line.
- `test/quickfix.test.ts` — 22 tests.

## Behaviour

- Queued comments only (`status === "queued"`); sent and detached comments are
  not quickfix items.
- Order: comments by path, line, id; then test gaps by path, line, id; then
  marks by key. Duplicate ids are dropped; the combined list is capped at 500.
- A test gap anchors on the first added new-side line in its file; falls back to
  the first new-side line, then the first hunk's `newStart`, then line 1.
- Comment items carry `severity`; gaps and marks do not.
- Filter is smart-case substring over `label + path`; blank query returns a copy.
- Navigation wraps both ways; bad cursors are clamped; `itemAt` returns `null`
  for non-integers and out-of-range indexes.
- `quickfixRows` is the single row model the panel renders, so glyph/where/label
  cannot drift between panel and tests.

## Divergences

- Brief says "queued comments"; detached comments are excluded rather than
  shown as unjumpable rows. Say the word if they should appear.
- `QuickfixPanel` takes `start` from the caller (same contract as the other
  overlays); no `quickfixStart` helper was added because the brief did not ask
  for one.
- Gap labels use the first expected test path only; the full candidate list stays
  in `TestGap`.

## Test names

1. buildQuickfix > orders comments by path and line, then gaps, then marks
2. buildQuickfix > returns an empty list for empty input
3. buildQuickfix > skips sent comments and keeps the label of a queued one
4. buildQuickfix > caps the list at 500 items, keeping the first in order
5. buildQuickfix > never emits a duplicate id
6. buildQuickfix > anchors a test gap on a real line in the file and falls back to line 1
7. buildQuickfix > carries severity for comments and leaves it off gaps and marks
8. filterQuickfix > returns every item for an empty or blank query
9. filterQuickfix > matches a substring of the label or the path
10. filterQuickfix > uses smart case: lower matches any case, upper must match case
11. filterQuickfix > returns an empty list when nothing matches
12. navigation > wraps forward from the last item to the first
13. navigation > wraps backward from the first item to the last
14. navigation > stays at zero for an empty list
15. navigation > clamps a bad cursor before moving
16. navigation > reads an item by index and returns null out of range
17. quickfixSummary > counts each kind and the total
18. quickfixSummary > counts an empty list as zeros
19. quickfixRows > is the panel model: one row per visible item with glyph, where and label
20. quickfixRows > honours start and height without reordering
21. quickfixRows > returns no rows for an empty list or zero height
22. quickfixRows > keeps a unicode label intact

## Red output

Before `src/ui/quickfix-model.ts` existed:

```
test/quickfix.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/quickfix-model' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w8-quickfix/test/quickfix.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [7.00ms]
```

Mutation check (smart case removed, both sides lowercased):

```
(fail) filterQuickfix > uses smart case: lower matches any case, upper must match case [0.53ms]
 21 pass
 1 fail
```

Restored, suite green.

## Gates

```
bun run typecheck
$ tsc --noEmit
(clean)
```

```
bun test
 1194 pass
 0 fail
 5201 expect() calls
Ran 1194 tests across 42 files. [4.89s]
```

```
bun run test/bench/bench.ts --check
parse 3.6 MB patch                      4.17 ms  40 ms ok
rows: one file with 20 comments         0.24 ms   8 ms ok
row set: every file                    22.74 ms  60 ms ok
keystroke: cached rebuild, 48k lines    0.00 ms   4 ms ok
rows: every file with 2 comments        0.07 ms  80 ms ok
maxLineWidth: every file                0.19 ms  20 ms ok
commentIndex: 2,000 comments            0.09 ms   5 ms ok
fuzzy: 1,000 paths, 3 chars             0.41 ms  12 ms ok
tree: every file                        0.16 ms  10 ms ok
```

## App wiring (`src/app.tsx` — not edited here)

1. Imports: `QuickfixPanel` from `./ui/quickfix`; `buildQuickfix`,
   `filterQuickfix`, `itemAt`, `nextItem`, `prevItem` from
   `./ui/quickfix-model`.
2. Signals: `quickfixOpen`, `quickfixCursor`, `quickfixFilter`,
   `quickfixFiltering`.
3. Memo:
   ```ts
   const quickfixItems = createMemo(() =>
     filterQuickfix(
       buildQuickfix({ comments: comments(), gaps: gaps(), marks: marks(), files: allFiles() }),
       quickfixFilter(),
     ),
   )
   ```
4. `ctrl+q` in normal mode sets `quickfixOpen(true)` and resets cursor/filter.
   Check the branch order in the key handler so `ctrl+q` is tested before the
   plain `q` quit.
5. While open: `j`/`k` use `nextItem`/`prevItem`; `/` enters a quickfix-local
   filter instead of the file filter; `esc` closes; `enter` reads
   `itemAt(quickfixItems(), quickfixCursor())` and calls
   `jumpToMark({ path: item.path, line: item.line, side: "new" }, true)` after
   `selectFile(item.path)`.
6. Render next to the other overlays:
   ```tsx
   <Show when={quickfixOpen()}>
     <QuickfixPanel
       items={quickfixItems()}
       cursor={quickfixCursor()}
       start={Math.min(Math.max(0, quickfixCursor() - 8), Math.max(0, quickfixItems().length - 9))}
       height={9}
       width={dimensions().width}
     />
   </Show>
   ```
   Compute `start` from the same height (`9`) so scrolling stays aligned.
7. Gaps come from the existing `gaps()` memo; `marks()` is the parsed mark set;
   `comments()` is the reanchored comment list. No new persistence.

## Deliberately not done

- No `app.tsx` edits; wiring above is for the wave-8 app owner.
- No bench entry: the module is O(items) and capped at 500.
- No fuzzy ranking; the brief asked for substring filtering.
