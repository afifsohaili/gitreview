# 40 — Blame gutter

Status: complete, gates green, one commit on `wave8/blame`.

## What shipped

`src/blame.ts` (new, 463 lines), pure plus one injectable spawn, no JSX, no new
dependency:

- `parseBlame(output)` -> `Map<number, BlameEntry>` where `BlameEntry` is
  `{ sha, author, time, summary }`, keyed by the result (new-side) line number.
  Reads `git blame --porcelain`: the four-field group header, `author`,
  `author-time` and `summary`; a three-field header reuses the metadata already
  seen for that sha. Strips the boundary `^` and keeps the full 40-char sha.
  Tolerates CRLF. Ignores `previous`, `boundary`, `filename` and blank lines.
- `blameRange({ cwd, path, start, end, run? })` -> `BlameRead`
  (`{ ok: true, entries }` or `{ ok: false, code, message }`) where `code` is
  `not-a-repo | no-such-file | git-failed`. Builds exactly
  `git blame --porcelain -L <start>,<end> -- <path>`. The `run` seam defaults to
  `spawnGit`, so tests never spawn git. An inverted or non-positive range is
  rejected before `run` is called.
- `blameGutter(entries, lines, { width, maxAgeDays?, now? })` -> `GutterCell[]`,
  one cell per display line, fixed width. Known line: short sha truncated/padded
  to `width`, `age` in `today | week | month | old`, `ageDays`, `author`.
  Unknown line: `text` is `width` dots, `sha` and `age` null. Future timestamps
  clamp to `today`. Entries older than `maxAgeDays` (default 365) render dots
  and drop the sha; `author` and `age: "old"` survive.
- `authorSummary(entries)` -> `{ authors, oldest, newest }`. `authors` is
  `{ author, lines, percent }[]`, busiest first, ties alphabetical. `oldest` and
  `newest` are the entry with the smallest/largest `time`.
- `blameCacheKey(cwd, path, head)` -> sha256 hex, stable over
  `[schema, cwd, path, head]`.
- `blameCacheDir()` -> `<stateDir>/blame` (honours `GITREVIEW_STATE_DIR` through
  `stateDir()`), sharded on the first two hex chars, one `<key>.json` per entry.
- `readBlameCache(key, { dir?, now? })` -> hit or a typed miss
  (`missing | unreadable | corrupt | version | expired`). Corrupt and stale
  files are deleted. TTL is one day (`BLAME_TTL_MS`), measured against the
  payload `createdAt` so the clock is injectable.
- `writeBlameCache(key, entries, { dir?, now? })` -> bytes. Temp file in the
  same directory, `0o600`, then `rename`; a failure raises
  `BlameCacheWriteError` and leaves no temp file.

## Tests

`test/blame.test.ts` (new, 489 lines), 33 tests, 89 assertions:

- `parseBlame > reads the sha, author, time and summary of a group`
- `parseBlame > maps every result line of a multi-line group`
- `parseBlame > reuses metadata when a sha repeats with a short header`
- `parseBlame > strips the boundary caret but keeps the full sha`
- `parseBlame > keeps an empty summary instead of dropping the line`
- `parseBlame > ignores blank and unknown porcelain lines`
- `parseBlame > returns an empty map for empty output`
- `parseBlame > tolerates CRLF line endings`
- `blameRange > builds git blame --porcelain -L start,end -- path`
- `blameRange > returns the parsed entries`
- `blameRange > maps a non-repository error to not-a-repo`
- `blameRange > maps a missing path error to no-such-file`
- `blameRange > maps any other failure to git-failed and names the call`
- `blameRange > rejects an inverted range without calling git`
- `blameRange > rejects a non-positive start without calling git`
- `blameGutter > returns one cell per line and keeps the line numbers`
- `blameGutter > shows dots of the full width for lines with no blame`
- `blameGutter > pads or truncates the short sha to the stable width`
- `blameGutter > buckets age into today, week, month and old`
- `blameGutter > treats a future timestamp as today`
- `blameGutter > hides blame older than maxAgeDays but keeps the age`
- `blameGutter > clamps a width below one and an empty line count`
- `authorSummary > counts lines per author, busiest first`
- `authorSummary > breaks a tie by author name`
- `authorSummary > reports the oldest and newest entries`
- `authorSummary > returns an empty summary for no entries`
- `blame cache > builds a stable key over cwd, path and head`
- `blame cache > writes under the state dir and reads the entries back`
- `blame cache > leaves no temp file behind after a write`
- `blame cache > misses when the entry is absent`
- `blame cache > treats corrupt JSON as a miss and deletes the file`
- `blame cache > rejects an entry written by another version`
- `blame cache > expires an entry after one day`

## Red output

Before `src/blame.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/blame.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/blame' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w8-blame/test/blame.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [12.00ms]
```

The first implemented pass caught a real parser bug: the header regex capture
order was misread (`header[3]` is the original line, `header[4]` the result
line). 4 tests went red:

```
(fail) parseBlame > reads the sha, author, time and summary of a group
(fail) parseBlame > maps every result line of a multi-line group
(fail) parseBlame > tolerates CRLF line endings
(fail) blameRange > returns the parsed entries
 29 pass
 4 fail
```

