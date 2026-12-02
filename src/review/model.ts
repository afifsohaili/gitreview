import type { DiffFile, DiffLine, Hunk, Side } from "../types"
import type { Comment } from "../comments"
import { DEFAULT_CONTEXT, foldUnchanged, type Fold } from "../diff"
import { CHAR_DIFF_CAP, changeRuns, charRuns, movedLines, type Run } from "../highlight"
import { estimatePairBytes, estimateRowsBytes } from "./memory"

export type Row =
  | { kind: "hunk"; header: string }
  | { kind: "line"; line: DiffLine; runs: Run[] | null; comments: Comment[] }
  | { kind: "comment"; comment: Comment }

export type LineRow = Extract<Row, { kind: "line" }>
export type CommentRow = Extract<Row, { kind: "comment" }>

export const sideOf = (line: DiffLine): Side => (line.kind === "del" ? "old" : "new")
export const numberOf = (line: DiffLine): number =>
  line.kind === "del" ? (line.oldNo ?? 0) : (line.newNo ?? 0)

type RunsFor = (before: string, after: string) => [Run[], Run[]]

/**
 * Char runs only make sense on short lines: past `CHAR_DIFF_CAP` the LCS table
 * would dominate a keystroke. Both sides must fit, otherwise the word diff of
 * `src/highlight.ts` stays the fallback.
 */
function pairRuns(before: string, after: string): [Run[], Run[]] {
  if (before.length <= CHAR_DIFF_CAP && after.length <= CHAR_DIFF_CAP) return charRuns(before, after)
  return changeRuns(before, after)
}

function commentsByLine(file: DiffFile, comments: Comment[]): Map<string, Comment[]> {
  const byLine = new Map<string, Comment[]>()
  for (const comment of comments) {
    if (comment.path !== file.path) continue
    const key = `${comment.side}:${comment.line}`
    byLine.set(key, [...(byLine.get(key) ?? []), comment])
  }
  return byLine
}

function lineRowAt(
  hunk: Hunk,
  index: number,
  runsFor: RunsFor,
  byLine: Map<string, Comment[]>,
): LineRow {
  const line = hunk.lines[index]
  let runs: Run[] | null = null
  if (line.kind === "del" && hunk.lines[index + 1]?.kind === "add") {
    runs = runsFor(line.text, hunk.lines[index + 1].text)[0]
  } else if (line.kind === "add" && hunk.lines[index - 1]?.kind === "del") {
    runs = runsFor(hunk.lines[index - 1].text, line.text)[1]
  }
  const attached = byLine.get(`${sideOf(line)}:${numberOf(line)}`) ?? []
  return { kind: "line", line, runs, comments: attached }
}

function buildRows(file: DiffFile, comments: Comment[], runsFor: RunsFor): Row[] {
  const byLine = commentsByLine(file, comments)

  const out: Row[] = []
  for (const hunk of file.hunks) {
    out.push({ kind: "hunk", header: hunk.header })
    for (let i = 0; i < hunk.lines.length; i++) {
      const row = lineRowAt(hunk, i, runsFor, byLine)
      out.push(row)
      for (const comment of row.comments) out.push({ kind: "comment", comment })
    }
  }
  return out
}

export type FoldRow = { kind: "fold"; hidden: number; afterLine: number }
export type FoldedRow = Row | FoldRow
export type FoldedRowsOptions = { context?: number; expanded?: ReadonlySet<string> }

/** Stable identity for one fold: path, the line it follows, and how many lines it hides. */
export function foldKey(path: string, fold: { afterLine: number; hidden: number }): string {
  return `${path}:${fold.afterLine}:${fold.hidden}`
}

/**
 * Hunk-local indexes of context lines that carry a comment. A fold must never
 * hide one, so the run is split around it.
 */
function pinnedIndexes(hunk: Hunk, byLine: Map<string, Comment[]>): Set<number> {
  const pinned = new Set<number>()
  for (let index = 0; index < hunk.lines.length; index++) {
    const line = hunk.lines[index]
    if (line.kind !== "context") continue
    if ((byLine.get(`${sideOf(line)}:${numberOf(line)}`) ?? []).length > 0) pinned.add(index)
  }
  return pinned
}

