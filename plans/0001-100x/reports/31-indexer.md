# 31 — Background indexer

Status: complete, gates green, one commit on `wave7/indexer`.

Commit: `feat(index): build the search index off the render thread` (the commit
that carries this report).

## What shipped

- `src/worker/indexer.ts` (431 lines), pure and framework-free.
  - `buildIndex(files)` returns `{ version, paths, basenames, tokens }`.
    `version` is `INDEX_VERSION = 1`. `paths` keeps input order, `basenames` is
    parallel and lowercased, `tokens` is a plain object from a lowercased word to
    ascending file indices. The object is structured-clone and JSON safe; keys
    are written with `Object.fromEntries`/`Object.defineProperty`, so a token
    named `__proto__` becomes an own property instead of poisoning the prototype.
  - Words come from the path and the text, split on `[\p{L}\p{N}_]+` with the
    unicode flag and lowercased. A file contributes at most
    `MAX_FILE_TOKENS = 64` distinct words, first occurrence order. A token lists
    at most `MAX_TOKEN_FILES = 512` files.
  - `queryIndex(index, terms, { limit })` returns
    `{ path, score, reason }[]`. Terms are tokenised and lowercased, duplicates
    are dropped, and **every** term must match (AND). Scores: exact token 10, a
    prefix token `7 - extension length` floored at 4, plus a basename bonus
    (exact 6, prefix 4, substring 2) or a path substring bonus 1. The reason is
    `basename:<term>`, `token:<term>`, `prefix:<term>` or `path:<term>` for the
    strongest term. Results sort by score descending, then file order. Default
    limit `QUERY_LIMIT = 50`; a limit of 0 returns nothing.
  - `indexBytes(index)` estimates 2 bytes per code unit, 4 bytes per posting and
    16 bytes per entry. `indexSummary(index)` returns
    `{ files, tokens, postings }`.
  - `applyChange(index, { path, text, removed })` returns a new index. Add
    tokenises only the new file and appends its index. Update removes the file
    from tokens it no longer has and inserts it into tokens it gained. Remove
    drops the file and shifts every higher index down. The input index is never
    mutated (arrays are sliced, token objects are spread).
  - `IndexRequest` / `IndexResponse` are discriminated unions:
    `build | query | update | summary` in, `built | results | state | error` out.
    `handleRequest(index, request)` returns `{ index, response }`; a query
    returns the same index object. A query/update/summary before build returns
    an `error` response naming the request type and the next action.
  - `createIndexer({ post, onMessage })` correlates requests by an incrementing
    id and resolves one promise per response. It throws the worker `error`
    message on the caller side. `close()` clears pending callbacks.
- `src/worker/indexer.worker.ts` (20 lines): a thin entry. Holds one
  `FileIndex | null` in module scope, feeds `self.onmessage` into
  `handleRequest`, and posts the response. It wires only in a worker.
- `test/indexer.test.ts` (302 lines), 31 cases.

### Serialised shape

```ts
type FileIndex = {
  version: 1
  paths: string[]
  basenames: string[]
  tokens: Record<string, number[]>
}
```

### Adapter use

```ts
const worker = new Worker(new URL("./worker/indexer.worker.ts", import.meta.url), { type: "module" })
const indexer = createIndexer({
  post: (message) => worker.postMessage(message),
  onMessage: (handler) => worker.addEventListener("message", (event) => handler(event.data)),
})
```

## Divergences

- `src/worker/indexer.worker.ts` is a third file. The prompt's exclusive list named
  only `src/worker/indexer.ts` and `test/indexer.test.ts`, but deliverable 5 names
  the worker entry explicitly. No other workstream owns `src/worker/`.
- The guard is `WorkerGlobalScope` **or** `Bun.isMainThread === false`. Bun does
  not define `WorkerGlobalScope` inside a worker (probed: main and worker both
  report `WorkerGlobalScope: "undefined"`, `self: "object"`,
  `postMessage: "function"`). Without the Bun clause the worker never wires under
  `bun run`. `bun test` runs on the main thread, so imports stay inert.
- `indexBytes` is an estimate, not `JSON.stringify(...).length`. The estimate is
  deterministic and cheap; it is a budget signal, not a wire size.
