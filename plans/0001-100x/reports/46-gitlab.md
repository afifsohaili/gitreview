# 46 — GitLab MR mode

Status: complete, gates green, one commit on `wave10/gitlab`.

## What shipped

`src/gitlab.ts` (new, 523 lines), a GitLab merge-request client with an
injected process seam, no JSX, no new dependency:

- `glabAvailable(cwd)` and `glabVersion(cwd)`. `glabVersion` reads the first
  dotted numeric token, so both `glab version 1.36.0 (…)` and `glab 1.36.0`
  work. A missing binary returns `false` from `glabAvailable`.
- `detectRepo(cwd)` -> `{ host, path }`. Reads `path_with_namespace` and
  `web_url` from `glab repo view --output json`, then falls back to
  `git remote -v`. Handles gitlab.com, self-hosted hosts, SCP remotes,
  `https://…` remotes, `ssh://…:2222` remotes and the `.git` suffix.
- `parseMrRef(input, cwd)` -> `iid`. Accepts `123`, `!123`, ` 42 `, GitLab MR
  urls with a trailing path (`/diffs`, `/commits`), and branch names resolved
  through `glab mr view <branch> --output json`. Rejects `0`, `!0`, `#12`,
  whitespace, URLs without a number and bare bangs without calling the runner.
- `mrInfo(ref, cwd)` -> `{ iid, title, url, sourceBranch, targetBranch, author,
  draft, additions, deletions, changedFiles, description }`. The metadata comes
  from `glab mr view <ref> --output json`; counts come from parsing
  `glab mr diff <iid> --raw`.
- `mrDiff(ref, cwd)` -> the raw patch from `glab mr diff <ref> --raw`.
- `mrFiles(ref, cwd)` -> `{ path, additions, deletions }[]`, parsed from the
  same raw patch. Counts exclude `---`/`+++` headers and include files with no
  hunks at zero.
- `submitReview({ ref, body, event, comments }, cwd)`:
  - validates event and every comment before the runner is called;
  - reads the MR once for `iid`, `web_url`, `draft` and `diff_refs`;
  - refuses `APPROVE` on a draft;
  - `APPROVE` posts `projects/:fullpath/merge_requests/<iid>/approve`;
  - each comment posts one discussion at
    `projects/:fullpath/merge_requests/<iid>/discussions` with a `position`
    built from `base_sha`, `start_sha`, `head_sha`, `position_type: "text"`,
    `new_path`, `old_path`, and `new_line` for `RIGHT` or `old_line` for `LEFT`;
  - comments that cannot get a position, or that GitLab rejects with a
    position or 400 error, fall back to one summary note at
    `projects/:fullpath/merge_requests/<iid>/notes`;
  - the review body posts as the same summary note when it is non-empty.
- `GlabError` carries `command`, `exitCode` and `detail`; the message is
  `<command> failed (exit <code>): <first stderr line>`.
- `setRunner` / `resetRunner` inject the process seam. The default runner uses
  `Bun.which`, spawns with piped stdio, kills after 20 s (override with
  `GITREVIEW_GLAB_TIMEOUT_MS`), and returns exit 124 with
  `timed out after <n> ms`. A missing binary returns exit 127.

## Tests

`test/gitlab.test.ts` (new, 528 lines), 36 tests, 90 assertions:

- `parseMrRef > parses "123" as 123`
- `parseMrRef > parses "!123" as 123`
- `parseMrRef > parses " 42 " as 42`
- `parseMrRef > parses "https://gitlab.com/group/sub/repo/-/merge_requests/7" as 7`
- `parseMrRef > parses "https://gitlab.com/group/sub/repo/-/merge_requests/7/diffs" as 7`
- `parseMrRef > parses "https://gitlab.example.com/team/app/-/merge_requests/9/commits" as 9`
- `parseMrRef > parses "http://gl.local/owner/repo/merge_requests/3" as 3`
- `parseMrRef > rejects zero, a bare bang and urls without a number`
- `parseMrRef > resolves a branch name with glab mr view`
- `parseMrRef > names the branch when glab finds no merge request`
- `parseMrRef > rejects a branch glab resolves to a non-positive iid`
- `detectRepo > reads the path and host from glab repo view`
- `detectRepo > keeps the self-hosted host from web_url`
- `detectRepo > falls back to an ssh origin remote`
- `detectRepo > reads an https remote and strips the .git suffix`
- `detectRepo > reads an ssh url with a port`
- `detectRepo > names the directory and next action when neither works`
- `mrInfo > maps the glab json and diff counts into review fields`
- `mrInfo > turns a null description into an empty string and reads work_in_progress`
- `mrDiff and mrFiles > returns the raw patch from glab mr diff`
- `mrDiff and mrFiles > counts additions and deletions per file`
- `mrDiff and mrFiles > reads a minimal patch without a diff --git header`
- `submitReview > posts one discussion per comment with diff positions, then the body note`
- `submitReview > falls back to one summary note when diff refs are unavailable`
- `submitReview > falls back to the summary note when GitLab rejects a position`
- `submitReview > rejects comment line 0, a missing side and a blank path before the runner is called`
- `submitReview > rejects an unknown event before the runner is called`
- `submitReview > refuses APPROVE on a draft before approving`
- `submitReview > allows REQUEST_CHANGES on a draft`
- `submitReview > posts an approval and still posts the body note`
- `submitReview > names the failing glab command and exit code`
- `glabAvailable and glabVersion > reports the glab version`
- `glabAvailable and glabVersion > reads a bare version banner`
- `glabAvailable and glabVersion > returns false when glab is not installed`
- `default runner > fails clearly when glab is missing from PATH`
- `default runner > kills glab after the timeout and names the command`

