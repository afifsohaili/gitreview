# Workstream 15 — State v2

Status: done. Branch `wave3/state`, one commit
(`fix(state): write atomically, migrate old reviews and survive a crash`).
Gates: typecheck clean, 361 tests pass (24 new), bench inside budget.

Files: `src/state.ts` (376 lines, was 39), `test/state.test.ts` (360 lines, new).

## What shipped

- `Persisted` is version 2 and gains optional `checklist`, `startedAt`,
  `searchQuery`, `syntax`. `loadState(repo)` and `saveState(state)` keep their
  signatures; `stateFile(repo)` keeps its name.
- `saveState` writes `<file>.tmp-<pid>-<uuid>`, fsyncs it, renames it over the
  target, and unlinks the temp file when any step fails. A crash leaves the old
  file or the new one, never a truncated review. `version: 2` is written even
  when the caller passes `version: 1`.
- `migrate(input)` accepts version 1 and 2 and returns
  `{ ok: true, state, from }`; anything else returns
  `{ ok: false, reason: { kind: "unsupported-version" | "not-a-state", ... } }`.
  Version 1 gets version 2 defaults (`comments/reviewed/collapsed` → `[]`,
  `noiseFilter` → `false`). Fields the build does not know are spread through
  unchanged, on load and on the next save.
- `loadStateDetailed(repo)` returns `{ state, problem }`. A file with invalid
  JSON or an unreadable path is renamed to `<file>.corrupt-<timestamp>`, `state`
  is `null`, and nothing throws. A missing file reports `kind: "missing"`.
  A valid file with an unknown version is reported as `"unsupported-version"`
  and left in place.
- `withStateLock(repo, fn, { waitMs? })` takes `<file>.lock` with
  `O_CREAT|O_EXCL`, writes `{ pid, time }`, polls for 250 ms by default, then
  throws `StateLockError` (`code: "locked"`). A lock older than 10 s is
  reclaimed. The lock is removed in `finally`, including when `fn` throws.
- `GITREVIEW_STATE_DIR` overrides the base directory, read at call time.
  The slug keeps unicode letters; `Bun.hash(repo)` keeps `a/b` and `a-b` apart.
- Test seam `setStateWriter(fn)` / `resetStateWriter()` replaces only the
  durable temp-file write, so the interrupted-write case is testable without
  fs mocking.

## Divergences from the brief

1. **`Persisted.version` is `1 | 2`, not `2`.** `src/app.tsx:164` still writes
   `version: 1`, and the brief forbids editing `app.tsx`. `saveState` overrides
   to `2` on write, so the file on disk is always version 2. Remove `1` from the
   union once the app owner updates that literal.
2. **An unknown version is not renamed to `.corrupt-`.** It is valid JSON from a
   newer build; a destructive rename would be wrong. `loadStateDetailed`
   reports it and leaves the file where it is, so a downgrade does not delete it.
   Corrupt JSON and unreadable paths do get backed up.
3. **A non-object JSON payload (`[]`, `"x"`, `7`) is backed up as `corrupt`.**
   The brief only names corrupt and unreadable; this is the same failure class.
4. **`saveState` does not take the lock itself.** Atomic rename already makes
   concurrent saves end in one complete file, and a lock inside `saveState`
   would deadlock any caller that wraps it in `withStateLock`. The lock is for
   read-modify-write sequences.
5. **The slug for non-ASCII repo paths changed** from empty (`-<hash>.json`) to
   the unicode name (`用户-<hash>.json`). ASCII paths keep their old file name;
   only a repo whose path had no ASCII letters starts with a fresh state file.
6. **Backup names use `Date.now()`**, as `<file>.corrupt-<timestamp>`, with a
   `-1`, `-2` suffix if two backups land in the same millisecond.

## Test names

`test/state.test.ts`, 24 cases:

- stateFile: stable path, `a/b` vs `a-b`; unicode repo name; `GITREVIEW_STATE_DIR`.
- saveState/loadState: round-trip every field; atomic write leaves no temp;
  v1 payload upgraded on disk; unknown field survives a save; throwing writer
  keeps the old file and leaves no temp; 20 concurrent saves end in one valid
  file; corrupt file backed up and null; unreadable path backed up and null;
  missing file reports without throwing; unknown version refused and file left;
  v1 file from disk loads as v2; unicode repo round-trip.
- migrate: v1 with v2 defaults; sparse v1 defaults; v2 unchanged; unknown
  version typed rejection; non-object typed rejection; unknown fields preserved.
- withStateLock: second holder gets `locked`, then lock releases; stale lock
  reclaimed; lock removed when the callback throws.

## Red output (before `src/state.ts` existed)

```
$ bun test test/state.test.ts
test/state.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'setStateWriter' not found in module
'/Users/afifsohaili/Projects/gitreview/.worktrees/w3-state/src/state.ts'.
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [13.00ms]

$ bun run typecheck
test/state.test.ts(10,3): error TS2305: Module '"../src/state"' has no exported member 'migrate'.
test/state.test.ts(11,3): error TS2305: Module '"../src/state"' has no exported member 'resetStateWriter'.
test/state.test.ts(13,3): error TS2305: Module '"../src/state"' has no exported member 'setStateWriter'.
test/state.test.ts(15,3): error TS2305: Module '"../src/state"' has no exported member 'withStateLock'.
test/state.test.ts(51,3): error TS2322: Type '2' is not assignable to type '1'.
test/state.test.ts(119,30): error TS2769: No overload matches this call.
test/state.test.ts(163,33): error TS2769: No overload matches this call.
```

After implementation: `24 pass, 0 fail, 77 expect() calls` for the file.

## Mutation checks

| Mutation | Test that caught it |
|---|---|
| `saveState` writes directly to the target, skipping temp + rename | `keeps the old file when a write fails mid-way`; `ends with one complete file when two saves race` |
| `withStateLock` skips acquisition (`break` before `tryAcquireLock`) | `excludes a second holder and releases when the first finishes` |
| `migrate` stops defaulting `reviewed` to `[]` | `fills the version 2 defaults for a sparse version 1 file` |

Each mutation was restored before the final gate run.

## Gates

```
bun run typecheck                          clean
bun test                                   361 pass, 0 fail, 2313 expect() calls, 18 files
bun run test/bench/bench.ts --check        exit 0
```

Bench medians: parse 3.43 ms / 40; rows one file 0.21 / 8; row set 21.93 / 60;
keystroke 0.00 / 4; rows 2 comments 0.09 / 80; maxLineWidth 0.17 / 20;
commentIndex 0.10 / 5; fuzzy 0.38 / 12; tree 0.17 / 10.

## Next phase must-know

- `src/app.tsx:164` still declares `version: 1` and does not persist the new
  optional fields. The app owner should write `version: 2` and add `checklist`,
  `startedAt`, `searchQuery`, `syntax`; no other change is needed.
- `main.tsx` keeps calling `loadState(repo)`. To surface a backup or a newer
  version to the user, call `loadStateDetailed` instead.
- Wrap a read-modify-write in `withStateLock(repo, fn)`; plain `saveState` is
  already crash-safe and last-writer-wins between processes.
- `setStateWriter` is a test seam, not a production hook; leave it unset.
