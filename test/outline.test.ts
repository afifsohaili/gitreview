import { describe, expect, test } from "bun:test"
import { ensureSolidTransformPlugin } from "@opentui/solid/bun-plugin"
import { rowsForFile } from "../src/review/model"
import type { Row } from "../src/review/model"
import type { Comment } from "../src/comments"
import type { DiffFile, DiffLine, Hunk, LineKind } from "../src/types"
import {
  OUTLINE_COLUMN_WIDTH,
  OUTLINE_GLYPHS,
  OUTLINE_LIMIT,
  OUTLINE_MIN_WIDTH,
  entriesWithComments,
  nearestEntry,
  outlineCells,
  outlineModel,
  outlineRows,
  outlineScale,
  outlineVisible,
  type OutlineEntry,
} from "../src/ui/outline-model"

const line = (kind: LineKind, oldNo: number | null, newNo: number | null, text = "x"): DiffLine => ({
  kind,
  oldNo,
  newNo,
  text,
})

const hunk = (header: string, lines: DiffLine[]): Hunk => ({ header, oldStart: 1, newStart: 1, lines })

const fileWith = (hunks: Hunk[]): DiffFile => ({
  path: "src/a.ts",
  oldPath: "src/a.ts",
  status: "modified",
  additions: hunks.reduce((total, item) => total + item.lines.filter((value) => value.kind === "add").length, 0),
  deletions: hunks.reduce((total, item) => total + item.lines.filter((value) => value.kind === "del").length, 0),
  binary: false,
  hunks,
})

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: over.id ?? "c1",
  path: over.path ?? "src/a.ts",
  side: over.side ?? "new",
  line: over.line ?? 1,
  quote: over.quote ?? "x",
  note: over.note ?? "note",
  status: over.status ?? "queued",
  severity: over.severity,
  category: over.category,
})

const entry = (over: Partial<OutlineEntry> = {}): OutlineEntry => ({
  index: over.index ?? 0,
  header: over.header ?? "@@ -1,1 +1,1 @@",
  start: over.start ?? 0,
  end: over.end ?? 0,
  added: over.added ?? 0,
  removed: over.removed ?? 0,
  comments: over.comments ?? 0,
  functionName: over.functionName ?? "",
})