## Red output

Before `src/gitlab.ts` existed:

```
bun test v1.3.14 (0d9b296a)

test/gitlab.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/gitlab' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w10-gitlab/test/gitlab.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [10.00ms]
```

First green run: 36 pass, 0 fail, 90 expect calls.

## Mutation checks

1. Draft guard disabled with `&& false`. 1 test red:
   `submitReview > refuses APPROVE on a draft before approving`.
2. `LEFT` position changed to `new_line`. 1 test red:
   `submitReview > posts one discussion per comment with diff positions, then the body note`
   (received `new_line: 4` where `old_line: 4` was expected).
3. `diffRefsOf` made to always return `null`. 4 tests red, including
   `submitReview > posts one discussion per comment with diff positions, then the body note`
   and `submitReview > names the failing glab command and exit code`.

All three restored; the file is green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1591 pass, 0 fail, 7058 assertions, 52 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.69 ms / 40 ms
  - rows: one file with 20 comments: 0.20 ms / 8 ms
  - row set: every file: 22.00 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.07 ms / 80 ms
  - maxLineWidth: every file: 0.17 ms / 20 ms
  - commentIndex: 2,000 comments: 0.09 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.41 ms / 12 ms
  - tree: every file: 0.16 ms / 10 ms

## Divergences

- GitLab's single-MR REST object carries `changes_count` but not additions or
  deletions. `mrInfo` therefore runs `glab mr diff <iid> --raw` and counts the
  patch. That is one extra `glab` call per info load. If GitLab omits a
  too-large diff, the counts under-report; the patch is the only honest source
  available through `glab`.
- `mrFiles` parses the patch, not `glab api .../diffs`, for the same reason.
  It sees exactly what `mrDiff` returns.
- `REQUEST_CHANGES` has no GitLab review object. The body and comments post as
  discussions or a note; GitLab does not block merge from this call. Only
  `APPROVE` calls the approval endpoint.
- When positions are unavailable, all affected comments go into one summary
  note, not one note per comment. GitLab has no single review object to hold
  them.
- A discussion is only folded into the summary note when the failure looks like
  a position problem (`400`, `position` or `line code`). Auth, network and
  other errors rethrow so they are not hidden.
- `submitReview` addresses the API with `projects/:fullpath`, which `glab api`
  expands from the current repository. `detectRepo` is still exported for the
  caller's header and url, but submit does not depend on it.
- `mrInfo` keeps the requested shape exactly; `diffRefs` is read again inside
  `submitReview` instead of being added to the public info type.
- `work_in_progress` is honoured alongside `draft` for older GitLab versions.
- `glab mr diff --raw` is required. A glab too old for `--raw` will fail with a
  named `GlabError`; the client does not guess at the text format.

## Next-phase must-know

- No live GitLab call ran in the tests. Every test injects `setRunner`.
- `glab` must be installed and authenticated for real use; missing binaries
  fail with exit 127 and a named command.
- The timeout default is 20 s. `GITREVIEW_GLAB_TIMEOUT_MS` overrides it for
  tests and slow self-hosted instances.
- The module has no dependency on `src/github.ts`; it defines its own
  `MrReviewEvent` and `MrReviewComment` shapes.
- `mrInfo` is two `glab` calls (view, then diff). Do not call `mrInfo` and
  `mrDiff` on a hot path without caching the patch.

## CLI wiring (integrator)

The brief owns only `src/gitlab.ts` and `test/gitlab.test.ts`; `src/cli.ts` and
`src/app.tsx` were not edited. To expose `gitreview mr <n>`:

1. `src/cli.ts`: add `mr?: string` to `Cli`. Parse `argv[0] === "mr"` next to
   the existing `pr` branch, require a non-flag ref, set `cli.mr`, slice two
   arguments. Keep `--approve` / `--request-changes` working for both modes; the
   current guard only checks `cli.pr`.
2. `src/main.tsx`: import `mrDiff, mrInfo` from `./gitlab`. Branch on `cli.mr`
   before the local diff path:
   `const info = await mrInfo(cli.mr, repo)`;
   `files = parsePatch(await mrDiff(cli.mr, repo))`;
   `diffBase = \`MR !${info.iid}\``;
   `note = \`${info.title} · ${info.sourceBranch} → ${info.targetBranch}\``.
   Pass `mr: cli.mr` in the `App` props.
3. `src/app.tsx`: add `mr?: string` to the props. In the submit handler, choose
   `submitReview` from `./gitlab` when `props.mr` is set, passing
   `{ ref: props.mr, body: review.body, event: props.prEvent ?? "COMMENT", comments: review.comments }`.
   The GitLab result has `.url`, `.approved`, `.discussions`, `.notes` and
   `.fallback`; show `.url` in the status. `toGithubReview` already produces the
   shared comment shape.
4. Help text in `src/cli.ts`: add `gitreview mr <number|url|branch>` and
   `mr <ref>` next to the `pr` line. The existing `pr` help mentions GitHub;
   keep both.

## Deliberately not done

- No `src/cli.ts`, `src/main.tsx` or `src/app.tsx` change.
- No GitLab note threading, resolving discussions, approvals-by-rule or
  pipeline checks.
- No Bitbucket or other forge.
- No retry policy. GitHub has none either; a failed submit reports the command
  and the first stderr line.
