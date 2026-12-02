# 22 — Playlist

Status: shipped on `wave5/playlist`, not merged.

Branch: `wave5/playlist`
Files: `src/review/playlist.ts` (new, 202 lines), `test/playlist.test.ts` (new, 327 lines).

## What shipped

A pure playlist module for the flat file list. No JSX, no `app.tsx` change.

- `buildPlaylist(files, reviewed, options)` returns ordered `{ index, path, loc, group }` entries.
  Default order is `risk`; `size` and `path` are available. Reviewed files are
  skipped unless `includeReviewed` is true. `maxLoc` defaults to 400 and a
  malformed value (0, negative, NaN) falls back to 400.
- `playlistProgress(playlist, reviewed)` returns `{ done, total, percent, remainingLoc }`.
  `percent` is `Math.round`, `remainingLoc` sums unreviewed entries only.
- `nextInPlaylist` / `previousInPlaylist` wrap and skip reviewed files. An unknown
  current path starts at the near end (first for next, last for previous). The
  only unreviewed file returns itself. Nothing left returns `null`.
- `estimateMinutes(remainingLoc, locPerHour?)` rounds up, default 300 LOC/hour,
  minimum 1 for any work, 0 for none. Invalid rates fall back to 300.
- `groupPlaylists(playlist)` buckets by `entry.group` and returns
  `{ index, entries, files, loc }`.
- `describeProgress(progress, remainingMinutes)` returns one line, e.g.
  `3/12 files · 25% · ~4 min left`, `1/1 file · 100% · done`.

Grouping follows `chunkPlan` in `src/review/budget.ts`: flush when the next file
would cross `maxLoc` and flush when the chunk reaches `maxLoc`. Files are whole
entries, so a file is never split; an oversized file sits alone.

## Divergences

- **Risk order is local, not `src/review/risk.ts`.** Workstream 23 owns `risk.ts`.
  This module uses a two-tier heuristic: tier 0 for sensitive paths
  (`auth|security|crypto|payments?|billing|migrations?|secrets?|deploy|infra`,
  `.pem`/`.key`, deleted files), tier 1 for the rest; within a tier, largest
  `loc` first, then path ascending. When `risk.ts` lands, replace `riskTierOf`
  and the risk comparator with its score. Reported, not wired.
- **"Risk" ordering is not wired to the existing `sortByWeight`.** `sortByWeight`
  in `src/diff.ts` sorts by weight only and is unchanged.
- Group numbers are zero-based to match `ReviewChunk.index` in `budget.ts`.
  Display copy does not show them.
- Default order is `risk`. If the integrator wants the tree's natural path order
  as default, pass `{ order: "path" }` at the call site; the module default is a
  product choice, not a technical limit.

## Test names (37)

`buildPlaylist`: empty diff; entry shape; size order; path order; risk order
(sensitive and deleted first, then size); risk tie by path; risk is the default;
skip/keep reviewed; all reviewed; malformed `maxLoc` falls back to 400;
determinism under shuffled input.

`grouping`: 399/400/401 each start their own chunk; oversized file alone and
never split; files pack until the next would cross `maxLoc`; `groupPlaylists`
returns entries and totals; empty playlist has no groups.

`playlistProgress`: no work done; all reviewed; percent rounds (33/67); empty
playlist; reviewed paths outside the playlist do not count.

`nextInPlaylist` / `previousInPlaylist`: next skips; next wraps; previous skips;
previous wraps; only unreviewed returns itself; unknown current starts at the
near end; nothing unreviewed returns null.

`estimateMinutes`: zero; minimum one; rounds up (301 → 61); custom rate;
malformed rate falls back.

`describeProgress`: files/percent/minutes; singular file; done at 100%; empty
playlist done.

## Red output (before implementation)

```
bun test test/playlist.test.ts

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/playlist' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w5-playlist/test/playlist.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [66.00ms]
```

One assertion failed on the first green run: the risk fixture put a 5-LOC
sensitive file after a 40-LOC deleted file because both sit in tier 0 and size
decides. The fixture was corrected to 50 LOC so the test asserts size order
inside a tier, not an accident of the fixture.

## Gates

- `bun run typecheck`: clean, no output.
- `bun test`: 655 pass, 0 fail, 3377 expect calls, 27 files.
- `bun run test/bench/bench.ts --check`: all 9 inside budget (parse 4.75 ms /
  40 ms; rows all files 21.80 ms / 60 ms; keystroke 0.00 ms / 4 ms; rest ok).
- Playlist file alone: 37 pass, 0 fail.

## Mutation check

Changed `Math.ceil` to `Math.floor` in `estimateMinutes`. Suite went red:

```
(fail) estimateMinutes > rounds up to a whole minute
 36 pass
 1 fail
```

Restored, 37 pass.

## Integrator wiring

- `app.tsx` is untouched. To use it: build the playlist after the diff loads
  (`buildPlaylist(files, reviewed, { maxLoc })`), render `describeProgress`
  in the footer, and bind `r`/`R` or `]`/`[` to `nextInPlaylist` /
  `previousInPlaylist`, jumping to the returned entry's path.
- Reviewed state comes from the existing `reviewed` set; pass the same set to
  every call so progress and navigation agree.

## Deliberately not done

- No ordered guided mode, no "you are on 3 of 12" numbering, no per-chunk
  cursor. The module exposes order and a finish line only.
- No JSX, no keymap edit, no `app.tsx` edit, no `risk.ts`, no changes to
  `src/diff.ts` or `src/review/budget.ts`.
- No commit of the bench budgets; none were raised.
