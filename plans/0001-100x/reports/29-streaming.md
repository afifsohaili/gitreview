# 29 — Streaming load

Status: done. Branch `wave6/streaming`. Commit
`feat(diff): paint the first file before the last byte arrives`.

## What shipped

| File | Lines | What |
|---|---|---|
| `src/git-stream.ts` | 290 | `DiffStreamParser`, `streamDiff`, `chunkReader`, 8 MB guard |
| `test/git-stream.test.ts` | 336 | 25 tests |

No JSX, no `src/app.tsx`, no edits to `src/git.ts` or `src/patch.ts`. The module
imports `parsePatch` and the `DiffFile` type only.

### API

| Export | Returns |
|---|---|
| `new DiffStreamParser({ maxFileBytes? })` | parser; default limit `MAX_STREAM_FILE_BYTES` = 8 MiB |
| `push(chunk)` | the `DiffFile[]` completed by that chunk, not cumulative |
| `finish()` | the `DiffFile[]` still open, then resets |
| `pendingBytes` | UTF-8 bytes buffered for the open block |
| `notes` | one line per guarded block |
| `streamDiff({ read, onFile, signal, maxFileBytes? })` | `{ files, note, firstFileMs, totalMs }` |
| `chunkReader(string \| ReadableStream<Uint8Array>, size)` | `AsyncGenerator<string>` |
| `MAX_STREAM_FILE_BYTES` | `8 * 1024 * 1024` |

Boundary rule: a block is complete when the next `\ndiff --git ` arrives. The
marker is only matched at the start of a line, so a removed content line
`-diff --git a/fake b/fake` and a context line ` diff --git ...` never split a
file. Every complete block goes through `parsePatch`; only the guard bypasses
the payload.

UTF-8: chunks are strings, so the decoder owns byte boundaries. `chunkReader`
uses a streaming `TextDecoder` for a real `ReadableStream<Uint8Array>`, which is
where a multibyte split is repaired. A string split between surrogate halves is
safe because `push` concatenates before parsing.

Guard: when the open block passes the limit, `push` emits a placeholder
immediately, clears the buffer, and discards until the next boundary. The last
eleven characters of the discarded block are carried, so a boundary split
across two chunks is still found and the following file is not swallowed. A
complete block that arrives whole in one chunk and is over the limit is also
replaced. The placeholder keeps the real path, `oldPath` and status from
`parsePatch(header)`, with `binary: false`, `hunks: []`, and zero counts.

## Divergences

- `push` returns only the files completed by that chunk. Cumulative returns
  would force `streamDiff` to diff against what it already has; `finish` returns
  the open block, so the caller concatenates push results plus finish.
- `firstFileMs` is `0` when no file was emitted (empty input, or aborted before
  the first boundary), not `null`. The brief asked for a number.
- The guard note is not on `DiffFile` (no field, and `src/types.ts` is outside
  this workstream). It lives on `parser.notes` and in `streamDiff(...).note`,
  the same `note` string `loadDiff` already returns.
- The guard fires as soon as the open block passes the limit, not at the next
  boundary. Waiting for the boundary is the buffering the guard exists to stop.
  The carry described above keeps the next file intact.
- `pendingBytes` is UTF-8 bytes tracked incrementally. If a chunk ends between
  the halves of a surrogate pair, the count can overstate by up to 2 bytes until
  the next block is emitted, when it is recomputed from the buffer. All real
  diffs are ASCII in their structure; only content lines can contain astral
  characters.
- `streamDiff` accepts a sync iterable as well as an async one, so tests can
  pass `read: []`.
- On abort the open tail is dropped and `onFile` is not called for it. Only
  complete files are returned. An abort triggered inside `onFile` stops the
  reader before the next chunk is pulled (no extra read).
- `chunkReader` over a stream uses a character budget, not a byte budget: the
  decoder decides character ends, so a chunk may hold fewer bytes than `size`.
- Timing uses `performance.now()`; `totalMs` includes the decoder when
  `chunkReader` wraps a stream.

## Test names

`bun test test/git-stream.test.ts` — 25 pass, 706 expect() calls.

DiffStreamParser (14):
- parses a two-file patch split at every character index
- parses a patch fed one character at a time
- parses CRLF output split at every index
- keeps a unicode line intact when the split lands inside a surrogate pair
- does not split on a removed line that looks like a header
- emits the first file before the last chunk arrives
- reports pending bytes until a boundary arrives
- counts pending bytes in UTF-8
- emits the tail on finish and nothing after it
- returns nothing for empty input
- replaces an oversize block with a placeholder and keeps the next file
- guards a block over the default 8 MB in small chunks, once
- rejects a zero byte limit
- names a non-string chunk

chunkReader (3):
- splits a string into chunks of the requested size
- decodes a byte stream split inside a multibyte character
- rejects a zero size

streamDiff (8):
- streams files in batches and reports numeric timings
- emits the first file before the reader is exhausted
- stops reading when the signal aborts
- reads nothing when the signal is already aborted
- returns empty for no input
- streams a real byte stream through the decoder
- surfaces a guard note and the placeholder file
- names a non-string chunk from the reader

## Red first

Before `src/git-stream.ts` existed:

