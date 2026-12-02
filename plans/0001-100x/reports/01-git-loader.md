# Workstream 06 — Git loader v2

Status: done. Branch `wave1/git-loader`, one commit
(`perf(git): load untracked files in parallel and add staged, merge-base and since modes`).
Gates: typecheck clean, 85 tests pass, bench all inside budget.

Files: `src/git.ts` (177 lines, was 89), `test/git.test.ts` (289 lines, was 106).

## What shipped

- Untracked files load through an exported bounded pool, `mapPool(items, limit, fn)`,
  eight in flight. Results keep input order, so the file list is identical to the
  old sequential loop.
- Tracked files still come from exactly one `git diff`. No per-file spawns.
- Untracked files larger than 1 MiB are skipped before any `git diff --no-index`
  spawn. Untracked files whose diff parses as binary are dropped the same way.
  Both count into the note as `N large skipped`, next to `N untracked`
  (`"3 untracked, 2 large skipped"`).
- `DiffOptions` gained three optional fields: `staged?: boolean`,
  `mergeBase?: boolean`, `since?: string`. Existing fields and shapes unchanged.
  `loadDiff`, `repoRoot`, `resolveBase` keep their signatures.
- `staged` adds `--cached` to the single diff.
- `mergeBase` resolves `git merge-base <base> HEAD` and diffs from that SHA,
  falling back to `<base>` when merge-base fails (unrelated histories).
- `since` sets the base to the last commit before the date.
- Git failures now read
  `git <args> failed (exit <code>): <first stderr line>`, and name the args.
- The 300-file untracked cap is unchanged.

## Divergences from the brief

1. **`since` is not passed as `--since` to `git diff`.** Git 2.50.1 rejects it:
   `git diff --since=2020-03-01 HEAD` exits 129 with the usage block; `--since`,
   `--after` and `--max-count` are not `git diff` options. The feature is
   implemented as `git rev-list -1 --before=<since> HEAD`, and that SHA becomes
   the diff base, only when `base === "HEAD"`. Effect: review everything
   committed since the last commit before the date, plus the working tree.
2. **Binary untracked files share the `large skipped` counter**, per "skip binary
   results the same way". The note does not distinguish the two reasons.
3. **`mapPool` is exported** from `src/git.ts` so the parallelism and ordering can
   be tested directly.
4. The `run` error string changed from `failed (128)` to `failed (exit 128)`, and
   only the first stderr line is kept (previously the whole stderr).

## Tests

New or rewritten in `test/git.test.ts`:

| Test | Red before the change |
|---|---|
| `loadDiff > loads only staged changes in staged mode` | staged call included the unstaged `b.ts` (`Received +1 "b.ts"`) |
| `loadDiff > diffs from the merge base when mergeBase is set` | merge-base call included `b.ts` from main (`Received +1 "b.ts"`) |
| `loadDiff > diffs from the last commit before since when base is HEAD` | since call missed `c.ts` (`Expected +1 "c.ts"`) |
| `loadDiff > skips untracked files larger than 1 MB and notes them` | `huge.txt` was loaded (`Received +1 "huge.txt"`) |
| `loadDiff > skips untracked binary files and notes them` | `blob.bin` was loaded (`Received +1 "blob.bin"`) |
| `loadDiff > names the git args, exit code and first stderr line when git fails` | message was `failed (128)` plus the full stderr, regex did not match |
| `mapPool > runs at most the limit at once and preserves input order` | `SyntaxError: Export named 'mapPool' not found in module .../src/git.ts` |
| `mapPool > produces the same ordered list with one worker as with eight` | same missing export |

Regression guards that were already green before this change (kept, not claimed
as red): negative pathspec (`:!b.ts`), `untracked: false`, git order of 21
untracked files, merge-base fallback on unrelated histories, no-commits-yet repo.

Red excerpt (the six `loadDiff` failures):

```
(fail) loadDiff > loads only staged changes in staged mode
  @@ -2,3 +2,3 @@
      "a.ts",
  +   "b.ts",
      "c.ts",
(fail) loadDiff > diffs from the merge base when mergeBase is set
  @@ -2,3 +2,3 @@
      "a.ts",
  +   "b.ts",
(fail) loadDiff > diffs from the last commit before since when base is HEAD
  @@ -2,3 +2,3 @@
      "a.ts",
  -   "c.ts",
(fail) loadDiff > skips untracked files larger than 1 MB and notes them
  @@ -1,3 +1,3 @@
    [
  +   "huge.txt",
      "small.txt",
(fail) loadDiff > skips untracked binary files and notes them
  @@ -1,3 +1,3 @@
    [
  +   "blob.bin",
      "small.txt",
(fail) loadDiff > names the git args, exit code and first stderr line when git fails
  Expected pattern: /git diff .*no-such-ref.*failed \(exit 128\): fatal:/
  Received message: "git diff ... no-such-ref failed (128): fatal: ambiguous argument ..."
 8 pass, 6 fail
```

Mutation check: forced the pool width to 1. `mapPool > runs at most the limit at
once` went red with `Expected: > 1, Received: 1`. Restored, suite green.

## Gates

- `bun test test/git.test.ts`: 17 pass, 0 fail, 40 expect calls.
- `bun test`: 85 pass, 0 fail, 294 expect calls, 10 files.
- `bun run typecheck`: clean.
- `bun run test/bench/bench.ts --check`: all ok — parse 3.27 ms / 40, rows 0.20 ms / 8,
  row set 22.25 ms / 60, maxLineWidth 0.16 ms / 20, commentIndex 0.08 ms / 5,
  fuzzy 0.38 ms / 12, tree 0.16 ms / 10.

## Untracked timing

Synthetic repo, one commit, 200 untracked `.ts` files, median of 3 runs old and 5
runs new:

| Loader | Median |
|---|---|
| old sequential (`HEAD:src/git.ts`) | 1903.8 ms |
| new 8-way pool | 417.2 ms |

4.6x. Both returned the same 200 files and note `200 untracked`.

## Must-know for the integrator

- `src/app.tsx` and `src/main.tsx` need no change to keep working; `App` already
  stores and re-passes the `options` object, so reload uses the new loader as is.
- No CLI flags exist for the new modes. `src/main.tsx` `parseArgs` would need
  `--staged`, `--merge-base`, `--since <date>` and to set those fields on
  `DiffOptions`. That belongs to the CLI/config workstream, not this one.
- Note string format is `<n> untracked, <m> large skipped`; parts are omitted when
  zero, empty string when nothing is loaded.
- The untracked cap is still 300; files past the cap are not size-checked or
  counted as skipped.
- `git diff --since` does not exist; do not "restore" the literal flag.
