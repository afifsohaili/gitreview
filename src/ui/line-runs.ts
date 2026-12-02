import type { Run } from "../highlight"
import type { Token, TokenKind } from "../syntax"

export type LineSegment = { text: string; changed: boolean; kind: TokenKind }

const KINDS: TokenKind[] = ["plain", "keyword", "string", "number", "comment", "type", "function", "punctuation"]

const KIND_INDEX: Record<TokenKind, number> = {
  plain: 0,
  keyword: 1,
  string: 2,
  number: 3,
  comment: 4,
  type: 5,
  function: 6,
  punctuation: 7,
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function composeLine(
  text: string,
  syntaxTokens: Token[] | null,
  changeRuns: Run[] | null,
  left: number,
  width: number,
): LineSegment[] {
  const length = text.length
  const from = clamp(Math.trunc(left), 0, length)
  const to = clamp(from + Math.max(0, Math.trunc(width)), from, length)
  if (to <= from) return []

  const kinds = new Uint8Array(length)
  if (syntaxTokens) {
    for (const token of syntaxTokens) {
      const start = clamp(Math.trunc(token.start), 0, length)
      const end = clamp(Math.trunc(token.end), start, length)
      const kind = KIND_INDEX[token.kind] ?? 0
      for (let index = start; index < end; index++) kinds[index] = kind
    }
  }

  const changed = new Uint8Array(length)
  if (changeRuns) {
    let offset = 0
    for (const run of changeRuns) {
      const start = offset
      const end = Math.min(length, offset + run.text.length)
      if (run.changed) for (let index = start; index < end; index++) changed[index] = 1
      offset += run.text.length
      if (offset >= length) break
    }
  }

  const segments: LineSegment[] = []
  let runStart = from
  for (let index = from + 1; index <= to; index++) {
    const atEnd = index === to
    const boundary =
      atEnd || changed[index] !== changed[runStart] || kinds[index] !== kinds[runStart]
    if (!boundary) continue
    segments.push({
      text: text.slice(runStart, index),
      changed: changed[runStart] === 1,
      kind: KINDS[kinds[runStart]],
    })
    runStart = index
  }

  return segments
}
