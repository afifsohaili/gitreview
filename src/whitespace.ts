import type { DiffFile, DiffLine, Hunk } from "./types"
import { sliceText } from "./text"

/** How much whitespace the reader wants drawn. `off` keeps the raw line. */
export type WhitespaceMode = "off" | "trailing" | "all"

export type WhitespaceModeParse =
  | { ok: true; mode: WhitespaceMode }
  | { ok: false; code: "invalid-mode"; error: string }

/** `:whitespace` with no argument means `all`; anything else is a typed error. */
export function parseWhitespaceMode(input: string): WhitespaceModeParse {
  const wanted = input.trim().toLowerCase()
  if (wanted.length === 0) return { ok: true, mode: "all" }
  if (wanted === "off" || wanted === "trailing" || wanted === "all") {
    return { ok: true, mode: wanted }
  }
  return {
    ok: false,
    code: "invalid-mode",
    error: `whitespace: expected all, trailing or off, got ${JSON.stringify(input)}; try :whitespace all`,
  }
}

/** What `visibleWhitespace` paints. `ascii` swaps in `.`, `>`, `$`. */
export type WhitespaceMarks = {
  trailing?: boolean
  tabs?: boolean
  eol?: boolean
  ascii?: boolean
  tabWidth?: number
}

const TAB_WIDTH = 4
const UNICODE_MARKS = { space: "·", tab: "→", eol: "¶" } as const
const ASCII_MARKS = { space: ".", tab: ">", eol: "$" } as const

/** Tab widths outside 1-8 are a config typo, so they fall back to four. */
function normalizeTabWidth(tabWidth: number): number {
  if (!Number.isFinite(tabWidth)) return TAB_WIDTH
  const width = Math.floor(tabWidth)
  return width >= 1 && width <= 8 ? width : TAB_WIDTH
}

function isWide(code: number): boolean {
  return (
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
  )
}

/** Terminal columns for one code point, so tabs line up after CJK and emoji. */
function charWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if (code === 0) return 0
  if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0
  if (code >= 0x0300 && code <= 0x036f) return 0
  return isWide(code) ? 2 : 1
}

/** Tabs as spaces, aligned against `startColumn`; a tab never emits fewer than one space. */
export function expandTabs(text: string, tabWidth: number, startColumn = 0): string {
  const width = normalizeTabWidth(tabWidth)
  const start = Number.isFinite(startColumn) ? Math.max(0, Math.floor(startColumn)) : 0
  let column = start
  let out = ""
  for (const char of text) {
    if (char === "\t") {
      const spaces = width - (column % width)
      out += " ".repeat(spaces)
      column += spaces
      continue
    }
    out += char
    column += charWidth(char)
  }
  return out
}

/** Display width of a line with its tabs expanded, for scroll and wrap math. */
export function renderWidth(text: string, tabWidth: number): number {
  const width = normalizeTabWidth(tabWidth)
  let column = 0
  for (const char of text) {
    if (char === "\t") {
      column += width - (column % width)
      continue
    }
    column += charWidth(char)
  }
  return column
}

/**
 * Whitespace made visible without touching code. `trailing` marks only the
 * spaces at the end of the line; `tabs` replaces a tab with an arrow plus
 * padding so the next character keeps its column; `eol` appends the end mark.
 */
export function visibleWhitespace(text: string, marks: WhitespaceMarks = {}): string {
  const glyphs = marks.ascii ? ASCII_MARKS : UNICODE_MARKS
  const width = normalizeTabWidth(marks.tabWidth ?? TAB_WIDTH)
  const body = text.endsWith("\r") ? text.slice(0, -1) : text
  const trailingRun = marks.trailing ? / +$/.exec(body) : null
  const trailingStart = trailingRun ? body.length - trailingRun[0].length : body.length
  let out = ""
  let column = 0
  let index = 0
  for (const char of body) {
    if (char === "\t") {
      const spaces = width - (column % width)
      out += marks.tabs ? glyphs.tab + " ".repeat(Math.max(0, spaces - 1)) : char
      column += spaces
    } else if (char === " " && index >= trailingStart) {
      out += glyphs.space
      column += 1
    } else {
      out += char
      column += charWidth(char)
    }
    index += char.length
  }
  return marks.eol ? out + glyphs.eol : out
}

/**
 * The exact text a `LineView` paints. Marks are applied after the scroll slice
 * so a tab is drawn where the reader can see it, and `off` is the plain slice.
 */
export function lineWhitespaceText(
  text: string,
  left: number,
  width: number,
  mode: WhitespaceMode,
  ascii: boolean,
): string {
  const slice = sliceText(text, left, width)
  if (mode === "off") return slice
  return visibleWhitespace(slice, {
    trailing: mode === "all" || mode === "trailing",
    tabs: mode === "all",
    eol: false,
    ascii,
  })
}

/** Spaces and tabs at the end of a line, which a reviewer cannot see. */
export function stripTrailing(text: string): string {
  return text.replace(/[ \t]+$/, "")
}

/** CRLF and lone CR both become LF, so a line comparison is about content. */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, "\n")
}

function collapseWhitespace(text: string): string {
  return normalizeEol(text).replace(/\s+/g, " ").trim()
}

/** True when two lines differ only in the amount or kind of whitespace. */
export function sameIgnoringWhitespace(a: string, b: string): boolean {
  return collapseWhitespace(a) === collapseWhitespace(b)
}

/** True when a del/add pair is a real difference of content, not layout. */
export function whitespaceOnlyChange(a: string, b: string): boolean {
  return a !== b && sameIgnoringWhitespace(a, b)
}

function copyLine(line: DiffLine): DiffLine {
  return { ...line }
}

function collapseBlock(deleted: DiffLine[], added: DiffLine[]): DiffLine[] {
  if (added.length === 0) return deleted.map(copyLine)
  const collapses = deleted.some((line, index) => {
    const counterpart = added[index]
    return counterpart !== undefined && whitespaceOnlyChange(line.text, counterpart.text)
  })
  if (!collapses) return [...deleted.map(copyLine), ...added.map(copyLine)]

  const out: DiffLine[] = []
  const pairs = Math.max(deleted.length, added.length)
  for (let index = 0; index < pairs; index++) {
    const before = deleted[index]
    const after = added[index]
    if (before && after && whitespaceOnlyChange(before.text, after.text)) {
      out.push({ kind: "context", text: after.text, oldNo: before.oldNo, newNo: after.newNo })
      continue
    }
    if (before) out.push(copyLine(before))
    if (after) out.push(copyLine(after))
  }
  return out
}

function collapseLines(lines: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = []
  let index = 0
  while (index < lines.length) {
    if (lines[index].kind !== "del") {
      out.push(copyLine(lines[index]))
      index++
      continue
    }
    const delStart = index
    while (index < lines.length && lines[index].kind === "del") index++
    const delEnd = index
    while (index < lines.length && lines[index].kind === "add") index++
    out.push(...collapseBlock(lines.slice(delStart, delEnd), lines.slice(delEnd, index)))
  }
  return out
}

function collapseHunk(hunk: Hunk): Hunk {
  return { ...hunk, lines: collapseLines(hunk.lines) }
}

/**
 * Turn whitespace-only del/add pairs into context lines so a reindent stops
 * looking like a change. Line numbers, counts and hunk headers are untouched;
 * the input array and its files are never mutated.
 */
export function ignoreWhitespaceFilter(files: DiffFile[]): DiffFile[] {
  return files.map((file) => ({ ...file, hunks: file.hunks.map(collapseHunk) }))
}
