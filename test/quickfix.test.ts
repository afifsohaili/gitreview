import { describe, expect, it } from "bun:test"
import type { Comment } from "../src/comments"
import type { TestGap } from "../src/review/risk"
import type { DiffFile } from "../src/types"
import type { Marks } from "../src/ui/jumps"
import {
  MAX_QUICKFIX_ITEMS,
  QUICKFIX_GLYPH,
  buildQuickfix,
  filterQuickfix,
  itemAt,
  nextItem,
  prevItem,
  quickfixRows,
  quickfixSummary,
  type QuickfixItem,
} from "../src/ui/quickfix-model"

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1",
  path: "src/a.ts",
  side: "new",
  line: 4,
  quote: "const a = 1",
  note: "check this",
  status: "queued",
  ...over,
})

const gap = (source: string, expectedTests: string[] = ["test/a.test.ts"]): TestGap => ({
  source,
  expectedTests,
})

const diffFile = (path: string, newLine = 12): DiffFile => ({
  path,
  oldPath: path,
  status: "modified",
  additions: 1,
  deletions: 0,
  binary: false,
  hunks: [
    {
      header: `@@ -${newLine} +${newLine} @@`,
      oldStart: newLine,
      newStart: newLine,
      lines: [
        { kind: "context", text: "before", oldNo: newLine - 1, newNo: newLine - 1 },
        { kind: "add", text: "after", oldNo: null, newNo: newLine },
      ],
    },
  ],
})

const mark = (path: string, line: number): Marks[string] => ({ path, line, side: "new" })

const labels = (items: QuickfixItem[]): string[] => items.map((item) => item.id)

describe("buildQuickfix", () => {
  it("orders comments by path and line, then gaps, then marks", () => {
    const items = buildQuickfix({
      comments: [
        comment({ id: "c2", path: "src/b.ts", line: 2 }),
        comment({ id: "c1", path: "src/a.ts", line: 9 }),
        comment({ id: "c3", path: "src/a.ts", line: 3 }),
      ],
      gaps: [gap("src/z.ts"), gap("src/a.ts")],
      marks: { z: mark("src/z.ts", 4), a: mark("src/a.ts", 1) },
      files: [diffFile("src/a.ts"), diffFile("src/b.ts"), diffFile("src/z.ts")],
    })

    expect(labels(items)).toEqual([
      "comment:c3",
      "comment:c1",
      "comment:c2",
      "test-gap:src/a.ts",
      "test-gap:src/z.ts",
      "mark:a",
      "mark:z",
    ])
  })

  it("returns an empty list for empty input", () => {
    expect(buildQuickfix({ comments: [], gaps: [], marks: {}, files: [] })).toEqual([])
  })

  it("skips sent comments and keeps the label of a queued one", () => {
    const items = buildQuickfix({
      comments: [comment({ id: "sent", status: "sent" }), comment({ id: "open", note: "still open" })],
      gaps: [],
      marks: {},
      files: [],
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: "comment:open", kind: "comment", label: "still open" })
  })

  it("caps the list at 500 items, keeping the first in order", () => {
    const comments = Array.from({ length: 620 }, (_value, index) =>
      comment({ id: `c${String(index).padStart(3, "0")}`, path: `src/${String(index).padStart(3, "0")}.ts` }),
    )
    const items = buildQuickfix({ comments, gaps: [], marks: {}, files: [] })
    expect(MAX_QUICKFIX_ITEMS).toBe(500)
    expect(items).toHaveLength(500)
    expect(items[0].id).toBe("comment:c000")
    expect(items[499].id).toBe("comment:c499")
  })

  it("never emits a duplicate id", () => {
    const items = buildQuickfix({
      comments: [comment({ id: "dup" }), comment({ id: "dup" }), comment({ id: "other", path: "src/b.ts" })],
      gaps: [gap("src/a.ts"), gap("src/a.ts")],
      marks: { a: mark("src/a.ts", 1) },
      files: [],
    })
    const ids = items.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(items).toHaveLength(4)
  })

  it("anchors a test gap on a real line in the file and falls back to line 1", () => {
    const withFile = buildQuickfix({
      comments: [],
      gaps: [gap("src/a.ts")],
      marks: {},
      files: [diffFile("src/a.ts", 42)],
    })
    expect(withFile[0].line).toBe(42)

    const withoutFile = buildQuickfix({ comments: [], gaps: [gap("src/gone.ts")], marks: {}, files: [] })
    expect(withoutFile[0].line).toBe(1)
  })

  it("carries severity for comments and leaves it off gaps and marks", () => {
    const items = buildQuickfix({
      comments: [comment({ severity: "blocking" })],
      gaps: [gap("src/a.ts")],
      marks: { a: mark("src/a.ts", 1) },
      files: [],
    })
    expect(items.map((item) => item.severity)).toEqual(["blocking", undefined, undefined])
  })
})

