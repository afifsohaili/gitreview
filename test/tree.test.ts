import { describe, expect, it } from "bun:test"
import { buildTree } from "../src/tree"
import { applyNoiseFilter, applyReviewedFilter, isNoise } from "../src/filter"
import type { DiffFile } from "../src/types"

const file = (path: string, additions = 1, deletions = 0): DiffFile => ({
  path,
  oldPath: path,
  status: "modified",
  additions,
  deletions,
  binary: false,
  hunks: [],
})

describe("buildTree", () => {
  const files = [file("src/lib/a.ts", 3, 1), file("src/lib/b.ts", 2, 0), file("src/app.ts", 1, 1), file("README.md")]

  it("only contains paths that are in the diff", () => {
    const rows = buildTree(files, new Set())
    expect(rows.map((row) => (row.kind === "dir" ? row.path : row.file.path))).toEqual([
      "src",
      "src/lib",
      "src/lib/a.ts",
      "src/lib/b.ts",
      "src/app.ts",
      "README.md",
    ])
  })

  it("rolls additions and deletions up to the directory", () => {
    const [src, lib] = buildTree(files, new Set())
    expect(src.kind === "dir" && src.files).toBe(3)
    expect(src.kind === "dir" && src.additions).toBe(6)
    expect(src.kind === "dir" && src.deletions).toBe(2)
    expect(lib.kind === "dir" && lib.additions).toBe(5)
  })

  it("hides a collapsed directory's contents but keeps its row", () => {
    const rows = buildTree(files, new Set(["src/lib"]))
    expect(rows.map((row) => (row.kind === "dir" ? row.path : row.file.path))).toEqual([
      "src",
      "src/lib",
      "src/app.ts",
      "README.md",
    ])
  })

  it("drops a directory that the filter emptied", () => {
    const rows = buildTree(applyNoiseFilter(files, true), new Set())
    expect(rows.some((row) => row.kind === "file" && row.file.path === "README.md")).toBe(false)
    expect(rows[0].kind === "dir" && rows[0].path).toBe("src")
  })
})

describe("isNoise", () => {
  it("treats lockfiles, minified assets, snapshots and markdown as noise", () => {
    for (const path of ["package-lock.json", "web/bun.lockb", "docs/x.md", "a.min.js", "x/y.snap"]) {
      expect(isNoise(path)).toBe(true)
    }
  })

  it("leaves source and tests alone", () => {
    for (const path of ["src/a.ts", "src/a.test.tsx", "prisma/schema.prisma", "docs/x.md.txt"]) {
      expect(isNoise(path)).toBe(false)
    }
  })
})

describe("applyReviewedFilter", () => {
  const files = [file("a.ts"), file("b.ts"), file("c.ts")]

  it("keeps everything until the toggle is on", () => {
    expect(applyReviewedFilter(files, new Set(["a.ts"]), false).map((f) => f.path)).toEqual(["a.ts", "b.ts", "c.ts"])
  })

  it("hides exactly the reviewed files when on", () => {
    expect(applyReviewedFilter(files, new Set(["a.ts"]), true).map((f) => f.path)).toEqual(["b.ts", "c.ts"])
  })

  it("empties the list when every file is reviewed", () => {
    expect(applyReviewedFilter(files, new Set(["a.ts", "b.ts", "c.ts"]), true)).toEqual([])
  })
})
