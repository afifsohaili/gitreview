import { describe, expect, it } from "bun:test"
import { ensureSolidTransformPlugin } from "@opentui/solid/bun-plugin"
import {
  hitTest,
  hitTestSplit,
  mouseHandler,
  rangeFromDrag,
  wheelDelta,
  type MouseView,
} from "../src/ui/mouse"
import type { Row } from "../src/review/model"
import type { TreeRow } from "../src/tree"
import type { DiffLine, LineKind } from "../src/types"

// `bun test` runs before bunfig's preload plugin in this version, so the Solid
// JSX transform is registered here before the .tsx module is loaded.
ensureSolidTransformPlugin()
const { columnWidths, displayWidth, pairLines, sideBySide, splitRows, visibleWhitespace, wrapLine } =
  await import("../src/ui/view")

const line = (kind: LineKind, text: string, oldNo: number | null, newNo: number | null): DiffLine => ({
  kind,
  text,
  oldNo,
  newNo,
})

const lineRow = (value: DiffLine): Row => ({ kind: "line", line: value, runs: null, comments: [] })

const commentRow: Row = {
  kind: "comment",
  comment: {
    id: "c1",
    path: "src/a.ts",
    side: "new",
    line: 1,
    quote: "a",
    note: "note",
    status: "queued",
  },
}

const hunkRow: Row = { kind: "hunk", header: "@@ -1,2 +1,2 @@" }

const treeFile = (path: string): TreeRow => ({
  kind: "file",
  depth: 0,
  file: {
    path,
    oldPath: path,
    status: "modified",
    additions: 1,
    deletions: 1,
    binary: false,
    hunks: [],
  },
})

describe("pairLines", () => {
  it("pairs deletions with additions index by index", () => {
    const lines = [
      line("del", "old a", 1, null),
      line("del", "old b", 2, null),
      line("add", "new a", null, 1),
      line("add", "new b", null, 2),
    ]
    const pairs = pairLines(lines)
    expect(pairs).toHaveLength(2)
    expect(pairs[0].left?.text).toBe("old a")
    expect(pairs[0].right?.text).toBe("new a")
    expect(pairs[1].left?.text).toBe("old b")
    expect(pairs[1].right?.text).toBe("new b")
  })

  it("leaves extra deletions one-sided", () => {
    const lines = [line("del", "old a", 1, null), line("del", "old b", 2, null), line("add", "new", null, 1)]
    const pairs = pairLines(lines)
    expect(pairs).toHaveLength(2)
    expect(pairs[1].left?.text).toBe("old b")
    expect(pairs[1].right).toBeNull()
  })

  it("leaves extra additions one-sided", () => {
    const lines = [line("del", "old", 1, null), line("add", "new a", null, 1), line("add", "new b", null, 2)]
    const pairs = pairLines(lines)
    expect(pairs).toHaveLength(2)
    expect(pairs[1].left).toBeNull()
    expect(pairs[1].right?.text).toBe("new b")
  })

  it("keeps mixed context on both sides", () => {
    const lines = [
      line("context", "same", 1, 1),
      line("del", "old", 2, null),
      line("add", "new", null, 2),
      line("context", "after", 3, 3),
    ]
    const pairs = pairLines(lines)
    expect(pairs.map((pair) => pair.left?.text ?? null)).toEqual(["same", "old", "after"])
    expect(pairs.map((pair) => pair.right?.text ?? null)).toEqual(["same", "new", "after"])
  })

  it("returns nothing for an empty run", () => {
    expect(pairLines([])).toEqual([])
  })
})

describe("sideBySide", () => {
  it("splits 80 columns into two cells and a divider", () => {
    const layout = sideBySide(line("context", "left", 1, 1), line("context", "right", 1, 1), 80)
    expect(layout.leftWidth).toBe(39)
    expect(layout.rightWidth).toBe(40)
    expect(displayWidth(layout.left + layout.divider + layout.right)).toBe(80)
  })

  it("handles an odd width without losing a column", () => {
    const odd = sideBySide(null, null, 81)
    expect(odd.leftWidth).toBe(40)
    expect(odd.rightWidth).toBe(40)
    expect(displayWidth(odd.left + odd.divider + odd.right)).toBe(81)
    const wide = sideBySide(null, null, 120)
    expect(wide.leftWidth).toBe(59)
    expect(wide.rightWidth).toBe(60)
    expect(displayWidth(wide.left + wide.divider + wide.right)).toBe(120)
  })

  it("keeps the minimum column on a narrow terminal", () => {
    const widths = columnWidths(10)
    expect(widths.leftWidth).toBe(8)
    expect(widths.rightWidth).toBe(8)
    const layout = sideBySide(null, null, 10)
    expect(displayWidth(layout.left + layout.divider + layout.right)).toBe(17)
  })

  it("counts wide characters as two columns", () => {
    const layout = sideBySide(line("context", "日本語", 1, 1), null, 40)
    expect(layout.left).toContain("日本語")
    expect(displayWidth(layout.left)).toBe(19)
    expect(displayWidth(layout.right)).toBe(20)
  })
})