describe("filterQuickfix", () => {
  const items = buildQuickfix({
    comments: [
      comment({ id: "auth", path: "src/Auth.ts", note: "check token" }),
      comment({ id: "unicode", path: "src/naïve.ts", note: "Café crème" }),
    ],
    gaps: [gap("src/util.ts", ["test/util.test.ts"])],
    marks: { a: mark("src/mark.ts", 3) },
    files: [],
  })

  it("returns every item for an empty or blank query", () => {
    expect(filterQuickfix(items, "")).toEqual(items)
    expect(filterQuickfix(items, "   ")).toEqual(items)
  })

  it("matches a substring of the label or the path", () => {
    expect(filterQuickfix(items, "token").map((item) => item.id)).toEqual(["comment:auth"])
    expect(filterQuickfix(items, "util.test").map((item) => item.id)).toEqual(["test-gap:src/util.ts"])
    expect(filterQuickfix(items, "src/").length).toBe(items.length)
  })

  it("uses smart case: lower matches any case, upper must match case", () => {
    expect(filterQuickfix(items, "auth").map((item) => item.id)).toEqual(["comment:auth"])
    expect(filterQuickfix(items, "Auth").map((item) => item.id)).toEqual(["comment:auth"])
    expect(filterQuickfix(items, "TOKEN")).toEqual([])
    expect(filterQuickfix(items, "café").map((item) => item.id)).toEqual(["comment:unicode"])
    expect(filterQuickfix(items, "CAFÉ")).toEqual([])
  })

  it("returns an empty list when nothing matches", () => {
    expect(filterQuickfix(items, "zzqx")).toEqual([])
  })
})

describe("navigation", () => {
  const items = buildQuickfix({
    comments: [comment({ id: "a", path: "src/a.ts" }), comment({ id: "b", path: "src/b.ts" })],
    gaps: [],
    marks: {},
    files: [],
  })

  it("wraps forward from the last item to the first", () => {
    expect(nextItem(items, 0)).toBe(1)
    expect(nextItem(items, 1)).toBe(0)
  })

  it("wraps backward from the first item to the last", () => {
    expect(prevItem(items, 0)).toBe(1)
    expect(prevItem(items, 1)).toBe(0)
  })

  it("stays at zero for an empty list", () => {
    expect(nextItem([], 0)).toBe(0)
    expect(prevItem([], 3)).toBe(0)
  })

  it("clamps a bad cursor before moving", () => {
    expect(nextItem(items, -4)).toBe(1)
    expect(prevItem(items, 99)).toBe(0)
    expect(nextItem(items, 0.7)).toBe(1)
  })

  it("reads an item by index and returns null out of range", () => {
    expect(itemAt(items, 0)?.id).toBe("comment:a")
    expect(itemAt(items, 1)?.id).toBe("comment:b")
    expect(itemAt(items, -1)).toBeNull()
    expect(itemAt(items, 2)).toBeNull()
    expect(itemAt(items, 0.5)).toBeNull()
  })
})

describe("quickfixSummary", () => {
  it("counts each kind and the total", () => {
    const items = buildQuickfix({
      comments: [comment({ id: "a" }), comment({ id: "b", path: "src/b.ts" })],
      gaps: [gap("src/a.ts")],
      marks: { a: mark("src/a.ts", 1) },
      files: [],
    })
    expect(quickfixSummary(items)).toEqual({ total: 4, comments: 2, testGaps: 1, marks: 1 })
  })

  it("counts an empty list as zeros", () => {
    expect(quickfixSummary([])).toEqual({ total: 0, comments: 0, testGaps: 0, marks: 0 })
  })
})

describe("quickfixRows", () => {
  const items = buildQuickfix({
    comments: [
      comment({ id: "a", path: "src/a.ts", line: 3, note: "first" }),
      comment({ id: "b", path: "src/b.ts", line: 8, note: "second" }),
    ],
    gaps: [gap("src/c.ts")],
    marks: {},
    files: [],
  })

  it("is the panel model: one row per visible item with glyph, where and label", () => {
    const rows = quickfixRows(items, 1, 0, 2)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      index: 0,
      selected: false,
      glyph: QUICKFIX_GLYPH.comment,
      where: "src/a.ts:3",
      label: "first",
    })
    expect(rows[1]).toMatchObject({
      index: 1,
      selected: true,
      glyph: QUICKFIX_GLYPH.comment,
      where: "src/b.ts:8",
      label: "second",
    })
  })

  it("honours start and height without reordering", () => {
    const rows = quickfixRows(items, 2, 1, 1)
    expect(rows).toHaveLength(1)
    expect(rows[0].index).toBe(1)
    expect(rows[0].item.id).toBe("comment:b")
    expect(rows[0].selected).toBe(false)
  })

  it("returns no rows for an empty list or zero height", () => {
    expect(quickfixRows([], 0, 0, 10)).toEqual([])
    expect(quickfixRows(items, 0, 0, 0)).toEqual([])
  })

  it("keeps a unicode label intact", () => {
    const unicode = buildQuickfix({
      comments: [comment({ id: "u", path: "src/größe.ts", note: "Größe prüfen ✓" })],
      gaps: [],
      marks: {},
      files: [],
    })
    const rows = quickfixRows(unicode, 0, 0, 1)
    expect(rows[0].where).toBe("src/größe.ts:4")
    expect(rows[0].label).toBe("Größe prüfen ✓")
  })
})
