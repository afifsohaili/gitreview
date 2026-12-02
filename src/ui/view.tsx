import { For, Show } from "solid-js"
import type { DiffLine } from "../types"
import type { Comment } from "../comments"
import type { FoldedRow, LineRow } from "../review/model"
import { C } from "./theme"
import { Span } from "./components"

export const MIN_COLUMN = 8
export const DIVIDER = "│"
export const GUTTER_WIDTH = 7
export const WRAP_LIMIT = 8
const TAB_STOP = 4

function codePointWidth(code: number): number {
  if (code === 0) return 0
  if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0
  if (code >= 0x0300 && code <= 0x036f) return 0
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f64f) ||
    (code >= 0x1f900 && code <= 0x1f9ff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2
  }
  return 1
}

/** Terminal columns, not UTF-16 units. Wide CJK and emoji count twice. */
export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += codePointWidth(char.codePointAt(0) ?? 0)
  return width
}

function fitText(text: string, width: number): string {
  if (width <= 0) return ""
  let out = ""
  let used = 0
  for (const char of text) {
    const next = codePointWidth(char.codePointAt(0) ?? 0)
    if (used + next > width) break
    out += char
    used += next
  }
  return out + " ".repeat(Math.max(0, width - used))
}

function expandTabs(text: string, tabWidth: number): string {
  let out = ""
  let column = 0
  for (const char of text) {
    if (char === "\t") {
      const spaces = tabWidth - (column % tabWidth)
      out += " ".repeat(spaces)
      column += spaces
      continue
    }
    out += char
    column += codePointWidth(char.codePointAt(0) ?? 0)
  }
  return out
}

function charsFor(text: string, budget: number): number {
  let used = 0
  let index = 0
  for (const char of text) {
    const next = codePointWidth(char.codePointAt(0) ?? 0)
    if (used + next > budget) break
    used += next
    index += char.length
  }
  return index
}

function truncateWithEllipsis(text: string, width: number): string {
  if (displayWidth(text) + 1 <= width) return `${text}…`
  const room = Math.max(0, width - 1)
  return `${text.slice(0, charsFor(text, room))}…`
}

/**
 * Wraps one diff line into at most WRAP_LIMIT rows. Continuation rows repeat the
 * original leading indent so wrapped code stays aligned. Tabs are expanded
 * before measuring, so the returned rows contain no tab characters.
 */
export function wrapLine(text: string, width: number, tabWidth: number): string[] {
  const limit = Math.floor(width)
  if (limit <= 0) return []
  const tab = Math.min(8, Math.max(1, Math.floor(tabWidth) || 1))
  const expanded = expandTabs(text, tab)
  if (expanded === "") return [""]

  const indent = /^ */.exec(expanded)?.[0] ?? ""
  const prefix = displayWidth(indent) < limit ? indent : ""
  const out: string[] = []
  let rest = expanded
  let prefixWidth = 0

  while (rest.length > 0) {
    const budget = limit - prefixWidth
    if (budget <= 0) break
    const take = charsFor(rest, budget)
    if (take <= 0) break
    const window = rest.slice(0, take)
    const space = window.lastIndexOf(" ")
    const breakable = take < rest.length && space > 0 && window.slice(0, space).trim().length > 0
    const end = breakable ? space : take
    const piece = rest.slice(0, end)
    out.push(out.length === 0 ? piece : prefix + piece)
    rest = rest.slice(end).replace(/^ +/, "")
    prefixWidth = displayWidth(prefix)
    if (out.length >= WRAP_LIMIT) break
  }

  if (rest.length > 0 && out.length > 0) {
    out[out.length - 1] = truncateWithEllipsis(out[out.length - 1], limit)
  }
  return out
}

/** Tabs, trailing spaces and the end of line, made visible without changing the text. */
export function visibleWhitespace(text: string): string {
  const trailing = / *$/.exec(text)?.[0].length ?? 0
  const body = text.slice(0, text.length - trailing)
  let out = ""
  let column = 0
  for (const char of body) {
    if (char === "\t") {
      const spaces = TAB_STOP - (column % TAB_STOP)
      out += `→${" ".repeat(spaces - 1)}`
      column += spaces
      continue
    }
    out += char
    column += codePointWidth(char.codePointAt(0) ?? 0)
  }
  return `${out}${"·".repeat(trailing)}¶`
}

