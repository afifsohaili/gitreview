import type { Run } from "./highlight"

/** A window of `width` characters starting at `left`, for horizontal scrolling. */
export function sliceText(text: string, left: number, width: number): string {
  if (left <= 0 && text.length <= width) return text
  return text.slice(Math.max(0, left), Math.max(0, left) + Math.max(0, width))
}

/** The same window over word-level runs, so highlighting survives a scroll. */
export function sliceRuns(runs: Run[], left: number, width: number): Run[] {
  const from = Math.max(0, left)
  const to = from + Math.max(0, width)
  const out: Run[] = []
  let column = 0

  for (const run of runs) {
    const start = Math.max(0, from - column)
    const end = Math.min(run.text.length, to - column)
    if (end > start) out.push({ text: run.text.slice(start, end), changed: run.changed })
    column += run.text.length
    if (column >= to) break
  }

  return out
}
