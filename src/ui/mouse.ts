import type { FoldedRow } from "../review/model"
import type { TreeRow } from "../tree"
import type { SplitRow } from "./view"

export type HitKind = "tree" | "line" | "hunk" | "comment" | "footer"
export type Hit = { kind: HitKind; row?: number }

export type HitTestInput = {
  x: number
  y: number
  treeWidth: number
  top: number
  rows: readonly FoldedRow[]
  treeTop?: number
  contentTop?: number
  height?: number
}

/**
 * Maps a terminal cell to a region. The tree and the diff share the first screen
 * row; `contentTop` skips the border and `height` is the number of diff rows the
 * viewport shows. A click on the border or below the viewport is the footer.
 */
export function hitTest(input: HitTestInput): Hit {
  const contentTop = input.contentTop ?? 1
  const height = input.height ?? Math.max(0, input.rows.length - input.top)
  if (input.y < contentTop || input.y >= contentTop + height) return { kind: "footer" }
  const local = input.y - contentTop
  if (input.x < input.treeWidth) return { kind: "tree", row: (input.treeTop ?? 0) + local }
  const row = input.top + local
  const kind = input.rows[row]?.kind
  if (kind === "hunk" || kind === "comment") return { kind, row }
  return { kind: "line", row }
}

export type SplitHitInput = MouseView

/**
 * Side by side collapses a del and the add that replaces it into one screen
 * row, so the visible index is a split index and the returned row is the model
 * row under the pointer's half of the divider.
 */
export function hitTestSplit(input: SplitHitInput): Hit {
  const list = input.split
  if (!list) return hitTest(input)
  const contentTop = input.contentTop ?? 1
  const start = input.splitStart ?? 0
  const height = input.height ?? Math.max(0, list.length - start)
  if (input.y < contentTop || input.y >= contentTop + height) return { kind: "footer" }
  const local = input.y - contentTop
  if (input.x < input.treeWidth) return { kind: "tree", row: (input.treeTop ?? 0) + local }
  const row = list[start + local]
  if (!row) return { kind: "line", row: input.top + local }
  if (row.kind === "hunk") return { kind: "hunk", row: row.row }
  if (row.kind === "comment") return { kind: "comment", row: row.row }
  if (row.kind === "fold") return { kind: "line", row: row.row }
  const leftWidth = input.splitLeftWidth ?? 0
  const localX = input.x - input.treeWidth - 1
  const cell = localX <= leftWidth ? (row.left ?? row.right) : (row.right ?? row.left)
  return { kind: "line", row: cell?.row ?? input.top + local }
}

export function wheelDelta(direction: string, lines = 3): number {
  if (direction === "up") return -Math.abs(lines)
  if (direction === "down") return Math.abs(lines)
  return 0
}

export type DragRange = { from: number; to: number }

export function rangeFromDrag(anchor: number, current: number): DragRange {
  return anchor <= current ? { from: anchor, to: current } : { from: current, to: anchor }
}

export type MouseInput = {
  type: string
  x: number
  y: number
  button?: number
  scroll?: { direction: string; delta?: number }
}

export type MouseView = HitTestInput & {
  tree: readonly TreeRow[]
  treeTop?: number
  lines?: number
  anchor?: number | null
  split?: readonly SplitRow[]
  splitStart?: number
  splitLeftWidth?: number
}

export type MouseActions = {
  onRow: (row: number) => void
  onFile: (path: string) => void
  onScroll: (delta: number) => void
  onSelect?: (anchor: number, row: number) => void
  onEnd?: () => void
}

/**
 * Builds the event function the TUI calls. It keeps no state: the drag anchor
 * lives in the caller's view, so a re-render never loses it.
 */
export function mouseHandler(actions: MouseActions): (event: MouseInput, view: MouseView) => void {
  return (event, view) => {
    if (event.type === "scroll") {
      const direction = event.scroll?.direction ?? ""
      const lines = event.scroll?.delta ?? view.lines ?? 3
      actions.onScroll(wheelDelta(direction, lines))
      return
    }
    if (event.type === "up" || event.type === "drag-end") {
      actions.onEnd?.()
      return
    }
    const hit = view.split
      ? hitTestSplit({ ...view, x: event.x, y: event.y })
      : hitTest({ ...view, x: event.x, y: event.y })
    if (hit.kind === "footer" || hit.row === undefined) return
    if (event.type === "down") {
      if (event.button !== undefined && event.button !== 0) return
      if (hit.kind === "tree") {
        const row = view.tree[hit.row - (view.treeTop ?? 0)]
        if (row?.kind === "file") actions.onFile(row.file.path)
        return
      }
      actions.onRow(hit.row)
      return
    }
    if (event.type === "drag") {
      if (event.button !== undefined && event.button !== 0) return
      if (hit.kind === "tree" || view.anchor === null || view.anchor === undefined) return
      actions.onSelect?.(view.anchor, hit.row)
    }
  }
}