export type Pair = { left: DiffLine | null; right: DiffLine | null }

type PairIndex = { left: number | null; right: number | null }

function pairIndexes(lines: DiffLine[]): PairIndex[] {
  const out: PairIndex[] = []
  let index = 0
  while (index < lines.length) {
    const kind = lines[index].kind
    if (kind === "context") {
      out.push({ left: index, right: index })
      index++
      continue
    }
    if (kind === "add") {
      while (index < lines.length && lines[index].kind === "add") {
        out.push({ left: null, right: index })
        index++
      }
      continue
    }
    const deleted: number[] = []
    while (index < lines.length && lines[index].kind === "del") {
      deleted.push(index)
      index++
    }
    const added: number[] = []
    while (index < lines.length && lines[index].kind === "add") {
      added.push(index)
      index++
    }
    const height = Math.max(deleted.length, added.length)
    for (let at = 0; at < height; at++) {
      out.push({ left: deleted[at] ?? null, right: added[at] ?? null })
    }
  }
  return out
}

/** Deletions pair with the additions that follow, index by index. */
export function pairLines(lines: DiffLine[]): Pair[] {
  return pairIndexes(lines).map((pair) => ({
    left: pair.left === null ? null : lines[pair.left],
    right: pair.right === null ? null : lines[pair.right],
  }))
}

export type ColumnWidths = { leftWidth: number; rightWidth: number; divider: string }

export function columnWidths(width: number): ColumnWidths {
  const total = Math.max(0, Math.floor(width))
  const available = Math.max(0, total - 1)
  let leftWidth = Math.floor(available / 2)
  let rightWidth = available - leftWidth
  if (leftWidth < MIN_COLUMN) {
    leftWidth = MIN_COLUMN
    rightWidth = Math.max(MIN_COLUMN, available - leftWidth)
  } else if (rightWidth < MIN_COLUMN) {
    rightWidth = MIN_COLUMN
    leftWidth = Math.max(MIN_COLUMN, available - rightWidth)
  }
  return { leftWidth, rightWidth, divider: DIVIDER }
}

function gutter(line: DiffLine | null, side: "old" | "new", first: boolean): string {
  const number = line === null ? null : side === "old" ? line.oldNo : line.newNo
  const mark = line === null ? " " : side === "old" ? (line.kind === "del" ? "-" : " ") : line.kind === "add" ? "+" : " "
  return `${first ? String(number ?? "").padStart(4) : "    "} ${mark} `
}

function cell(line: DiffLine | null, side: "old" | "new", text: string, width: number, first: boolean): string {
  return gutter(line, side, first) + fitText(text, Math.max(1, width - GUTTER_WIDTH))
}

export type SideBySideLayout = ColumnWidths & { left: string; right: string }

export function sideBySide(left: DiffLine | null, right: DiffLine | null, width: number): SideBySideLayout {
  const widths = columnWidths(width)
  return {
    ...widths,
    left: cell(left, "old", left?.text ?? "", widths.leftWidth, true),
    right: cell(right, "new", right?.text ?? "", widths.rightWidth, true),
  }
}

export type SplitCell = { line: DiffLine; row: number }
export type SplitRow =
  | { kind: "hunk"; header: string; row: number }
  | { kind: "comment"; comment: Comment; row: number }
  | { kind: "fold"; hidden: number; row: number }
  | { kind: "pair"; left: SplitCell | null; right: SplitCell | null }

/** Pairs the model's rows without losing the row indexes the cursor uses. */
export function splitRows(rows: readonly FoldedRow[]): SplitRow[] {
  const out: SplitRow[] = []
  let index = 0
  while (index < rows.length) {
    const row = rows[index]
    if (row.kind === "hunk") {
      out.push({ kind: "hunk", header: row.header, row: index })
      index++
      continue
    }
    if (row.kind === "comment") {
      out.push({ kind: "comment", comment: row.comment, row: index })
      index++
      continue
    }
    if (row.kind === "fold") {
      out.push({ kind: "fold", hidden: row.hidden, row: index })
      index++
      continue
    }
    const block: number[] = []
    while (index < rows.length && rows[index].kind === "line") {
      block.push(index)
      index++
    }
    const lines = block.map((at) => (rows[at] as LineRow).line)
    for (const pair of pairIndexes(lines)) {
      out.push({
        kind: "pair",
        left: pair.left === null ? null : { line: lines[pair.left], row: block[pair.left] },
        right: pair.right === null ? null : { line: lines[pair.right], row: block[pair.right] },
      })
    }
  }
  return out
}

