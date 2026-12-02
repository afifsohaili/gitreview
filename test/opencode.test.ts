import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { listSessions, sendPrompt } from "../src/opencode"

type Call = { url: string; method: string; body: any; auth: string }
let calls: Call[] = []
let realFetch!: typeof fetch

function stub(handler: (call: Call) => Response) {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: String(init.headers?.authorization ?? ""),
    }
    calls.push(call)
    return handler(call)
  }) as typeof fetch
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

beforeEach(() => {
  realFetch = globalThis.fetch
  calls = []
  process.env.OPENCODE_URL = "http://127.0.0.1:4999"
  process.env.OPENCODE_PASSWORD = "secret"
})

afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.OPENCODE_URL
  delete process.env.OPENCODE_PASSWORD
})

describe("sendPrompt", () => {
  it("posts the flat text shape this server accepts", async () => {
    stub(() => json({ data: { id: "msg_1" } }))
    await sendPrompt("ses_abc", "1. src/a.ts:3\n   > x\n   fix it")

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe("http://127.0.0.1:4999/api/session/ses_abc/prompt")
    expect(calls[0].method).toBe("POST")
    expect(calls[0].body).toEqual({ text: "1. src/a.ts:3\n   > x\n   fix it", delivery: "queue" })
    expect(calls[0].auth.startsWith("Basic ")).toBe(true)
  })

  it("retries with the v2 prompt object when the flat text is rejected", async () => {
    stub((call) => (call.body?.text ? json({ message: "Missing key at [text]" }, 400) : json({ data: {} })))
    await sendPrompt("ses_abc", "hello")

    expect(calls).toHaveLength(2)
    expect(calls[1].body).toEqual({ prompt: { text: "hello" }, delivery: "queue" })
  })

  it("falls back to the legacy message endpoint when /prompt does not exist", async () => {
    stub((call) => (call.url.endsWith("/prompt") ? new Response("", { status: 404 }) : json({ data: {} })))
    await sendPrompt("ses_abc", "hello")

    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4999/api/session/ses_abc/prompt",
      "http://127.0.0.1:4999/api/session/ses_abc/prompt",
      "http://127.0.0.1:4999/api/session/ses_abc/message",
    ])
    expect(calls[2].body).toEqual({ parts: [{ type: "text", text: "hello" }] })
  })

  it("names the status and the route when every shape is refused", async () => {
    stub(() => json({ message: "session not found" }, 404))
    await expect(sendPrompt("ses_missing", "hello")).rejects.toThrow(/404 POST \/api\/session\/ses_missing\/message: session not found/)
  })

  it("does not retry a forbidden session", async () => {
    stub(() => json({ message: "forbidden" }, 403))
    await expect(sendPrompt("ses_abc", "hello")).rejects.toThrow(/403/)
    expect(calls).toHaveLength(1)
  })
})

describe("listSessions", () => {
  it("scopes the list to the repo and drops subagent sessions", async () => {
    stub(() =>
      json({
        data: [
          { id: "ses_root", title: "Diff review", time: { updated: Date.now() } },
          { id: "ses_child", title: "Audit migration constraints", parentID: "ses_root", time: { updated: Date.now() } },
          { id: "ses_root2", title: "Billing", parentID: null, time: { updated: Date.now() } },
        ],
      }),
    )
    const sessions = await listSessions("/repo")
    expect(sessions.map((session) => session.id)).toEqual(["ses_root", "ses_root2"])
    expect(calls[0].url).toContain("directory=%2Frepo")
    expect(calls[0].url).toContain("limit=100")
  })

  it("throws a readable error when opencode has no service file and no env", async () => {
    delete process.env.OPENCODE_URL
    delete process.env.OPENCODE_PASSWORD
    const original = process.env.OPENCODE_STATE_FILE
    process.env.OPENCODE_STATE_FILE = "/nonexistent/service.json"
    try {
      await expect(listSessions("/repo")).rejects.toThrow(/not running|unreadable/)
    } finally {
      if (original) process.env.OPENCODE_STATE_FILE = original
    }
  })
})
