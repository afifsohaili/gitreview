import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { DiffFile, DiffLine, FileStatus, Hunk, LineKind } from "./types"

export const CACHE_DIR_ENV = "GITREVIEW_CACHE_DIR"
export const CACHE_VERSION = 1
export const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_ENTRY_BYTES = 20 * 1024 * 1024

const KEY_SCHEMA = "gitreview-cache-key@1"
const KEY_PATTERN = /^[0-9a-f]{64}$/
const SHARD_PATTERN = /^[0-9a-f]{2}$/

export type CacheKeyInput = {
  repo: string
  base: string
  head: string | null
  context: number
  pathspecs: string[]
  untracked: boolean
  staged: boolean
  mergeBase: boolean
  since: string | null
  mtimeMs: number
}

export type CacheMissReason = "missing" | "unreadable" | "corrupt" | "version" | "expired" | "oversize"

export type CacheHit = {
  hit: true
  files: DiffFile[]
  createdAt: number
  bytes: number
}

export type CacheMiss = {
  hit: false
  reason: CacheMissReason
  file: string
  message: string
  version?: unknown
  ageMs?: number
}

export type CacheRead = CacheHit | CacheMiss

export type ReadCacheOptions = {
  maxAgeMs?: number
  maxEntryBytes?: number
  now?: number
  dir?: string
}

export type WriteCacheOptions = {
  maxBytes?: number
  now?: number
  dir?: string
}

export type PruneCacheOptions = {
  maxBytes?: number
  maxAgeMs?: number
  now?: number
  dir?: string
}

export type PruneResult = {
  removed: number
  freed: number
}

export type CacheStats = {
  entries: number
  bytes: number
  oldest: number | null
  newest: number | null
}

export type CacheErrorCode = "too-large" | "write-failed"

export class CacheError extends Error {
  constructor(
    message: string,
    readonly code: CacheErrorCode,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = "CacheError"
  }
}

export class CacheEntryTooLargeError extends CacheError {
  constructor(
    readonly key: string,
    readonly bytes: number,
    readonly limit: number,
  ) {
    super(`cache ${key}: entry is ${bytes} bytes, over the ${limit} byte cap; review without a cache`, "too-large")
    this.name = "CacheEntryTooLargeError"
  }
}

export class CacheWriteError extends CacheError {
  constructor(
    readonly key: string,
    readonly file: string,
    cause: unknown,
  ) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    super(
      `cache ${key}: write to ${file} failed (${detail}); the review continues without a cache`,
      "write-failed",
      cause instanceof Error ? { cause } : undefined,
    )
    this.name = "CacheWriteError"
  }
}

const STATUSES: ReadonlySet<FileStatus> = new Set(["added", "deleted", "modified", "renamed", "binary"])
const KINDS: ReadonlySet<LineKind> = new Set(["context", "add", "del"])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

const isNumberOrNull = (value: unknown): value is number | null => value === null || isNumber(value)

function isLine(value: unknown): value is DiffLine {
  return (
    isRecord(value) &&
    typeof value.text === "string" &&
    typeof value.kind === "string" &&
    KINDS.has(value.kind as LineKind) &&
    isNumberOrNull(value.oldNo) &&
    isNumberOrNull(value.newNo)
  )
}

function isHunk(value: unknown): value is Hunk {
  return (
    isRecord(value) &&
    typeof value.header === "string" &&
    isNumber(value.oldStart) &&
    isNumber(value.newStart) &&
    Array.isArray(value.lines) &&
    value.lines.every(isLine)
  )
}

function isDiffFile(value: unknown): value is DiffFile {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    typeof value.oldPath === "string" &&
    typeof value.status === "string" &&
    STATUSES.has(value.status as FileStatus) &&
    isNumber(value.additions) &&
    isNumber(value.deletions) &&
    typeof value.binary === "boolean" &&
    Array.isArray(value.hunks) &&
    value.hunks.every(isHunk)
  )
}

