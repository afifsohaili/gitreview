import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  OpencodeError,
  activeSessions,
  discover,
  listSessions,
  resetFetcher,
  resetSleep,
  sendPrompt,
  setFetcher,
  setSleep,
  subscribeEvents,
  waitForIdle,
} from "../src/opencode"

type Call = { url: string; method: string; body: unknown; auth: string; signal?: AbortSignal }

let calls: Call[] = []
let sleeps: number[] = []
const dirs: string[] = []

function serve(handler: (call: Call) => Response | Promise<Response>): void {
  setFetcher(async (input, init = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: String((init.headers as Record<string, string> | undefined)?.authorization ?? ""),
      signal: init.signal ?? undefined,
    }
    calls.push(call)
    return handler(call)
  })
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const service = async (url = "http://127.0.0.1:4999", password = "secret"): Promise<string> => {
  const name = path.join(dirs[dirs.length - 1], "service.json")
  await writeFile(name, JSON.stringify({ url, password }))
  return name
}

beforeEach(() => {
  calls = []
  sleeps = []
  process.env.OPENCODE_URL = "http://127.0.0.1:4999"
  process.env.OPENCODE_PASSWORD = "secret"
  resetFetcher()
  resetSleep()
  setSleep(async (ms) => {
    sleeps.push(ms)
  })
})

afterEach(async () => {
  resetFetcher()
  resetSleep()
  delete process.env.OPENCODE_URL
  delete process.env.OPENCODE_PASSWORD
  delete process.env.OPENCODE_STATE_FILE
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe("discover", () => {
  it("takes the url and password from the environment and normalises a wildcard bind", async () => {
    process.env.OPENCODE_URL = "http://0.0.0.0:4999"
    const found = await discover()
    expect(found).toEqual({ url: "http://127.0.0.1:4999", password: "secret" })
    expect(calls).toHaveLength(0)
  })

  it("normalises an ipv6 wildcard bind to loopback", async () => {
    process.env.OPENCODE_URL = "http://[::]:4999"
    expect((await discover()).url).toBe("http://127.0.0.1:4999")
  })

  it("names the stale service file when its port is dead", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "gitreview-opencode-"))
    dirs.push(dir)
    delete process.env.OPENCODE_URL
    delete process.env.OPENCODE_PASSWORD
    process.env.OPENCODE_STATE_FILE = await service("http://127.0.0.1:5999", "pw")
    serve(() => Promise.reject(new Error("ECONNREFUSED")))
    await expect(discover()).rejects.toThrow(
      /opencode is not running: service\.json points at http:\/\/127\.0\.0\.1:5999; start opencode/,
    )
  })
})

describe("listSessions", () => {
  it("asks for roots explicitly, scopes to the directory and sorts newest first", async () => {
    serve(() =>
      json({
        data: [
          { id: "ses_old", title: "Old", parentID: null, time: { updated: 1_000 } },
          { id: "ses_new", title: "New", parentID: null, time: { updated: 9_000 } },
          { id: "ses_mid", title: "Mid", time: { updated: 5_000 } },
        ],
      }),
    )

    const sessions = await listSessions("/repo", 5)
    expect(sessions.map((session) => session.id)).toEqual(["ses_new", "ses_mid", "ses_old"])

    const url = new URL(calls[0].url)
    expect(url.pathname).toBe("/api/session")
    expect(url.searchParams.get("parentID")).toBe("null")
    expect(url.searchParams.get("directory")).toBe("/repo")
    expect(url.searchParams.get("limit")).toBe("5")
    expect(url.searchParams.has("roots")).toBe(false)
  })

  it("drops subagent sessions defensively", async () => {
    serve(() =>
      json({
        data: [
          { id: "ses_root", title: "Review", parentID: null, time: { updated: 2 } },
          { id: "ses_child", title: "Child", parentID: "ses_root", time: { updated: 3 } },
        ],
      }),
    )

    const sessions = await listSessions("/repo")
    expect(sessions.map((session) => session.id)).toEqual(["ses_root"])
  })

  it("accepts a bare array as well as the data envelope", async () => {
    serve(() => json([{ id: "ses_root", title: "Bare", parentID: null, time: { updated: 4 } }]))
    expect((await listSessions("/repo")).map((session) => session.id)).toEqual(["ses_root"])
  })

  it("throws a typed error naming the path, status and body", async () => {
    serve(() => json({ message: "bad directory" }, 422))
    await expect(listSessions("/repo")).rejects.toThrow(OpencodeError)
    await expect(listSessions("/repo")).rejects.toThrow(
      /\/api\/session.*422.*bad directory/s,
    )
  })
})

