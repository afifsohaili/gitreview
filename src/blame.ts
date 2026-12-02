import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { stateDir } from "./state"

export type BlameEntry = {
  sha: string
  author: string
  time: number
  summary: string
}

export type BlameMap = Map<number, BlameEntry>

export type BlameFailureCode = "not-a-repo" | "no-such-file" | "git-failed"

export type BlameRead =
  | { ok: true; entries: BlameMap }
  | { ok: false; code: BlameFailureCode; message: string }

export type BlameRun = (args: string[], cwd: string) => Promise<string>

export type BlameRangeInput = {
  cwd: string
  path: string
  start: number
  end: number
  run?: BlameRun
}

export type BlameAge = "today" | "week" | "month" | "old"

export type GutterCell = {
  line: number
  sha: string | null
  text: string
  author: string | null
  age: BlameAge | null
  ageDays: number | null
}

export type GutterOptions = {
  width: number
  maxAgeDays?: number
  now?: number
}

export type AuthorCount = {
  author: string
  lines: number
  percent: number
}

export type BlameSummary = {
  authors: AuthorCount[]
  oldest: BlameEntry | null
  newest: BlameEntry | null
}

export type BlameCacheMissReason = "missing" | "unreadable" | "corrupt" | "version" | "expired"

export type BlameCacheRead =
  | { hit: true; entries: BlameMap; createdAt: number; bytes: number }
  | { hit: false; reason: BlameCacheMissReason; file: string; message: string }

export type BlameCacheOptions = {
  dir?: string
  now?: number
}

export const BLAME_CACHE_VERSION = 1
export const BLAME_TTL_MS = 24 * 60 * 60 * 1000
export const DEFAULT_MAX_AGE_DAYS = 365

const KEY_SCHEMA = "gitreview-blame@1"
const HEADER = /^(\^?)([0-9a-f]{7,40}) (\d+) (\d+)(?: (\d+))?$/
const DAY_SECONDS = 24 * 60 * 60

type Metadata = {
  author: string
  time: number
  summary: string
}

type Draft = {
  sha: string
  line: number
  meta: Metadata
}

type CacheEntry = {
  line: number
  sha: string
  author: string
  time: number
  summary: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)

const isCacheEntry = (value: unknown): value is CacheEntry =>
  isRecord(value) &&
  isFiniteNumber(value.line) &&
  Number.isInteger(value.line) &&
  value.line > 0 &&
  typeof value.sha === "string" &&
  typeof value.author === "string" &&
  isFiniteNumber(value.time) &&
  typeof value.summary === "string"

/**
 * Parse `git blame --porcelain` output. A commit's metadata appears once, on
 * its first group; later groups carry only `<sha> <orig> <final>` and reuse it.
 * Boundary commits arrive with a leading `^`, which is not part of the sha.
 */
export function parseBlame(output: string): BlameMap {
  const entries: BlameMap = new Map()
  const metadata = new Map<string, Metadata>()
  let current: Draft | null = null

  for (const raw of output.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw

    if (line.startsWith("\t")) {
      if (!current) continue
      entries.set(current.line, { sha: current.sha, ...current.meta })
      current.line += 1
      continue
    }

    const header = HEADER.exec(line)
    if (header) {
      const sha = header[2]
      current = {
        sha,
        line: Number(header[4]),
        meta: metadata.get(sha) ?? { author: "", time: 0, summary: "" },
      }
      continue
    }

    if (!current) continue

    if (line.startsWith("author ")) {
      current.meta = { ...current.meta, author: line.slice("author ".length) }
    } else if (line.startsWith("author-time ")) {
      const time = Number.parseInt(line.slice("author-time ".length), 10)
      if (Number.isFinite(time)) current.meta = { ...current.meta, time }
    } else if (line === "summary" || line.startsWith("summary ")) {
      current.meta = { ...current.meta, summary: line.slice("summary ".length) }
    } else {
      continue
    }
    metadata.set(current.sha, current.meta)
  }

  return entries
}

/** Spawn `git` and reject on a non-zero exit. Tests inject a stub instead. */
export const spawnGit: BlameRun = async (args, cwd) => {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const code = await proc.exited
  if (code !== 0) {
    const detail = err.trim().split("\n")[0] || out.trim().split("\n")[0] || "no stderr"
    throw new Error(`git ${args.join(" ")} failed (exit ${code}): ${detail}`)
  }
  return out
}

