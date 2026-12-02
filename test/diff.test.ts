import { describe, expect, it } from "bun:test"
import { parsePatch } from "../src/patch"
import {
  fileSummary,
  fileWeight,
  foldUnchanged,
  hunkSummary,
  limitFiles,
  nextUnreviewed,
  sortByWeight,
  type FoldResult,
} from "../src/diff"
import type { DiffFile, DiffLine, Hunk } from "../src/types"

const ctx = (text: string, oldNo = 1, newNo = 1): DiffLine => ({ kind: "context", text, oldNo, newNo })
const add = (text: string, newNo = 1): DiffLine => ({ kind: "add", text, oldNo: null, newNo })
const del = (text: string, oldNo = 1): DiffLine => ({ kind: "del", text, oldNo, newNo: null })
const run = (count: number): DiffLine[] =>
  Array.from({ length: count }, (_v, i) => ctx(`line ${i}`, i + 1, i + 1))
const hunk = (header: string, lines: DiffLine[]): Hunk => ({ header, oldStart: 1, newStart: 1, lines })
const file = (path: string, overrides: Partial<DiffFile> = {}): DiffFile => ({
  path,
  oldPath: path,
  status: "modified",
  additions: 0,
  deletions: 0,
  hunks: [],
  binary: false,
  ...overrides,
})

/** Walk the input, skipping each fold's hidden range, and return what a reader sees. */
function rebuild(input: DiffLine[], result: FoldResult): DiffLine[] {
  const hidden = new Map<number, number>()
  for (const fold of result.folds) hidden.set(fold.afterLine + 1, fold.hidden)
  const out: DiffLine[] = []
  let index = 0
  while (index < input.length) {
    const skip = hidden.get(index)
    if (skip !== undefined) {
      index += skip
      continue
    }
    out.push(input[index])
    index++
  }
  return out
}

const BINARY = `diff --git a/logo.png b/logo.png
index 1234567..89abcde 100644
Binary files a/logo.png and b/logo.png differ
`