describe("sendPrompt", () => {
  it("posts the flat text shape with queue delivery", async () => {
    serve(() => json({ data: { id: "msg_1" } }))
    await sendPrompt("ses_abc", "1. src/a.ts:3\n   > x\n   fix it")

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe("http://127.0.0.1:4999/api/session/ses_abc/prompt")
    expect(calls[0].method).toBe("POST")
    expect(calls[0].body).toEqual({ text: "1. src/a.ts:3\n   > x\n   fix it", delivery: "queue" })
    expect(calls[0].auth.startsWith("Basic ")).toBe(true)
  })

  it("retries a 5xx with 10/50 ms backoff and then succeeds", async () => {
    let attempts = 0
    serve(() => {
      attempts += 1
      return attempts < 3 ? json({ message: "overloaded" }, 503) : json({ data: {} })
    })

    await sendPrompt("ses_abc", "hello")
    expect(calls).toHaveLength(3)
    expect(sleeps).toEqual([10, 50])
  })

  it("gives up after three retries and keeps the last body", async () => {
    serve(() => json({ message: "still overloaded" }, 503))
    await expect(sendPrompt("ses_abc", "hello")).rejects.toThrow(/503.*still overloaded/s)
    expect(calls).toHaveLength(4)
    expect(sleeps).toEqual([10, 50, 200])
  })

  it("does not retry a 400 and falls back to the prompt object once", async () => {
    serve((call) => {
      const body = call.body as { text?: string }
      return body.text ? json({ message: "Missing key at [text]" }, 400) : json({ data: {} })
    })

    await sendPrompt("ses_abc", "hello")
    expect(calls).toHaveLength(2)
    expect(sleeps).toEqual([])
    expect(calls[1].body).toEqual({ prompt: { text: "hello" }, delivery: "queue" })
  })

  it("falls back to the legacy message endpoint when /prompt does not exist", async () => {
    serve((call) => (call.url.endsWith("/prompt") ? new Response("", { status: 404 }) : json({ data: {} })))
    await sendPrompt("ses_abc", "hello")

    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4999/api/session/ses_abc/prompt",
      "http://127.0.0.1:4999/api/session/ses_abc/prompt",
      "http://127.0.0.1:4999/api/session/ses_abc/message",
    ])
    expect(calls[2].body).toEqual({ parts: [{ type: "text", text: "hello" }] })
  })

  it("does not retry a forbidden session", async () => {
    serve(() => json({ message: "forbidden" }, 403))
    await expect(sendPrompt("ses_abc", "hello")).rejects.toThrow(/403/)
    expect(calls).toHaveLength(1)
  })

  it("throws an OpencodeError naming path, status and response body", async () => {
    serve(() => json({ message: "bad password" }, 401))
    const error = await sendPrompt("ses_abc", "hello").catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OpencodeError)
    expect(error).toMatchObject({ status: 401, path: "/api/session/ses_abc/prompt" })
    expect((error as OpencodeError).detail).toContain("bad password")
    expect((error as Error).message).toContain("/api/session/ses_abc/prompt")
    expect((error as Error).message).toContain("401")
    expect((error as Error).message).toContain("bad password")
  })

  it("does not retry a network failure: delivery is unknown", async () => {
    serve(() => Promise.reject(new Error("ECONNREFUSED")))
    await expect(sendPrompt("ses_abc", "hello")).rejects.toThrow(/ECONNREFUSED/)
    expect(calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it("say delivery is unknown when the request may have been delivered", async () => {
    serve(() => Promise.reject(new Error("socket hang up")))
    const error = await sendPrompt("ses_abc", "hello").catch((caught: unknown) => caught)
    expect(String((error as Error).message)).toMatch(/delivery unknown/i)
  })
})

describe("activeSessions", () => {
  it("returns the ids from the data envelope", async () => {
    serve(() => json({ data: [{ id: "ses_a" }, { id: "ses_b" }] }))
    expect([...(await activeSessions())]).toEqual(["ses_a", "ses_b"])
    expect(calls[0].url).toBe("http://127.0.0.1:4999/api/session/active")
  })

  it("accepts a bare array of ids", async () => {
    serve(() => json(["ses_a", "ses_b"]))
    expect([...(await activeSessions())]).toEqual(["ses_a", "ses_b"])
  })
})

describe("waitForIdle", () => {
  it("resolves when the wait route reports idle", async () => {
    serve(() => new Response(null, { status: 204 }))
    await waitForIdle("ses_abc", 1_000)
    expect(calls[0].url).toBe("http://127.0.0.1:4999/api/experimental/session/ses_abc/wait")
    expect(calls[0].method).toBe("POST")
  })

  it("times out and aborts the request", async () => {
    serve(
      (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
        }),
    )

    await expect(waitForIdle("ses_abc", 20)).rejects.toThrow(/timed out after 20ms/)
  })
})

describe("subscribeEvents", () => {
  it("parses multi-line data, skips comments and survives a frame split across reads", async () => {
    const chunks = [
      ": keepalive\n\n",
      'event: update\ndata: {"a": 1,\ndata: "b"',
      ': 2}\n\n',
      'data: {"c": 3}\n\n',
    ]
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    })
    serve(() => new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }))

    const events: unknown[] = []
    const errors: Error[] = []
    let resolve!: () => void
    const seen = new Promise<void>((done) => {
      resolve = done
    })

    const stop = subscribeEvents(
      (event) => {
        events.push(event)
        if (events.length === 2) resolve()
      },
      (error) => errors.push(error),
    )
    await seen
    stop()

    expect(events).toEqual([{ a: 1, b: 2 }, { c: 3 }])
    expect(errors).toEqual([])
    expect(calls[0].url).toBe("http://127.0.0.1:4999/api/event")
    expect(calls[0].auth.startsWith("Basic ")).toBe(true)
  })

  it("stops reading when unsubscribed", async () => {
    const stream = new ReadableStream<Uint8Array>({ start() {} })
    serve(() => new Response(stream, { status: 200 }))
    const errors: Error[] = []
    const stop = subscribeEvents(
      () => {
        throw new Error("must not be called")
      },
      (error) => errors.push(error),
    )

    stop()
    await Bun.sleep(5)
    expect(calls).toHaveLength(1)
    expect(calls[0].signal?.aborted).toBe(true)
    expect(errors).toEqual([])
  })
})
