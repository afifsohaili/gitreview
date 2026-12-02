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

export type Service = { url: string; password: string }

export type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>

type Discovered = Service & { source: "env" | "file" }

type CallOptions = {
  signal?: AbortSignal
  /** `null` disables the default 20 s timeout; the caller owns cancellation. */
  timeoutMs?: number | null
  accept?: string
}

const DEFAULT_TIMEOUT_MS = 20_000
const PROBE_TIMEOUT_MS = 2_000
const RETRY_DELAYS: readonly number[] = [10, 50, 200]
const FALLBACK_STATUSES = new Set([400, 404, 422])
const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", "[::]", "[::0]"])

let fetcher: Fetcher = (input, init) => fetch(input, init)
let sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let discovery: Promise<Discovered> | null = null

/**
 * Tests replace the transport here so no case ever opens a socket. Resetting it
 * also clears the cached discovery probe.
 */
export function setFetcher(fn: Fetcher): void {
  fetcher = fn
  discovery = null
}

export function resetFetcher(): void {
  fetcher = (input, init) => fetch(input, init)
  discovery = null
}

export function setSleep(fn: (ms: number) => Promise<void>): void {
  sleep = fn
}

export function resetSleep(): void {
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}

export class OpencodeError extends Error {
  readonly status: number
  readonly path: string
  readonly detail: string
  readonly retryable: boolean

  constructor(pathname: string, status: number, detail: string, options: { retryable?: boolean } = {}) {
    super(`opencode ${pathname} failed (${status}): ${detail}`)
    this.name = "OpencodeError"
    this.status = status
    this.path = pathname
    this.detail = detail
    this.retryable = options.retryable ?? false
  }
}

const stateFile = (): string =>
  process.env.OPENCODE_STATE_FILE ?? path.join(os.homedir(), ".local", "state", "opencode", "service.json")

function normaliseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`opencode url is not a valid URL: ${raw}; set OPENCODE_URL like http://127.0.0.1:4096`)
  }
  if (WILDCARD_HOSTS.has(url.hostname)) url.hostname = "127.0.0.1"
  return url.origin
}

function envService(): Discovered | null {
  const url = process.env.OPENCODE_URL
  const password = process.env.OPENCODE_PASSWORD
  if (!url || !password) return null
  return { url: normaliseUrl(url), password, source: "env" }
}

function authHeaders(password: string, accept = "application/json"): Record<string, string> {
  return {
    authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
    accept,
  }
}

async function probe(service: Discovered): Promise<void> {
  try {
    const response = await fetcher(new URL("/api/session/active", service.url), {
      method: "GET",
      headers: authHeaders(service.password),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (response.body) await response.body.cancel().catch(() => {})
  } catch {
    throw new Error(`opencode is not running: service.json points at ${service.url}; start opencode`)
  }
}

async function loadService(): Promise<Discovered> {
  const fromEnv = envService()
  if (fromEnv) return fromEnv

  const name = stateFile()
  const file = Bun.file(name)
  if (!(await file.exists())) {
    throw new Error(
      `opencode is not running (no service.json at ${name}). Start opencode, or set OPENCODE_URL and OPENCODE_PASSWORD.`,
    )
  }

  const parsed = (await file.json().catch(() => null)) as { url?: unknown; password?: unknown } | null
  if (!parsed || typeof parsed.url !== "string" || typeof parsed.password !== "string") {
    throw new Error(`opencode is not running: unreadable service.json at ${name}; start opencode`)
  }

  const service: Discovered = { url: normaliseUrl(parsed.url), password: parsed.password, source: "file" }
  await probe(service)
  return service
}

async function resolveService(): Promise<Discovered> {
  if (!discovery) {
    const pending = loadService()
    discovery = pending
    pending.catch(() => {
      if (discovery === pending) discovery = null
    })
  }
  return discovery
}

/** Resolve the server url and password, from the environment or service.json. */
export async function discover(): Promise<Service> {
  const service = await resolveService()
  return { url: service.url, password: service.password }
}

function combineSignal(options: CallOptions): AbortSignal | undefined {
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs
  const timeout = timeoutMs === null ? null : AbortSignal.timeout(timeoutMs)
  if (options.signal && timeout) return AbortSignal.any([options.signal, timeout])
  return options.signal ?? timeout ?? undefined
}

async function call(
  method: string,
  pathname: string,
  body?: unknown,
  options: CallOptions = {},
): Promise<Response> {
  const service = await resolveService()
  const headers = authHeaders(service.password, options.accept)
  if (body !== undefined) headers["content-type"] = "application/json"
  const signal = combineSignal(options)

  try {
    return await fetcher(new URL(pathname, service.url), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw new OpencodeError(pathname, 0, "request aborted", { retryable: true })
    const detail = error instanceof Error ? error.message : String(error)
    throw new OpencodeError(pathname, 0, detail, { retryable: true })
  }
}

async function failure(pathname: string, response: Response): Promise<OpencodeError> {
  const body = await response.text().catch(() => "")
  const detail = body.trim().slice(0, 1_000) || response.statusText || "no response body"
  return new OpencodeError(pathname, response.status, detail)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/**
 * Root sessions for this directory, most recently updated first. `parentID=null`
 * is the roots filter this build honours; `roots=true` is ignored. Subagent
 * sessions are dropped here too, because an old server may return them.
 */
export async function listSessions(directory: string, limit = 100): Promise<Session[]> {
  const query = new URLSearchParams({ limit: String(limit), directory, parentID: "null" })
  const pathname = `/api/session?${query.toString()}`
  const response = await call("GET", pathname)
  if (!response.ok) throw await failure(pathname, response)

  const parsed = (await response.json().catch(() => null)) as Session[] | { data?: Session[] } | null
  const list = Array.isArray(parsed) ? parsed : parsed?.data ?? []
  return list
    .filter(
      (session): session is Session =>
        Boolean(session) && typeof session.id === "string" && !session.parentID,
    )
    .sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0))
}

async function postWithRetry(pathname: string, body: unknown): Promise<Response> {
  let last: OpencodeError | null = null
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAYS[attempt - 1])
    try {
      const response = await call("POST", pathname, body)
      if (response.status < 500) return response
      last = await failure(pathname, response)
    } catch (error) {
      // A transport failure cannot tell us whether the server consumed the
      // prompt. Retrying could post the review twice, so report it instead.
      const reason = error instanceof Error ? error.message : String(error)
      throw new OpencodeError(pathname, 0, `${reason} — delivery unknown; check the session before resending`)
    }
  }
  throw last ?? new OpencodeError(pathname, 0, "no response")
}

