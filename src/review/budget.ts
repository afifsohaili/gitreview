import type { DiffFile } from "../types"

export type ReviewSize = {
  files: number
  additions: number
  deletions: number
  loc: number
  changedLoc: number
}

export type LocVerdict = "under" | "sweet" | "over"
export type TimeVerdict = "fresh" | "tiring" | "stop"

export type BudgetInput = {
  loc: number
  elapsedMs: number
  targetLoc?: number
  targetMinutes?: number
}

export type BudgetState = {
  locVerdict: LocVerdict
  timeVerdict: TimeVerdict
  remainingLoc: number
  remainingMinutes: number
  message: string
}

export type ReviewChunk = {
  index: number
  files: DiffFile[]
  loc: number
}

const SWEET_MIN = 200
const SWEET_MAX = 400
const DEFAULT_TARGET_LOC = 300
const DEFAULT_TARGET_MINUTES = 60
const TIRING_MINUTES = 60
const STOP_MINUTES = 90

/** Added and deleted lines only: the lines a reviewer actually has to judge. */
export function fileSize(file: DiffFile): number {
  let count = 0
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add" || line.kind === "del") count++
    }
  }
  return count
}

export function reviewSize(files: DiffFile[]): ReviewSize {
  let additions = 0
  let deletions = 0
  let loc = 0
  let changedLoc = 0
  for (const file of files) {
    additions += file.additions
    deletions += file.deletions
    for (const hunk of file.hunks) loc += hunk.lines.length
    changedLoc += fileSize(file)
  }
  return { files: files.length, additions, deletions, loc, changedLoc }
}

export function elapsed(startedAt: number, now: number): number {
  return Math.max(0, now - startedAt)
}

export function inspectionRate(loc: number, elapsedMs: number): number {
  if (elapsedMs <= 0) return 0
  return loc / (elapsedMs / 3_600_000)
}

export function budgetState(input: BudgetInput): BudgetState {
  const targetLoc = input.targetLoc ?? DEFAULT_TARGET_LOC
  const targetMinutes = input.targetMinutes ?? DEFAULT_TARGET_MINUTES
  const minutes = input.elapsedMs / 60_000

  const locVerdict: LocVerdict =
    input.loc < SWEET_MIN ? "under" : input.loc <= SWEET_MAX ? "sweet" : "over"
  const timeVerdict: TimeVerdict =
    minutes >= STOP_MINUTES ? "stop" : minutes >= TIRING_MINUTES ? "tiring" : "fresh"

  const locPhrase =
    locVerdict === "under"
      ? "under the 200–400 LOC sweet spot"
      : locVerdict === "sweet"
        ? "in the 200–400 LOC sweet spot"
        : "over the 400 LOC limit"
  const timePhrase =
    timeVerdict === "fresh"
      ? "just started"
      : timeVerdict === "tiring"
        ? "tiring at 60 min — wrap up soon"
        : "stop at 90 min"

  return {
    locVerdict,
    timeVerdict,
    remainingLoc: targetLoc - input.loc,
    remainingMinutes: targetMinutes - Math.floor(minutes),
    message: `${input.loc} LOC in ${Math.floor(minutes)} min — ${locPhrase}; ${timePhrase}`,
  }
}

export function chunkPlan(files: DiffFile[], maxLoc: number): ReviewChunk[] {
  const chunks: ReviewChunk[] = []
  let current: DiffFile[] = []
  let currentLoc = 0

  const flush = (): void => {
    if (current.length === 0) return
    chunks.push({ index: chunks.length, files: current, loc: currentLoc })
    current = []
    currentLoc = 0
  }

  for (const file of files) {
    const size = fileSize(file)
    if (current.length > 0 && currentLoc + size > maxLoc) flush()
    current.push(file)
    currentLoc += size
    if (currentLoc >= maxLoc) flush()
  }
  flush()

  return chunks
}
