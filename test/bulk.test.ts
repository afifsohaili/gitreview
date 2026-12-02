import { describe, expect, it } from "bun:test"
import type { Comment } from "../src/comments"
import type { DiffFile } from "../src/types"
import type { TreeRow } from "../src/tree"
import {
  BULK_LIMIT,
  bulkHide,
  bulkMarkReviewed,
  bulkSend,
  bulkSummary,
  bulkUnmarkReviewed,
  checkBulk,
  clearSelection,
  invertSelection,
  isSelected,
  selectAll,
  selectRange,
  togglePath,
  type Selection,
} from "../src/review/bulk"

const file = (path: string, additions = 2, deletions = 1): DiffFile => ({
  path,
  oldPath: path,
  status: "modified",
  additions,
  deletions,
  hunks: [],
  binary: false,
})

const comment = (over: Partial<Comment>): Comment => ({
  id: "c1",
  path: "src/a.ts",
  side: "new",
  line: 1,
  quote: "x",
  note: "note",
  status: "queued",
  ...over,
})

const dir = (path: string): TreeRow => ({
  kind: "dir",
  path,
  name: path.split("/").pop() ?? path,
  depth: 0,
  files: 1,
  additions: 1,
  deletions: 1,
  collapsed: false,
})

const tree = (path: string): TreeRow => ({ kind: "file", depth: 1, file: file(path) })

const pathsOf = (selection: Selection): string[] => selection.paths

describe("togglePath", () => {
  it("appends a new path and removes an existing one", () => {
    const once = togglePath(clearSelection(), "src/a.ts")
    const twice = togglePath(once, "src/b.ts")
    expect(pathsOf(twice)).toEqual(["src/a.ts", "src/b.ts"])
    expect(pathsOf(togglePath(twice, "src/a.ts"))).toEqual(["src/b.ts"])
  })

  it("keeps insertion order and does not duplicate", () => {
    const selection = selectAll(["src/b.ts", "src/a.ts"])
    expect(pathsOf(togglePath(selection, "src/a.ts"))).toEqual(["src/b.ts"])
    expect(pathsOf(togglePath(selection, "src/c.ts"))).toEqual(["src/b.ts", "src/a.ts", "src/c.ts"])
  })
})

describe("selectAll", () => {
  it("deduplicates while keeping first-seen order", () => {
    expect(pathsOf(selectAll(["b", "a", "b", "c"]))).toEqual(["b", "a", "c"])
  })

  it("is empty for no paths", () => {
    expect(selectAll([])).toEqual({ paths: [] })
  })
})

describe("clearSelection", () => {
  it("returns a new empty selection", () => {
    expect(clearSelection()).toEqual({ paths: [] })
    const selection = selectAll(["a"])
    expect(clearSelection()).not.toBe(selection)
  })
})

describe("isSelected", () => {
  it("reports membership", () => {
    const selection = selectAll(["a", "b"])
    expect(isSelected(selection, "a")).toBe(true)
    expect(isSelected(selection, "z")).toBe(false)
  })
})

describe("invertSelection", () => {
  it("returns the universe minus the selection in universe order", () => {
    const selection = selectAll(["b", "d"])
    expect(pathsOf(invertSelection(selection, ["a", "b", "c", "d"]))).toEqual(["a", "c"])
  })

  it("ignores selected paths outside the universe", () => {
    expect(pathsOf(invertSelection(selectAll(["z"]), ["a", "b"]))).toEqual(["a", "b"])
  })
})

