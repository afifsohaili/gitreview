import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { stateDir } from "../state"

export type ReviewFileSample = {
  path: string
  loc: number
  ms: number
  comments: number
}

export type ReviewSample = {
  startedAt: number
  endedAt: number
  base: string
  files: ReviewFileSample[]
  totalLoc: number
  comments: number
}

export type SampleInput = {
  startedAt: number
  endedAt: number
  base: string
  files: { path: string; loc: number }[]
  fileMs?: Record<string, number>
  comments?: Record<string, number>
}

export type HistorySummary = {
  reviews: number
  totalLoc: number
  totalMs: number
  locPerHour: number
  commentsPerHour: number
  medianReviewMs: number
  filesPerReview: number
}

export type DeltaDirection = "faster" | "slower" | "same"

export type SessionDelta = {
  before: number
  after: number
  delta: number
  percent: number | null
  direction: DeltaDirection
}

export type SessionComparison = {
  ms: SessionDelta
  locPerHour: SessionDelta
}

export type FileStat = {
  path: string
  ms: number
  loc: number
  comments: number
}

export type HistoryRead = {
  samples: ReviewSample[]
  skipped: number
}

export const ANALYTICS_HISTORY_LIMIT = 500
export const ANALYTICS_FILE = "analytics.json"

const MS_PER_HOUR = 3_600_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const amount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0

const stamp = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0

function normalizeFiles(value: unknown): ReviewFileSample[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.path !== "string") return []
    return [
      {
        path: entry.path,
        loc: amount(entry.loc),
        ms: amount(entry.ms),
        comments: amount(entry.comments),
      },
    ]
  })
}

function normalizeSample(value: unknown): ReviewSample {
  const record = isRecord(value) ? value : {}
  const files = normalizeFiles(record.files)
  return {
    startedAt: stamp(record.startedAt),
    endedAt: stamp(record.endedAt),
    base: typeof record.base === "string" ? record.base : "",
    files,
    totalLoc: files.reduce((total, file) => total + file.loc, 0),
    comments: files.reduce((total, file) => total + file.comments, 0),
  }
}

function parseSample(value: unknown): ReviewSample | null {
  if (!isRecord(value)) return null
  const hasStamps =
    typeof value.startedAt === "number" &&
    Number.isFinite(value.startedAt) &&
    typeof value.endedAt === "number" &&
    Number.isFinite(value.endedAt)
  if (!hasStamps || typeof value.base !== "string" || !Array.isArray(value.files)) return null
  return normalizeSample(value)
}

function sampleDuration(sample: ReviewSample): number {
  return Math.max(0, sample.endedAt - sample.startedAt)
}

