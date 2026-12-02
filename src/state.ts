import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Comment } from "./comments"

export type PersistedChecklistItem = {
  text: string
  checked: boolean
}

export type Persisted = {
  version: 1 | 2
  repo: string
  sessionId?: string
  sessionTitle?: string
  comments: Comment[]
  reviewed: string[]
  collapsed: string[]
  noiseFilter: boolean
  hideReviewed?: boolean
  pathFilter?: string
  marks?: string
  macros?: string
  checklist?: PersistedChecklistItem[]
  startedAt?: number
  searchQuery?: string
  syntax?: boolean
}

export type MigrationRejection =
  | { kind: "unsupported-version"; version: unknown; message: string }
  | { kind: "not-a-state"; message: string }

export type MigrationResult =
  | { ok: true; state: Persisted; from: 1 | 2 }
  | { ok: false; reason: MigrationRejection }

export type LoadProblem =
  | { kind: "missing"; file: string; message: string }
  | { kind: "corrupt"; file: string; backup: string | null; message: string }
  | { kind: "unreadable"; file: string; backup: string | null; message: string }
  | { kind: "unsupported-version"; file: string; version: unknown; message: string }

export type LoadedState = {
  state: Persisted | null
  problem: LoadProblem | null
}

export type StateWriter = (tempFile: string, payload: string) => Promise<void>

export type StateLockOptions = {
  waitMs?: number
}

export const STATE_DIR_ENV = "GITREVIEW_STATE_DIR"
export const STATE_LOCK_STALE_MS = 10_000
export const STATE_LOCK_WAIT_MS = 250

const LOCK_POLL_MS = 20

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

const optionalBoolean = (value: unknown): boolean | undefined =>
  typeof value === "boolean" ? value : undefined

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

const parsedComments = (value: unknown): Comment[] =>
  Array.isArray(value) ? (value.filter(isRecord) as unknown as Comment[]) : []

const parsedChecklist = (value: unknown): PersistedChecklistItem[] | undefined => {
  if (!Array.isArray(value)) return undefined
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.text === "string"
      ? [{ text: entry.text, checked: entry.checked === true }]
      : [],
  )
}

export function stateDir(): string {
  const override = process.env[STATE_DIR_ENV]
  return override && override.length > 0
    ? override
    : path.join(os.homedir(), ".local", "state", "gitreview")
}

export function stateFile(repo: string): string {
  const slug =
    repo
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "repo"
  return path.join(stateDir(), `${slug}-${Bun.hash(repo).toString(16)}.json`)
}

/**
 * Accept version 1 and 2, return a version 2 state. Anything else is rejected
 * with a typed reason rather than thrown: the caller decides whether to back
 * the file up. Fields this build does not know ride along untouched so a newer
 * build's data survives an older one.
 */
export function migrate(input: unknown): MigrationResult {
  if (!isRecord(input)) {
    return {
      ok: false,
      reason: {
        kind: "not-a-state",
        message: `state: expected a JSON object, got ${Array.isArray(input) ? "array" : typeof input}; remove the file to start a fresh review`,
      },
    }
  }

  const version = input.version
  if (version !== 1 && version !== 2) {
    return {
      ok: false,
      reason: {
        kind: "unsupported-version",
        version,
        message: `state ${String(input.repo ?? "")}: unsupported version ${String(version)}; expected 1 or 2. Remove the file to start a fresh review`,
      },
    }
  }

  const state: Persisted & Record<string, unknown> = {
    ...input,
    version: 2,
    repo: typeof input.repo === "string" ? input.repo : "",
    sessionId: optionalString(input.sessionId),
    sessionTitle: optionalString(input.sessionTitle),
    comments: parsedComments(input.comments),
    reviewed: stringArray(input.reviewed),
    collapsed: stringArray(input.collapsed),
    noiseFilter: input.noiseFilter === true,
    hideReviewed: optionalBoolean(input.hideReviewed),
    pathFilter: optionalString(input.pathFilter),
    checklist: parsedChecklist(input.checklist),
    startedAt: optionalNumber(input.startedAt),
    searchQuery: optionalString(input.searchQuery),
    syntax: optionalBoolean(input.syntax),
  }

  return { ok: true, state, from: version }
}

async function backupCorrupt(file: string): Promise<string | null> {
  const stamp = Date.now()
  for (let attempt = 0; attempt < 100; attempt++) {
    const candidate = `${file}.corrupt-${stamp}${attempt === 0 ? "" : `-${attempt}`}`
    try {
      await fs.promises.rename(file, candidate)
      return candidate
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === "ENOENT") return null
      if (code !== "EEXIST" && code !== "ENOTEMPTY") return null
    }
  }
  return null
}

