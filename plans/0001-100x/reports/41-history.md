# 41 — File history

Status: complete, gates green, one commit on `wave9/history`.

## What shipped

`src/history.ts` (new, 313 lines), pure parsers plus one injectable spawn. No
JSX, no new dependency:

- `parseLog(output)` -> `LogCommit[]` where a commit is
  `{ sha, author, time, subject, files }` and a file is
  `{ path, additions, deletions }`. Reads
  `git log --format=%H%x00%an%x00%at%x00%s --numstat`: the NUL-split header, a
  blank line, then numstat rows. Binary rows (`-\t-\tpath`) become `0/0`.
  Quoted paths are unwrapped and unescaped. Git's order is preserved; unknown
  lines are ignored, so an empty or headerless output returns `[]`.
- `parseFileLog(output)` -> `FileCommit[]` where a commit adds
  `patch: DiffFile[]` from `parsePatch`. Accepts both header shapes: the classic
  `commit <sha>` / `Author: … <mail>` / `Date:   …` block, and the NUL header
  `readFileHistory` asks git for. The message is skipped by `parsePatch`; a
  merge commit with no diff for the path keeps `patch: []`.
- `readFileHistory({ cwd, path, limit?, run? })` -> `HistoryRead`
  (`{ ok: true, commits }` or `{ ok: false, code, message }`) with
  `code = not-a-repo | no-such-file | git-failed`. Builds
  `git log --follow -n <limit> -p --no-color --format=%H%x00%an%x00%at%x00%s -- <path>`,
  sorts commits newest first, and slices to the limit. Default limit is
  `HISTORY_LIMIT = 30`; a limit below one is raised to one. An empty path is
  rejected before `run` is called. `run` defaults to the exported `spawnGit`,
  so tests never spawn git.
- `historySummary(commits)` -> `{ commits, authors, oldest, newest }`, where
  `authors` is `{ author, commits }[]` busiest first, ties alphabetical.
- `formatAge(time, now)` -> `today | <n>d | <n>w | <n>mo | <n>y`, clamped at
  zero so a future timestamp reads `today`.

`src/app.tsx` (159 insertions, 4 deletions) wires the view:

- `g h` opens the overlay for the current file. `g` is already a prefix; `gh`
  previously fell through, so no key moved.
- The overlay lists commits newest first as `▸ <sha7> <subject> <author> <age>`
  with a window of eight rows. Title: `history · <path> · <n> commits`.
- `j`/`k` (and arrows) move within the list, `enter` swaps the tree and diff
  pane to that commit's patch (the temp file list), `esc`/`q` closes the overlay,
  and `esc` in the commit diff returns to the branch review.
- Loading is async: the status line reads `reading the log for <path>…`, then
  `<n> commits · <m> authors · <path>`, or the typed failure message. The overlay
  paints `reading git log…` until the read resolves.
- While a commit diff is on screen, `c`/`enter` refuses to open the composer, so
  an old line cannot enter the branch review as a comment. `esc` restores the
  file the reviewer was on.

`scripts/smoke-herdr.sh` gains `g h`, the overlay title and the key hint in the
live TUI.

## Tests

`test/history.test.ts` (new, 349 lines), 21 tests, 67 assertions:

- `parseLog > reads the sha, author, time, subject and numstat of every commit`
- `parseLog > keeps git order and reads the older commit`
- `parseLog > returns no commits for empty output`
- `parseLog > ignores lines that are not a commit header`
- `parseFileLog > reads a commit header and its parsed patch`
- `parseFileLog > reads the NUL header that readFileHistory asks git for`
- `parseFileLog > returns no commits for empty output`
- `parseFileLog > keeps a merge commit with no patch for the path`
- `readFileHistory > asks git for the file log with the limit and parses the patches`
- `readFileHistory > returns newest first even when git prints them out of order`
- `readFileHistory > keeps only the newest commits up to the limit`
- `readFileHistory > defaults the limit and never asks for fewer than one commit`
- `readFileHistory > returns ok with no commits when git has no history for the path`
- `readFileHistory > reports a missing file as a typed failure that names the path`
- `readFileHistory > reports a repository failure and a generic failure as typed errors`
- `readFileHistory > refuses an empty path without calling git`
- `historySummary > counts commits, ranks authors and names the oldest and newest`
- `historySummary > groups repeated authors busiest first`
- `historySummary > returns an empty summary for no commits`
- `formatAge > reads in days, weeks, months and years`
- `formatAge > never reads a future commit as negative`

Unicode author (`Zoë 陳大文`) and unicode-adjacent subjects run through the log,
file-log and summary cases.

## Red output

First red: `test/history.test.ts` before `src/history.ts` existed.

```
error: Cannot find module '../src/history' from '.../test/history.test.ts'
 0 pass
 1 fail
 1 error
```

Then with a signature-only stub that throws `not implemented`, before any parser
logic:

```
(fail) parseLog > reads the sha, author, time, subject and numstat of every commit
(fail) parseLog > keeps git order and reads the older commit
...
(fail) readFileHistory > reports a missing file as a typed failure that names the path
(fail) readFileHistory > reports a repository failure and a generic failure as typed errors
(fail) readFileHistory > refuses an empty path without calling git
(fail) formatAge > reads in days, weeks, months and years
(fail) formatAge > never reads a future commit as negative

 0 pass
 18 fail
 1 error
Ran 18 tests across 1 file. [8.00ms]
```

The first implementation pass was green on the first run for all 21; the stub
red is the proof the suite can fail.

## Mutation checks

1. `deletions: count(stat[2]!)` -> `count(stat[1]!)` in `parseLog`. 2 red:
   `parseLog > reads the sha, author, time, subject and numstat of every commit`
   and `parseLog > keeps git order and reads the older commit`.
2. Removed the `.sort((left, right) => right.time - left.time)` in
   `readFileHistory`. 1 red:
   `readFileHistory > returns newest first even when git prints them out of order`.

Both restored; `bun test test/history.test.ts` back to 21 pass, 0 fail.

## Gates

- `bun run typecheck`: clean (`tsc --noEmit`).
- `bun test`: 1349 pass, 0 fail, 6623 assertions, 47 files (was 1328; +21).
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.94 ms / 40 ms
  - rows: one file with 20 comments: 0.20 ms / 8 ms
  - row set: every file: 22.27 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.09 ms / 80 ms
  - maxLineWidth: every file: 0.16 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.39 ms / 12 ms
  - tree: every file: 0.17 ms / 10 ms
- `HERDR_ENV=1 ./scripts/smoke-herdr.sh`: `smoke passed`, 53 checks, including:

```
ok: :theme light applies the palette
ok: g h opens the file history overlay
ok: the history overlay lists its keys
ok: q quits to the shell
smoke passed
```

A throwaway Herdr smoke (not committed) also drove the deeper path:
`ok: g h opens the file history overlay`, `ok: enter opens the commit diff`,
`ok: esc returns to the branch review`.

Real-git sanity (not a test): `readFileHistory` from this repo, no injected
run, returned 3 commits for `src/git.ts` with parsed patches
(`88601ae`, `99bbd13`, `58f49de`, one file each), and `src/nope.ts` returned
`{ ok: true, commits: [] }`. The smoke also loads the overlay against the
HEAD~20 diff.

## Divergences

- `readFileHistory` asks git for a NUL format header instead of the default
  `commit`/`Author:`/`Date:` block. This repo sets `format.pretty` globally, so
  the default output is coloured and re-ordered; an explicit `--format` makes
  the read stable. `parseFileLog` still accepts the classic shape, and a test
  covers it.
- Ordering is normalised in `readFileHistory` (newest first), not in the
  parsers. `parseLog` and `parseFileLog` keep git's output order so a caller can
  see exactly what git printed.
- The missing-path case has two shapes. Real `git log -- <missing>` exits 0 with
  no output, so `readFileHistory` returns `ok` with zero commits for a path that
  never existed; a stderr `no such path` / `pathspec` maps to `no-such-file`.
- Binary numstat rows are flattened to `additions: 0, deletions: 0`; the type
  the brief asked for has no `binary` flag.
- The author line drops the email (`Name <mail>` -> `Name`); the brief's shape is
  four fields.
- The limit guards to at least one, so `limit: 0` means one commit, not zero.
- Commit-diff view blocks the composer. Without it, a comment on a line that
  only exists in an old commit would be queued against the branch diff.
- The overlay is a `<Show>` block inside `src/app.tsx`, not a new
  `src/ui/` component: the brief's exclusive file list did not include a new UI
  file, and the existing panels are the same shape. If the integrator prefers a
  `src/ui/history.tsx`, the block moves without logic change.

## Integrator notes

- No shared file beyond `src/app.tsx` and `scripts/smoke-herdr.sh` was edited.
  `src/ui/footer.tsx`, `src/ui/help.tsx`, `src/ui/keymap.ts` and
  `src/ui/palette.tsx` do not know about `g h`; the footer hint and the help
  table show the browse hints while the overlay is open. Adding them means
  editing files owned by other workstreams this wave.
- `g h` is dispatch-only. `src/ui/keymap.ts` has no `g h` entry because its
  `ActionId` list is shared; leave it to the keymap workstream.
- The history read spawns `git log` per open, no cache. It loads up to 30
  commits with full patches for one path; on this repo the overlay paints well
  inside the 4 s smoke timeout.

## Deliberately not done

- No rename graph, no `--all`, no commit graph, no per-commit file list beyond
  the patch itself.
- No paging past `HISTORY_LIMIT`; the overlay shows the newest 30.
- No history for deleted paths outside `--follow`, no follow of copies.
- No palette command and no help entry for `g h` (shared files, see above).
- No caching of the file log to disk.