type EnvelopeCheck =
  | { ok: true; files: DiffFile[]; createdAt: number }
  | { ok: false; reason: "version"; version: unknown; message: string }
  | { ok: false; reason: "corrupt"; message: string }

function checkEnvelope(parsed: unknown, key: string, file: string): EnvelopeCheck {
  if (!isRecord(parsed)) {
    return { ok: false, reason: "corrupt", message: `cache ${file}: expected a JSON object for ${key}; delete the file` }
  }
  if (parsed.version !== CACHE_VERSION) {
    return {
      ok: false,
      reason: "version",
      version: parsed.version,
      message: `cache ${file}: version ${String(parsed.version)} is not ${CACHE_VERSION}; delete the file or let it be rebuilt`,
    }
  }
  if (parsed.key !== key) {
    return {
      ok: false,
      reason: "corrupt",
      message: `cache ${file}: payload key ${String(parsed.key)} does not match ${key}; delete the file`,
    }
  }
  if (!isNumber(parsed.createdAt)) {
    return { ok: false, reason: "corrupt", message: `cache ${file}: missing createdAt for ${key}; delete the file` }
  }
  if (!Array.isArray(parsed.files) || !parsed.files.every(isDiffFile)) {
    return { ok: false, reason: "corrupt", message: `cache ${file}: invalid files array for ${key}; delete the file` }
  }
  return { ok: true, files: parsed.files, createdAt: parsed.createdAt }
}

/** Stable key over every input that changes the diff. Path order is significant. */
export function cacheKey(input: CacheKeyInput): string {
  const payload = JSON.stringify([
    KEY_SCHEMA,
    input.repo,
    input.base,
    input.head,
    input.context,
    input.pathspecs,
    input.untracked,
    input.staged,
    input.mergeBase,
    input.since,
    input.mtimeMs,
  ])
  return createHash("sha256").update(payload).digest("hex")
}

export function cacheDir(): string {
  const override = process.env[CACHE_DIR_ENV]
  return override && override.length > 0 ? override : path.join(os.homedir(), ".cache", "gitreview")
}

export function cachePath(key: string, dir: string = cacheDir()): string {
  return path.join(dir, key.slice(0, 2), `${key}.json`)
}

function miss(reason: CacheMissReason, file: string, message: string, extra: Partial<CacheMiss> = {}): CacheMiss {
  return { hit: false, reason, file, message, ...extra }
}

async function removeQuietly(file: string): Promise<void> {
  await fs.unlink(file).catch(() => {})
}

