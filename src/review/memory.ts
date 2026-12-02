import type { Comment } from "../comments"
import type { Run } from "../highlight"
import type { DiffFile } from "../types"
import type { Row } from "./model"

const FILE_BASE_BYTES = 128
const HUNK_BASE_BYTES = 64
const LINE_BASE_BYTES = 32
const ROW_BASE_BYTES = 48
const RUN_BASE_BYTES = 24
const COMMENT_BASE_BYTES = 96
const LARGEST_LIMIT = 10
const DEFAULT_KEEP_RECENT = 2

export type MemoryFile = { path: string; bytes: number }

export type MemoryReport = {
  totalBytes: number
  rowBytes: number
  budgetBytes: number
  files: MemoryFile[]
  largest: MemoryFile[]
  overBudget: boolean
  headroom: number
}

export type MemoryReportInput = {
  files: DiffFile[]
  rowBytes: number
  budgetBytes: number
}

export type UnloadOptions = {
  currentPath: string
  keepRecent?: number
  budgetBytes: number
  fileBytes?: (file: DiffFile) => number
}

export type LruStats = { capacity: number; size: number; hits: number; misses: number }

function textBytes(value: string): number {
  return value.length * 2
}

function commentBytes(comment: Comment): number {
  return COMMENT_BASE_BYTES + textBytes(comment.id) + textBytes(comment.quote) + textBytes(comment.note)
}

function runBytes(runs: Run[] | null): number {
  if (!runs) return 0
  let bytes = 0
  for (const run of runs) bytes += RUN_BASE_BYTES + textBytes(run.text)
  return bytes
}

/** Estimated resident bytes for one parsed file, without serialising it. */
export function estimateFileBytes(file: DiffFile): number {
  let bytes = FILE_BASE_BYTES + textBytes(file.path) + textBytes(file.oldPath)
  for (const hunk of file.hunks) {
    bytes += HUNK_BASE_BYTES + textBytes(hunk.header)
    for (const line of hunk.lines) bytes += LINE_BASE_BYTES + textBytes(line.text)
  }
  return bytes
}

/** Estimated resident bytes for one rendered row set. */
export function estimateRowsBytes(rows: Row[]): number {
  let bytes = 0
  for (const row of rows) {
    if (row.kind === "hunk") {
      bytes += ROW_BASE_BYTES + textBytes(row.header)
    } else if (row.kind === "line") {
      bytes += ROW_BASE_BYTES + textBytes(row.line.text) + runBytes(row.runs)
      for (const comment of row.comments) bytes += commentBytes(comment)
    } else {
      bytes += ROW_BASE_BYTES + commentBytes(row.comment)
    }
  }
  return bytes
}

/** Estimated resident bytes for one cached word/char run pair. */
export function estimatePairBytes(pair: [Run[], Run[]]): number {
  return runBytes(pair[0]) + runBytes(pair[1])
}

export type RowBudget = { totalBytes: number; fileBytes: number; rowBytes: number }

/** The part of a total budget that parsed files leave for rendered rows. */
export function rowBudgetFor(files: DiffFile[], options: { totalBudgetBytes: number }): RowBudget {
  const totalBytes = Number.isFinite(options.totalBudgetBytes)
    ? Math.max(0, options.totalBudgetBytes)
    : 0
  const fileBytes = files.reduce((total, file) => total + estimateFileBytes(file), 0)
  return { totalBytes, fileBytes, rowBytes: Math.max(0, totalBytes - fileBytes) }
}

export function memoryReport(input: MemoryReportInput): MemoryReport {
  const rowBytes = Math.max(0, input.rowBytes)
  const files = input.files.map((file) => ({ path: file.path, bytes: estimateFileBytes(file) }))
  const totalBytes = files.reduce((total, file) => total + file.bytes, rowBytes)
  const largest = files
    .slice()
    .sort((a, b) => b.bytes - a.bytes || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, LARGEST_LIMIT)
  return {
    totalBytes,
    rowBytes,
    budgetBytes: input.budgetBytes,
    files,
    largest,
    overBudget: totalBytes > input.budgetBytes,
    headroom: input.budgetBytes - totalBytes,
  }
}

export function shouldUnload(report: MemoryReport): boolean {
  return report.overBudget
}

export function unloadReason(report: MemoryReport): string {
  if (!report.overBudget) return `within ${formatBytes(report.budgetBytes)} budget`
  return `over budget by ${formatBytes(report.totalBytes - report.budgetBytes)} (${formatBytes(report.totalBytes)} of ${formatBytes(report.budgetBytes)})`
}

/**
 * Paths to drop so the file bytes fit the budget, farthest from the current
 * file first. The current file and its nearest neighbours are never dropped.
 */