function hunkFolds(
  path: string,
  hunk: Hunk,
  byLine: Map<string, Comment[]>,
  context: number,
  expanded: ReadonlySet<string> | undefined,
): Fold[] {
  const base = foldUnchanged(hunk.lines, { context }).folds
  if (base.length === 0) return []

  const pinned = pinnedIndexes(hunk, byLine)
  const out: Fold[] = []
  const keep = (afterLine: number, hidden: number): void => {
    if (hidden <= 0) return
    if (expanded?.has(foldKey(path, { afterLine, hidden }))) return
    out.push({ afterLine, hidden })
  }

  for (const fold of base) {
    const start = fold.afterLine + 1
    const end = start + fold.hidden
    let cursor = start
    for (let at = start; at < end; at++) {
      if (!pinned.has(at)) continue
      keep(cursor - 1, at - cursor)
      cursor = at + 1
    }
    keep(cursor - 1, end - cursor)
  }
  return out
}

function buildFoldedRows(
  file: DiffFile,
  comments: Comment[],
  runsFor: RunsFor,
  options: FoldedRowsOptions,
): FoldedRow[] {
  const byLine = commentsByLine(file, comments)
  const context = options.context ?? DEFAULT_CONTEXT
  const out: FoldedRow[] = []

  for (const hunk of file.hunks) {
    out.push({ kind: "hunk", header: hunk.header })
    const folds = hunkFolds(file.path, hunk, byLine, context, options.expanded)
    const byAfter = new Map<number, Fold[]>()
    const hidden = new Array<boolean>(hunk.lines.length).fill(false)
    for (const fold of folds) {
      const list = byAfter.get(fold.afterLine)
      if (list) list.push(fold)
      else byAfter.set(fold.afterLine, [fold])
      for (let at = fold.afterLine + 1; at <= fold.afterLine + fold.hidden; at++) hidden[at] = true
    }
    const emit = (afterLine: number): void => {
      for (const fold of byAfter.get(afterLine) ?? []) out.push({ kind: "fold", ...fold })
    }

    emit(-1)
    for (let index = 0; index < hunk.lines.length; index++) {
      if (hidden[index]) continue
      const row = lineRowAt(hunk, index, runsFor, byLine)
      out.push(row)
      for (const comment of row.comments) out.push({ kind: "comment", comment })
      emit(index)
    }
  }
  return out
}

/** Rows for one file with long unchanged runs folded into `fold` rows. */
export function rowsForFileFolded(
  file: DiffFile | undefined,
  comments: Comment[],
  options: FoldedRowsOptions,
): FoldedRow[] {
  if (!file) return []
  return buildFoldedRows(file, comments, pairRuns, options)
}

export type IndexedFoldRow = FoldRow & { index: number }

/** Every fold row with its index in the row list. */
export function foldIndex(rows: ReadonlyArray<Row | FoldRow>): IndexedFoldRow[] {
  const out: IndexedFoldRow[] = []
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    if (row.kind === "fold") out.push({ ...row, index })
  }
  return out
}

