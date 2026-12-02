# 44 — Commit review

Status: complete, gates green, one commit on `wave9/commits`.

## What shipped

`src/commits.ts` (new, 475 lines), pure plus one injectable spawn, no JSX, no
new dependency:

- `parseCommitLog(output)` -> `Commit[]` where a commit is
  `{ sha, short, author, time, subject, body }`. Reads the fixed format
  `%H %h %an %at %s %b` with NUL between fields and `\x1e` between records.
  Multiline bodies survive; only their trailing newlines are dropped. Unicode
  survives. A record with fewer than six fields is skipped, a non-numeric
  timestamp becomes 0, an empty `%h` falls back to the sha prefix, and CRLF
  output parses.
- `readCommits({ cwd, base, run?, limit? })` -> `{ ok: true, commits }` or
  `{ ok: false, code, message }` where `code` is
  `not-a-repo | bad-base | git-failed`. Builds
  `git log --format=<COMMIT_FORMAT> --reverse [-n <limit>] <base>..HEAD`.
  A blank base is rejected before `run` is called. `limit` keeps the newest N,
  still oldest first. Tests always inject `run`; the default is `spawnGit`.
- `parseCommitDiff(output)` -> `{ sha, files }`, with files from the existing
  `parsePatch`. The sha comes from a `commit <sha>` header when `git show`
  prints one, otherwise from a bare `%H` first line, otherwise `""`. A patch
  without a header still yields its files.
- `readCommitDiff({ cwd, sha, run? })` -> `{ ok: true, sha, files }` or the same
  typed failures. Builds `git show --format=%H -M --src-prefix=a/
  --dst-prefix=b/ --unified=3 <sha>`. A blank sha is rejected before spawning.
- `commitStats(commits, diffs)` -> `CommitStat[]` in commit order:
  `{ sha, additions, deletions, files, sourceFiles, testFiles, sensitivePaths }`.
  A commit with no loaded diff reports zeros; a diff for an unknown sha is
  ignored.
- `commitRisk(stat)` -> `{ score, label, reasons }`, capped at 100. Weights:
  changed lines 8 at 50, 15 at 150, 25 at 400, 40 at 1000; files 8 at 10, 20 at
  25; no test change 25; sensitive path 35. A missing test only counts when
  `sourceFiles > 0`, so docs and config-only commits are not penalised. Each
  reason ends in its weight. Labels: low under 25, medium under 50, high under
  75, critical at 75+.
- `reviewOrder(commits, { strategy, stats? })` -> a new array. Chronological is
  oldest first; risk is highest score first, ties oldest first. Missing stats
  score zero, so risk falls back to chronological.
- `progress(commits, seen)` -> `{ total, seen, remaining, percent }`, counting
  only shas on the branch.
- `nextCommit(commits, current)` / `previousCommit(commits, current)` wrap in
  both directions. Null or unknown current starts at the first for next and the
  last for previous. An empty list returns null.
- `commitPrompt(commit)` -> `Review commit <short> — <subject> — <author>`,
  dropping the author segment when it is empty.

## Tests

`test/commits.test.ts` (new, 656 lines), 57 tests, 116 assertions:

- `parseCommitLog > reads every field of a record`
- `parseCommitLog > keeps a multiline body and drops only its trailing newline`
- `parseCommitLog > keeps unicode in the author, subject and body`
- `parseCommitLog > returns an empty list for empty output`
- `parseCommitLog > keeps an empty body as an empty string`
- `parseCommitLog > handles CRLF records`
- `parseCommitLog > keeps the last record when git omits the trailing separator`
- `parseCommitLog > skips a malformed record but keeps the valid ones`
- `parseCommitLog > treats a non-numeric timestamp as zero`
- `parseCommitLog > falls back to the sha prefix when the short sha is empty`
- `readCommits > builds the reverse log command for base..HEAD`
- `readCommits > adds -n when a limit is given`
- `readCommits > returns the parsed commits`
- `readCommits > keeps the newest commits when a limit is given`
- `readCommits > returns an empty list when the range has no commits`
- `readCommits > maps a non-repository error to not-a-repo`
- `readCommits > maps an unknown base to bad-base`
- `readCommits > maps any other failure to git-failed and names the command and cwd`
- `readCommits > rejects a blank base without calling git`
- `parseCommitDiff > reads the sha from a git show header and parses the files`
- `parseCommitDiff > reads the sha from a bare %H first line`
- `parseCommitDiff > returns an empty sha when no header names one`
- `parseCommitDiff > returns no files and no sha for empty output`
- `parseCommitDiff > parses a CRLF diff`
- `readCommitDiff > builds git show for one sha`
- `readCommitDiff > falls back to the requested sha when the output has no header`
- `readCommitDiff > maps a missing sha to bad-base without calling git`
- `readCommitDiff > maps a failed show to git-failed`
- `commitStats > sums additions and deletions and counts files per commit`
- `commitStats > counts test files and sensitive paths`
- `commitStats > reports zero for a commit with no diff`
- `commitStats > keeps commit order and ignores a diff for an unknown sha`
- `commitRisk > scores a small commit with tests as low`
- `commitRisk > weights changed lines at 50, 150, 400 and 1000`
- `commitRisk > adds 25 when a source commit touches no test`
- `commitRisk > does not penalise a docs or config-only commit for missing tests`
- `commitRisk > adds 35 for a sensitive path and names the first one`
- `commitRisk > adds 8 at 10 files and 20 at 25 files`
- `commitRisk > caps the score at 100`
- `commitRisk > labels 24 low, 25 medium, 50 high and 75 critical`
- `reviewOrder > sorts chronological oldest first from unsorted input`
- `reviewOrder > keeps input order for equal timestamps`
- `reviewOrder > puts the riskiest commit first`
- `reviewOrder > breaks a risk tie by time`
- `reviewOrder > falls back to chronological when no stats are passed`
- `reviewOrder > does not mutate the input array`
- `progress > counts seen commits and reports the remainder`
- `progress > ignores shas that are not on the branch`
- `progress > reports zero percent for an empty branch`
- `progress > accepts a Set of seen shas`
- `nextCommit and previousCommit > moves forward and wraps at the end`
- `nextCommit and previousCommit > moves back and wraps at the start`
- `nextCommit and previousCommit > starts at the first commit for next and the last for previous`
- `nextCommit and previousCommit > returns null for an empty branch`
- `nextCommit and previousCommit > returns a single commit for both directions`
- `commitPrompt > renders a one-line header`
- `commitPrompt > keeps unicode and drops an empty author`