export async function readCache(key: string, options: ReadCacheOptions = {}): Promise<CacheRead> {
  const file = cachePath(key, options.dir ?? cacheDir())
  const now = options.now ?? Date.now()
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  const maxEntryBytes = options.maxEntryBytes ?? MAX_ENTRY_BYTES

  let info: Awaited<ReturnType<typeof fs.stat>>
  try {
    info = await fs.stat(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return miss("missing", file, `cache ${file}: no entry for ${key}; run the diff to fill it`)
    }
    return miss(
      "unreadable",
      file,
      `cache ${file}: cannot stat ${key} (${(error as Error).message}); the review will reload the diff`,
    )
  }

  if (!info.isFile()) {
    return miss("unreadable", file, `cache ${file}: ${key} is not a regular file; the review will reload the diff`)
  }
  if (info.size > maxEntryBytes) {
    return miss(
      "oversize",
      file,
      `cache ${file}: ${info.size} bytes is over the ${maxEntryBytes} byte cap; delete it or raise the cap`,
    )
  }

  const ageMs = now - info.mtimeMs
  if (ageMs > maxAgeMs) {
    await removeQuietly(file)
    return miss("expired", file, `cache ${file}: ${Math.round(ageMs)} ms old, over ${maxAgeMs} ms; deleted`, { ageMs })
  }

  let raw: string
  try {
    raw = await fs.readFile(file, "utf8")
  } catch (error) {
    return miss(
      "unreadable",
      file,
      `cache ${file}: cannot read ${key} (${(error as Error).message}); the review will reload the diff`,
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    await removeQuietly(file)
    return miss("corrupt", file, `cache ${file}: invalid JSON (${(error as Error).message}); deleted`)
  }

  const checked = checkEnvelope(parsed, key, file)
  if (!checked.ok) {
    if (checked.reason === "version") {
      await removeQuietly(file)
      return miss("version", file, checked.message, { version: checked.version })
    }
    await removeQuietly(file)
    return miss("corrupt", file, checked.message)
  }

  return { hit: true, files: checked.files, createdAt: checked.createdAt, bytes: info.size }
}

export async function writeCache(
  key: string,
  files: DiffFile[],
  options: WriteCacheOptions = {},
): Promise<number> {
  const dir = options.dir ?? cacheDir()
  const file = cachePath(key, dir)
  const limit = options.maxBytes ?? MAX_ENTRY_BYTES
  const payload = JSON.stringify({
    version: CACHE_VERSION,
    key,
    createdAt: options.now ?? Date.now(),
    files,
  })
  const bytes = Buffer.byteLength(payload, "utf8")
  if (bytes > limit) throw new CacheEntryTooLargeError(key, bytes, limit)

  const temp = `${file}.tmp-${process.pid}-${randomUUID()}`
  try {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(temp, payload, { encoding: "utf8", mode: 0o600 })
    await fs.rename(temp, file)
  } catch (error) {
    await removeQuietly(temp)
    throw new CacheWriteError(key, file, error)
  }
  return bytes
}

type CacheEntry = { file: string; key: string; bytes: number; mtimeMs: number }

async function listEntries(dir: string): Promise<CacheEntry[]> {
  let shards: string[]
  try {
    shards = await fs.readdir(dir)
  } catch {
    return []
  }

  const entries: CacheEntry[] = []
  for (const shard of shards) {
    if (!SHARD_PATTERN.test(shard)) continue
    let names: string[]
    try {
      names = await fs.readdir(path.join(dir, shard))
    } catch {
      continue
    }
    for (const name of names) {
      const key = name.endsWith(".json") ? name.slice(0, -5) : ""
      if (!KEY_PATTERN.test(key)) continue
      const file = path.join(dir, shard, name)
      try {
        const info = await fs.stat(file)
        if (!info.isFile()) continue
        entries.push({ file, key, bytes: info.size, mtimeMs: info.mtimeMs })
      } catch {
        continue
      }
    }
  }
  return entries
}

/** Delete the oldest entries first until the byte budget and the age limit fit. */
export async function pruneCache(options: PruneCacheOptions = {}): Promise<PruneResult> {
  const dir = options.dir ?? cacheDir()
  const now = options.now ?? Date.now()
  const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS

  const entries = (await listEntries(dir)).sort((left, right) => left.mtimeMs - right.mtimeMs)
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0)
  let removed = 0
  let freed = 0

  for (const entry of entries) {
    const expired = now - entry.mtimeMs > maxAgeMs
    if (!expired && total <= maxBytes) continue
    try {
      await fs.unlink(entry.file)
      removed += 1
      freed += entry.bytes
      total -= entry.bytes
    } catch {
      continue
    }
  }

  return { removed, freed }
}

export async function cacheStats(options: { dir?: string } = {}): Promise<CacheStats> {
  const entries = await listEntries(options.dir ?? cacheDir())
  if (entries.length === 0) return { entries: 0, bytes: 0, oldest: null, newest: null }
  let bytes = 0
  let oldest = Number.POSITIVE_INFINITY
  let newest = 0
  for (const entry of entries) {
    bytes += entry.bytes
    oldest = Math.min(oldest, entry.mtimeMs)
    newest = Math.max(newest, entry.mtimeMs)
  }
  return { entries: entries.length, bytes, oldest, newest }
}