describe("wrapLine", () => {
  it("leaves a line that fits untouched", () => {
    expect(wrapLine("hello world", 11, 4)).toEqual(["hello world"])
  })

  it("wraps at the last space inside the width", () => {
    expect(wrapLine("hello world", 5, 4)).toEqual(["hello", "world"])
  })

  it("keeps the leading indent on continuation lines", () => {
    expect(wrapLine("    x = 1", 8, 4)).toEqual(["    x =", "    1"])
  })

  it("hard-breaks a word longer than the width", () => {
    expect(wrapLine("abcdefghij", 4, 4)).toEqual(["abcd", "efgh", "ij"])
  })

  it("expands tabs with the requested tab width", () => {
    expect(wrapLine("\tx", 10, 4)).toEqual(["    x"])
    expect(wrapLine("a\tb", 20, 99)).toEqual(["a       b"])
  })

  it("caps the number of lines with an ellipsis", () => {
    const lines = wrapLine("a ".repeat(30), 4, 4)
    expect(lines).toHaveLength(8)
    expect(lines[lines.length - 1].endsWith("…")).toBe(true)
    expect(lines.every((value) => displayWidth(value) <= 4)).toBe(true)
  })

  it("returns no rows for a non-positive width", () => {
    expect(wrapLine("text", 0, 4)).toEqual([])
    expect(wrapLine("text", -3, 4)).toEqual([])
  })
})

describe("visibleWhitespace", () => {
  it("marks trailing spaces and the end of line", () => {
    expect(visibleWhitespace("a  ")).toBe("a··¶")
    expect(visibleWhitespace("")).toBe("¶")
  })

  it("expands a tab to the next tab stop", () => {
    expect(visibleWhitespace("a\tb")).toBe("a→  b¶")
  })
})

describe("splitRows", () => {
  it("pairs adjacent del/add rows and keeps hunk headers", () => {
    const rows: Row[] = [
      hunkRow,
      lineRow(line("del", "old", 1, null)),
      lineRow(line("add", "new", null, 1)),
      lineRow(line("context", "same", 2, 2)),
    ]
    const split = splitRows(rows)
    expect(split.map((row) => row.kind)).toEqual(["hunk", "pair", "pair"])
    const first = split[1]
    if (first.kind !== "pair") throw new Error("expected a pair row")
    expect(first.left?.line.text).toBe("old")
    expect(first.right?.line.text).toBe("new")
  })

  it("carries original row indexes so the cursor survives", () => {
    const rows: Row[] = [
      hunkRow,
      lineRow(line("del", "old", 1, null)),
      lineRow(line("add", "new", null, 1)),
      lineRow(line("context", "same", 2, 2)),
    ]
    const split = splitRows(rows)
    const pair = split[1]
    if (pair.kind !== "pair") throw new Error("expected a pair row")
    expect(pair.left?.row).toBe(1)
    expect(pair.right?.row).toBe(2)
    expect(split[2]).toMatchObject({ kind: "pair", left: { row: 3 }, right: { row: 3 } })
  })
})

describe("hitTest", () => {
  const rows: Row[] = [hunkRow, lineRow(line("context", "a", 1, 1)), commentRow]

  it("a click left of the divider lands on a tree row", () => {
    const hit = hitTest({ x: 5, y: 2, treeWidth: 30, top: 0, rows, height: 10 })
    expect(hit).toEqual({ kind: "tree", row: 1 })
  })

  it("a click inside the diff maps to the visible row", () => {
    const hit = hitTest({ x: 40, y: 2, treeWidth: 30, top: 4, rows, height: 10 })
    expect(hit).toEqual({ kind: "line", row: 5 })
  })

  it("the row below the viewport is the footer", () => {
    expect(hitTest({ x: 5, y: 11, treeWidth: 30, top: 0, rows, height: 10 })).toEqual({ kind: "footer" })
    expect(hitTest({ x: 40, y: 0, treeWidth: 30, top: 0, rows, height: 10 })).toEqual({ kind: "footer" })
  })

  it("reports hunk and comment rows", () => {
    expect(hitTest({ x: 40, y: 1, treeWidth: 30, top: 0, rows, height: 10 })).toEqual({
      kind: "hunk",
      row: 0,
    })
    expect(hitTest({ x: 40, y: 3, treeWidth: 30, top: 0, rows, height: 10 })).toEqual({
      kind: "comment",
      row: 2,
    })
  })
})