export function planUnload(files: DiffFile[], options: UnloadOptions): string[] {
  const bytesOf = options.fileBytes ?? estimateFileBytes
  const keepRecent = Math.max(0, options.keepRecent ?? DEFAULT_KEEP_RECENT)
  if (files.length === 0) return []

  let total = 0
  for (const file of files) total += bytesOf(file)
  if (total <= options.budgetBytes) return []

  const currentIndex = files.findIndex((file) => file.path === options.currentPath)
  const candidates = files
    .map((file, index) => ({
      path: file.path,
      index,
      bytes: bytesOf(file),
      distance: currentIndex < 0 ? files.length - index : Math.abs(index - currentIndex),
    }))
    .filter((candidate) => candidate.index !== currentIndex)

  const protectedPaths = new Set(
    candidates
      .slice()
      .sort((a, b) => a.distance - b.distance || a.index - b.index)
      .slice(0, keepRecent)
      .map((candidate) => candidate.path),
  )

  const droppable = candidates
    .filter((candidate) => !protectedPaths.has(candidate.path))
    .sort((a, b) => b.distance - a.distance || a.index - b.index)

  const dropped: string[] = []
  for (const candidate of droppable) {
    if (total <= options.budgetBytes) break
    total -= candidate.bytes
    dropped.push(candidate.path)
  }
  return dropped
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"]

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "n/a"
  const sign = bytes < 0 ? "-" : ""
  let value = Math.abs(bytes)
  let unit = 0
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024
    unit++
  }
  if (unit === 0) return `${sign}${Math.round(value)} B`
  return `${sign}${value.toFixed(1)} ${BYTE_UNITS[unit]}`
}

export function formatRatio(used: number, budget: number): string {
  if (!Number.isFinite(used) || !Number.isFinite(budget) || budget <= 0) return "n/a"
  return `${Math.round((used / budget) * 100)}%`
}

/** One status line: used, ratio, budget, row bytes, file count and any overage. */
export function formatMemory(report: MemoryReport): string {
  const files = `${report.files.length} file${report.files.length === 1 ? "" : "s"}`
  const line = `memory ${formatBytes(report.totalBytes)} · ${formatRatio(report.totalBytes, report.budgetBytes)} of ${formatBytes(report.budgetBytes)} · rows ${formatBytes(report.rowBytes)} · ${files}`
  if (!report.overBudget) return line
  return `${line} · over by ${formatBytes(report.totalBytes - report.budgetBytes)}`
}

function checkedCapacity(capacity: number, name: string): number {
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new Error(`${name} capacity must be a positive integer, got ${capacity}`)
  }
  return capacity
}

export class LruMap<K, V> {
  readonly capacity: number
  private readonly entries = new Map<K, V>()
  private readonly onEvict?: (value: V, key: K) => void
  private hits = 0
  private misses = 0

  constructor(capacity: number, onEvict?: (value: V, key: K) => void) {
    this.capacity = checkedCapacity(capacity, "LruMap")
    this.onEvict = onEvict
  }

  get size(): number {
    return this.entries.size
  }

  get(key: K): V | undefined {
    return this.hit(key) ? this.entries.get(key) : undefined
  }

  has(key: K): boolean {
    return this.hit(key)
  }

  peek(key: K): V | undefined {
    return this.entries.get(key)
  }

  set(key: K, value: V): this {
    if (this.entries.has(key)) {
      this.entries.delete(key)
      this.entries.set(key, value)
      return this
    }
    this.entries.set(key, value)
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value as K
      const evicted = this.entries.get(oldest) as V
      this.entries.delete(oldest)
      if (this.onEvict) this.onEvict(evicted, oldest)
    }
    return this
  }

  delete(key: K): boolean {
    return this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
    this.hits = 0
    this.misses = 0
  }

  keys(): K[] {
    return [...this.entries.keys()]
  }

  stats(): LruStats {
    return { capacity: this.capacity, size: this.entries.size, hits: this.hits, misses: this.misses }
  }

  private hit(key: K): boolean {
    if (!this.entries.has(key)) {
      this.misses++
      return false
    }
    this.hits++
    const value = this.entries.get(key) as V
    this.entries.delete(key)
    this.entries.set(key, value)
    return true
  }
}

export class LruSet<V> {
  private readonly map: LruMap<V, true>

  constructor(capacity: number, onEvict?: (value: V) => void) {
    checkedCapacity(capacity, "LruSet")
    this.map = new LruMap<V, true>(capacity, onEvict ? (_value, key) => onEvict(key) : undefined)
  }

  get size(): number {
    return this.map.size
  }

  has(value: V): boolean {
    return this.map.has(value)
  }

  add(value: V): boolean {
    const existed = this.map.peek(value) !== undefined
    this.map.set(value, true)
    return !existed
  }

  delete(value: V): boolean {
    return this.map.delete(value)
  }

  clear(): void {
    this.map.clear()
  }

  values(): V[] {
    return this.map.keys()
  }

  stats(): LruStats {
    return this.map.stats()
  }
}