function rate(count: number, elapsedMs: number): number {
  if (elapsedMs <= 0) return 0
  return count / (elapsedMs / MS_PER_HOUR)
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function sampleFrom(input: SampleInput): ReviewSample {
  const fileMs = input.fileMs ?? {}
  const comments = input.comments ?? {}
  const files = input.files.map((file) => ({
    path: file.path,
    loc: amount(file.loc),
    ms: amount(fileMs[file.path]),
    comments: amount(comments[file.path]),
  }))
  return {
    startedAt: stamp(input.startedAt),
    endedAt: stamp(input.endedAt),
    base: typeof input.base === "string" ? input.base : "",
    files,
    totalLoc: files.reduce((total, file) => total + file.loc, 0),
    comments: files.reduce((total, file) => total + file.comments, 0),
  }
}

export function summarize(samples: ReviewSample[]): HistorySummary {
  const durations = samples.map(sampleDuration)
  const totalMs = durations.reduce((total, value) => total + value, 0)
  const totalLoc = samples.reduce((total, sample) => total + amount(sample.totalLoc), 0)
  const totalComments = samples.reduce((total, sample) => total + amount(sample.comments), 0)
  const totalFiles = samples.reduce((total, sample) => total + normalizeFiles(sample.files).length, 0)

  return {
    reviews: samples.length,
    totalLoc,
    totalMs,
    locPerHour: rate(totalLoc, totalMs),
    commentsPerHour: rate(totalComments, totalMs),
    medianReviewMs: median(durations),
    filesPerReview: samples.length === 0 ? 0 : totalFiles / samples.length,
  }
}

function sessionDelta(
  before: number,
  after: number,
  fasterWhen: "lower" | "higher",
): SessionDelta {
  const difference = after - before
  const direction: DeltaDirection =
    difference === 0
      ? "same"
      : fasterWhen === "lower"
        ? difference < 0
          ? "faster"
          : "slower"
        : difference > 0
          ? "faster"
          : "slower"
  const percent = before === 0 ? null : round1((difference / Math.abs(before)) * 100)
  return { before, after, delta: difference, percent, direction }
}

export function compareSessions(a: ReviewSample, b: ReviewSample): SessionComparison {
  const before = summarize([a])
  const after = summarize([b])
  return {
    ms: sessionDelta(before.totalMs, after.totalMs, "lower"),
    locPerHour: sessionDelta(before.locPerHour, after.locPerHour, "higher"),
  }
}

function take<T>(items: T[], limit: number): T[] {
  const cap = Math.floor(limit)
  if (!Number.isFinite(cap) || cap <= 0) return []
  return items.slice(0, cap)
}

function fileStats(samples: ReviewSample[]): FileStat[] {
  const stats = new Map<string, FileStat>()
  for (const sample of samples) {
    for (const file of normalizeFiles(sample.files)) {
      const entry = stats.get(file.path) ?? { path: file.path, ms: 0, loc: 0, comments: 0 }
      entry.ms += file.ms
      entry.loc += file.loc
      entry.comments += file.comments
      stats.set(file.path, entry)
    }
  }
  return [...stats.values()]
}

export function slowestFiles(samples: ReviewSample[], limit: number): FileStat[] {
  const ranked = fileStats(samples).sort((left, right) => right.ms - left.ms)
  return take(ranked, limit)
}

export function mostCommented(samples: ReviewSample[], limit: number): FileStat[] {
  const ranked = fileStats(samples).sort((left, right) => right.comments - left.comments)
  return take(ranked, limit)
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(amount(ms) / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) {
    return `${totalMinutes}m ${String(totalSeconds % 60).padStart(2, "0")}s`
  }
  return `${Math.floor(totalMinutes / 60)}h ${String(totalMinutes % 60).padStart(2, "0")}m`
}

export function formatRate(value: number): string {
  const rounded = Number.isFinite(value) && value > 0 ? Math.round(value) : 0
  const grouped = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return `${grouped} LOC/h`
}

export function analyticsPath(): string {
  return path.join(stateDir(), ANALYTICS_FILE)
}

export function readHistory(limit?: number): HistoryRead {
  const file = analyticsPath()
  let raw: string

  try {
    raw = fs.readFileSync(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { samples: [], skipped: 0 }
    return { samples: [], skipped: 0 }
  }

  const samples: ReviewSample[] = []
  let skipped = 0

  for (const line of raw.split("\n")) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      skipped++
      continue
    }
    const sample = parseSample(parsed)
    if (sample === null) {
      skipped++
      continue
    }
    samples.push(sample)
  }

  const cap = limit === undefined ? null : Math.floor(limit)
  if (cap === null || !Number.isFinite(cap)) return { samples, skipped }
  return { samples: cap <= 0 ? [] : samples.slice(-cap), skipped }
}

export async function appendSample(sample: ReviewSample): Promise<void> {
  const file = analyticsPath()
  const stored = [...readHistory().samples, normalizeSample(sample)]
  const kept = stored.slice(-ANALYTICS_HISTORY_LIMIT)
  const payload = kept.map((entry) => JSON.stringify(entry)).join("\n") + "\n"

  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${randomUUID()}`

  try {
    await fs.promises.writeFile(temp, payload, "utf8")
    await fs.promises.rename(temp, file)
  } catch (error) {
    await fs.promises.unlink(temp).catch(() => {})
    throw error
  }
}

export async function clearHistory(): Promise<void> {
  try {
    await fs.promises.unlink(analyticsPath())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
}