describe("hitTestSplit", () => {
  const rows: Row[] = [
    hunkRow,
    lineRow(line("del", "old", 1, null)),
    lineRow(line("add", "new", null, 1)),
    lineRow(line("context", "same", 2, 2)),
  ]
  const split = splitRows(rows)
  const base = { treeWidth: 20, top: 0, rows, tree: [], split, splitStart: 0, splitLeftWidth: 19, height: 10 }

  it("picks the left cell on the left half", () => {
    expect(hitTestSplit({ ...base, x: 26, y: 2 })).toEqual({ kind: "line", row: 1 })
  })

  it("picks the right cell on the right half", () => {
    expect(hitTestSplit({ ...base, x: 46, y: 2 })).toEqual({ kind: "line", row: 2 })
  })

  it("offsets the visible split row by splitStart", () => {
    expect(hitTestSplit({ ...base, splitStart: 1, x: 26, y: 2 })).toEqual({ kind: "line", row: 3 })
  })
})

describe("wheelDelta", () => {
  it("wheel up is negative and wheel down is positive", () => {
    expect(wheelDelta("up", 3)).toBe(-3)
    expect(wheelDelta("down", 3)).toBe(3)
  })

  it("horizontal wheel does nothing", () => {
    expect(wheelDelta("left", 3)).toBe(0)
    expect(wheelDelta("right", 3)).toBe(0)
  })
})

describe("rangeFromDrag", () => {
  it("orders a reverse drag", () => {
    expect(rangeFromDrag(9, 3)).toEqual({ from: 3, to: 9 })
    expect(rangeFromDrag(3, 3)).toEqual({ from: 3, to: 3 })
  })
})

describe("mouseHandler", () => {
  const rows: Row[] = [
    hunkRow,
    lineRow(line("context", "a", 1, 1)),
    lineRow(line("add", "b", null, 2)),
  ]
  const tree: TreeRow[] = [treeFile("src/a.ts"), treeFile("src/b.ts")]
  const view = (over: Partial<MouseView> = {}): MouseView => ({
    x: 0,
    y: 0,
    treeWidth: 20,
    top: 0,
    rows,
    tree,
    treeTop: 0,
    height: 10,
    lines: 3,
    anchor: null,
    ...over,
  })

  it("a tree click dispatches the file path", () => {
    const files: string[] = []
    const handler = mouseHandler({ onRow: () => {}, onFile: (path) => files.push(path), onScroll: () => {} })
    handler({ type: "down", x: 4, y: 2, button: 0 }, view())
    expect(files).toEqual(["src/b.ts"])
  })

  it("a diff click moves the row", () => {
    const seen: number[] = []
    const handler = mouseHandler({ onRow: (row) => seen.push(row), onFile: () => {}, onScroll: () => {} })
    handler({ type: "down", x: 30, y: 3, button: 0 }, view())
    expect(seen).toEqual([2])
  })

  it("a wheel scroll dispatches the delta", () => {
    const seen: number[] = []
    const handler = mouseHandler({ onRow: () => {}, onFile: () => {}, onScroll: (delta) => seen.push(delta) })
    handler({ type: "scroll", x: 30, y: 4, scroll: { direction: "down" } }, view())
    handler({ type: "scroll", x: 30, y: 4, scroll: { direction: "up" } }, view())
    expect(seen).toEqual([3, -3])
  })

  it("a drag dispatches the anchor and the current row", () => {
    const seen: number[][] = []
    const handler = mouseHandler({
      onRow: () => {},
      onFile: () => {},
      onScroll: () => {},
      onSelect: (anchor, row) => seen.push([anchor, row]),
    })
    handler({ type: "drag", x: 30, y: 3, button: 0 }, view({ anchor: 1 }))
    expect(seen).toEqual([[1, 2]])
  })

  it("ignores a right click", () => {
    const seen: number[] = []
    const handler = mouseHandler({ onRow: (row) => seen.push(row), onFile: () => {}, onScroll: () => {} })
    handler({ type: "down", x: 30, y: 2, button: 2 }, view())
    expect(seen).toEqual([])
  })
})