/** A new expanded set with `key` added, or removed when it was already there. */
export function toggleFold(expanded: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(expanded)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

export type FoldStats = { rows: number; folds: number; hidden: number }

export function foldStats(rows: ReadonlyArray<Row | FoldRow>): FoldStats {
  let folds = 0
  let hidden = 0
  for (const row of rows) {
    if (row.kind !== "fold") continue
    folds++
    hidden += row.hidden
  }
  return { rows: rows.length, folds, hidden }
}

/** Rows for one file: hunk headers, diff lines with char or word runs, and attached comments. */
export function rowsForFile(file: DiffFile | undefined, comments: Comment[]): Row[] {
  if (!file) return []
  return buildRows(file, comments, pairRuns)
}

export type MovedLineKeys = {
  added: Map<number, number>
  deleted: Map<number, number>
}

/**
 * New-line to old-line pairs for lines moved inside one file. The app marks an
 * added row when `added` has its line number, and the matching deleted row from
 * `deleted`. Cross-file moves are deliberately out of scope here.
 */
export function movedLineKeys(file: DiffFile | undefined): MovedLineKeys {
  const added = new Map<number, number>()
  const deleted = new Map<number, number>()
  if (!file) return { added, deleted }
  for (const move of movedLines([file])) {
    added.set(move.line, move.otherLine)
    deleted.set(move.otherLine, move.line)
  }
  return { added, deleted }
}

export function maxLineWidth(file: DiffFile | undefined): number {
  if (!file) return 0
  let longest = 0
  for (const hunk of file.hunks) for (const line of hunk.lines) longest = Math.max(longest, line.text.length)
  return longest
}

const EMPTY_ROWS: Row[] = []
export const DEFAULT_ROW_BUDGET_BYTES = 64 * 1024 * 1024
export const MIN_ROW_BUDGET_BYTES = 1024 * 1024
const DEFAULT_PAIR_LIMIT = 4000

export type RowCacheOptions = { rowBudgetBytes?: number; pairLimit?: number }

export type RowCacheStats = { rows: number; pairs: number; rowsBytes: number; pairsBytes: number }

export type RowCache = {
  rowsForFile: (file: DiffFile | undefined, comments: Comment[]) => Row[]
  movedLineKeys: (file: DiffFile | undefined) => MovedLineKeys
  maxLineWidth: (file: DiffFile | undefined) => number
  stats: () => RowCacheStats
  evictExcept: (paths: string[]) => void
  setBudget: (bytes: number) => number
  clear: () => void
}

function clampBudget(bytes: number): number {
  if (!Number.isFinite(bytes)) return MIN_ROW_BUDGET_BYTES
  return Math.max(MIN_ROW_BUDGET_BYTES, Math.floor(bytes))
}

function checkedPairLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`pair limit must be a positive integer, got ${limit}`)
  }
  return limit
}

function pathOfRowKey(key: string): string {
  const at = key.indexOf("\u0000")
  return at < 0 ? key : key.slice(0, at)
}

function revisionOf(file: DiffFile): string {
  let first = 2166136261
  let second = 5381
  let lines = 0

  const mix = (text: string): void => {
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index)
      first = Math.imul(first ^ code, 16777619)
      second = (Math.imul(second, 33) ^ code) >>> 0
    }
  }

  const mixNumber = (value: number): void => {
    first = Math.imul(first ^ (value | 0), 16777619)
    second = (Math.imul(second, 33) ^ (value | 0)) >>> 0
  }

  for (const hunk of file.hunks) {
    mix(hunk.header)
    mixNumber(hunk.lines.length)
    for (const line of hunk.lines) {
      lines++
      mix(line.kind)
      mixNumber(line.oldNo ?? -1)
      mixNumber(line.newNo ?? -1)
      mix(line.text)
      mixNumber(line.text.length + 1)
    }
  }

  return `${(first >>> 0).toString(36)}.${second.toString(36)}.${lines}`
}

/**
 * A row build keyed by file identity and the comment set for that file, so a
 * cursor move or a comment on another file reuses the exact same row array and
 * Solid can skip the subtree. Word runs get their own bounded LRU because a
 * comment edit rebuilds the rows while the diff text is unchanged.
 */