- Token lists are capped at 512 files. `applyChange` is exact against a full
  rebuild while a token has fewer than 512 files. At the cap, removing or adding
  a file cannot promote the next candidate without the text of every other file,
  so a capped list can differ from a rebuild until the next `buildIndex`. Adding
  below the cap, updating in place, and removal with index shifts are exact.
- Removing a file is O(total postings), not O(its own tokens): numeric file
  indices above the removed one must shift. Add and update touch only the changed
  file's words, but update scans the token keys once to find the old postings.
  There is no per-file word list in the index because the brief fixed the shape at
  four fields.
- Basename match outranks an exact token match in `reason` even when the token
  score is higher, because the reason names the most specific signal the user can
  see. Scores still decide the order.
- The path is tokenised as well as the text. That makes `queryIndex` answer
  filename queries from `tokens` without a second path scan, and is why a token
  cap can include directory words.

## Tests

`test/indexer.test.ts`, 31 cases.

- `buildIndex > builds an empty serialisable index`
- `buildIndex > indexes one file by path words, basename and content words`
- `buildIndex > caps the distinct words one file contributes`
- `buildIndex > caps how many files one token lists`
- `buildIndex > counts a duplicated word once per file`
- `buildIndex > folds case in paths and content`
- `buildIndex > tokenises unicode words without splitting characters`
- `buildIndex > is deterministic for the same input`
- `buildIndex > keeps postings in ascending file order`
- `queryIndex > returns nothing for no terms and for no match`
- `queryIndex > requires every term to match`
- `queryIndex > ranks a basename match above a content-only match`
- `queryIndex > matches prefixes and scores the shorter extension higher`
- `queryIndex > ranks an exact word above a prefix`
- `queryIndex > honours the limit`
- `queryIndex > breaks ties by file order`
- `queryIndex > accepts a single query string`
- `indexBytes and indexSummary > summarises an empty index`
- `indexBytes and indexSummary > counts files, tokens and postings`
- `indexBytes and indexSummary > grows bytes with the index and stays deterministic`
- `applyChange > adds a file exactly like a full build`
- `applyChange > removes a file exactly like a full build`
- `applyChange > updates one file exactly like a full build`
- `applyChange > keeps postings sorted after an update in the middle`
- `applyChange > adds an unknown path and ignores a missing removal`
- `applyChange > does not mutate the input index`
- `worker protocol > answers a build, query, update and summary through a fake adapter`
- `worker protocol > reports an error instead of throwing when no index exists`
- `worker protocol > keeps handleRequest pure for queries`
- `worker protocol > rejects a query, update or summary before a build`
- `worker entry > imports cleanly under bun without wiring a worker handler`

### Red 1 — module did not exist

```
$ bun test test/indexer.test.ts
bun test v1.3.3 (274e01c7)

test/indexer.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/worker/indexer' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w7-indexer/test/indexer.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [8.00ms]
```

### Red 2 — two failures after the first implementation

The prefix fixture matched the basename as well, so the reason was
`basename:butt`, and removal failed to shift indices above the removed file.

```
146 |   it("matches prefixes and scores the shorter extension higher", () => {
...
151 |     expect(results[0].reason).toContain("prefix")
                                    ^
error: expect(received).toContain(expected)

Expected to contain: "prefix"
Received: "basename:butt"

      at <anonymous> (test/indexer.test.ts:151:31)
(fail) queryIndex > matches prefixes and scores the shorter extension higher [0.15ms]
...
209 |   it("removes a file exactly like a full build", () => {
210 |     const incremental = applyChange(buildIndex([a, b, c]), { path: b.path, removed: true })
211 |     expect(incremental).toEqual(buildIndex([a, c]))
                              ^
error: expect(received).toEqual(expected)

@@ -20,6 +20,6 @@
      "c": [
-       1,
+       2,
      ],
      "delta": [
-       1,
+       2,
      ],

- Expected  - 2
+ Received  + 2

      at <anonymous> (test/indexer.test.ts:211:25)
(fail) applyChange > removes a file exactly like a full build [1.20ms]

 29 pass
 2 fail
 73 expect() calls
Ran 31 tests across 1 file. [14.00ms]
```

Fix: the fixture moved the words into files whose paths do not contain the
query, so `prefix` is the reason under test. The removal now skips only tokens
whose last posting is below the removed index and decrements every higher index:

```ts
if (posting[posting.length - 1] < at) continue
const next = posting.flatMap((file) => (file === at ? [] : [file > at ? file - 1 : file]))
```

