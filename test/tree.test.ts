import { describe, expect, it } from "bun:test"
import { buildTree } from "../src/tree"
import { applyNoiseFilter, applyPathFilter, applyReviewedFilter, compilePathFilter, isNoise } from "../src/filter"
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

describe("path filter", () => {
  const files = [
    file("src/a.test.ts"),
    file("src/b.ts"),
    file("lib/c.test.tsx"),
    file("docs/guide.md"),
    file("tests/e2e.spec.ts"),
  ]
  const paths = (source: string) => applyPathFilter(files, source).map((f) => f.path)

  it("matches anywhere in the path, directories included", () => {
    expect(paths(".*test.*")).toEqual(["src/a.test.ts", "lib/c.test.tsx", "tests/e2e.spec.ts"])
    expect(paths("^src/")).toEqual(["src/a.test.ts", "src/b.ts"])
    expect(paths("lib/")).toEqual(["lib/c.test.tsx"])
  })

  it("ignores case unless the pattern asks otherwise", () => {
    expect(paths("TEST")).toHaveLength(3)
  })

  it("shows everything when the pattern is empty", () => {
    expect(paths("")).toHaveLength(5)
  })

  it("reports a pattern that does not compile, and shows everything while it does", () => {
    expect(compilePathFilter("[")).toBeNull()
    expect(paths("[")).toHaveLength(5)
  })

  it("finds nothing when nothing matches", () => {
    expect(paths("nope")).toEqual([])
  })
})