export function createRowCache(options: RowCacheOptions = {}): RowCache {
  let budgetBytes = clampBudget(options.rowBudgetBytes ?? DEFAULT_ROW_BUDGET_BYTES)
  const pairLimit = checkedPairLimit(options.pairLimit ?? DEFAULT_PAIR_LIMIT)
  let rows = new Map<string, Row[]>()
  let rowSizes = new Map<string, number>()
  let rowsBytes = 0
  let pairs = new Map<string, [Run[], Run[]]>()
  let pairSizes = new Map<string, number>()
  let pairsBytes = 0
  let widths = new WeakMap<DiffFile, number>()
  let revisions = new WeakMap<DiffFile, string>()
  let moves = new WeakMap<DiffFile, MovedLineKeys>()
  let signatures = new WeakMap<Comment[], Map<string, string>>()

  const dropRow = (key: string): void => {
    const bytes = rowSizes.get(key)
    if (bytes !== undefined) rowsBytes -= bytes
    rowSizes.delete(key)
    rows.delete(key)
  }

  const enforceRowBudget = (): void => {
    while (rowsBytes > budgetBytes && rows.size > 1) {
      const oldest = rows.keys().next().value
      if (oldest === undefined) break
      dropRow(oldest)
    }
  }

  const revisionFor = (file: DiffFile): string => {
    const hit = revisions.get(file)
    if (hit !== undefined) return hit
    const revision = revisionOf(file)
    revisions.set(file, revision)
    return revision
  }

  const signatureFor = (comments: Comment[], path: string): string => {
    let byPath = signatures.get(comments)
    if (!byPath) {
      const grouped = new Map<string, string[]>()
      for (const comment of comments) {
        const list = grouped.get(comment.path)
        if (list) list.push(commentKey(comment))
        else grouped.set(comment.path, [commentKey(comment)])
      }
      byPath = new Map()
      for (const [key, list] of grouped) byPath.set(key, list.join("\u0002"))
      signatures.set(comments, byPath)
    }
    return byPath.get(path) ?? ""
  }

  const cachedRuns: RunsFor = (before, after) => {
    const key = `${before.length}:${after.length}:${before}${after}`
    const hit = pairs.get(key)
    if (hit) {
      pairs.delete(key)
      pairs.set(key, hit)
      return hit
    }
    const value = pairRuns(before, after)
    pairs.set(key, value)
    const bytes = estimatePairBytes(value)
    pairSizes.set(key, bytes)
    pairsBytes += bytes
    while (pairs.size > pairLimit) {
      const oldest = pairs.keys().next().value
      if (oldest === undefined) break
      const evicted = pairSizes.get(oldest)
      if (evicted !== undefined) pairsBytes -= evicted
      pairSizes.delete(oldest)
      pairs.delete(oldest)
    }
    return value
  }

  return {
    rowsForFile(file, comments) {
      if (!file) return EMPTY_ROWS
      const key = `${file.path}\u0000${revisionFor(file)}\u0000${signatureFor(comments, file.path)}`
      const hit = rows.get(key)
      if (hit) {
        rows.delete(key)
        rows.set(key, hit)
        return hit
      }
      const built = buildRows(file, comments, cachedRuns)
      rows.set(key, built)
      const bytes = estimateRowsBytes(built)
      rowSizes.set(key, bytes)
      rowsBytes += bytes
      enforceRowBudget()
      return built
    },

    movedLineKeys(file) {
      if (!file) return { added: new Map(), deleted: new Map() }
      const hit = moves.get(file)
      if (hit) return hit
      const keys = movedLineKeys(file)
      moves.set(file, keys)
      return keys
    },

    maxLineWidth(file) {
      if (!file) return 0
      const hit = widths.get(file)
      if (hit !== undefined) return hit
      const width = maxLineWidth(file)
      widths.set(file, width)
      return width
    },

    stats() {
      return { rows: rows.size, pairs: pairs.size, rowsBytes, pairsBytes }
    },

    evictExcept(paths) {
      const keep = new Set(paths)
      for (const key of [...rows.keys()]) {
        if (!keep.has(pathOfRowKey(key))) dropRow(key)
      }
    },

    setBudget(bytes) {
      budgetBytes = clampBudget(bytes)
      enforceRowBudget()
      return budgetBytes
    },

    clear() {
      rows = new Map()
      rowSizes = new Map()
      rowsBytes = 0
      pairs = new Map()
      pairSizes = new Map()
      pairsBytes = 0
      widths = new WeakMap()
      revisions = new WeakMap()
      moves = new WeakMap()
      signatures = new WeakMap()
    },
  }
}

function commentKey(comment: Comment): string {
  return `${comment.id}\u0001${comment.side}\u0001${comment.line}\u0001${comment.status}\u0001${comment.severity ?? ""}\u0001${comment.category ?? ""}\u0001${comment.quote}\u0001${comment.note}`
}

export type CommentIndex = {
  count: (path: string) => number
  queued: Comment[]
  detached: Comment[]
  sent: Comment[]
}

/** One pass over comments, so per-file counts are O(1) during render. */
export function commentIndex(comments: Comment[]): CommentIndex {
  const byPath = new Map<string, number>()
  const queued: Comment[] = []
  const detached: Comment[] = []
  const sent: Comment[] = []
  for (const comment of comments) {
    if (comment.status === "queued") queued.push(comment)
    else if (comment.status === "detached") detached.push(comment)
    else sent.push(comment)
    if (comment.status !== "sent") byPath.set(comment.path, (byPath.get(comment.path) ?? 0) + 1)
  }
  return { count: (path) => byPath.get(path) ?? 0, queued, detached, sent }
}
