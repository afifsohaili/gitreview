import { severityOf, type Comment, type Severity } from "../comments"
import type { TestGap } from "../review/risk"
import type { DiffFile } from "../types"
import type { Marks } from "./jumps"

export type QuickfixKind = "comment" | "test-gap" | "mark"

export type QuickfixItem = {
  id: string
  kind: QuickfixKind
  path: string
  line: number
  label: string
  severity?: Severity
}

export type QuickfixInput = {
  comments: readonly Comment[]
  gaps: readonly TestGap[]
  marks: Marks
  files: readonly DiffFile[]
}

export type QuickfixSummary = {
  total: number
  comments: number
  testGaps: number
  marks: number
}

export type QuickfixRow = {
  index: number
  item: QuickfixItem
  selected: boolean
  glyph: string
  where: string
  label: string
}

export const MAX_QUICKFIX_ITEMS = 500

export const QUICKFIX_GLYPH: Record<QuickfixKind, string> = {
  comment: "●",
  "test-gap": "!",
  mark: "◆",
}

const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

const compareItems = (left: QuickfixItem, right: QuickfixItem): number =>
  compareText(left.path, right.path) || left.line - right.line || compareText(left.id, right.id)

function anchorLine(file: DiffFile | undefined): number {
  if (!file) return 1
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add" && line.newNo !== null) return line.newNo
    }
  }
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.newNo !== null) return line.newNo
    }
  }
  const first = file.hunks[0]
  return first ? Math.max(1, first.newStart) : 1
}

function commentLabel(comment: Comment): string {
  const note = comment.note.trim()
  if (note.length > 0) return note
  const quote = comment.quote.trim()
  return quote.length > 0 ? quote : "comment"
}

function clampCursor(count: number, cursor: number): number {
  if (count <= 0) return 0
  if (!Number.isFinite(cursor)) return 0
  return Math.min(count - 1, Math.max(0, Math.trunc(cursor)))
}

/**
 * Every open item in one list: queued comments by path and line, then test
 * gaps, then marks. Inputs are not touched; duplicate ids are dropped and the
 * result is capped so a pathological diff cannot stall the panel.
 */
export function buildQuickfix(input: QuickfixInput): QuickfixItem[] {
  const seen = new Set<string>()
  const keep = (item: QuickfixItem): boolean => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  }
  const byPath = new Map(input.files.map((file) => [file.path, file]))

  const comments = input.comments
    .filter((comment) => comment.status === "queued")
    .map<QuickfixItem>((comment) => ({
      id: `comment:${comment.id}`,
      kind: "comment",
      path: comment.path,
      line: comment.line,
      label: commentLabel(comment),
      severity: severityOf(comment),
    }))
    .filter(keep)
    .sort(compareItems)

  const gaps = input.gaps
    .map<QuickfixItem>((gap) => ({
      id: `test-gap:${gap.source}`,
      kind: "test-gap",
      path: gap.source,
      line: anchorLine(byPath.get(gap.source)),
      label: `missing test: ${gap.expectedTests[0] ?? "add one"}`,
    }))
    .filter(keep)
    .sort(compareItems)

  const marks = Object.keys(input.marks)
    .sort(compareText)
    .map<QuickfixItem>((key) => {
      const mark = input.marks[key]
      return {
        id: `mark:${key}`,
        kind: "mark",
        path: mark.path,
        line: Math.max(1, Math.trunc(mark.line)),
        label: `mark ${key}`,
      }
    })
    .filter(keep)

  return [...comments, ...gaps, ...marks].slice(0, MAX_QUICKFIX_ITEMS)
}

/** Smart-case substring over label and path: lowercase ignores case, uppercase does not. */
export function filterQuickfix(items: readonly QuickfixItem[], query: string): QuickfixItem[] {
  const needle = query.trim()
  if (needle.length === 0) return [...items]
  const sensitive = /[A-Z]/.test(needle)
  const target = sensitive ? needle : needle.toLowerCase()
  return items.filter((item) => {
    const haystack = `${item.label} ${item.path}`
    return (sensitive ? haystack : haystack.toLowerCase()).includes(target)
  })
}

export function nextItem(items: readonly QuickfixItem[], cursor: number): number {
  const count = items.length
  if (count === 0) return 0
  return (clampCursor(count, cursor) + 1) % count
}

export function prevItem(items: readonly QuickfixItem[], cursor: number): number {
  const count = items.length
  if (count === 0) return 0
  return (clampCursor(count, cursor) - 1 + count) % count
}

export function itemAt(items: readonly QuickfixItem[], index: number): QuickfixItem | null {
  if (!Number.isInteger(index)) return null
  return items[index] ?? null
}

export function quickfixSummary(items: readonly QuickfixItem[]): QuickfixSummary {
  let comments = 0
  let testGaps = 0
  let marks = 0
  for (const item of items) {
    if (item.kind === "comment") comments += 1
    else if (item.kind === "test-gap") testGaps += 1
    else marks += 1
  }
  return { total: items.length, comments, testGaps, marks }
}

/** The panel's rows. One place decides glyph, position and selection. */
export function quickfixRows(
  items: readonly QuickfixItem[],
  cursor: number,
  start: number,
  height: number,
): QuickfixRow[] {
  const visible = Math.max(0, Math.trunc(height))
  const from = Math.max(0, Math.trunc(start))
  const safeCursor = clampCursor(items.length, cursor)
  return items.slice(from, from + visible).map((item, offset) => ({
    index: from + offset,
    item,
    selected: from + offset === safeCursor,
    glyph: QUICKFIX_GLYPH[item.kind],
    where: `${item.path}:${item.line}`,
    label: item.label,
  }))
}
