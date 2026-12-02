import type { Comment } from "../comments"
import type { TreeRow } from "../tree"
import type { DiffFile } from "../types"

export type Selection = { paths: string[] }

export const BULK_LIMIT = 500

export type BulkSummary = {
  files: number
  loc: number
  comments: number
}

export type BulkFailure = "empty" | "too-large"

export type BulkCheck =
  | { ok: true; count: number; paths: string[] }
  | { ok: false; reason: BulkFailure; count: number; message: string }

export type BulkGuardOptions = {
  force?: boolean
}

function unique(paths: readonly string[]): string[] {
  const seen = new Set<string>()
  const kept: string[] = []
  for (const path of paths) {
    if (seen.has(path)) continue
    seen.add(path)
    kept.push(path)
  }
  return kept
}

export function clearSelection(): Selection {
  return { paths: [] }
}

export function selectAll(paths: readonly string[]): Selection {
  return { paths: unique(paths) }
}

/** Add the path when absent, remove it when present; the rest keep their order. */
export function togglePath(selection: Selection, path: string): Selection {
  if (!selection.paths.includes(path)) return { paths: [...selection.paths, path] }
  return { paths: selection.paths.filter((item) => item !== path) }
}

export function isSelected(selection: Selection, path: string): boolean {
  return selection.paths.includes(path)
}

/** Every path in the visible universe the selection does not hold, in universe order. */
export function invertSelection(selection: Selection, paths: readonly string[]): Selection {
  const selected = new Set(selection.paths)
  return { paths: unique(paths).filter((path) => !selected.has(path)) }
}

function rowPath(row: TreeRow): string {
  return row.kind === "file" ? row.file.path : row.path
}

/**
 * File rows between anchor and cursor in render order, whichever way the cursor
 * moved. Directory rows are crossed but never selected; an unknown endpoint
 * selects nothing rather than guessing a nearest row.
 */
export function selectRange(rows: readonly TreeRow[], anchorPath: string, cursorPath: string): Selection {
  const anchor = rows.findIndex((row) => rowPath(row) === anchorPath)
  const cursor = rows.findIndex((row) => rowPath(row) === cursorPath)
  if (anchor === -1 || cursor === -1) return clearSelection()

  const from = Math.min(anchor, cursor)
  const to = Math.max(anchor, cursor)
  const paths: string[] = []
  for (let index = from; index <= to; index++) {
    const row = rows[index]
    if (row.kind === "file") paths.push(row.file.path)
  }
  return selectAll(paths)
}

export function bulkMarkReviewed(selection: Selection, reviewed: ReadonlySet<string>): Set<string> {
  const next = new Set(reviewed)
  for (const path of selection.paths) next.add(path)
  return next
}

export function bulkUnmarkReviewed(selection: Selection, reviewed: ReadonlySet<string>): Set<string> {
  const next = new Set(reviewed)
  for (const path of selection.paths) next.delete(path)
  return next
}

/** The hidden set after adding every selected path, leaving the current entries in place. */
export function bulkHide(selection: Selection, hidden: ReadonlySet<string>): Set<string> {
  const next = new Set(hidden)
  for (const path of selection.paths) next.add(path)
  return next
}

function compareComments(left: Comment, right: Comment): number {
  if (left.path !== right.path) return left.path < right.path ? -1 : 1
  if (left.line !== right.line) return left.line - right.line
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

/** Queued comments on selected paths, sorted by path, line and id so a resend repeats the same order. */
export function bulkSend(comments: readonly Comment[], selection: Selection): Comment[] {
  const selected = new Set(selection.paths)
  return comments
    .filter((comment) => comment.status === "queued" && selected.has(comment.path))
    .sort(compareComments)
}

/**
 * What a bulk action would touch. Selection paths missing from `files` are
 * ignored; a duplicate path counts once. Comments default to none so callers
 * that only need file and line counts pass two arguments.
 */
export function bulkSummary(
  selection: Selection,
  files: readonly DiffFile[],
  comments: readonly Comment[] = [],
): BulkSummary {
  const selected = new Set(selection.paths)
  const matched = new Set<string>()
  let count = 0
  let loc = 0

  for (const file of files) {
    if (!selected.has(file.path) || matched.has(file.path)) continue
    matched.add(file.path)
    count++
    loc += file.additions + file.deletions
  }

  const found = comments.filter((comment) => matched.has(comment.path)).length
  return { files: count, loc, comments: found }
}

/** Reject an empty or oversized selection before any bulk action touches state. */
export function checkBulk(selection: Selection, options: BulkGuardOptions = {}): BulkCheck {
  const paths = unique(selection.paths)
  if (paths.length === 0) {
    return {
      ok: false,
      reason: "empty",
      count: 0,
      message: "bulk: no files selected; select a file with space, then retry",
    }
  }

  if (paths.length > BULK_LIMIT && !options.force) {
    return {
      ok: false,
      reason: "too-large",
      count: paths.length,
      message: `bulk: ${paths.length} files selected; the limit is ${BULK_LIMIT}; pass force to act on all of them`,
    }
  }

  return { ok: true, count: paths.length, paths }
}