function classify(detail: string): BlameFailureCode {
  const text = detail.toLowerCase()
  if (text.includes("not a git repository") || text.includes("not a repository")) return "not-a-repo"
  if (
    text.includes("no such path") ||
    text.includes("no such file") ||
    text.includes("exists on disk, but not in")
  ) {
    return "no-such-file"
  }
  return "git-failed"
}

function failure(
  code: BlameFailureCode,
  command: string,
  cwd: string,
  file: string,
  detail: string,
): BlameRead {
  const head =
    code === "not-a-repo"
      ? `${command} in ${cwd}: not a git repository (${detail}); cd into the repository root and retry`
      : code === "no-such-file"
        ? `${command} in ${cwd}: no such path (${detail}); check the path or untrack the file and retry`
        : `${command} failed in ${cwd} (${detail}); pass a range inside the file and retry`
  return { ok: false, code, message: head }
}

/**
 * Blame one range of a file. Git is injected so tests never spawn a process;
 * a missing repository, a missing path and any other exit all come back typed.
 */
export async function blameRange(input: BlameRangeInput): Promise<BlameRead> {
  const { cwd, path: file, start, end } = input
  const run = input.run ?? spawnGit
  const range = `${start},${end}`
  const command = `git blame -L ${range} -- ${file}`

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
    return {
      ok: false,
      code: "git-failed",
      message: `blame ${file}: invalid range ${range} in ${cwd}; pass start >= 1 and start <= end, then retry`,
    }
  }

  try {
    const output = await run(["blame", "--porcelain", "-L", range, "--", file], cwd)
    return { ok: true, entries: parseBlame(output) }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return failure(classify(detail), command, cwd, file, detail)
  }
}

function ageBucket(days: number): BlameAge {
  if (days < 1) return "today"
  if (days < 7) return "week"
  if (days < 30) return "month"
  return "old"
}

function shortSha(sha: string, width: number): string {
  return sha.slice(0, width).padEnd(width, ".")
}

/**
 * One fixed-width cell per display line. Lines with no entry, and entries older
 * than `maxAgeDays`, render as dots so the gutter never shifts.
 */
export function blameGutter(entries: BlameMap, lines: number, options: GutterOptions): GutterCell[] {
  const width = Math.max(1, Math.floor(options.width))
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS
  const nowSeconds = (options.now ?? Date.now()) / 1000
  const count = Math.max(0, Math.floor(lines))
  const cells: GutterCell[] = []

  for (let line = 1; line <= count; line += 1) {
    const entry = entries.get(line)
    if (!entry) {
      cells.push({
        line,
        sha: null,
        text: ".".repeat(width),
        author: null,
        age: null,
        ageDays: null,
      })
      continue
    }

    const ageDays = Math.max(0, (nowSeconds - entry.time) / DAY_SECONDS)
    const hidden = ageDays > maxAgeDays
    cells.push({
      line,
      sha: hidden ? null : entry.sha,
      text: hidden ? ".".repeat(width) : shortSha(entry.sha, width),
      author: entry.author,
      age: ageBucket(ageDays),
      ageDays,
    })
  }

  return cells
}

/** Lines per author, busiest first, plus the oldest and newest blamed lines. */
export function authorSummary(entries: BlameMap): BlameSummary {
  const counts = new Map<string, number>()
  let oldest: BlameEntry | null = null
  let newest: BlameEntry | null = null

  for (const entry of entries.values()) {
    counts.set(entry.author, (counts.get(entry.author) ?? 0) + 1)
    if (!oldest || entry.time < oldest.time) oldest = entry
    if (!newest || entry.time > newest.time) newest = entry
  }

  const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
  const authors = [...counts.entries()]
    .map(([author, lines]) => ({
      author,
      lines,
      percent: total === 0 ? 0 : Math.round((lines / total) * 100),
    }))
    .sort((left, right) => right.lines - left.lines || left.author.localeCompare(right.author))

  return { authors, oldest, newest }
}

export function blameCacheKey(cwd: string, file: string, head: string | null): string {
  return createHash("sha256").update(JSON.stringify([KEY_SCHEMA, cwd, file, head])).digest("hex")
}

export function blameCacheDir(): string {
  return path.join(stateDir(), "blame")
}

export function blameCachePath(key: string, dir: string = blameCacheDir()): string {
  return path.join(dir, key.slice(0, 2), `${key}.json`)
}