describe("selectRange", () => {
  const rows: TreeRow[] = [
    dir("src"),
    tree("src/a.ts"),
    dir("src/nested"),
    tree("src/nested/b.ts"),
    tree("src/c.ts"),
  ]

  it("selects file rows forwards across directories", () => {
    expect(pathsOf(selectRange(rows, "src/a.ts", "src/c.ts"))).toEqual([
      "src/a.ts",
      "src/nested/b.ts",
      "src/c.ts",
    ])
  })

  it("selects the same files backwards", () => {
    expect(pathsOf(selectRange(rows, "src/c.ts", "src/a.ts"))).toEqual([
      "src/a.ts",
      "src/nested/b.ts",
      "src/c.ts",
    ])
  })

  it("selects a single file when anchor and cursor match", () => {
    expect(pathsOf(selectRange(rows, "src/nested/b.ts", "src/nested/b.ts"))).toEqual(["src/nested/b.ts"])
  })

  it("returns empty when either path is unknown", () => {
    expect(selectRange(rows, "missing.ts", "src/c.ts").paths).toEqual([])
    expect(selectRange(rows, "src/a.ts", "missing.ts").paths).toEqual([])
  })

  it("skips directory rows between the endpoints", () => {
    expect(pathsOf(selectRange(rows, "src/a.ts", "src/nested/b.ts"))).toEqual(["src/a.ts", "src/nested/b.ts"])
  })
})

describe("bulkMarkReviewed", () => {
  it("returns a new set with the selection added", () => {
    const reviewed = new Set(["src/z.ts"])
    const next = bulkMarkReviewed(selectAll(["src/a.ts", "src/b.ts"]), reviewed)
    expect([...next].sort()).toEqual(["src/a.ts", "src/b.ts", "src/z.ts"])
    expect([...reviewed]).toEqual(["src/z.ts"])
  })

  it("is a no-op for an empty selection", () => {
    const reviewed = new Set(["src/a.ts"])
    const next = bulkMarkReviewed(clearSelection(), reviewed)
    expect([...next]).toEqual(["src/a.ts"])
    expect(next).not.toBe(reviewed)
  })
})

describe("bulkUnmarkReviewed", () => {
  it("returns a new set with the selection removed", () => {
    const reviewed = new Set(["src/a.ts", "src/b.ts", "src/z.ts"])
    const next = bulkUnmarkReviewed(selectAll(["src/a.ts", "src/b.ts"]), reviewed)
    expect([...next]).toEqual(["src/z.ts"])
    expect([...reviewed]).toEqual(["src/a.ts", "src/b.ts", "src/z.ts"])
  })
})

describe("bulkHide", () => {
  it("merges the selection into the existing hidden set", () => {
    const hidden = new Set(["vendor/x.js"])
    const next = bulkHide(selectAll(["src/a.ts", "src/b.ts"]), hidden)
    expect([...next].sort()).toEqual(["src/a.ts", "src/b.ts", "vendor/x.js"])
    expect([...hidden]).toEqual(["vendor/x.js"])
  })

  it("does not duplicate an already hidden path", () => {
    const hidden = new Set(["src/a.ts"])
    expect([...bulkHide(selectAll(["src/a.ts", "src/b.ts"]), hidden)]).toEqual(["src/a.ts", "src/b.ts"])
  })
})

describe("bulkSend", () => {
  const comments = [
    comment({ id: "c3", path: "src/c.ts", line: 1 }),
    comment({ id: "c1", path: "src/a.ts", line: 9 }),
    comment({ id: "c2", path: "src/a.ts", line: 2 }),
    comment({ id: "c4", path: "src/b.ts", line: 1 }),
    comment({ id: "c5", path: "src/a.ts", line: 3, status: "sent" }),
    comment({ id: "c6", path: "src/a.ts", line: 4, status: "detached" }),
  ]

  it("returns queued comments in selected files, sorted by path then line", () => {
    const picked = bulkSend(comments, selectAll(["src/c.ts", "src/a.ts"]))
    expect(picked.map((item) => item.id)).toEqual(["c2", "c1", "c3"])
  })

  it("ignores sent, detached and unselected paths", () => {
    const picked = bulkSend(comments, selectAll(["src/a.ts"]))
    expect(picked.map((item) => item.id)).toEqual(["c2", "c1"])
  })

  it("returns nothing for an empty selection", () => {
    expect(bulkSend(comments, clearSelection())).toEqual([])
  })

  it("ignores selected paths with no comments", () => {
    expect(bulkSend(comments, selectAll(["src/missing.ts"]))).toEqual([])
  })

  it("does not mutate the comments array or its order", () => {
    const before = comments.map((item) => item.id)
    bulkSend(comments, selectAll(["src/a.ts"]))
    expect(comments.map((item) => item.id)).toEqual(before)
  })
})

