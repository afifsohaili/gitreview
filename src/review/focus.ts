import type { FoldedRow } from "./model"

/**
 * One hunk and the rows that belong to it. `start..end` are inclusive indices
 * into the same row array that produced the block, so a window can be sliced
 * without rebuilding anything.
 */
export type FocusBlock = {
  start: number
  end: number
  header: string
  added: number
  removed: number
}

export type FocusBounds = { from: number; to: number }

export type FocusProgress = { done: number; total: number; percent: number }

export const FOCUS_CONTEXT = 3

/** Split the row list at every hunk row. A file with no hunks has no blocks. */
export function hunkBlocks(rows: readonly FoldedRow[]): FocusBlock[] {
  const blocks: FocusBlock[] = []
  let current: FocusBlock | null = null

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    if (row.kind === "hunk") {
      if (current) blocks.push(current)
      current = { start: index, end: index, header: row.header, added: 0, removed: 0 }
      continue
    }
    if (!current) current = { start: index, end: index, header: "", added: 0, removed: 0 }
    current.end = index
    if (row.kind === "line") {
      if (row.line.kind === "add") current.added++
      else if (row.line.kind === "del") current.removed++
    }
  }

  if (current) blocks.push(current)
  return blocks
}

/** Block indices whose identity is not in `seen`, in file order. */
export function focusQueue(rows: readonly FoldedRow[], seen: ReadonlySet<number>): number[] {
  const queue: number[] = []
  const blocks = hunkBlocks(rows)
  for (let index = 0; index < blocks.length; index++) if (!seen.has(index)) queue.push(index)
  return queue
}

export function focusProgress(blocks: readonly FocusBlock[], seen: ReadonlySet<number>): FocusProgress {
  let done = 0
  for (let index = 0; index < blocks.length; index++) if (seen.has(index)) done++
  const total = blocks.length
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) }
}

/**
 * The visible span for a block: `context` rows on each side, clamped to the row
 * range. The block itself is always whole. Context can show a neighbour's lines
 * without its header, which is what a reader wants; it can never cut the block.
 */
export function focusBounds(block: FocusBlock, context: number, length: number): FocusBounds {
  if (length <= 0) return { from: 0, to: -1 }
  const pad = Number.isFinite(context) ? Math.max(0, Math.floor(context)) : 0
  const from = Math.max(0, block.start - pad)
  const to = Math.min(length - 1, block.end + pad)
  return { from, to: Math.max(from, to) }
}

export function focusWindow(
  rows: readonly FoldedRow[],
  block: FocusBlock,
  context: number,
): FoldedRow[] {
  const { from, to } = focusBounds(block, context, rows.length)
  return to < from ? [] : rows.slice(from, to + 1)
}

/** The next queued block after `current`, wrapping. `null` when the queue is empty. */
export function nextFocus(queue: readonly number[], current: number): number | null {
  if (queue.length === 0) return null
  const at = queue.indexOf(current)
  if (at === -1) return queue.find((value) => value > current) ?? queue[0]
  return queue[(at + 1) % queue.length]
}

/** The queued block before `current`, wrapping. `null` when the queue is empty. */
export function previousFocus(queue: readonly number[], current: number): number | null {
  if (queue.length === 0) return null
  const at = queue.indexOf(current)
  if (at === -1) {
    for (let index = queue.length - 1; index >= 0; index--) {
      if (queue[index] < current) return queue[index]
    }
    return queue[queue.length - 1]
  }
  return queue[(at - 1 + queue.length) % queue.length]
}

/** Stable identity for a block: the hunk header plus the row it starts on. */
export function focusKey(block: FocusBlock): string {
  return `${block.header}\u0000${block.start}`
}

/**
 * The seen set after the cursor moved to `row`. A row inside `blockIndex` leaves
 * it untouched; a row outside marks the block seen. Returns the same set when
 * nothing changed, so a signal does not notify for no reason.
 */
export function focusLeave(
  blocks: readonly FocusBlock[],
  seen: ReadonlySet<number>,
  blockIndex: number,
  row: number,
): ReadonlySet<number> {
  const block = blocks[blockIndex]
  if (!block) return seen
  if (row >= block.start && row <= block.end) return seen
  if (seen.has(blockIndex)) return seen
  const next = new Set(seen)
  next.add(blockIndex)
  return next
}

/** Index of the block that owns a row, or -1 when the row is in no block. */
export function blockAt(blocks: readonly FocusBlock[], row: number): number {
  return blocks.findIndex((block) => row >= block.start && row <= block.end)
}
