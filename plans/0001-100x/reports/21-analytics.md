# 21 — Review analytics

Status: complete, gates green, one commit on `wave5/analytics`.

Commit: `feat(review): record how the review actually went` (the commit that
carries this report).

## What shipped

- `src/review/analytics.ts` (319 lines), pure except the history file I/O:
  - `ReviewSample` = `{ startedAt, endedAt, base, files, totalLoc, comments }`.
    `files` is `ReviewFileSample[]` = `{ path, loc, ms, comments }`.
  - `sampleFrom({ startedAt, endedAt, base, files, fileMs?, comments? })`
    builds a sample deterministically. `files` is `{ path, loc }[]`; `fileMs`
    and `comments` are path-keyed records. Missing, non-finite and negative
    numbers become `0`; totals are recomputed from the files.
  - `summarize(samples)` returns `reviews`, `totalLoc`, `totalMs`,
    `locPerHour`, `commentsPerHour`, `medianReviewMs`, `filesPerReview`.
    Division by zero returns `0`; a negative duration clamps to `0`.
  - `compareSessions(a, b)` returns `ms` and `locPerHour` deltas
    (`before`, `after`, `delta`, `percent`, `direction`). Direction is
    `faster | slower | same`; a shorter duration or a higher rate is faster.
    `percent` is `null` when the baseline is `0`.
  - `slowestFiles(samples, limit)` and `mostCommented(samples, limit)` aggregate
    per path across every sample, sort descending, keep first-seen order on
    ties, and return `{ path, ms, loc, comments }`. A limit `<= 0` returns `[]`.
  - `analyticsPath()` = `<stateDir>/analytics.json`, using `stateDir()` from
    `src/state.ts`, so `GITREVIEW_STATE_DIR` is honoured.
  - `readHistory(limit?)` returns `{ samples, skipped }`, newest `limit`
    samples in chronological order. A corrupt line is skipped and counted,
    never thrown. A missing file reads as empty.
  - `appendSample(sample)` normalizes the sample, appends it, rewrites the file
    atomically (temp + rename) and keeps the newest 500.
  - `clearHistory()` removes the file; a missing file is not an error.
  - `formatDuration(ms)`: `0s`, `59s`, `1m 05s`, `2h 03m`.
  - `formatRate(value)`: `1,234 LOC/h`, `0 LOC/h` for zero, negative or
    non-finite input.
- `test/analytics.test.ts` (435 lines), 37 tests.

## Divergences

- History is JSONL, one sample per line. The brief's "corrupt line" rule points
  at line records, and a malformed line can be skipped without losing the rest.
  `appendSample` rewrites the whole file on each call so the 500 cap holds; a
  corrupt line read from disk is therefore dropped by the next append, after
  being counted by `readHistory` until then.
- `readHistory` returns `{ samples, skipped }`, not a bare array, so the skip
  count is observable. Callers that only need samples use `.samples`.
- `sampleFrom` takes `comments` as a path-keyed record, not a total. Per-file
  counts are required for `mostCommented`; totals are derived from them.
- An unreadable history file (any error other than `ENOENT`) reads as empty
  rather than throwing. The brief only required corrupt-line tolerance; an
  analytics file must never block a review from opening.
- `compareSessions` compares duration and LOC/hour only. Comment yield is in
  `summarize`; the brief's direction vocabulary applies to pace, not volume.
- `percent` is rounded to one decimal. Zero baselines return `null`, never
  `Infinity`.
- Timestamps clamp negative values to `0`, matching the "missing timings are 0"
  rule. Epoch timestamps are positive, so no real sample is affected.
- Exported `ANALYTICS_FILE` and `ANALYTICS_HISTORY_LIMIT` in addition to the
  names the brief required.
- The corrupt-line test writes the file directly. Calling `appendSample` first
  would rewrite the file and remove the corrupt line before `readHistory` sees
  it. A well-formed JSON object that is not a sample is also counted as skipped.

## Tests

`test/analytics.test.ts`, 37 tests. Suite 618 → 655.

New test names:

