# 32 — Disk diff cache

Status: complete, gates green, one commit on `wave7/disk-cache`.

Commit: `feat(cache): resume a review without re-reading the diff`

## What shipped

- `src/cache.ts` (409 lines), pure logic plus filesystem IO, no JSX.
  - `cacheKey({ repo, base, head, context, pathspecs, untracked, staged, mergeBase, since, mtimeMs })`
    hashes a fixed JSON tuple with `sha256` and returns 64 lowercase hex. A
    schema tag (`gitreview-cache-key@1`) is part of the tuple. Every field is
    positional, so pathspec order is significant and `null` differs from `""`.
  - `cacheDir()` returns `$GITREVIEW_CACHE_DIR` or `~/.cache/gitreview`.
    `cachePath(key)` is `<dir>/<first two hex>/<key>.json`.
  - `readCache(key, options)` returns a discriminated
    `CacheHit | CacheMiss`; it never throws. A corrupt JSON file, a version
    mismatch, an envelope whose `key` differs from the path, and an entry older
    than `maxAgeMs` (default 7 days) are deleted before the miss is returned.
    `missing`, `unreadable`, and `oversize` do not touch the file.
  - `writeCache(key, files, options)` writes
    `{ version, key, createdAt, files }` to a sibling temp file then renames it.
    Returns the UTF-8 byte count. Over the cap it throws
    `CacheEntryTooLargeError` before touching the disk. IO failure throws
    `CacheWriteError` with the cause and removes the temp file.
  - `pruneCache({ maxBytes, maxAgeMs })` sorts entries by mtime ascending and
    deletes oldest first until the byte budget and the age limit fit. Returns
    `{ removed, freed }`. Default `maxAgeMs` is 7 days; default `maxBytes` is
    unbounded.
  - `cacheStats()` returns `{ entries, bytes, oldest, newest }` from shard file
    stats, without parsing payloads. Missing dir gives zeros and `null`s.
  - `CacheError` base with `code` (`too-large`, `write-failed`);
    `CacheEntryTooLargeError` carries `key`, `bytes`, `limit`;
    `CacheWriteError` carries `key`, `file`, `cause`. Both set `name`.
  - `MAX_ENTRY_BYTES = 20 * 1024 * 1024`, checked on write (throw) and read
    (typed miss `oversize`).
  - `CacheKeyInput` allows `head: string | null` and `since: string | null`, so
    a review without a resolved head still keys deterministically.
- `test/cache.test.ts` (466 lines), 43 cases.

### Cache envelope

```json
{
  "version": 1,
  "key": "<64 hex>",
  "createdAt": 1796214762454,
  "files": [{ "path": "src/a.ts", "oldPath": "src/a.ts", "status": "modified",
              "additions": 1, "deletions": 1, "binary": false, "hunks": [] }]
}
```

`files` is the `DiffFile[]` from `src/types.ts`, unchanged. There is no second
copy of binary payloads: a binary `DiffFile` from `parsePatch` has
`hunks: []`, so its cached form is just the path and status.

### Options added beyond the brief

| Option | Where | Default |
|---|---|---|
| `maxAgeMs` | `readCache`, `pruneCache` | 7 days |
| `maxEntryBytes` | `readCache` | 20 MB |
| `maxBytes` | `writeCache`, `pruneCache` | 20 MB / unbounded |
| `now` | `readCache`, `writeCache`, `pruneCache` | `Date.now()` |
| `dir` | all four | `cacheDir()` |

These exist so tests do not sleep, do not allocate 20 MB to prove the small-cap
path, and do not share the user's real cache. The defaults match the brief.

## Divergences

- The brief says "reject a corrupt file, a version mismatch, or a file older
  than `maxAgeMs` ... and delete it". An entry whose stored `key` does not match
  the requested key is also treated as corrupt and deleted. That covers a
  copied or mis-sharded file.
- `pruneCache` deletes by file mtime, and `readCache` ages by file mtime too.
  `createdAt` is stored in the envelope and returned on a hit, but expiry does
  not parse every entry just to read a timestamp. mtime is set by the atomic
  rename, so it matches `createdAt` within milliseconds in normal use.
- `readCache` returns `oversize` for a file over the cap and leaves it on disk.
  Deleting 20 MB+ of someone's cache during a read is a bigger surprise than
  reporting it; `pruneCache` will evict it.
- The envelope contains `key`, which the brief did not list. It costs 64 bytes
  and turns a shard collision or a copied file into a typed corrupt miss.
- `cacheStats` counts only files named `<64 hex>.json` inside two-hex shard
  directories. Stray files, `*.tmp-*`, and lock files are ignored.
