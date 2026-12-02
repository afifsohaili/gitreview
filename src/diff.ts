import type { DiffFile, DiffLine, FileStatus, Hunk } from "./types"

export type Fold = { hidden: number; afterLine: number }
export type FoldResult = { lines: DiffLine[]; folds: Fold[] }
export type FoldOptions = { context: number }

export type HunkSummary = {
  additions: number
  deletions: number
  context: number
  functions: string | null
}

export type FileSummary = {
  path: string
  status: FileStatus
  additions: number
  deletions: number
  hunks: number
  foldedLoc: number
  binary: boolean
  large: boolean
}

export type LimitedFiles = { files: DiffFile[]; omitted: number; loc: number }

export const DEFAULT_CONTEXT = 3
export const LARGE_CHANGED_LINES = 5_000

type RunPlan = { leading: number; trailing: number; hidden: number }

function planRun(length: number, keep: number): RunPlan {
  const leading = Math.min(keep, length)
  const trailing = Math.min(keep, length - leading)
  return { leading, trailing, hidden: length - leading - trailing }
}

function keepCount(options: FoldOptions): number {
  return Number.isFinite(options.context) ? Math.max(0, Math.floor(options.context)) : 0
}

/**
 * Fold a single hunk's long context runs. Both hunk ends and `context` lines on
 * each side of a change stay. `afterLine` is the 0-based index into the input of
 * the last visible line before the fold, or -1 when the fold starts the hunk.
 * Call per hunk so a fold never spans a hunk boundary.
 */
export function foldUnchanged(lines: DiffLine[], options: FoldOptions): FoldResult {
  const keep = keepCount(options)
  if (lines.length === 0) return { lines: [], folds: [] }

  const kept: DiffLine[] = []
  const folds: Fold[] = []
  let index = 0

  while (index < lines.length) {
    if (lines[index].kind !== "context") {
      kept.push(lines[index])
      index++
      continue
    }

    let end = index
    while (end < lines.length && lines[end].kind === "context") end++
    const plan = planRun(end - index, keep)

    for (let at = index; at < index + plan.leading; at++) kept.push(lines[at])
    if (plan.hidden > 0) folds.push({ hidden: plan.hidden, afterLine: index + plan.leading - 1 })
    for (let at = end - plan.trailing; at < end; at++) kept.push(lines[at])

    index = end
  }

  return { lines: kept, folds }
}

function functionsOf(header: string): string | null {
  const open = header.indexOf("@@")
  if (open === -1) return null
  const close = header.indexOf("@@", open + 2)
  if (close === -1) return null
  const name = header.slice(close + 2).trim()
  return name.length > 0 ? name : null
}

export function hunkSummary(hunk: Hunk): HunkSummary {
  let additions = 0
  let deletions = 0
  let context = 0
  for (const line of hunk.lines) {
    if (line.kind === "add") additions++
    else if (line.kind === "del") deletions++
    else context++
  }
  return { additions, deletions, context, functions: functionsOf(hunk.header) }
}

function hiddenLoc(lines: DiffLine[], keep: number): number {
  let hidden = 0
  let index = 0
  while (index < lines.length) {
    if (lines[index].kind !== "context") {
      index++
      continue
    }
    let end = index
    while (end < lines.length && lines[end].kind === "context") end++
    hidden += planRun(end - index, keep).hidden
    index = end
  }
  return hidden
}

/** Per-file counts plus the context a default fold would hide. `large` is over 5,000 changed lines. */
export function fileSummary(file: DiffFile): FileSummary {
  let additions = 0
  let deletions = 0
  let foldedLoc = 0

  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add") additions++
      else if (line.kind === "del") deletions++
    }
    foldedLoc += hiddenLoc(hunk.lines, DEFAULT_CONTEXT)
  }

  return {
    path: file.path,
    status: file.status,
    additions,
    deletions,
    hunks: file.hunks.length,
    foldedLoc,
    binary: file.binary,
    large: additions + deletions > LARGE_CHANGED_LINES,
  }
}

/** Keep the first `max` files whole. `max <= 0` means no limit; `loc` counts dropped changed lines. */
export function limitFiles(files: DiffFile[], max: number): LimitedFiles {
  const limit = Number.isFinite(max) ? Math.floor(max) : 0
  if (limit <= 0 || limit >= files.length) return { files: files.slice(), omitted: 0, loc: 0 }

  const dropped = files.slice(limit)
  return {
    files: files.slice(0, limit),
    omitted: dropped.length,
    loc: dropped.reduce((sum, file) => sum + fileWeight(file), 0),
  }
}

/**
 * Nearest unreviewed file after `current`, wrapping. Without `current` the scan
 * starts at the first file; an unknown `current` does the same. When the current
 * file is the only unreviewed one it is returned. Null means nothing is left.
 */
export function nextUnreviewed(
  files: DiffFile[],
  reviewed: ReadonlySet<string>,
  current?: string,
): DiffFile | null {
  if (files.length === 0) return null
  const at = current === undefined ? -1 : files.findIndex((file) => file.path === current)

  for (let step = 1; step <= files.length; step++) {
    const index = (((at + step) % files.length) + files.length) % files.length
    const file = files[index]
    if (!reviewed.has(file.path)) return file
  }

  return null
}

export function fileWeight(file: DiffFile): number {
  return file.additions + file.deletions
}

/** Biggest change first, stable on ties, without touching the input array. */
export function sortByWeight(files: DiffFile[]): DiffFile[] {
  return files
    .map((file, index) => ({ file, index, weight: fileWeight(file) }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((entry) => entry.file)
}