Correcting the capture turned all 33 green.

## Mutation checks

1. `line: Number(header[4])` -> `header[3]`. 4 tests red:
   `parseBlame > reads the sha...`, `parseBlame > maps every result line...`,
   `parseBlame > tolerates CRLF line endings`, `blameRange > returns the parsed entries`.
2. `if (days < 7) return "week"` -> `if (days < 2)`. 1 test red:
   `blameGutter > buckets age into today, week, month and old`.
3. TTL guard disabled (`> Number.POSITIVE_INFINITY`). 1 test red:
   `blame cache > expires an entry after one day`.

All three restored; the suite is green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1205 pass, 0 fail, 5239 assertions, 42 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.63 ms / 40 ms
  - rows: one file with 20 comments: 0.23 ms / 8 ms
  - row set: every file: 22.79 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.07 ms / 80 ms
  - maxLineWidth: every file: 0.20 ms / 20 ms
  - commentIndex: 2,000 comments: 0.09 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.41 ms / 12 ms
  - tree: every file: 0.16 ms / 200 files, 10 ms

Integration sanity (not a test): `blameRange` on this repo's `src/tree.ts`
parsed lines 1–8 with the real commit metadata; `nope.ts` mapped to
`no-such-file`; `/tmp/a.ts` mapped to `not-a-repo`.

## Divergences

- `maxAgeDays` is a display cutoff, not an age bucket boundary: blame older
  than it renders as dots and drops the sha, while `age` stays `old`. Default
  365 days. The four buckets use fixed boundaries (1, 7, 30 days).
- The cache TTL reads the payload `createdAt`, not the file mtime, so a test
  can move time forward without touching disk. Atomicity is still temp + rename.
- `blameCacheKey` takes only `cwd, path, head`, per the brief. `git blame`
  without a rev blames the working tree, so uncommitted edits to a file can be
  served stale blame for up to the one-day TTL. If that matters, add the file
  mtime to the key (signature change) or blame the head sha instead of the worktree.
- `git.ts` does not export its `run`, and this brief forbids editing it, so
  `src/blame.ts` exports `spawnGit` as the default seam. It mirrors `run`'s
  error shape (`git <args> failed (exit N): <detail>`) so `blameRange` can
  classify the stderr without a second channel. The integrator may pass
  `git.ts`'s private `run` through a local wrapper instead.
- An invalid range (`start < 1`, or `end < start`) returns `code: "git-failed"`
  with an `invalid range` message rather than a fourth code, because the brief
  named exactly three failure codes.
- Author email and committer fields are not kept; the brief's shape is four
  fields. `authorSummary` percent is rounded and can sum to 99 or 101.
- Percent and `line` are derived values; the cache stores only
  `{ line, sha, author, time, summary }`.

## App wiring (integrator)

`ctrl+b` is already half-page up (`src/app.tsx:1477`), so the toggle is
uppercase `B` only.

1. Import `blameRange, blameGutter, authorSummary, blameCacheKey, readBlameCache, writeBlameCache, spawnGit, type BlameMap` from `./blame`, and `headSha` from `./git`.
2. Add `const [blameOn, setBlameOn] = createSignal(false)` and `const [blame, setBlame] = createSignal<BlameMap>(new Map())`.
3. In the key handler, next to `if (name === "h" && upper)` around line 1513, add `if (name === "b" && upper && !key.ctrl) { toggle, then load }`. The load: `head = await headSha(props.repo)`, `key = blameCacheKey(props.repo, path, head)`, read the cache, and on a miss call `blameRange({ cwd: props.repo, path, start: 1, end: lastLine, run: spawnGit })`, then `writeBlameCache(key, entries)`. `lastLine` is the largest `newNo` in `file.hunks`. A failed read goes to `setStatus(result.message)` and leaves the gutter off.
4. Render cells only for the new side. `blameGutter(entries, lastLine, { width: 8, maxAgeDays: 365 })` is line-indexed: `cells[(row.line.newNo ?? 1) - 1]`. Deleted rows have no `newNo`; render dots for them.
5. `LineView` in `src/ui/components.tsx` owns the numeric gutter (4 + 1 + 4 + 1 columns, lines 111–114). Add an optional `blame?: GutterCell | null` prop there and paint `blame.text` before `oldNo`, coloured by `blame.age` (`today`/`week` accent, `month`/`old` dim). `src/app.tsx` must pass it in the `<LineView>` call at line 1745. This is a shared-file change outside this workstream; the app owner should make it.
6. Add `B blame` to the footer hints and a palette command (`src/app.tsx` command list around line 446). Status line on toggle: `blame on · <n> authors` from `authorSummary(blame())`, or `blame off`.

## Deliberately not done

- No `src/app.tsx` or `src/ui/*` change; no second overlay.
- No per-keystroke blame spawning: the module expects the caller to load once
  per file and cache in memory plus on disk.
- No rename-following (`git blame -C -C`), no `--ignore-rev`, no blame for
  binary files.
- No author email, no commit graph links; the summary line is kept instead.