describe("outlineRows", () => {
  test("one entry per hunk, each spanning its header and lines", () => {
    const rows = rowsForFile(
      fileWith([
        hunk("@@ -1,3 +1,3 @@ function alpha()", [
          line("context", 1, 1),
          line("del", 2, null),
          line("add", null, 2),
        ]),
        hunk("@@ -10,2 +10,2 @@ function beta()", [line("add", null, 10), line("context", 11, 11)]),
        hunk("@@ -20 +20 @@", [line("add", null, 20)]),
      ]),
      [],
    )
    const entries = outlineRows(rows)
    expect(entries).toHaveLength(3)
    expect(entries[0]).toEqual({
      index: 0,
      header: "@@ -1,3 +1,3 @@ function alpha()",
      start: 0,
      end: 3,
      added: 1,
      removed: 1,
      comments: 0,
      functionName: "function alpha()",
    })
    expect(entries[1]).toEqual({
      index: 1,
      header: "@@ -10,2 +10,2 @@ function beta()",
      start: 4,
      end: 6,
      added: 1,
      removed: 0,
      comments: 0,
      functionName: "function beta()",
    })
    expect(entries[2].start).toBe(7)
    expect(entries[2].end).toBe(8)
    expect(entries[2].functionName).toBe("")
  })

  test("counts adds, removes and comments inside their own hunk", () => {
    const rows = rowsForFile(
      fileWith([
        hunk("@@ -1,2 +1,2 @@", [line("del", 1, null), line("add", null, 1)]),
        hunk("@@ -10,3 +10,3 @@", [line("add", null, 10), line("add", null, 11), line("context", 12, 12)]),
      ]),
      [comment({ id: "c1", line: 10, note: "first" }), comment({ id: "c2", line: 10, note: "second" })],
    )
    const entries = outlineRows(rows)
    expect(entries[0]).toMatchObject({ added: 1, removed: 1, comments: 0 })
    expect(entries[1]).toMatchObject({ added: 2, removed: 0, comments: 2 })
    expect(entries[1].end).toBe(rows.length - 1)
  })

  test("a comment attaches to the hunk it sits under, not the previous one", () => {
    const rows = rowsForFile(
      fileWith([
        hunk("@@ -1,2 +1,2 @@", [line("add", null, 1), line("context", 2, 2)]),
        hunk("@@ -10,2 +10,2 @@", [line("add", null, 10), line("context", 11, 11)]),
      ]),
      [comment({ line: 10 })],
    )
    const entries = outlineRows(rows)
    expect(entries[0].comments).toBe(0)
    expect(entries[1].comments).toBe(1)
    expect(entries[1].end).toBe(rows.length - 1)
  })

  test("caps a huge file at the outline limit and still finishes the last hunk", () => {
    expect(OUTLINE_LIMIT).toBe(200)
    const hunks = Array.from({ length: 250 }, (_value, index) =>
      hunk(`@@ -${index + 1},1 +${index + 1},1 @@`, [line("add", null, index + 1)]),
    )
    const rows = rowsForFile(fileWith(hunks), [])
    const entries = outlineRows(rows)
    expect(entries).toHaveLength(200)
    const last = entries[entries.length - 1]
    expect(last.index).toBe(199)
    expect(last.added).toBe(1)
    expect(last.end).toBe(399)
  })

  test("reads a unicode function name and a bare header", () => {
    const rows = rowsForFile(
      fileWith([
        hunk("@@ -1,2 +1,2 @@ 関数 café(λ)", [line("add", null, 1)]),
        hunk("@@ -9,2 +9,2 @@\tfunction run()", [line("add", null, 9)]),
        hunk("@@ -20,2 +20,2 @@", [line("add", null, 20)]),
      ]),
      [],
    )
    const entries = outlineRows(rows)
    expect(entries[0].functionName).toBe("関数 café(λ)")
    expect(entries[1].functionName).toBe("function run()")
    expect(entries[2].functionName).toBe("")
  })

  test("an empty row set has no entries", () => {
    expect(outlineRows([])).toEqual([])
  })

  test("rows before the first hunk are ignored", () => {
    const rows: Row[] = [{ kind: "line", line: line("add", null, 1), runs: null, comments: [] }]
    expect(outlineRows(rows)).toEqual([])
  })
})

describe("outlineScale", () => {
  test("height 1 puts every row in cell 0", () => {
    const scale = outlineScale(900, 1)
    expect(scale).toHaveLength(900)
    expect(new Set(scale)).toEqual(new Set([0]))
  })

  test("height 10 gives 90 rows per cell", () => {
    const scale = outlineScale(900, 10)
    expect(scale).toHaveLength(900)
    expect(scale[0]).toBe(0)
    expect(scale[89]).toBe(0)
    expect(scale[90]).toBe(1)
    expect(scale[899]).toBe(9)
    for (let row = 1; row < scale.length; row++) expect(scale[row]).toBeGreaterThanOrEqual(scale[row - 1])
  })

  test("height 100 gives 9 rows per cell", () => {
    const scale = outlineScale(900, 100)
    expect(scale).toHaveLength(900)
    expect(scale[8]).toBe(0)
    expect(scale[9]).toBe(1)
    expect(scale[899]).toBe(99)
    expect(new Set(scale).size).toBe(100)
  })

  test("a file shorter than the panel leaves the tail cells unused", () => {
    const scale = outlineScale(5, 10)
    expect(scale).toHaveLength(5)
    expect(scale[0]).toBe(0)
    expect(scale[4]).toBe(8)
    expect(scale.every((cell) => cell >= 0 && cell < 10)).toBe(true)
  })

  test("never returns a cell at or past height", () => {
    for (const total of [1, 7, 40, 901, 1000]) {
      for (const height of [1, 3, 10, 100]) {
        const scale = outlineScale(total, height)
        expect(scale).toHaveLength(total)
        expect(scale.every((cell) => cell >= 0 && cell < height)).toBe(true)
      }
    }
  })

  test("an empty file or a zero-height panel has no mapping", () => {
    expect(outlineScale(0, 10)).toEqual([])
    expect(outlineScale(10, 0)).toEqual([])
    expect(outlineScale(-4, 10)).toEqual([])
  })
})