export async function loadStateDetailed(repo: string): Promise<LoadedState> {
  const file = stateFile(repo)
  let raw: string

  try {
    raw = await fs.promises.readFile(file, "utf8")
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT") {
      return { state: null, problem: { kind: "missing", file, message: `state ${file}: no saved review for ${repo}` } }
    }
    const backup = await backupCorrupt(file)
    return {
      state: null,
      problem: {
        kind: "unreadable",
        file,
        backup,
        message: `state ${file}: cannot read the file (${(error as Error).message}); moved to ${backup ?? "no backup"}`,
      },
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    const backup = await backupCorrupt(file)
    return {
      state: null,
      problem: {
        kind: "corrupt",
        file,
        backup,
        message: `state ${file}: invalid JSON (${(error as Error).message}); moved to ${backup ?? "no backup"}`,
      },
    }
  }

  const migrated = migrate(parsed)
  if (!migrated.ok) {
    if (migrated.reason.kind === "not-a-state") {
      const backup = await backupCorrupt(file)
      return {
        state: null,
        problem: {
          kind: "corrupt",
          file,
          backup,
          message: `${migrated.reason.message}; moved to ${backup ?? "no backup"}`,
        },
      }
    }
    return {
      state: null,
      problem: {
        kind: "unsupported-version",
        file,
        version: migrated.reason.version,
        message: migrated.reason.message,
      },
    }
  }

  return { state: migrated.state, problem: null }
}

export async function loadState(repo: string): Promise<Persisted | null> {
  const { state } = await loadStateDetailed(repo)
  return state
}

let stateWriter: StateWriter | null = null

export function setStateWriter(writer: StateWriter | null): void {
  stateWriter = writer
}

export function resetStateWriter(): void {
  stateWriter = null
}

async function writeTempDurably(tempFile: string, payload: string): Promise<void> {
  const handle = await fs.promises.open(tempFile, "wx", 0o600)
  try {
    await handle.writeFile(payload, "utf8")
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/**
 * Write to a sibling temp file, fsync it, then rename over the target. A crash
 * leaves either the old file or the new one, never a truncated review. The
 * temp file is removed when any step fails.
 */
export async function saveState(state: Persisted): Promise<void> {
  const file = stateFile(state.repo)
  const dir = path.dirname(file)
  await fs.promises.mkdir(dir, { recursive: true })

  const payload = JSON.stringify({ ...state, version: 2 }, null, 2)
  const temp = `${file}.tmp-${process.pid}-${randomUUID()}`
  const write = stateWriter ?? writeTempDurably

  try {
    await write(temp, payload)
    await fs.promises.rename(temp, file)
  } catch (error) {
    await fs.promises.unlink(temp).catch(() => {})
    throw error
  }
}

export class StateLockError extends Error {
  readonly code = "locked" as const

  constructor(
    readonly file: string,
    readonly holder: string | null,
  ) {
    super(
      `state ${file}: locked by ${holder ?? "another process"}; wait for it to finish or remove the lock file`,
    )
    this.name = "StateLockError"
  }
}

async function tryAcquireLock(file: string): Promise<boolean> {
  try {
    const handle = await fs.promises.open(file, "wx", 0o600)
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, time: Date.now() }), "utf8")
      await handle.sync()
    } finally {
      await handle.close()
    }
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false
    throw error
  }
}

type LockInspection = { time: number; pid: number | null }

async function inspectLock(file: string): Promise<LockInspection | null> {
  let raw: string
  let mtimeMs: number
  try {
    raw = await fs.promises.readFile(file, "utf8")
    mtimeMs = (await fs.promises.stat(file)).mtimeMs
  } catch {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isRecord(parsed) && typeof parsed.time === "number") {
      return { time: parsed.time, pid: typeof parsed.pid === "number" ? parsed.pid : null }
    }
  } catch {
    return { time: mtimeMs, pid: null }
  }
  return { time: mtimeMs, pid: null }
}

async function reclaimStaleLock(file: string): Promise<boolean> {
  const lock = await inspectLock(file)
  if (!lock) return false
  if (Date.now() - lock.time <= STATE_LOCK_STALE_MS) return false
  await fs.promises.unlink(file).catch(() => {})
  return true
}

/**
 * Hold a per-repo lock for the duration of `fn`. A second process waits a
 * short bounded time, then gets a typed `locked` error instead of writing
 * over a review in progress. A lock older than 10 s is assumed abandoned.
 */
export async function withStateLock<T>(
  repo: string,
  fn: () => Promise<T>,
  options: StateLockOptions = {},
): Promise<T> {
  const file = `${stateFile(repo)}.lock`
  await fs.promises.mkdir(path.dirname(file), { recursive: true })

  const deadline = Date.now() + (options.waitMs ?? STATE_LOCK_WAIT_MS)

  for (;;) {
    if (await tryAcquireLock(file)) break
    if (await reclaimStaleLock(file)) continue

    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      const lock = await inspectLock(file)
      throw new StateLockError(file, lock ? `pid ${lock.pid ?? "unknown"}` : null)
    }
    await Bun.sleep(Math.min(LOCK_POLL_MS, remaining))
  }

  try {
    return await fn()
  } finally {
    await fs.promises.unlink(file).catch(() => {})
  }
}