describe("bulkSummary", () => {
  const files = [file("src/a.ts", 10, 2), file("src/b.ts", 3, 1), file("src/c.ts", 100, 50)]

  it("counts selected files, their changed lines and their comments", () => {
    const comments = [
      comment({ id: "c1", path: "src/a.ts" }),
      comment({ id: "c2", path: "src/b.ts" }),
      comment({ id: "c3", path: "src/c.ts" }),
    ]
    const summary = bulkSummary(selectAll(["src/a.ts", "src/c.ts"]), files, comments)
    expect(summary).toEqual({ files: 2, loc: 162, comments: 2 })
  })

  it("ignores unknown selection paths", () => {
    const summary = bulkSummary(selectAll(["src/a.ts", "does/not/exist.ts"]), files, [])
    expect(summary).toEqual({ files: 1, loc: 12, comments: 0 })
  })

  it("counts each selected file once", () => {
    const summary = bulkSummary(selectAll(["src/a.ts", "src/a.ts"]), files, [])
    expect(summary.files).toBe(1)
  })

  it("is all zeroes for an empty selection", () => {
    expect(bulkSummary(clearSelection(), files, [comment({ id: "c1" })])).toEqual({
      files: 0,
      loc: 0,
      comments: 0,
    })
  })
})

describe("checkBulk", () => {
  it("accepts an empty-free selection up to the limit", () => {
    const paths = Array.from({ length: BULK_LIMIT }, (_value, index) => `src/f${index}.ts`)
    expect(checkBulk(selectAll(paths))).toMatchObject({ ok: true, count: BULK_LIMIT })
  })

  it("rejects an empty selection with a typed reason", () => {
    expect(checkBulk(clearSelection())).toMatchObject({ ok: false, reason: "empty", count: 0 })
  })

  it("rejects one over the limit with a typed reason", () => {
    const paths = Array.from({ length: BULK_LIMIT + 1 }, (_value, index) => `src/f${index}.ts`)
    expect(checkBulk(selectAll(paths))).toMatchObject({ ok: false, reason: "too-large", count: BULK_LIMIT + 1 })
  })

  it("allows an oversized selection when forced", () => {
    const paths = Array.from({ length: BULK_LIMIT + 1 }, (_value, index) => `src/f${index}.ts`)
    expect(checkBulk(selectAll(paths), { force: true })).toMatchObject({ ok: true, count: BULK_LIMIT + 1 })
  })

  it("ignores duplicate paths when counting", () => {
    const paths = Array.from({ length: BULK_LIMIT }, (_value, index) => `src/f${index}.ts`)
    expect(checkBulk(selectAll([...paths, ...paths]))).toMatchObject({ ok: true, count: BULK_LIMIT })
  })
})

describe("input immutability", () => {
  it("never mutates a Selection or its paths array", () => {
    const selection: Selection = { paths: ["a", "b"] }
    const snapshot = [...selection.paths]
    togglePath(selection, "c")
    invertSelection(selection, ["a", "b", "c"])
    bulkMarkReviewed(selection, new Set<string>())
    bulkHide(selection, new Set<string>())
    expect(selection.paths).toEqual(snapshot)
  })

  it("never mutates the rows passed to selectRange", () => {
    const rows: TreeRow[] = [tree("src/a.ts"), dir("src"), tree("src/b.ts")]
    const snapshot = rows.map((row) => (row.kind === "file" ? row.file.path : row.path))
    selectRange(rows, "src/a.ts", "src/b.ts")
    expect(rows.map((row) => (row.kind === "file" ? row.file.path : row.path))).toEqual(snapshot)
  })
})