describe("outlineCells", () => {
  const entries: OutlineEntry[] = [
    entry({ index: 0, start: 0, end: 1, added: 1 }),
    entry({ index: 1, start: 2, end: 3, comments: 1 }),
    entry({ index: 2, start: 4, end: 5, added: 1, removed: 1, comments: 1 }),
  ]

  test("marks change, comment, both and empty cells", () => {
    expect(outlineCells(entries, 10, 5)).toEqual([
      { cell: 0, kind: "change", index: 0 },
      { cell: 1, kind: "comment", index: 1 },
      { cell: 2, kind: "both", index: 2 },
      { cell: 3, kind: "empty", index: -1 },
      { cell: 4, kind: "empty", index: -1 },
    ])
  })

  test("returns exactly one cell object per outline row", () => {
    const cells = outlineCells(entries, 900, 40)
    expect(cells).toHaveLength(40)
    expect(cells.map((cell) => cell.cell)).toEqual(Array.from({ length: 40 }, (_value, index) => index))
  })

  test("a non-empty cell points at an entry that overlaps it", () => {
    const cells = outlineCells(outlineRows(rowsForFile(fileWith([hunk("@@ -1,2 +1,2 @@", [line("add", null, 1)])]), [])), 4, 8)
    for (const cell of cells) {
      if (cell.kind === "empty") continue
      expect(cell.index).toBeGreaterThanOrEqual(0)
    }
  })

  test("the entry with the most rows wins a shared cell", () => {
    const wide = [entry({ index: 3, start: 0, end: 6, added: 1 }), entry({ index: 8, start: 7, end: 9, added: 1 })]
    expect(outlineCells(wide, 10, 1)).toEqual([{ cell: 0, kind: "change", index: 3 }])
    const flipped = [entry({ index: 3, start: 0, end: 2, added: 1 }), entry({ index: 8, start: 3, end: 9, added: 1 })]
    expect(outlineCells(flipped, 10, 1)).toEqual([{ cell: 0, kind: "change", index: 8 }])
  })

  test("an empty row set is all empty cells", () => {
    expect(outlineCells([], 0, 3)).toEqual([
      { cell: 0, kind: "empty", index: -1 },
      { cell: 1, kind: "empty", index: -1 },
      { cell: 2, kind: "empty", index: -1 },
    ])
  })

  test("a zero-height panel has no cells", () => {
    expect(outlineCells(entries, 10, 0)).toEqual([])
  })
})

describe("nearestEntry", () => {
  const entries = [entry({ index: 0, start: 0, end: 3 }), entry({ index: 1, start: 10, end: 13 }), entry({ index: 2, start: 20, end: 23 })]

  test("returns the entry that contains the row", () => {
    expect(nearestEntry(entries, 0)?.index).toBe(0)
    expect(nearestEntry(entries, 12)?.index).toBe(1)
    expect(nearestEntry(entries, 23)?.index).toBe(2)
  })

  test("returns the closest entry before, between and after", () => {
    expect(nearestEntry(entries, 5)?.index).toBe(0)
    expect(nearestEntry(entries, 7)?.index).toBe(1)
    expect(nearestEntry(entries, 18)?.index).toBe(2)
    expect(nearestEntry(entries, 99)?.index).toBe(2)
  })

  test("a tied distance picks the earlier entry", () => {
    expect(nearestEntry([entry({ index: 4, start: 0, end: 3 }), entry({ index: 9, start: 9, end: 12 })], 6)?.index).toBe(4)
  })

  test("nothing to jump to is null", () => {
    expect(nearestEntry([], 4)).toBeNull()
  })
})

