import type { Side } from "../types"
import { numberOf, sideOf, type FoldedRow, type LineRow } from "./model"

/**
 * A visual selection over diff lines. `start`/`end` are line numbers on one
 * side, ordered low to high however the cursor got there; `rows` holds the
 * line rows in render order, hunk headers and comment rows skipped.
 */
export type SelectionRange = {
  side: Side
  start: number
  end: number
  rows: LineRow[]
}

/**
 * Why a selection cannot become a comment. A comment lives on one side of one
 * hunk, so a span that mixes old and new lines, or crosses a hunk boundary,
 * has no single anchor to attach to.
 */
export type SelectionFailure =
  | { reason: "empty" }
  | { reason: "mixed-side"; sides: [Side, Side] }
  | { reason: "across-hunks" }

export function selectionRange(rows: readonly FoldedRow[], anchor: number, cursor: number): SelectionRange | null {
  if (rows.length === 0) return null
  const from = Math.max(0, Math.min(anchor, cursor))
  const to = Math.min(rows.length - 1, Math.max(anchor, cursor))

  const picked: LineRow[] = []
  for (let index = from; index <= to; index++) {
    const row = rows[index]
    if (row.kind === "line") picked.push(row)
  }
  if (picked.length === 0) return null

  const side = sideOf(picked[0].line)
  const numbers = picked.filter((row) => sideOf(row.line) === side).map((row) => numberOf(row.line))
  if (numbers.length === 0) return null

  return {
    side,
    start: Math.min(...numbers),
    end: Math.max(...numbers),
    rows: picked,
  }
}

export function validateSelection(rows: readonly FoldedRow[], range: SelectionRange | null): SelectionFailure | null {
  if (!range || range.rows.length === 0) return { reason: "empty" }

  const sides: Side[] = []
  for (const row of range.rows) {
    const side = sideOf(row.line)
    if (!sides.includes(side)) sides.push(side)
  }
  if (sides.length > 1) return { reason: "mixed-side", sides: [sides[0], sides[1]] }

  const first = rows.indexOf(range.rows[0])
  const last = rows.indexOf(range.rows[range.rows.length - 1])
  if (first < 0 || last < 0) return null
  for (let index = first + 1; index <= last; index++) {
    if (rows[index].kind === "hunk") return { reason: "across-hunks" }
  }
  return null
}

export function isSelected(row: FoldedRow, range: SelectionRange | null): boolean {
  if (!range || row.kind !== "line") return false
  if (sideOf(row.line) !== range.side) return false
  const number = numberOf(row.line)
  return number >= range.start && number <= range.end
}

export function rangeLoc(range: SelectionRange): string {
  return range.start === range.end ? String(range.start) : `${range.start}-${range.end}`
}