const LARGE_SOURCE = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,22 +1,22 @@ export function run() {
${Array.from({ length: 10 }, (_v, i) => ` c${i}`).join("\n")}
-old
+new
${Array.from({ length: 10 }, (_v, i) => ` d${i}`).join("\n")}
`

describe("foldUnchanged", () => {
  it("keeps context at both hunk ends and folds the middle", () => {
    const input = run(10)
    const result = foldUnchanged(input, { context: 3 })
    expect(result.lines).toEqual([input[0], input[1], input[2], input[7], input[8], input[9]])
    expect(result.folds).toEqual([{ hidden: 4, afterLine: 2 }])
  })

  it("keeps context after a change at the hunk start", () => {
    const input = [add("first"), ...run(10)]
    const result = foldUnchanged(input, { context: 3 })
    expect(result.lines).toEqual([
      input[0],
      input[1],
      input[2],
      input[3],
      input[8],
      input[9],
      input[10],
    ])
    expect(result.folds).toEqual([{ hidden: 4, afterLine: 3 }])
  })

  it("keeps context before a change at the hunk end", () => {
    const input = [...run(10), del("last")]
    const result = foldUnchanged(input, { context: 3 })
    expect(result.lines).toEqual([
      input[0],
      input[1],
      input[2],
      input[7],
      input[8],
      input[9],
      input[10],
    ])
    expect(result.folds).toEqual([{ hidden: 4, afterLine: 2 }])
  })

  it("does not fold when two changes are closer than twice the context", () => {
    const input = [add("a"), del("b"), ...run(2), add("c"), del("d")]
    const result = foldUnchanged(input, { context: 3 })
    expect(result.folds).toEqual([])
    expect(result.lines).toEqual(input)
  })

  it("folds every context run at context 0", () => {
    const input = [...run(3), add("change"), ...run(2)]
    const result = foldUnchanged(input, { context: 0 })
    expect(result.lines).toEqual([input[3]])
    expect(result.folds).toEqual([
      { hidden: 3, afterLine: -1 },
      { hidden: 2, afterLine: 3 },
    ])
  })

  it("keeps one line at each side at context 1", () => {
    const input = run(5)
    const result = foldUnchanged(input, { context: 1 })
    expect(result.lines).toEqual([input[0], input[4]])
    expect(result.folds).toEqual([{ hidden: 3, afterLine: 0 }])
  })

  it("folds each long run of a multi-change hunk", () => {
    const input = [...run(8), add("change"), ...run(8)]
    const result = foldUnchanged(input, { context: 1 })
    expect(result.lines).toEqual([input[0], input[7], input[8], input[9], input[16]])
    expect(result.folds).toEqual([
      { hidden: 6, afterLine: 0 },
      { hidden: 6, afterLine: 9 },
    ])
  })

  it("keeps a run of exactly twice the context", () => {
    const input = run(6)
    const result = foldUnchanged(input, { context: 3 })
    expect(result.folds).toEqual([])
    expect(result.lines).toHaveLength(6)
  })

  it("returns empty lines and folds for an empty hunk", () => {
    expect(foldUnchanged([], { context: 3 })).toEqual({ lines: [], folds: [] })
  })

  it("clamps a negative context to zero", () => {
    const input = run(4)
    const zero = foldUnchanged(input, { context: -2 })
    expect(zero).toEqual(foldUnchanged(input, { context: 0 }))
    expect(zero.folds).toEqual([{ hidden: 4, afterLine: -1 }])
  })

  it("keeps the preserved-line plus hidden-count invariant and rebuilds the input", () => {
    const cases = [
      run(12),
      [add("a"), ...run(12)],
      [...run(12), del("z")],
      [...run(9), add("x"), ...run(9), del("y"), ...run(9)],
      [add("a"), del("b")],
      [],
    ]
    for (const input of cases) {
      for (const context of [0, 1, 3]) {
        const result = foldUnchanged(input, { context })
        const hidden = result.folds.reduce((sum, fold) => sum + fold.hidden, 0)
        expect(result.lines.length + hidden).toBe(input.length)
        expect(rebuild(input, result)).toEqual(result.lines)
      }
    }
  })

  it("does not fold across a hunk boundary", () => {
    const first = [add("head"), ...run(10)]
    const second = [...run(10), del("tail")]
    const a = foldUnchanged(first, { context: 3 })
    const b = foldUnchanged(second, { context: 3 })

    expect(a.folds).toEqual([{ hidden: 4, afterLine: 3 }])
    expect(b.folds).toEqual([{ hidden: 4, afterLine: 2 }])
    expect(a.lines.at(-1)).toBe(first.at(-1))
    expect(b.lines[0]).toBe(second[0])
    expect(a.folds.reduce((sum, fold) => sum + fold.hidden, 0)).toBe(4)
  })
})

describe("hunkSummary", () => {
  it("counts additions, deletions and context", () => {
    const summary = hunkSummary(hunk("@@ -1,3 +1,5 @@", [add("a"), add("b"), del("c"), ctx("d"), ctx("e"), ctx("f")]))
    expect(summary).toEqual({ additions: 2, deletions: 1, context: 3, functions: null })
  })

  it("reads the function context from the hunk header", () => {
    const summary = hunkSummary(hunk("@@ -10,7 +10,8 @@ export function run() {", [ctx("x")]))
    expect(summary.functions).toBe("export function run() {")
  })

  it("returns null function context when the header has no name", () => {
    expect(hunkSummary(hunk("@@ -1 +1 @@", [])).functions).toBeNull()
  })

  it("handles a hunk with no lines", () => {
    expect(hunkSummary(hunk("@@ -0,0 +0,0 @@", []))).toEqual({
      additions: 0,
      deletions: 0,
      context: 0,
      functions: null,
    })
  })
})

describe("fileSummary", () => {
  it("summarises a parsed file and its folded context", () => {
    const [parsed] = parsePatch(LARGE_SOURCE)
    expect(fileSummary(parsed)).toEqual({
      path: "src/a.ts",
      status: "modified",
      additions: 1,
      deletions: 1,
      hunks: 1,
      foldedLoc: 8,
      binary: false,
      large: false,
    })
  })

  it("leaves a 4,999-line change below the large threshold", () => {
    const summary = fileSummary(file("huge.ts", { hunks: [hunk("@@ -0,0 +1,4999 @@", Array.from({ length: 4999 }, (_v, i) => add(`l${i}`)))] }))
    expect(summary.additions).toBe(4999)
    expect(summary.large).toBe(false)
  })

  it("leaves a 5,000-line change below the large threshold", () => {
    const summary = fileSummary(file("huge.ts", { hunks: [hunk("@@ -0,0 +1,5000 @@", Array.from({ length: 5000 }, (_v, i) => add(`l${i}`)))] }))
    expect(summary.additions).toBe(5000)
    expect(summary.large).toBe(false)
  })

  it("marks a 5,001-line change large", () => {
    const summary = fileSummary(file("huge.ts", { hunks: [hunk("@@ -0,0 +1,5001 @@", Array.from({ length: 5001 }, (_v, i) => add(`l${i}`)))] }))
    expect(summary.additions).toBe(5001)
    expect(summary.large).toBe(true)
  })

  it("summarises a binary file without hunks", () => {
    const [parsed] = parsePatch(BINARY)
    expect(fileSummary(parsed)).toEqual({
      path: "logo.png",
      status: "binary",
      additions: 0,
      deletions: 0,
      hunks: 0,
      foldedLoc: 0,
      binary: true,
      large: false,
    })
  })
})

describe("limitFiles", () => {
  const a = file("a.ts", { additions: 10, deletions: 2 })
  const b = file("b.ts", { additions: 5, deletions: 0 })
  const c = file("c.ts", { additions: 0, deletions: 3 })
  const files = [a, b, c]

  it("returns every file for a zero or negative limit", () => {
    expect(limitFiles(files, 0)).toEqual({ files, omitted: 0, loc: 0 })
    expect(limitFiles(files, -2)).toEqual({ files, omitted: 0, loc: 0 })
  })

  it("keeps only the first file at max 1 and reports the dropped LOC", () => {
    const result = limitFiles(files, 1)
    expect(result.files).toEqual([a])
    expect(result.omitted).toBe(2)
    expect(result.loc).toBe(8)
  })

  it("keeps every file when max exceeds the list", () => {
    expect(limitFiles(files, 10)).toEqual({ files, omitted: 0, loc: 0 })
  })

  it("does not split or reorder files", () => {
    const result = limitFiles(files, 2)
    expect(result.files.map((item) => item.path)).toEqual(["a.ts", "b.ts"])
    expect(result.files[0]).toBe(a)
    expect(result.files[1]).toBe(b)
    expect(result.omitted).toBe(1)
    expect(result.loc).toBe(3)
  })
})

describe("nextUnreviewed", () => {
  const files = ["a.ts", "b.ts", "c.ts", "d.ts"].map((path) => file(path))

  it("returns the next file after the current one", () => {
    expect(nextUnreviewed(files, new Set(), "a.ts")?.path).toBe("b.ts")
  })

  it("skips reviewed files", () => {
    expect(nextUnreviewed(files, new Set(["b.ts"]), "a.ts")?.path).toBe("c.ts")
  })

  it("wraps to the start of the list", () => {
    expect(nextUnreviewed(files, new Set(["a.ts"]), "d.ts")?.path).toBe("b.ts")
  })

  it("returns the current file when it is the only unreviewed one", () => {
    expect(nextUnreviewed(files, new Set(["a.ts", "b.ts", "c.ts"]), "d.ts")?.path).toBe("d.ts")
  })

  it("returns null when every file is reviewed", () => {
    expect(nextUnreviewed(files, new Set(files.map((item) => item.path)), "c.ts")).toBeNull()
  })

  it("returns null for an empty list", () => {
    expect(nextUnreviewed([], new Set())).toBeNull()
  })

  it("starts at the first unreviewed file without a current path", () => {
    expect(nextUnreviewed(files, new Set())?.path).toBe("a.ts")
    expect(nextUnreviewed(files, new Set(["a.ts"]))?.path).toBe("b.ts")
  })

  it("starts at the first unreviewed file when the current path is missing", () => {
    expect(nextUnreviewed(files, new Set(["a.ts"]), "gone.ts")?.path).toBe("b.ts")
  })
})

describe("fileWeight and sortByWeight", () => {
  it("weighs a file by changed lines", () => {
    expect(fileWeight(file("a.ts", { additions: 10, deletions: 2 }))).toBe(12)
    expect(fileWeight(file("b.ts"))).toBe(0)
  })

  it("sorts biggest change first without mutating the input", () => {
    const small = file("small.ts", { additions: 1 })
    const big = file("big.ts", { additions: 8, deletions: 4 })
    const medium = file("medium.ts", { additions: 5 })
    const input = [small, big, medium]

    expect(sortByWeight(input).map((item) => item.path)).toEqual(["big.ts", "medium.ts", "small.ts"])
    expect(input.map((item) => item.path)).toEqual(["small.ts", "big.ts", "medium.ts"])
  })

  it("keeps equal weights in input order", () => {
    const first = file("first.ts", { additions: 3, deletions: 2 })
    const second = file("second.ts", { additions: 5 })
    const third = file("third.ts", { additions: 1 })
    expect(sortByWeight([first, second, third]).map((item) => item.path)).toEqual([
      "first.ts",
      "second.ts",
      "third.ts",
    ])
  })

  it("puts a binary file with no changed lines last", () => {
    const binary = file("logo.png", { status: "binary", binary: true })
    const modified = file("a.ts", { additions: 2 })
    expect(sortByWeight([binary, modified]).map((item) => item.path)).toEqual(["a.ts", "logo.png"])
  })
})
