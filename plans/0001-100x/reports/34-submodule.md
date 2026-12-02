# 34 — submodule diff

Status: done, gates green, not wired into `src/app.tsx` (integrator's step).
Branch: `wave7/submodule`
Files: `src/submodule.ts` (new, 212 lines), `test/submodule.test.ts` (new, 309 lines, 23 tests).

## What shipped

`src/submodule.ts`, pure, no JSX, no `any`:

- `parseSubmodulePatch(patch)` → `SubmoduleChange[]`, where
  `SubmoduleChange = { path, oldSha: string | null, newSha: string | null, status }`.
  Handles the plain diff (`index ... 160000`, `new file mode 160000`,
  `deleted file mode 160000`, `-Subproject commit` / `+Subproject commit`) and the
  `--submodule=log` shape (`Submodule <path> old..new:`, `old...new (new submodule)`,
  `(submodule deleted)`, `(commits not present)`). Tolerates CRLF, quoted paths,
  and unrelated hunks in the same patch.
- `isSubmodulePath(file?)` — per-file predicate. True on an optional `mode:
  "160000"` marker or on a `Subproject commit <sha>` line in the file's hunks.
- `submoduleRange(logOutput)` → `{ commits: { sha, subject }[], count }` from
  `git log --oneline old..new`. Empty output is `{ commits: [], count: 0 }`.
- `describeSubmodule({ path, oldSha, newSha, range })` → one line,
  `vendor/lib b1772fe → 7e0ffba (3 commits)`, singular on one commit, shas cut to
  7 characters, missing side shown as `0000000`.
- `readSubmoduleRange({ cwd, oldSha, newSha, run })` with injected `run`. Returns
  `{ ok: true, range }` or `{ ok: false, code: "missing-range" | "range-failed",
  message }`. No git call is made when a pointer side is missing.

The module parses real git output, not a guess: shapes below were captured from a
scratch superproject with a local submodule, then fed through the parser.

```
Submodule vendor/lib b1772fe..7e0ffba:
  > third commit in submodule
Submodule other/lib 0000000...b1772fe (new submodule)
Submodule vendor/lib 7e0ffba...0000000 (submodule deleted)
Submodule vendor/lib b1772fe...7e0ffba (commits not present)
```

End-to-end on that repo: `vendor/lib b1772fe → 7e0ffba (1 commit)`.

## Divergences

- `oldSha` / `newSha` are `null` when absent, not an empty string. `describeSubmodule`
  renders a missing side as `0000000`, git's own zero id.
- `isSubmodulePath` takes one `DiffFile | undefined`, not the array the brief's
  `files?` suggested. `files.filter(isSubmodulePath)` is the intended call.
- `DiffFile` has no mode field and `src/types.ts` was out of scope, so the
  `160000` check reads an optional structural `mode` property if a caller ever
  adds one; otherwise the `Subproject commit` hunk line is the marker.
- `--submodule=log` emits no `diff --git` header for changed submodules. Entries
  are built from the standalone `Submodule ...` line, and a preceding `.gitmodules`
  hunk is flushed and dropped.
- The log-header regex accepts any parenthetical suffix, because real git printed
  `(commits not present)` when the submodule objects were not fetched locally.

## Tests (23, `test/submodule.test.ts`)

parseSubmodulePatch: parses a changed pointer from the plain diff · parses an added
submodule from new file mode 160000 · parses a removed submodule from deleted file
mode 160000 · keeps multiple submodules in patch order · reads CRLF patches ·
ignores unrelated hunks in the same patch · parses the --submodule=log shape for
changed, added and removed · ignores the preceding .gitmodules hunk in a real
--submodule=log patch · parses a three-dot log header marked commits-not-present ·
unquotes a submodule path with spaces · returns nothing for a patch with no
submodules.

isSubmodulePath: recognises a parsed file holding a Subproject commit line ·
recognises a mode 160000 marker when the file carries one · rejects a normal file
and a missing file.

submoduleRange: parses git log --oneline output · keeps the subject intact when it
contains spaces · returns an empty range for empty or blank output.

describeSubmodule: prints path, short shas and a plural count · uses the singular
for one commit · keeps a short sha as-is and names a missing side.

readSubmoduleRange: runs git log over old..new with the injected seam · fails typed
and never calls git when a side is missing · fails typed when git cannot resolve
the range.

## Red output

Before `src/submodule.ts` existed:

```
test/submodule.test.ts:
# Unhandled error between tests
error: Cannot find module '../src/submodule' from '.../test/submodule.test.ts'
 0 pass
 1 fail
 1 error
```

The `(commits not present)` test was added after a real-git probe, and failed
before the regex widened:

```
error: expect(received).toEqual(expected)
(fail) parseSubmodulePatch > parses a three-dot log header marked commits-not-present
 22 pass
 1 fail
```

## Mutation checks

- `describeSubmodule` singular noun changed to always `commits` →
  `(fail) describeSubmodule > uses the singular for one commit`, 21 pass 1 fail.
  Restored.
- Log-header status forced to `"changed"` →
  `(fail) parseSubmodulePatch > parses the --submodule=log shape for changed, added and removed`
  and `(fail) parseSubmodulePatch > ignores the preceding .gitmodules hunk in a real --submodule=log patch`,
  20 pass 2 fail. Restored.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1009 pass, 0 fail, 37 files (986 before this workstream + 23 new).
- `bun run test/bench/bench.ts --check`: all ok. parse 3.6 MB 3.85 ms / 40 ms;
  row set 22.13 ms / 60 ms; keystroke 0.00 ms / 4 ms; others under budget.

## What the integrator wires by hand

In `src/app.tsx` (wave 7 app owner is 35, so this module has no app edit):

1. After `parsePatch`, mark files with `isSubmodulePath(file)`.
2. For each parsed change from `parseSubmodulePatch(rawPatch)` where `status !==
   "removed"`, call `readSubmoduleRange` with a `run` that spawns
   `git -C <repo>/<submodule path> …` (the range must be read inside the
   submodule, not the superproject). The `run` seam takes `(args, cwd)`; pass the
   submodule directory as `cwd` and `["log", "--oneline", "--no-decorate",
   "<old>..<new>"]` is already built by the module.
3. Render `describeSubmodule({ ...change, range })` as the file's single row
   instead of the binary-looking `Subproject commit` hunk.
4. On `{ ok: false }`, show `message` as the row; do not hide the file.

`readSubmoduleRange` needs the submodule checked out at both revisions. When git
answers `(commits not present)`, the range read fails typed with
`code: "range-failed"` and the file still renders its hash pair.

## Deliberately not done

No app wiring, no fetching of missing submodule objects, no recursive submodule
support, no caching of ranges. `src/patch.ts` and `src/types.ts` untouched.
