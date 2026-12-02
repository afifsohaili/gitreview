import path from "node:path"
import os from "node:os"

export type Session = {
  id: string
  title?: string
  /** Set when this session was spawned as a subagent; those are not review targets. */
  parentID?: string | null
  time: { updated: number }
  location?: { directory?: string }
}

type Service = { url: string; password: string }

const stateFile = () =>
  process.env.OPENCODE_STATE_FILE ?? path.join(os.homedir(), ".local", "state", "opencode", "service.json")

function envService(): Service | null {
  const url = process.env.OPENCODE_URL
  const password = process.env.OPENCODE_PASSWORD
  if (!url || !password) return null
  return { url: new URL(url).origin, password }
}

async function discover(): Promise<Service> {
  const fromEnv = envService()
  if (fromEnv) return fromEnv
  const name = stateFile()
  const file = Bun.file(name)
  if (!(await file.exists())) {
    throw new Error("opencode is not running (no service.json). Start opencode, or set OPENCODE_URL and OPENCODE_PASSWORD.")
  }
  const parsed = (await file.json()) as { url?: unknown; password?: unknown }
  if (typeof parsed.url !== "string" || typeof parsed.password !== "string") {
    throw new Error(`unreadable ${name}`)
  }
  const url = new URL(parsed.url)
  if (url.hostname === "0.0.0.0" || url.hostname === "::") url.hostname = "127.0.0.1"
  return { url: url.origin, password: parsed.password }
}

async function call(method: string, pathname: string, body?: unknown): Promise<Response> {
  const service = await discover()
  const headers: Record<string, string> = {
    authorization: `Basic ${Buffer.from(`opencode:${service.password}`).toString("base64")}`,
    accept: "application/json",
  }
  if (body !== undefined) headers["content-type"] = "application/json"
  return fetch(new URL(pathname, service.url), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })
}

async function detail(response: Response): Promise<string> {
  const text = await response.text().catch(() => "")
  try {
    const parsed = JSON.parse(text) as { error?: unknown; message?: unknown }
    if (typeof parsed.error === "string") return parsed.error
    if (typeof parsed.message === "string") return parsed.message
  } catch {
    /* keep the raw text */
  }
  return text.slice(0, 300)
}

/**
 * Root sessions for this directory, most recently updated first. Nothing is
 * picked for you. Subagent sessions carry a parentID and are dropped here: this
 * build ignores the `roots` query parameter, so the filter has to happen here.
 */
export async function listSessions(directory: string, limit = 100): Promise<Session[]> {
  const query = new URLSearchParams({ limit: String(limit), directory, roots: "true" })
  const response = await call("GET", `/api/session?${query.toString()}`)
  if (!response.ok) throw new Error(`opencode session list failed (${response.status}): ${await detail(response)}`)
  const parsed = (await response.json()) as { data?: Session[] }
  return (parsed.data ?? []).filter(
    (session) => session && typeof session.id === "string" && !session.parentID,
  )
}

/**
 * Post the review to a session. The v2 shape is `{ prompt: { text } }`; a 4xx
 * means the server is older, so fall back to the legacy message shape rather
 * than failing a review the user just wrote.
 */
export async function sendPrompt(sessionId: string, text: string): Promise<void> {
  const id = encodeURIComponent(sessionId)
  const response = await call("POST", `/api/session/${id}/prompt`, {
    prompt: { text },
    delivery: "queue",
  })
  if (response.ok) return

  if (response.status >= 400 && response.status < 500) {
    const legacy = await call("POST", `/api/session/${id}/message`, {
      parts: [{ type: "text", text }],
    })
    if (legacy.ok) return
    throw new Error(`opencode refused the review (${legacy.status}): ${await detail(legacy)}`)
  }

  throw new Error(`opencode refused the review (${response.status}): ${await detail(response)}`)
}

export function sessionLabel(session: Session): string {
  const title = session.title?.trim() || session.id
  const minutes = Math.max(0, Math.round((Date.now() - session.time.updated) / 60_000))
  const age = minutes < 1 ? "now" : minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`
  return `${title} · ${age}`
}