- `pruneCache` cannot remove an unreadable entry; it skips it and continues, so
  one permission error never aborts the sweep.
- The cache stores `files` only. It does not store `note` or the resolved
  `base` from `GitResult`. See wiring.
- No bench entry. `test/bench/bench.ts` is not in this brief, and the module's
  cost is one `stat` on a hit.

## Tests

`test/cache.test.ts`, 43 cases.

- `cacheKey > is a stable 64 character lowercase sha256`
- `cacheKey > ignores property insertion order`
- `cacheKey > changes when repo changes`
- `cacheKey > changes when base changes`
- `cacheKey > changes when head changes`
- `cacheKey > changes when context changes`
- `cacheKey > changes when pathspecs content changes`
- `cacheKey > changes when pathspecs count changes`
- `cacheKey > changes when untracked changes`
- `cacheKey > changes when staged changes`
- `cacheKey > changes when mergeBase changes`
- `cacheKey > changes when since changes`
- `cacheKey > changes when mtimeMs changes`
- `cacheKey > pathspec order is preserved and significant`
- `cacheKey > distinguishes null from an empty string`
- `cacheKey > treats an empty pathspec list as its own key`
- `cacheKey > is sensitive to unicode repo paths`
- `layout > defaults to ~/.cache/gitreview`
- `layout > honours GITREVIEW_CACHE_DIR`
- `layout > shards by the first two hex characters`
- `writeCache and readCache > round-trips every diff field`
- `writeCache and readCache > writes atomically and leaves no temp file behind`
- `writeCache and readCache > a missing entry misses without throwing`
- `writeCache and readCache > rejects and deletes a corrupt file`
- `writeCache and readCache > rejects and deletes a version mismatch`
- `writeCache and readCache > rejects and deletes a payload stored under another key`
- `writeCache and readCache > rejects and deletes an entry older than seven days by default`
- `writeCache and readCache > keeps an entry just inside the default age`
- `writeCache and readCache > honours a custom maxAgeMs and a pinned clock`
- `writeCache and readCache > handles a unicode repo path end to end`
- `writeCache and readCache > keeps binary placeholders small instead of storing a second payload`
- `writeCache and readCache > refuses an entry over the 20 MB cap with a named error`
- `writeCache and readCache > refuses a read over the byte cap without reading it`
- `writeCache and readCache > writeCache honours a small byte cap and cleans up`
- `broken cache never stops a review > a cache dir that is a regular file reads as unreadable`
- `broken cache never stops a review > writeCache throws a named error the caller can swallow`
- `pruneCache > deletes oldest first until the byte budget fits`
- `pruneCache > deletes entries older than maxAgeMs`
- `pruneCache > removes nothing when everything fits`
- `pruneCache > returns zeros when the cache dir is missing`
- `cacheStats > counts entries and bytes and reports the age range`
- `cacheStats > is empty on a fresh cache`
- `cacheStats > ignores a stray file in the shard directory`

### Red 1 — module did not exist

```
$ bun test test/cache.test.ts
bun test v1.3.14 (0d9b296a)

test/cache.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/cache' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w7-cache/test/cache.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [83.00ms]
```

### Red 2 — three test-fixture bugs, 40 pass / 3 fail

The first implementation was written against the brief. Three cases failed, all
three were faults in the test file, not the module:

1. `rejects and deletes a payload stored under another key` used `copyFileSync`
   into a shard directory that did not exist yet.

```
ENOENT: no such file or directory, copyfile '.../50/5074c2b9....json' -> '.../91/91a62d2d....json'
(fail) writeCache and readCache > rejects and deletes a payload stored under another key [1.30ms]
```

2. `honours a custom maxAgeMs and a pinned clock` read the same key twice; the
   first expired read had already deleted the file, so the second read missed.

```
269 |     expect((await readCache(key, { maxAgeMs: 60 * 60 * 1000, now })).hit).toBe(false)
270 |     expect((await readCache(key, { maxAgeMs: 3 * 60 * 60 * 1000, now })).hit).toBe(true)
                                                                                    ^
error: expect(received).toBe(expected)

Expected: true
Received: false
```

3. `cacheStats > counts entries and bytes and reports the age range` compared
   `utimes` mtimes to the millisecond; the float seconds round-trip lost 1 ms.

```
Expected: 1796214762454
Received: 1796214762453
```

Fixes: `mkdirSync` the destination shard; write a second key for the expired
case; compare mtimes with a 10 ms tolerance. Re-ran: 43 pass, 0 fail.

