# 19 — GitHub PR mode

Status: done, awaiting integration.

Branch: `wave4/github`
Worktree: `.worktrees/w4-github`
Files: `src/github.ts` (360 lines, new), `test/github.test.ts` (387 lines, new).

## What shipped

A pure GitHub client with an injectable process seam. No `app.tsx` edits.

| Export | Behaviour |
|---|---|
| `detectRepo(cwd)` | `gh repo view --json owner,name,url`; falls back to `git remote -v` (ssh, `ssh://`, https, `git://`, optional `.git`); error names the directory and next action |
| `parsePrRef(input, cwd)` | `123`, `#123`, whitespace, `/pull/<n>` with trailing path, branch names via `gh pr view <branch> --json number` |
| `prInfo(ref, cwd)` | maps the 11 requested fields; `author.login` to string; `null` body to `""` |
| `prDiff(ref, cwd)` | raw `gh pr diff` patch |
| `prFiles(ref, cwd)` | `{ path, additions, deletions }[]`, missing counts become 0 |
| `submitReview(request, cwd)` | one `POST repos/{owner}/{repo}/pulls/{n}/reviews`; payload exactly `{ body, event, comments }`; returns `{ id, url }`; APPROVE refused on a draft |
| `ghAvailable(cwd)` | never throws |
| `ghVersion(cwd)` | parses `gh version X.Y.Z` |
| `setRunner(fn)` / `resetRunner()` | all `gh` and `git` calls go through the seam |
| `GhError` | message names command, exit code and first stderr line |

Default runner: `Bun.which` resolution against `process.env.PATH`, then
`Bun.spawn` with piped stdio, 20 s timeout, kill, exit code 124. Missing binary
returns exit 127 with an install hint.

## Red output

First run, before `src/github.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/github.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/github' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w4-github/test/github.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [73.00ms]
```

Second red, after the first implementation pass (5 real failures: zero ref fell
through to branch resolution, a non-numeric pull URL was treated as a branch,
PATH lookup was cached by `Bun.spawn`, plus two wrong test expectations):

```
 24 pass
 5 fail
 56 expect() calls
Ran 29 tests across 1 file. [235.00ms]
```

Final:

```
 29 pass
 0 fail
 64 expect() calls
Ran 29 tests across 1 file. [65.00ms]
```

## Mutation check

Removed the draft guard in `submitReview` (kept the `void info` read so it still
compiled). Ran `bun test test/github.test.ts`:

```
(fail) submitReview > refuses APPROVE on a draft before calling the api [0.20ms]
 28 pass
 1 fail
```

Restored the guard: 29 pass, 0 fail.

## Tests

`parsePrRef` (9)
- parses `"123"` as 123
- parses `"#123"` as 123
- parses `"  42  "` as 42
- parses `"https://github.com/o/r/pull/7"` as 7
- parses `"https://github.com/o/r/pull/7/files"` as 7
- parses `"http://ghe.example.com/o/r/pull/9/commits"` as 9
- rejects zero, bare hash and urls without a number
- resolves a branch name with gh pr view
- names the branch when gh finds no pull request
- rejects a branch gh resolves to a non-positive number

`detectRepo` (5)
- reads owner, name and host from gh repo view
- accepts an owner returned as a plain string
- falls back to the origin remote when gh cannot see the repo
- reads an https remote and strips the .git suffix
- names the directory and next action when neither works

`prInfo` (2)
- maps the gh json into review fields
- turns a null body into an empty string

`prDiff and prFiles` (2)
- returns the raw patch from gh pr diff
- maps files to path, additions and deletions

`submitReview` (6)
- posts exactly body, event and comments and returns the review url
- refuses APPROVE on a draft before calling the api
- allows REQUEST_CHANGES on a draft
- rejects comment line 0, a missing side and a blank path before the runner is called
- rejects an unknown event before the runner is called
- names the failing gh command and exit code

`ghAvailable and ghVersion` (2)
- reports the gh version
- returns false when gh is not installed

`default runner` (2)
- fails clearly when gh is missing from PATH
- kills gh after the timeout and names the command

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | clean, no output after `$ tsc --noEmit` |
| `bun test` | 497 pass, 0 fail, 2,831 expects, 23 files, 3.89 s |
| `bun run test/bench/bench.ts --check` | all 9 inside budget; parse 5.32/40 ms, rows every file 22.06/60 ms, keystroke 0.00/4 ms |

## Divergences

- `parsePrRef(input, cwd)` is async and takes `cwd`: branch resolution needs
  `gh`. Number and URL forms never call the runner.
- `submitReview` calls `prInfo` first (draft check) and then `detectRepo` to build
  the endpoint. That is two extra `gh` spawns per submission; both are test-seamed.
- The timeout is overridable with `GITREVIEW_GH_TIMEOUT_MS` (milliseconds). The
  default is 20,000 ms. The override exists so the timeout test finishes in 50 ms;
  it is not in `--help` and needs no user-facing wiring.
- `detectRepo` resolves `gh` and `git` through the same runner, so tests see both.
- `ghVersion` throws `GhError` rather than a plain `Error`; `ghAvailable` swallows it.
- Comments must also have a non-empty `path` and `body`, beyond the brief's
  positive-line and side rules, because GitHub rejects those anyway.
- `Bun.spawn` does not honour a mutated `PATH` for executable lookup; the default
  runner uses `Bun.which(file, { PATH: process.env.PATH })` and spawns the
  absolute path.

## Wiring the integrator must do

`src/github.ts` is not called from the app. Suggested edits, outside my file set:

1. `src/cli.ts`
   - Add `pr?: string`, `approve: boolean`, `requestChanges: boolean` to `Cli`.
   - Recognise `pr` as the first positional and take `<ref>` as the next arg;
     feed it through `parsePrRef`.
   - Reject `--approve` with `--request-changes` together.
   - Add `--approve` and `--request-changes` to `HELP`, plus a `pr <n>` line.
2. `src/main.tsx`
   - When `cli.pr` is set: `const repo = await detectRepo(cwd)`,
     `const info = await prInfo(ref, cwd)`, `const patch = await prDiff(ref, cwd)`,
     then `parsePatch(patch);` set the base label to
     `PR #${info.number}: ${info.baseRefName} <- ${info.headRefName}`.
   - On send/quit, call
     `submitReview({ ref: info.number, body, event, comments }, cwd)` where
     `event` is `APPROVE` for `--approve`, `REQUEST_CHANGES` for
     `--request-changes`, else `COMMENT`.
   - Gate `--approve`/`--request-changes` behind a confirmation, since a review
     cannot be retracted.
   - Use `ghAvailable` before entering PR mode and print the `GhError` message on
     failure; local mode is unchanged.
3. `src/export.ts` (workstream 12 owns it): `toGithubReview` hard-codes
   `event: "COMMENT"`. The app should override the event field, or export.ts
   should accept the verdict. Do not change it in this workstream.
4. The comment mapper: `src/comments.ts` uses `side: "new" | "old"`; convert to
   `RIGHT | LEFT` before calling `submitReview` (export.ts already does this in
   `toGithubReview`).

## Not done

- No live `gh` call against a real PR, by design; every case is seamed.
- No UI: no verdict prompt, no PR banner, no submit progress.
- No `app.tsx`, `cli.ts`, `main.tsx`, or `export.ts` edits.
- No GraphQL, no review-thread replies, no resolving conversations.