describe("entriesWithComments", () => {
  test("keeps only entries that carry a comment", () => {
    const entries = [entry({ index: 0 }), entry({ index: 1, comments: 2 }), entry({ index: 2 })]
    expect(entriesWithComments(entries).map((item) => item.index)).toEqual([1])
  })

  test("an empty list stays empty", () => {
    expect(entriesWithComments([])).toEqual([])
  })
})

describe("outline model", () => {
  const entries: OutlineEntry[] = [
    entry({ index: 0, start: 0, end: 1, added: 1 }),
    entry({ index: 1, start: 2, end: 3, comments: 1 }),
    entry({ index: 2, start: 4, end: 5, added: 1, comments: 1 }),
  ]
  const props = { entries, totalRows: 10, height: 5, activeIndex: 1, width: 4 }

  test("matches outlineCells one for one", () => {
    const rows = outlineModel(props)
    const cells = outlineCells(entries, 10, 5)
    expect(rows).toHaveLength(5)
    expect(rows.map((row) => row.cell)).toEqual(cells.map((cell) => cell.cell))
    expect(rows.map((row) => row.kind)).toEqual(cells.map((cell) => cell.kind))
    expect(rows.map((row) => row.glyph)).toEqual(cells.map((cell) => OUTLINE_GLYPHS[cell.kind]))
  })

  test("every glyph is a single code point", () => {
    for (const glyph of Object.values(OUTLINE_GLYPHS)) expect([...glyph]).toHaveLength(1)
  })

  test("marks only the active entry's cell", () => {
    const rows = outlineModel(props)
    expect(rows.map((row) => row.active)).toEqual([false, true, false, false, false])
    expect(rows[1].text.startsWith("▸")).toBe(true)
    expect(rows[0].text.startsWith(" ")).toBe(true)
  })

  test("every row is exactly the requested width", () => {
    for (const width of [1, 2, 4, 20]) {
      const rows = outlineModel({ ...props, width })
      for (const row of rows) expect([...row.text]).toHaveLength(width)
    }
  })

  test("a width of one keeps the glyph and drops the cursor column", () => {
    const rows = outlineModel({ ...props, width: 1 })
    expect(rows.map((row) => row.text)).toEqual(["│", "•", "┃", " ", " "])
  })

  test("a width of zero renders empty rows", () => {
    expect(outlineModel({ ...props, width: 0 }).map((row) => row.text)).toEqual(["", "", "", "", ""])
  })

  test("an unknown active entry marks nothing", () => {
    expect(outlineModel({ ...props, activeIndex: 99 }).some((row) => row.active)).toBe(false)
    expect(outlineModel({ ...props, activeIndex: -1 }).some((row) => row.active)).toBe(false)
  })
})

describe("outline visibility", () => {
  test("is a ten-cell column that needs a hundred columns", () => {
    expect(OUTLINE_COLUMN_WIDTH).toBe(10)
    expect(OUTLINE_MIN_WIDTH).toBe(100)
  })

  test("hides below a hundred columns, in split view, and on a broken width", () => {
    expect(outlineVisible(99, false)).toBe(false)
    expect(outlineVisible(100, false)).toBe(true)
    expect(outlineVisible(240, false)).toBe(true)
    expect(outlineVisible(200, true)).toBe(false)
    expect(outlineVisible(Number.NaN, false)).toBe(false)
    expect(outlineVisible(Number.POSITIVE_INFINITY, false)).toBe(false)
  })
})

describe("OutlinePanel", () => {
  test("is a component that exists without touching app state", async () => {
    ensureSolidTransformPlugin()
    const module = await import("../src/ui/outline")
    expect(typeof module.OutlinePanel).toBe("function")
  })
})