### Mutation check 1 — key check removed

Changed `if (parsed.key !== key)` to `if (false)` in `checkEnvelope`.

```
(fail) writeCache and readCache > rejects and deletes a payload stored under another key [0.61ms]
 42 pass
 1 fail
```

Restored, re-ran: 43 pass, 0 fail.

### Mutation check 2 — prune order reversed

Changed the sort in `pruneCache` from `left.mtimeMs - right.mtimeMs` to
`right.mtimeMs - left.mtimeMs`.

```
(fail) pruneCache > deletes oldest first until the byte budget fits [3.67ms]
 42 pass
 1 fail
```

Restored, re-ran: 43 pass, 0 fail.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/w7-cache`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1029 pass, 0 fail, 4868 expect calls, 37 files. Suite 986 → 1029.
- `bun run test/bench/bench.ts --check`: all under budget, exit 0.
  - parse 3.6 MB patch: 3.77 ms / 40
  - rows one file, 20 comments: 0.20 ms / 8
  - row set every file: 22.49 ms / 60
  - keystroke cached rebuild: 0.00 ms / 4
  - rows every file, 2 comments: 0.08 ms / 80
  - maxLineWidth every file: 0.18 ms / 20
  - commentIndex 2,000: 0.08 ms / 5
  - fuzzy 1,000 paths: 0.36 ms / 12
  - tree every file: 0.16 ms / 10

## Integrator wiring

`src/git.ts` was not edited, per the brief. `src/app.tsx` and `src/main.tsx`
are not in this workstream's file set, so both call sites still call
`loadDiff` on every launch. Two call sites need the cache:

- `src/main.tsx:76` — the initial `loadDiff(options)`.
- `src/app.tsx:976` — the `reload(reason)` path.

Imports:

```ts
import { cacheKey, readCache, writeCache, pruneCache } from "./cache"
```

Shape of the integration, at both call sites:

```ts
import fs from "node:fs/promises"

const head = (await Bun.$`git -C ${options.cwd} rev-parse HEAD`.text()).trim()
const mtimeMs = (await fs.stat(`${options.cwd}/.git/HEAD`)).mtimeMs
const key = cacheKey({
  repo: options.cwd,
  base: options.base,
  head,
  context: options.context,
  pathspecs: options.pathspecs,
  untracked: options.untracked,
  staged: options.staged ?? false,
  mergeBase: options.mergeBase ?? false,
  since: options.since ?? null,
  mtimeMs,
})

const cached = await readCache(key)
let files: DiffFile[]
let note = ""
if (cached.hit) {
  files = cached.files
} else {
  const loaded = await loadDiff(options)
  files = loaded.files
  note = loaded.note
  await writeCache(key, files).catch(() => {})
}
```

Notes for the integrator:

- `options.base` is the configured base, not the merge-base or `--since`
  resolved base that `loadDiff` works out internally. Two reviews with the same
  configured base but different resolved SHAs share a key only while `mtimeMs`
  and `head` match. Include the resolved base instead if exactness matters more
  than one extra `git rev-parse`.
- The envelope has no `note` and no resolved base. On a hit the caller gets the
  files and loses `GitResult.note` and `GitResult.base` (the `#json` / status
  base). If those must survive a resume, extend the envelope in a follow-up.
  `src/main.tsx` uses `diffBase` for `--json` and the status line, so a hit
  should fall back to `options.base`.
- `readCache` never throws, so no `try/catch` is needed. `writeCache` throws
  `CacheEntryTooLargeError` or `CacheWriteError` by design; swallow both with
  `.catch(() => {})` and the review continues uncached.
- Call `pruneCache({ maxBytes: 256 * 1024 * 1024 })` once per process start.
  It defaults the age to 7 days and never throws.
- `~/.cache/gitreview` is created lazily by `writeCache`, so no setup is needed.
- `mtimeMs` from `.git/HEAD` catches branch switches, fetches, and commits.
  Working-tree edits are not captured by that stamp; the cache is keyed on the
  commit graph, so an uncommitted edit can serve a stale entry. Pass the mtime
  of the newest changed file instead if that matters.
- No config field exists for `GITREVIEW_CACHE_DIR`; the env var is the only
  override, matching `GITREVIEW_STATE_DIR`.

## Not done

- No `src/git.ts` change, no `src/app.tsx` change, no `src/main.tsx` change.
- No cache envelope for `note` or the resolved base.
- No background prune timer; `pruneCache` is a call the app makes.
- No bench entry for a cache hit.
- No edit to `plans/0001-100x/PLAN.md`.