function miss(
  reason: BlameCacheMissReason,
  file: string,
  message: string,
): BlameCacheRead {
  return { hit: false, reason, file, message }
}

async function removeQuietly(file: string): Promise<void> {
  await fs.unlink(file).catch(() => {})
}

/** Read a cached blame map. An entry past the one-day TTL is deleted. */
export async function readBlameCache(
  key: string,
  options: BlameCacheOptions = {},
): Promise<BlameCacheRead> {
  const file = blameCachePath(key, options.dir ?? blameCacheDir())
  const now = options.now ?? Date.now()

  let info: Awaited<ReturnType<typeof fs.stat>>
  try {
    info = await fs.stat(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return miss("missing", file, `blame cache ${file}: no entry for ${key}; run blame for this file and retry`)
    }
    return miss(
      "unreadable",
      file,
      `blame cache ${file}: cannot stat ${key} (${(error as Error).message}); run blame for this file again`,
    )
  }

  if (!info.isFile()) {
    return miss("unreadable", file, `blame cache ${file}: ${key} is not a regular file; delete it and retry`)
  }

  let raw: string
  try {
    raw = await fs.readFile(file, "utf8")
  } catch (error) {
    return miss(
      "unreadable",
      file,
      `blame cache ${file}: cannot read ${key} (${(error as Error).message}); run blame for this file again`,
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    await removeQuietly(file)
    return miss("corrupt", file, `blame cache ${file}: invalid JSON (${(error as Error).message}); deleted`)
  }

  if (!isRecord(parsed)) {
    await removeQuietly(file)
    return miss("corrupt", file, `blame cache ${file}: expected a JSON object for ${key}; deleted`)
  }
  if (parsed.version !== BLAME_CACHE_VERSION) {
    await removeQuietly(file)
    return miss(
      "version",
      file,
      `blame cache ${file}: version ${String(parsed.version)} is not ${BLAME_CACHE_VERSION}; deleted`,
    )
  }
  if (parsed.key !== key) {
    await removeQuietly(file)
    return miss("corrupt", file, `blame cache ${file}: payload key ${String(parsed.key)} does not match ${key}; deleted`)
  }
  if (!isFiniteNumber(parsed.createdAt)) {
    await removeQuietly(file)
    return miss("corrupt", file, `blame cache ${file}: missing createdAt for ${key}; deleted`)
  }
  if (!Array.isArray(parsed.entries) || !parsed.entries.every(isCacheEntry)) {
    await removeQuietly(file)
    return miss("corrupt", file, `blame cache ${file}: invalid entries for ${key}; deleted`)
  }
  if (now - parsed.createdAt > BLAME_TTL_MS) {
    await removeQuietly(file)
    return miss("expired", file, `blame cache ${file}: ${now - parsed.createdAt} ms old, over ${BLAME_TTL_MS} ms; deleted`)
  }

  const entries: BlameMap = new Map()
  for (const entry of parsed.entries) {
    entries.set(entry.line, {
      sha: entry.sha,
      author: entry.author,
      time: entry.time,
      summary: entry.summary,
    })
  }
  return { hit: true, entries, createdAt: parsed.createdAt, bytes: info.size }
}

export class BlameCacheWriteError extends Error {
  constructor(
    readonly key: string,
    readonly file: string,
    cause: unknown,
  ) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    super(
      `blame cache ${key}: write to ${file} failed (${detail}); the gutter continues without a cache`,
      cause instanceof Error ? { cause } : undefined,
    )
    this.name = "BlameCacheWriteError"
  }
}

/** Write a blame map atomically: temp file in the same directory, then rename. */
export async function writeBlameCache(
  key: string,
  entries: BlameMap,
  options: BlameCacheOptions = {},
): Promise<number> {
  const file = blameCachePath(key, options.dir ?? blameCacheDir())
  const payload = JSON.stringify({
    version: BLAME_CACHE_VERSION,
    key,
    createdAt: options.now ?? Date.now(),
    entries: [...entries.entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([line, entry]) => ({ line, ...entry })),
  })
  const bytes = Buffer.byteLength(payload, "utf8")
  const temp = `${file}.tmp-${process.pid}-${randomUUID()}`

  try {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(temp, payload, { encoding: "utf8", mode: 0o600 })
    await fs.rename(temp, file)
  } catch (error) {
    await removeQuietly(temp)
    throw new BlameCacheWriteError(key, file, error)
  }

  return bytes
}
