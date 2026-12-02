# Workstream 16 — opencode client v2

Status: complete. Branch `wave1/opencode-v2`. One commit.

## What shipped

- `src/opencode.ts` (382 lines) — rewritten client.
- `test/opencode.test.ts` (316 lines) — 21 tests, all through the injected
  fetcher. No live server call in the suite.

Behaviour:

1. `setFetcher(fn)` / `resetFetcher()` transport seam. Default is global fetch.
   `resetFetcher` also clears the cached discovery probe.
2. `setSleep(fn)` / `resetSleep()` sleeps backoff without real waiting in tests.
3. `listSessions(directory, limit?)` queries `parentID=null`, `directory`,
   `limit`; drops subagent sessions; sorts newest `time.updated` first; accepts
   `{ data: [] }` and a bare array.
4. `sendPrompt(sessionId, text)` posts `{ text, delivery: "queue" }`; retries only
   network errors and 5xx, three times, with 10/50/200 ms backoff; falls back to
   `{ prompt: { text } }` and then `/message` with parts only on 400/404/422;
   never retries 400/401/404/422 on the same payload; never retries 403.
5. `OpencodeError` with `status`, `path`, `detail`; message is
   `opencode <path> failed (<status>): <body>`.
6. `activeSessions()` from `/api/session/active` returns `Set<string>`, tolerant
   of `{ data: [...] }`, bare arrays and bare id strings.
7. `waitForIdle(id, timeoutMs)` posts `/api/experimental/session/:id/wait`,
   aborts the request on timeout and names the timeout in the error.
8. `subscribeEvents(onEvent, onError?)` reads `/api/event`, splits frames on
   blank lines, ignores comment frames, joins multi-line `data:`, parses JSON,
   survives frames split across reads and aborts cleanly. Returns `unsubscribe`.
9. `discover()` prefers `OPENCODE_URL` + `OPENCODE_PASSWORD`, otherwise reads
   `OPENCODE_STATE_FILE` or `~/.local/state/opencode/service.json`. Wildcard
   binds `0.0.0.0`, `::`, `[::]`, `[::0]` normalise to `127.0.0.1`. A
   file-sourced server is probed once; a dead port throws
   `opencode is not running: service.json points at <url>; start opencode`.
10. Existing exports and signatures kept: `listSessions`, `sendPrompt`,
    `sessionLabel`, `Session`, plus `discover`, `activeSessions`, `waitForIdle`,
    `subscribeEvents`, `OpencodeError`, `Service`, `Fetcher`.

## New tests and red output

Red evidence was captured in two steps. The first run, before any export
existed, failed at module load:

```
test/opencode.test.ts:
# Unhandled error between tests
-------------------------------
1 | })
2 | {
    ^
SyntaxError: Export named 'activeSessions' not found in module '/Users/afifsohaili/Projects/gitreview/.worktrees/w1-opencode/src/opencode.ts'.
 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

Then the export surface was added as not-implemented stubs so each test could
fail on its own assertion. Result: `1 pass, 20 fail`, including:

```
Expected pattern: /timed out after 20ms/
Received message: "not implemented"
(fail) waitForIdle > times out and aborts the request

Expected pattern: /ECONNREFUSED/
Received message: "not implemented"
(fail) sendPrompt > retries a network failure before giving up

(fail) subscribeEvents > parses multi-line data, skips comments and survives a frame split across reads [5000.07ms]
  ^ this test timed out after 5000ms.
```

The one passing test in that run asserted only that no error was reported; it was
strengthened before implementation to also assert the request was made with an
aborted signal, so it now fails on the stub too.

Final names:

- `discover > takes the url and password from the environment and normalises a wildcard bind`
- `discover > normalises an ipv6 wildcard bind to loopback`
- `discover > names the stale service file when its port is dead`
- `listSessions > asks for roots explicitly, scopes to the directory and sorts newest first`
- `listSessions > drops subagent sessions defensively`
- `listSessions > accepts a bare array as well as the data envelope`
- `listSessions > throws a typed error naming the path, status and body`
- `sendPrompt > posts the flat text shape with queue delivery`
- `sendPrompt > retries a 5xx with 10/50 ms backoff and then succeeds`
- `sendPrompt > gives up after three retries and keeps the last body`
- `sendPrompt > does not retry a 400 and falls back to the prompt object once`
- `sendPrompt > falls back to the legacy message endpoint when /prompt does not exist`
- `sendPrompt > does not retry a forbidden session`
- `sendPrompt > throws an OpencodeError naming path, status and response body`
- `sendPrompt > retries a network failure before giving up`
- `activeSessions > returns the ids from the data envelope`
- `activeSessions > accepts a bare array of ids`
- `waitForIdle > resolves when the wait route reports idle`
- `waitForIdle > times out and aborts the request`
- `subscribeEvents > parses multi-line data, skips comments and survives a frame split across reads`
- `subscribeEvents > stops reading when unsubscribed`

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | clean, no output |
| `bun test` | 87 pass, 0 fail, 306 assertions, 10 files |
| `bun run test/bench/bench.ts --check` | all 7 under budget; parse 3.6 MB 3.74 ms / 40 ms, row set 21.15 ms / 60 ms, rest < 1 ms |

## Divergences

- "max 3" is implemented as three retries (four attempts total), because the
  brief lists three backoff values 10/50/200 ms. Tests assert 4 calls and that
  sleep sequence. If the integrator wants three attempts total, drop the last
  retry in `RETRY_DELAYS`.
- `subscribeEvents` takes an optional second `onError` argument so stream
  failures are not swallowed when the app wires it. The required
  `subscribeEvents(onEvent)` signature still works; without `onError` the error
  goes to `console.error` unless the failure was our own abort.
- `listSessions` still filters out empty-string `parentID` as a subagent, not
  just a non-null one.
- `OpencodeError` for a transport failure uses `status: 0` and carries
  `retryable: true`. It is not constructed for discovery failures, so the stale
  service.json message reaches the user unchanged.

## App wiring for active status and live events

In `src/app.tsx` (not edited by this workstream):

```ts
import { activeSessions, subscribeEvents, waitForIdle } from "./opencode"

const [active, setActive] = createSignal<Set<string>>(new Set())

const stopEvents = subscribeEvents(
  (event) => {
    const value = event as { type?: string; properties?: { sessionID?: string } }
    const id = value.properties?.sessionID
    if (!id) return
    setActive((current) => {
      const next = new Set(current)
      if (/idle|complete/.test(value.type ?? "")) next.delete(id)
      else next.add(id)
      return next
    })
  },
  (error) => setError(error.message),
)

const refreshActive = async (): Promise<void> => {
  try {
    setActive(await activeSessions())
  } catch (caught) {
    setError((caught as Error).message)
  }
}
```

- Call `refreshActive()` after `listSessions` in `openPicker`, and on a slow
  interval (2 s is enough) as a fallback for missed SSE frames.
- Render the session row with a busy marker when `active().has(session.id)`.
  `sessionLabel` stays unchanged.
- On `onCleanup` (or the app's quit path), call `stopEvents()`.
- After a successful `sendPrompt`, optionally `await waitForIdle(target.id,
  120_000)` before marking comments sent, or keep the optimistic mark and use
  the event stream to clear the busy marker.
- SSE event shapes come from the server's `/api/event`; the client only promises
  parsed `data:` JSON. The app must treat unknown event types as ignorable.