Re-ran: 31 pass, 0 fail.

### Mutation check 1 — score removed from the sort

Changed the comparator to `left.file - right.file`.

```
(fail) queryIndex > matches prefixes and scores the shorter extension higher [0.22ms]
 30 pass
 1 fail
```

### Mutation check 2 — index shift removed

Changed `file > at ? file - 1 : file` to `file` in the removal branch.

```
(fail) applyChange > removes a file exactly like a full build [0.27ms]
 30 pass
 1 fail
```

Both restored, re-ran: 31 pass, 0 fail.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/w7-indexer`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 1017 pass, 0 fail, 4855 expect calls, 37 files. Suite 986 → 1017.
- `bun run test/bench/bench.ts --check`: exit 0.
  - parse 3.6 MB patch: 3.61 ms / 40
  - rows one file, 20 comments: 0.20 ms / 8
  - row set every file: 21.93 ms / 60
  - keystroke cached rebuild: 0.00 ms / 4
  - rows every file, 2 comments: 0.07 ms / 80
  - maxLineWidth every file: 0.15 ms / 20
  - commentIndex 2,000: 0.08 ms / 5
  - fuzzy 1,000 paths: 0.36 ms / 12
  - tree every file: 0.19 ms / 10

### Probe for scale (not a gate, not in the suite)

10,000 files, 40 words each, run with `bun run` outside the test suite:

| Operation | Time |
|---|---|
| `buildIndex` | 138.39 ms |
| `queryIndex` one exact term | 3.89 ms |
| `queryIndex` two terms | 4.96 ms |
| `applyChange` update | 4.33 ms |
| `applyChange` remove | 6.52 ms |

Index size: 1,999,388 estimated bytes, 20,117 tokens, 61,232 postings.

### Real worker round trip

`src/worker/indexer.worker.ts` under a real Bun `Worker`, driven through
`createIndexer`:

```
built { files: 2, tokens: 9, postings: 11 }
query [ { path: "src/button.tsx", score: 14, reason: "basename:button" },
        { path: "src/other.ts", score: 10, reason: "token:button" } ]
update { files: 3, tokens: 10, postings: 15 }
summary { files: 3, tokens: 10, postings: 15 }
```

## Integrator wiring

`src/app.tsx` and `src/search.ts` are untouched.

1. Spawn the worker once, after `parsePatch`:

   ```ts
   const worker = new Worker(new URL("./worker/indexer.worker.ts", import.meta.url), { type: "module" })
   const indexer = createIndexer({
     post: (message) => worker.postMessage(message),
     onMessage: (handler) => worker.addEventListener("message", (event) => handler(event.data)),
   })
   ```

2. Send the parsed files, skipping binaries:

   ```ts
   await indexer.build(
     files()
       .filter((file) => !file.binary)
       .map((file) => ({
         path: file.path,
         text: file.hunks.flatMap((hunk) => hunk.lines.map((line) => line.text)).join("\n"),
       })),
   )
   ```

   The diff only holds hunks, so this indexes the text the reviewer can see, not
   the whole file. A whole-file index needs a git read the brief did not cover.

3. On each keystroke, `const results = await indexer.query(terms)` (or
   `indexer.query("foo")`). Results are `{ path, score, reason }[]`; map
   `result.path` onto the existing tree/file selection. Debounce is optional at
   4–5 ms per query on 10k files, but it removes the promise churn.

4. After a reload or a per-file refetch, send
   `indexer.update({ path, text })` or `indexer.update({ path, removed: true })`.
   A full `reload` may simply call `build` again; a 10k rebuild is ~140 ms off
   the render thread.

5. `indexer.summary()` gives `{ files, tokens, postings }` for the status line.
   `indexer.close()` and `worker.terminate()` on quit.

No `worker_threads` import exists in the pure module or the entry, so the same
files run under Bun and in a browser worker.

## Not done

- No `src/app.tsx` or `src/search.ts` change: outside the brief. The existing
  `findMatches` content search still runs on the render thread; this index is a
  path/word index, not a replacement for line-level diff search.
- No bench entry. `test/bench/bench.ts` is owned by 02/20; the 10k numbers above
  are a one-off probe.
- No whole-file text loading. The index covers the diff text the caller passes.
- No cap-promotion on incremental changes at `MAX_TOKEN_FILES`; documented above.
- No edit to `plans/0001-100x/PLAN.md`.