- `sampleFrom > builds a deterministic sample from files, timings and comments`
- `sampleFrom > turns missing timings into 0 and never NaN`
- `sampleFrom > clamps non-finite and negative timings, LOC and comments to 0`
- `sampleFrom > builds an empty sample without NaN totals`
- `summarize > computes review count, LOC, time and rates on a known fixture`
- `summarize > takes the mean of the two middle durations for an even count`
- `summarize > takes the middle duration for an odd count`
- `summarize > returns zeros, not NaN or Infinity, for an empty history`
- `summarize > guards division by zero when the review had no elapsed time`
- `summarize > clamps a negative duration to zero`
- `compareSessions > marks a shorter run with a higher rate as faster`
- `compareSessions > marks a longer run with a lower rate as slower`
- `compareSessions > marks identical sessions as same with a zero delta`
- `compareSessions > guards a zero baseline instead of dividing by zero`
- `slowestFiles > ranks files by total time across reviews and sums LOC and comments`
- `slowestFiles > keeps first-seen order for equal times`
- `slowestFiles > returns nothing for a zero or negative limit and handles an empty history`
- `mostCommented > ranks files by comment count across reviews`
- `mostCommented > keeps first-seen order for equal counts`
- `mostCommented > returns nothing for a zero limit`
- `analyticsPath > lives in GITREVIEW_STATE_DIR`
- `analyticsPath > follows a change to the state directory`
- `history persistence > appends and reads samples back in order`
- `history persistence > reads only the most recent samples when given a limit`
- `history persistence > returns an empty history when no file exists`
- `history persistence > skips a corrupt line, keeps the good ones and counts the skip`
- `history persistence > skips a well-formed JSON line that is not a sample`
- `history persistence > caps the file at 500 samples, dropping the oldest`
- `history persistence > clears the history and tolerates a missing file`
- `history persistence > normalizes a hand-built sample so a bad number never reaches disk`
- `formatDuration > formats sub-minute durations in seconds`
- `formatDuration > formats minutes with a padded second`
- `formatDuration > formats hours with a padded minute`
- `formatDuration > treats negative and non-finite values as zero`
- `formatRate > groups thousands with a comma`
- `formatRate > rounds to a whole number`
- `formatRate > never prints a negative or non-finite rate`

### Red — module did not exist

```
$ bun test test/analytics.test.ts
bun test v1.3.14 (0d9b296a)

test/analytics.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/analytics' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w5-analytics/test/analytics.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [81.00ms]
```

### Mutation check 1 — median even count

Changed the even branch of `median` to always return `sorted[middle]`.

```
(fail) summarize > takes the mean of the two middle durations for an even count [0.25ms]
 36 pass
 1 fail
```

Restored; 37 pass.

### Mutation check 2 — history cap

Changed `stored.slice(-ANALYTICS_HISTORY_LIMIT)` to
`stored.slice(-(ANALYTICS_HISTORY_LIMIT + 1))`.

```
(fail) history persistence > caps the file at 500 samples, dropping the oldest [179.90ms]
 36 pass
 1 fail
```

Restored; 37 pass.

### Mutation check 3 — duration direction

Changed the `ms` comparison from `"lower"` to `"higher"`.

```
(fail) compareSessions > marks a shorter run with a higher rate as faster [1.36ms]
(fail) compareSessions > marks a longer run with a lower rate as slower [0.16ms]
(fail) compareSessions > guards a zero baseline instead of dividing by zero [0.11ms]
 34 pass
 3 fail
```

Restored; 37 pass.

## Gates

Run from the worktree, in this order:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 655 pass, 0 fail, 3437 expect calls, 27 files.
- `bun run test/bench/bench.ts --check`: all under budget.
  - parse 3.6 MB: 3.63 ms / 40
  - rows one file, 20 comments: 0.22 ms / 8
  - row set every file: 22.02 ms / 60
  - keystroke cached rebuild: 0.00 ms / 4
  - rows every file, 2 comments: 0.08 ms / 80
  - maxLineWidth every file: 0.17 ms / 20
  - commentIndex 2,000: 0.08 ms / 5
  - fuzzy 1,000 paths: 0.38 ms / 12
  - tree every file: 0.17 ms / 10

## Integrator wiring

No app change on this branch. To record a review, `src/app.tsx` must:

1. Keep a per-file timer. On file switch, add `Date.now() - fileOpenedAt` to a
   `fileMs` record keyed by path. Nothing tracks per-file time today.
2. On quit (the same path that clears the timer), call
   `await appendSample(sampleFrom({ startedAt, endedAt: Date.now(), base, files: allFiles().map((file) => ({ path: file.path, loc: fileSize(file) })), fileMs, comments: commentCountsByPath }))`.
   `fileSize` is in `src/review/budget.ts`; `commentCountsByPath` can be built
   from the `comments()` signal with a reduce.
3. To show history, read `readHistory().samples` (not the array itself), pass
   them to `summarize`, and render `locPerHour`, `medianReviewMs` and
   `filesPerReview`. `formatDuration` and `formatRate` are ready for the budget
   panel; no key is claimed by this module.

## Not done

- No UI component. The brief scoped this workstream to the pure module.
- No automatic append on quit; the app still has to call `appendSample`.
- No migration for an earlier history format; there was none.
- No per-repo split. History is one file for every repo, matching
  `analyticsPath()` with no arguments.
- Did not edit `plans/0001-100x/PLAN.md` or any shared file.