/**
 * Post the review to a session. The current server takes a flat `{ text }` on
 * `/prompt`; the legacy shapes are tried only when the server rejects the
 * payload or the route, so a network hiccup or a 5xx never sends twice.
 */
export async function sendPrompt(sessionId: string, text: string): Promise<void> {
  const id = encodeURIComponent(sessionId)
  const shapes: Array<{ path: string; body: unknown }> = [
    { path: `/api/session/${id}/prompt`, body: { text, delivery: "queue" } },
    { path: `/api/session/${id}/prompt`, body: { prompt: { text }, delivery: "queue" } },
    { path: `/api/session/${id}/message`, body: { parts: [{ type: "text", text }] } },
  ]

  let last: OpencodeError | null = null
  for (const shape of shapes) {
    const response = await postWithRetry(shape.path, shape.body)
    if (response.ok) return
    last = await failure(shape.path, response)
    if (!FALLBACK_STATUSES.has(response.status)) throw last
  }
  throw last ?? new OpencodeError(`/api/session/${id}/prompt`, 0, "no response")
}

/** Ids of sessions the server currently reports as active. */
export async function activeSessions(): Promise<Set<string>> {
  const pathname = "/api/session/active"
  const response = await call("GET", pathname)
  if (!response.ok) throw await failure(pathname, response)

  const parsed = (await response.json().catch(() => null)) as unknown
  const entries: unknown[] = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.data)
      ? parsed.data
      : []

  const ids = new Set<string>()
  for (const entry of entries) {
    if (typeof entry === "string") ids.add(entry)
    else if (isRecord(entry) && typeof entry.id === "string") ids.add(entry.id)
  }
  return ids
}

/** Wait until a session goes idle, or fail once `timeoutMs` elapses. */
export async function waitForIdle(sessionId: string, timeoutMs = 120_000): Promise<void> {
  const id = encodeURIComponent(sessionId)
  const pathname = `/api/experimental/session/${id}/wait`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await call("POST", pathname, undefined, {
      signal: controller.signal,
      timeoutMs: null,
    })
    if (!response.ok) throw await failure(pathname, response)
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for opencode session ${sessionId} to go idle`)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function emitFrame(frame: string, onEvent: (event: unknown) => void): void {
  const data = frame
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n")
  if (!data.trim()) return
  try {
    onEvent(JSON.parse(data))
  } catch {
    return
  }
}

function drainFrames(buffer: string, onEvent: (event: unknown) => void): string {
  let rest = buffer.replace(/\r\n/g, "\n")
  let boundary = rest.indexOf("\n\n")
  while (boundary !== -1) {
    emitFrame(rest.slice(0, boundary), onEvent)
    rest = rest.slice(boundary + 2)
    boundary = rest.indexOf("\n\n")
  }
  return rest
}

/**
 * Follow `/api/event` and hand each parsed `data:` payload to `onEvent`. The
 * returned function aborts the request and ends the loop. `onError` receives
 * stream failures that were not caused by that abort.
 */
export function subscribeEvents(
  onEvent: (event: unknown) => void,
  onError?: (error: Error) => void,
): () => void {
  const controller = new AbortController()
  const stop = (): void => controller.abort()

  void (async () => {
    const pathname = "/api/event"
    const response = await call("GET", pathname, undefined, {
      signal: controller.signal,
      timeoutMs: null,
      accept: "text/event-stream",
    })
    if (!response.ok) throw await failure(pathname, response)
    if (!response.body) throw new Error("opencode event stream returned no body")

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const aborted = new Promise<never>((_resolve, reject) => {
      if (controller.signal.aborted) reject(new DOMException("aborted", "AbortError"))
      controller.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
        once: true,
      })
    })
    void aborted.catch(() => {})

    let buffer = ""
    try {
      while (!controller.signal.aborted) {
        const chunk = await Promise.race([reader.read(), aborted])
        if (chunk.done) break
        buffer = drainFrames(buffer + decoder.decode(chunk.value, { stream: true }), onEvent)
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  })().catch((error: unknown) => {
    if (controller.signal.aborted) return
    const reason = error instanceof Error ? error : new Error(String(error))
    if (onError) onError(reason)
    else console.error("opencode event stream failed:", reason)
  })

  return stop
}

export function sessionLabel(session: Session): string {
  const title = session.title?.trim() || session.id
  const minutes = Math.max(0, Math.round((Date.now() - session.time.updated) / 60_000))
  const age = minutes < 1 ? "now" : minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`
  return `${title} · ${age}`
}