```
$ bun test test/git-stream.test.ts
bun test v1.3.3 (274e01c7)

test/git-stream.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/git-stream' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w6-stream/test/git-stream.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [8.00ms]
```

The guard-carry test also failed for real before the carry fix (found during
implementation, not after):

```
error: expect(received).toEqual(expected)

@@ -2,3 +2,3 @@
    "huge.ts",
-   "src/b.ts",
  ]

- Expected  - 1
+ Received  + 0

(fail) DiffStreamParser > replaces an oversize block with a placeholder and keeps the next file [0.42ms]
```

## Mutation check

Changed the guard's carry from `this.buffer.slice(-BOUNDARY_LOOKBEHIND)` to
`""`, ran the file, restored.

```
error: expect(received).toEqual(expected)

@@ -2,3 +2,3 @@
    "huge.ts",
-   "src/b.ts",
  ]

- Expected  - 1
+ Received  + 0

(fail) DiffStreamParser > replaces an oversize block with a placeholder and keeps the next file [0.50ms]

 24 pass
 1 fail
 700 expect() calls
Ran 25 tests across 1 file. [22.00ms]
```

Restored; 25 pass, 0 fail.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | pass, no output |
| `bun test` | 829 pass, 0 fail, 4418 expect() calls, 32 files, 4.89 s |
| `bun run test/bench/bench.ts --check` | 9/9 ok |

Bench numbers for this run:

| Benchmark | Median | Budget |
|---|---|---|
| parse 3.6 MB patch | 5.35 ms | 40 ms |
| rows: one file with 20 comments | 0.30 ms | 8 ms |
| row set: every file | 22.85 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.18 ms | 20 ms |
| commentIndex: 2,000 comments | 0.08 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.46 ms | 12 ms |
| tree: every file | 0.18 ms | 10 ms |

Baseline before this workstream: 804 tests. Now 829. No bench budget changed.

## Wiring the integrator must do

`src/app.tsx` and `src/git.ts` were not touched.

1. **A streaming `git diff` source is needed in `src/git.ts`.** That file owns
   arg resolution (`base`, merge-base, since, staged, pathspecs) and the
   `Bun.spawn`. The smallest change is:

```ts
export function diffStream(opts: DiffOptions): ReadableStream<Uint8Array> {
  const args = buildDiffArgs(opts) // the same argv loadDiff builds
  const proc = Bun.spawn(["git", ...args], { cwd: opts.cwd, stdout: "pipe", stderr: "pipe" })
  return proc.stdout
}
```

   `loadDiff` stays as is for `--json`, `--stat` and tests. The argv builder
   must be extracted, not duplicated: `resolveBase`, `mergeBaseOf` and
   `baseBefore` are async and already run before the spawn in `loadDiff`.

2. **`reload` in `src/app.tsx` (line 778) becomes incremental.** One block:

```ts
const stream = chunkReader(diffStream(props.options), 64 * 1024)
const result = await streamDiff({
  read: stream,
  onFile: (batch) => setAllFiles((list) => [...list, ...batch]),
})
setAllFiles((list) => {
  const next = [...list.filter((file) => !result.files.some((f) => f.path === file.path)), ...result.files]
  setComments((comments) => reanchor(comments, next))
  return next
})
```

   Reset `allFiles` to `[]` before the first batch and set the current path when
   the first file lands, not after the whole diff. A per-file `reanchor` after
   each batch is also valid; the single pass above keeps the existing comment
   behaviour.

3. **Untracked files stay outside the stream.** `loadUntracked` is one spawn per
   file and returns only after all of them finish. Run it after `streamDiff`
   resolves and append the deduplicated result, exactly as `loadDiff` does
   today. Do not wait for it before painting the first tracked file.

4. **Abort on reload or unmount.** Keep one `AbortController` next to the
   watcher, pass `controller.signal`, and call `controller.abort()` in
   `toggleWatch`'s off branch and in `onCleanup`. `streamDiff` stops pulling
   chunks and releases the reader; it does not kill the child process, so the
   `ReadableStream` from `Bun.spawn` should be cancelled on abort as well
   (`proc.kill()` if the stream is abandoned).

5. **Status line.** `result.note` is the guard note (for example
   `8.0 MB file block skipped: src/generated.ts; run git diff -- src/generated.ts
   to read it in full`). Append it to the existing `[reason, note]` join. While
   streaming, `result.firstFileMs` and `totalMs` are available for the footer or
   the analytics module; nothing is wired here.

## Deliberately not done

- No `src/git.ts` streaming spawn, no argv extraction, no `app.tsx` edits. Both
  files belong to other workstreams; the wiring above names every change.
- No untracked streaming. `git diff --no-index` has no single stream to follow.
- No byte-level parser. Chunks are strings and the decoder is the seam, so the
  parser cannot corrupt a multibyte character.
- No bench entry. `test/bench/bench.ts` is shared with other waves and the brief
  did not assign it here. A cheap benchmark would be `streamDiff` over
  `chunkReader(syntheticPatch(), 64 * 1024)` asserting `firstFileMs` is a
  fraction of `totalMs`.
- No cache, no resume, no re-parse of a guarded placeholder. The user can reload
  the single file with `git diff -- <path>` as the note says.