## Red output

Before `src/commits.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/commits.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/commits' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w9-commits/test/commits.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

## Mutation check

`reviewOrder`'s risk comparator was flipped from descending to ascending
(`right.score - left.score` -> `left.score - right.score`). Exactly one test went
red, the one that names the behaviour:

```
(fail) reviewOrder > puts the riskiest commit first [0.22ms]
 56 pass
 1 fail
```

Restored; the file is green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1385 pass, 0 fail, 6672 assertions, 47 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.73 ms / 40 ms
  - rows: one file with 20 comments: 0.21 ms / 8 ms
  - row set: every file: 22.16 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.07 ms / 80 ms
  - maxLineWidth: every file: 0.17 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.39 ms / 12 ms
  - tree: every file: 0.16 ms / 10 ms

Real-git sanity (not a test, the suite never spawns git): on this worktree,
`readCommits({ base: "HEAD~3" })` parsed 5 commits oldest first with their
multiline bodies; `readCommitDiff` on the first returned 5 files;
`readCommits({ base: "HEAD~5", limit: 2 })` returned the newest two, oldest
first.

## Divergences

- `readCommitDiff` is new, not named in the brief. Without it the UI has no
  injectable way to turn "enter on a commit" into files, and `parseCommitDiff`
  had no producer to test against. It reuses the same failure codes.
- `CommitStat` carries `sourceFiles` beyond the brief's
  additions/deletions/files. `commitRisk` needs it so a docs-only or config-only
  commit is not flagged "no test change". `files` remains the total.
- Risk heuristics are local, as the brief says. `src/review/risk.ts` keeps its
  sensitive-path classifier private and scores per file; commit risk scores per
  commit on a 0–100 scale with its own 25/50/75 label boundaries.
- `git log -n <limit> --reverse` limits newest-first and then reverses, which
  already yields the newest N oldest-first. `readCommits` also slices
  `commits.slice(-limit)` so an injected `run` that ignores `-n` still obeys the
  contract. Both the flag and the slice are tested.
- Chronological order sorts by `time`, not by input position. Ties keep input
  order, which matches `git log --reverse`.
- `parseCommitLog` skips malformed records instead of throwing, following
  `parsePatch`'s never-throw rule. A branch with one odd record still lists the
  rest.
- An empty repository (`does not have any commits yet`) maps to `bad-base`, not
  a fourth code. The three codes are the brief's set.
- `progress` names its count `seen`, matching the brief's parameter, not
  `reviewed`.
- Merge commits are listed like any other. `git show` of a merge prints no
  patch by default, so `readCommitDiff` on a merge returns
  `{ sha, files: [] }` rather than diffing its parents.
- `parseCommitDiff` takes the first `diff --git` line as the patch start. A
  commit body that contains that exact line before the real patch would truncate
  the header early; the sha is taken before it, so only a pathological body is
  affected.

## App wiring (integrator)

1. Add a palette command in `src/ui/commands.ts` (`PALETTE_COMMANDS`, line 60):
   `{ id: "commits", label: "review the branch commit by commit", keys: "ctrl+l" }`
   (or no key; `ctrl+c` and `c` are taken). Map it in the app's `paletteHasAction`
   handler.
2. On invoke: `readCommits({ cwd: props.repo, base: props.base })`. On failure
   show `result.message` and stay put. Keep `const [commits, setCommits]` and
   `const [commitIndex, setCommitIndex]`; render the list in a new overlay under
   `src/ui/` using `commitPrompt`, the additions/deletions from `commitStats`,
   and `progress(commits, seen)` in the title (`3/12 · 25%`).
3. `reviewOrder(commits, { strategy: "chronological" })` for the list. Risk
   order needs stats for every commit, which needs a `readCommitDiff` per
   commit; do that lazily only when the user asks for risk order, or accept N
   spawns once.
4. Enter: `readCommitDiff({ cwd: props.repo, sha })`, then show `result.files`
   as the review set (same rows/components as the full diff), add the sha to the
   seen set, and put `commitPrompt(commit)` at the top of any prompt built while
   that commit is open. `Esc`/`q` from the commit view reloads the full diff via
   `loadDiff` and clears the commit filter.
5. `]c` / `[c` for `nextCommit` / `previousCommit`; status line
   `commit 4/12 · 33% seen`.
6. Mark a commit seen on leaving it, not on opening it, so `progress` counts
   reviewed work.

## Deliberately not done

- No `src/app.tsx` or `src/ui/*` change; the list overlay is the integrator's
  wiring.
- No disk or in-memory diff cache for per-commit patches; the caller decides.
- No author email, committer, parents or refs in `Commit`.
- No per-commit comment buckets; comments stay on the file/line keys the app
  already uses.
- No `--first-parent` or merge-base handling for the commit list; it lists the
  range exactly as `git log` returns it.
- No commit-diff size guard; a huge commit is fully parsed by `parsePatch`.
