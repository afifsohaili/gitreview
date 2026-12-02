# 06 — Search v2

Status: complete, gates green, one commit on `wave2/search`.

## What shipped

`src/search.ts` (new, 151 lines):

- `findMatches(files, query, options)` returns `{ ok: true, matches, truncated, skippedFiles }` or a typed `{ ok: false, kind: "invalid-regex", query, message }`. It never throws into the UI.
- Literal mode escapes regex metacharacters; `{ regex: true }` compiles the query as typed. Smart case by default; `{ caseSensitive }` overrides either way.
- Each match is `{ path, side, line, text, start, end }`, in file order then line order. Deleted lines map to `side: "old"` with `oldNo`; added and context lines map to `"new"` with `newNo`, matching `sideOf`/`numberOf` in `src/review/model.ts`.
- Work is bounded: 10,000 matches (`MATCH_LIMIT`), 2 MB per file (`FILE_BYTE_LIMIT`, skipped files counted), binary files skipped, zero-length regex matches ignored.
- `nextMatch(matches, current, direction)` wraps at both ends and starts at the first (forward) or last (backward) match when the cursor is absent.
- `highlightMatches(text, match)` returns `{ text, match }` runs, clamps out-of-range spans, and preserves UTF-16 boundaries.

`src/fuzzy.ts` (190 lines, was 91):

- `fuzzyMatch` and `rankFiles` signatures unchanged.
- Basename weighting: +2 per matched character in the final path segment, +8 when the match starts there. A basename hit now outranks a parent-directory hit.
- Smart case: a lowercase query matches case-insensitively; any `A-Z` in the query makes it exact. `fuzzyMatch("APP", "src/app.tsx")` is now `null` (was a match); the old test asserting case-insensitive uppercase was replaced.
- `buildIndex(paths)` precomputes clipped-lowercase paths and basename offsets. `rankIndex(index, query, limit)` ranks from the index, memoizes up to 16 queries (`CACHE_QUERIES`) with up to 4,000 rows each, and narrows to the candidate positions of the longest scored query prefix. `index.scored` counts paths actually scored, so the narrowing is observable.
- Ranking is deterministic: score desc, path length asc, then code-unit path order. Input order never decides a tie.

## Tests

`test/fuzzy.test.ts` — 18 tests (10 new/rewritten):

- `fuzzyMatch > prefers a basename match over a parent directory match`
- `fuzzyMatch > ignores case when the query is lowercase`
- `fuzzyMatch > is case-sensitive once the query has an uppercase letter` (replaces `matches case-insensitively`, which asserted the opposite)
- `fuzzyMatch > returns an empty match for an empty query`
- `rankFiles > ranks a basename hit above a parent directory hit`
- `rankFiles > orders equal scores by path, whatever the input order`
- `rankFiles > respects the limit` (now also covers a non-empty query)
- `buildIndex / rankIndex > ranks exactly what the one-shot call ranks`
- `buildIndex / rankIndex > keeps the same order across repeated keystrokes`
- `buildIndex / rankIndex > returns nothing for an index with no matches`
- `buildIndex / rankIndex > scores only the paths a longer query can still match`

`test/search.test.ts` — 25 tests:

- `findMatches > finds literal text and reports where it sits`
- `findMatches > treats regex metacharacters as literal text by default`
- `findMatches > runs a regex when asked`
- `findMatches > ignores case for a lowercase query and honours an uppercase one`
- `findMatches > lets an explicit caseSensitive option override smart case`
- `findMatches > matches unicode and slices it back out`
- `findMatches > reports one match per line, in file order then line order`
- `findMatches > does not match across a line break`
- `findMatches > reports deleted lines on the old side and added lines on the new side`
- `findMatches > returns a typed error for a broken regex instead of throwing`
- `findMatches > returns nothing for a blank query`
- `findMatches > caps the match list and says it truncated`
- `findMatches > skips a file larger than the byte threshold and counts it`
- `findMatches > skips binary files`
- `findMatches > searches a 3.6 MB file set within the budget`
- `nextMatch > advances and wraps forwards`
- `nextMatch > advances and wraps backwards`
- `nextMatch > starts at the first match forwards and the last match backwards`
- `nextMatch > wraps a single match onto itself`
- `nextMatch > returns null for no matches`
- `nextMatch > starts at the first match when the current one is not in the list`
- `highlightMatches > splits a line into before, match and after runs`
- `highlightMatches > keeps the whole line when the range is out of bounds`
- `highlightMatches > keeps the whole line for a null match`
- `highlightMatches > keeps unicode boundaries intact`

## Red output (before implementation)

Both new suites failed on missing modules and symbols:

```
test/fuzzy.test.ts:
# Unhandled error between tests
SyntaxError: Export named 'rankIndex' not found in module '.../src/fuzzy.ts'.

test/search.test.ts:
# Unhandled error between tests
error: Cannot find module '../src/search' from '.../test/search.test.ts'

 0 pass
 2 fail
 2 errors
```

Two behaviour reds appeared while implementing and were fixed in the tests, not the code:

```
findMatches > reports deleted lines on the old side and added lines on the new side
Expected "old:1", received "old:2"   (fixture numbers a context line as old 1, so the deletion is old 2)

findMatches > searches a 3.6 MB file set within the budget
Expected length 48000, received 10000   (the cap was doing its job; the budget test now raises maxMatches)
```

The second one is the cap working. The budget test also first returned 0 because a single 4.5 MB file exceeded the 2 MB per-file guard; it now uses 48 files of ~85 KB each, which is the realistic shape.

## Mutation checks

Each mutation was applied alone, the suite run, then restored.

| Mutation | Test that went red |
|---|---|
| basename bonus disabled (`index >= base` → never) | `fuzzyMatch > prefers a basename match over a parent directory match`, `rankFiles > ranks a basename hit above a parent directory hit` |
| `isCaseSensitive` always `false` | `fuzzyMatch > is case-sensitive once the query has an uppercase letter` |
| tie-break returns `0` | `rankFiles > orders equal scores by path, whatever the input order` |
| `sideOf(line)` replaced with `"new"` | `findMatches > reports deleted lines on the old side and added lines on the new side` |
| match cap check removed | `findMatches > caps the match list and says it truncated` |
| `candidatesFor` always `null` (no prefix narrowing) | `buildIndex / rankIndex > scores only the paths a longer query can still match` |

## Gates

```
bun run typecheck                          clean
bun test                                   224 pass, 0 fail, 600 expect() calls (12 files)
bun run test/bench/bench.ts --check        all ok
```

Bench, median:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 3.53 ms | 40 ms |
| rows: one file with 20 comments | 0.21 ms | 8 ms |
| row set: every file | 22.75 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.16 ms | 20 ms |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.40 ms | 12 ms |
| tree: every file | 0.17 ms | 10 ms |

`fuzzy: 1,000 paths, 3 chars` was 0.37 ms on the base commit. `rankFiles` now builds an index per call; the +0.03 ms is that. The app should call `buildIndex` once and `rankIndex` per keystroke to get the win.

Measured directly on a 4.07 MB / 48,000-line synthetic set: `findMatches` takes 16.1 ms for a query hitting 48 lines, 13.3 ms for 5,328 hits, 3.6 ms when the cap stops it at 10,000.

## Divergences

- `fuzzyMatch("APP", "src/app.tsx")` now returns `null`. Smart case was requested and conflicts with the old `matches case-insensitively` test; that test was replaced.
- Basename weighting lives inside `fuzzyMatch` scoring, so `fuzzyMatch` on a path-like target is path-aware, not a generic subsequence scorer. No other module calls it on non-paths.
- `buildIndex` owns a mutable cache and a `scored` counter. `rankIndex` returns fresh arrays, but the index is stateful; do not share one index across unrelated path sets.
- The search cap stops at the first match beyond the cap. Exactly 10,000 matches reports `truncated: false`; 10,001 reports `true`.
- Literal and regex searches run without the `u` flag. This keeps user-typed escapes like `\-` valid; unicode literals and emoji still match and their `start`/`end` are UTF-16 offsets that `text.slice` accepts.
- Files over 2 MB are skipped whole and counted in `skippedFiles`. One 4.5 MB file returns no matches; a 3.6 MB set split into normal files searches fully.

## What the integrator must wire

`src/app.tsx` is untouched. Search has no key binding until the app owner (workstream 09) lands the wave:

1. Import `{ buildIndex, rankIndex }` from `./fuzzy` in `src/app.tsx` and replace `rankFiles(goQuery(), files().map(...), 40)` with an index memo:
   `const fileIndex = createMemo(() => buildIndex(files().map((file) => file.path)))` then `rankIndex(fileIndex(), goQuery(), 40)`. This is the only change needed for the go-to overlay.
2. Add in-diff search state: `searching`, `searchQuery`, `searchCursor`, `searchOptions`, plus `const matches = createMemo(() => findMatches(files(), searchQuery(), searchOptions()))`. `findMatches` returns an outcome; render `outcome.ok ? outcome.matches.length : outcome.message` in the footer and do not move the cursor on failure.
3. Keys: `/` is taken by the path filter. Pick a binding in the app owner's keymap (ctrl+f or a leader key); `n`/`N` call `nextMatch(matches(), current, 1 | -1)` and then `selectFile(hit.path)`, set the cursor to the row whose `sideOf`/`numberOf` equals `hit.side`/`hit.line`.
4. Add `src/ui/search.tsx` for the query line, match count, truncation marker, and runs from `highlightMatches(line.text, hit)`; do not add a second overlay system. Highlight runs are `{ text, match }`; paint `match: true` with `C.accent`.
5. Show `truncated` when true (`10,000+ matches — narrow the query`) and `skippedFiles` when non-zero.

## Deliberately not done

- No JSX, no `src/ui/` file, no `src/app.tsx` edit.
- No persistent search index across keystrokes for content search; every call rescans the visible file set. Only the path index is incremental.
- No whole-word, invert-match, or multi-term query support.
- No bench entry added; `test/bench/bench.ts` is outside this workstream's files.