function colour(line: DiffLine | null): string {
  if (!line) return C.dim
  if (line.kind === "add") return C.add
  if (line.kind === "del") return C.del
  return C.text
}

function background(line: DiffLine | null): string | undefined {
  if (!line) return undefined
  return line.kind === "add" ? C.addBg : line.kind === "del" ? C.delBg : undefined
}

function wrappedCells(
  left: DiffLine | null,
  right: DiffLine | null,
  width: number,
  tabWidth: number,
): { left: string; divider: string; right: string }[] {
  const widths = columnWidths(width)
  const leftRoom = Math.max(1, widths.leftWidth - GUTTER_WIDTH)
  const rightRoom = Math.max(1, widths.rightWidth - GUTTER_WIDTH)
  const leftPieces = left ? wrapLine(left.text, leftRoom, tabWidth) : [""]
  const rightPieces = right ? wrapLine(right.text, rightRoom, tabWidth) : [""]
  const height = Math.max(leftPieces.length, rightPieces.length)
  return Array.from({ length: height }, (_value, index) => ({
    left: cell(left, "old", leftPieces[index] ?? "", widths.leftWidth, index === 0),
    divider: widths.divider,
    right: cell(right, "new", rightPieces[index] ?? "", widths.rightWidth, index === 0),
  }))
}

export function SideBySideView(props: {
  rows: SplitRow[]
  selected: number
  width: number
  wrap?: boolean
  tabWidth?: number
}) {
  const tabWidth = () => props.tabWidth ?? TAB_STOP
  return (
    <For each={props.rows}>
      {(row) => {
        if (row.kind === "hunk") {
          return (
            <text wrapMode="none" fg={row.row === props.selected ? C.accent : C.hunk} bg={C.hunkBg}>
              {row.header}
            </text>
          )
        }
        if (row.kind === "comment") {
          return (
            <text wrapMode="none" bg={row.row === props.selected ? C.selected : undefined}>
              <Span fg={C.dim}>{"      "}</Span>
              <Span fg={C.comment}>{row.comment.note}</Span>
            </text>
          )
        }
        if (row.kind === "fold") {
          return (
            <text wrapMode="none" bg={row.row === props.selected ? C.selected : undefined}>
              <Span fg={C.dim}>{"      "}</Span>
              <Span fg={C.muted}>
                {`⋯ ${row.hidden} hidden line${row.hidden === 1 ? "" : "s"}`}
              </Span>
            </text>
          )
        }
        const selected = row.left?.row === props.selected || row.right?.row === props.selected
        return (
          <Show
            when={props.wrap}
            fallback={
              <text wrapMode="none" bg={selected ? C.selected : undefined}>
                <Span fg={colour(row.left?.line ?? null)} bg={background(row.left?.line ?? null)}>
                  {sideBySide(row.left?.line ?? null, row.right?.line ?? null, props.width).left}
                </Span>
                <Span fg={C.dim}>{DIVIDER}</Span>
                <Span fg={colour(row.right?.line ?? null)} bg={background(row.right?.line ?? null)}>
                  {sideBySide(row.left?.line ?? null, row.right?.line ?? null, props.width).right}
                </Span>
              </text>
            }
          >
            <For each={wrappedCells(row.left?.line ?? null, row.right?.line ?? null, props.width, tabWidth())}>
              {(piece) => (
                <text wrapMode="none" bg={selected ? C.selected : undefined}>
                  <Span fg={colour(row.left?.line ?? null)} bg={background(row.left?.line ?? null)}>
                    {piece.left}
                  </Span>
                  <Span fg={C.dim}>{piece.divider}</Span>
                  <Span fg={colour(row.right?.line ?? null)} bg={background(row.right?.line ?? null)}>
                    {piece.right}
                  </Span>
                </text>
              )}
            </For>
          </Show>
        )
      }}
    </For>
  )
}
