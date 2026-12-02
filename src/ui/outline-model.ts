import type { FoldedRow } from "../review/model"

export const OUTLINE_LIMIT = 200
export const OUTLINE_COLUMN_WIDTH = 10
export const OUTLINE_MIN_WIDTH = 100

/** The column only fits beside the tree and body: a wide terminal and no split. */
export function outlineVisible(terminalWidth: number, split: boolean): boolean {
  return !split && Number.isFinite(terminalWidth) && terminalWidth >= OUTLINE_MIN_WIDTH
}

export type OutlineEntry = {
  index: number
  header: string
  start: number
  end: number
  added: number
  removed: number
  comments: number
  functionName: string
}

export type OutlineCellKind = "change" | "comment" | "both" | "empty"

export type OutlineCell = {
  cell: number
  kind: OutlineCellKind
  index: number
}

export type OutlinePanelProps = {
  entries: OutlineEntry[]
  totalRows: number
  height: number
  activeIndex: number
  width: number
}

export type OutlineRow = {
  cell: number
  kind: OutlineCellKind
  glyph: string
  active: boolean
  marker: string
  padding: string
  text: string
}

export const OUTLINE_GLYPHS: Record<OutlineCellKind, string> = {
  change: "│",
  comment: "•",
  both: "┃",
  empty: " ",
}

function functionNameOf(header: string): string {
  const marker = header.indexOf("@@", header.startsWith("@@") ? 2 : 0)
  if (marker < 0) return ""
  return header.slice(marker + 2).trim()
}

/** One entry per hunk: where it sits in the rendered rows and what it holds. */
export function outlineRows(rows: readonly FoldedRow[]): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  let current: OutlineEntry | null = null

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    if (row.kind === "hunk") {
      if (current) {
        entries.push(current)
        current = null
        if (entries.length >= OUTLINE_LIMIT) break
      }
      current = {
        index: entries.length,
        header: row.header,
        start: index,
        end: index,
        added: 0,
        removed: 0,
        comments: 0,
        functionName: functionNameOf(row.header),
      }
      continue
    }
    if (!current) continue
    current.end = index
    if (row.kind === "line") {
      if (row.line.kind === "add") current.added++
      else if (row.line.kind === "del") current.removed++
    } else if (row.kind === "comment") {
      current.comments++
    }
  }

  if (current) entries.push(current)
  return entries
}

/** Row -> outline cell, so every row lands in exactly one cell. */
export function outlineScale(totalRows: number, height: number): number[] {
  const total = Math.floor(totalRows)
  const cells = Math.floor(height)
  if (!(total > 0) || !(cells > 0)) return []
  const scale = new Array<number>(total)
  for (let row = 0; row < total; row++) {
    scale[row] = Math.min(cells - 1, Math.floor((row * cells) / total))
  }
  return scale
}

function cellFirstRow(cell: number, total: number, height: number): number {
  return Math.ceil((cell * total) / height)
}

/**
 * Fixed-height map for the panel. A cell is a change when a hunk with added or
 * removed lines overlaps it, a comment when a hunk carrying comments does, and
 * both when one cell sees each. `index` names the entry with the most rows in
 * the cell, so a click has one hunk to jump to.
 */
export function outlineCells(entries: OutlineEntry[], totalRows: number, height: number): OutlineCell[] {
  const cells = Math.floor(height)
  if (!(cells > 0)) return []
  const total = Math.max(0, Math.floor(totalRows))
  const out: OutlineCell[] = []

  for (let cell = 0; cell < cells; cell++) {
    const first = cellFirstRow(cell, total, cells)
    const last = cellFirstRow(cell + 1, total, cells) - 1
    let change = false
    let comment = false
    let best: OutlineEntry | null = null
    let bestOverlap = 0

    for (const item of entries) {
      const overlap = Math.min(item.end, last) - Math.max(item.start, first) + 1
      if (overlap <= 0) continue
      if (item.added + item.removed > 0) change = true
      if (item.comments > 0) comment = true
      if (overlap > bestOverlap || (overlap === bestOverlap && best !== null && item.index < best.index)) {
        best = item
        bestOverlap = overlap
      }
    }

    const kind: OutlineCellKind = change && comment ? "both" : change ? "change" : comment ? "comment" : "empty"
    out.push({ cell, kind, index: best ? best.index : -1 })
  }

  return out
}

function distanceTo(entry: OutlineEntry, row: number): number {
  if (row < entry.start) return entry.start - row
  if (row > entry.end) return row - entry.end
  return 0
}

/** The hunk a click or a jump lands on. Ties go to the earlier entry. */
export function nearestEntry(entries: OutlineEntry[], row: number): OutlineEntry | null {
  if (entries.length === 0) return null
  const target = Math.floor(row)
  let best = entries[0]
  let bestDistance = distanceTo(best, target)

  for (const item of entries) {
    if (target >= item.start && target <= item.end) return item
    const distance = distanceTo(item, target)
    if (distance < bestDistance || (distance === bestDistance && item.index < best.index)) {
      best = item
      bestDistance = distance
    }
  }

  return best
}

export function entriesWithComments(entries: OutlineEntry[]): OutlineEntry[] {
  return entries.filter((entry) => entry.comments > 0)
}

/** The rows the panel paints, shared with the tests so they cannot drift. */
export function outlineModel(props: OutlinePanelProps): OutlineRow[] {
  const cells = outlineCells(props.entries, props.totalRows, props.height)
  const scale = outlineScale(props.totalRows, props.height)
  const activeEntry = props.entries.find((entry) => entry.index === props.activeIndex)
  const activeCell = activeEntry ? (scale[activeEntry.start] ?? -1) : -1
  const raw = Math.floor(props.width)
  const width = Number.isFinite(raw) ? Math.max(0, raw) : 0

  return cells.map((cell) => {
    const glyph = OUTLINE_GLYPHS[cell.kind]
    const active = cell.cell === activeCell
    const marker = width >= 2 ? (active ? "▸" : " ") : ""
    const padding = " ".repeat(Math.max(0, width - marker.length - glyph.length))
    const text = `${marker}${glyph}${padding}`.slice(0, width)
    return { cell: cell.cell, kind: cell.kind, glyph, active, marker, padding, text }
  })
}
