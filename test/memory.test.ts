import { describe, expect, test } from "bun:test"
import type { Comment } from "../src/comments"
import type { Run } from "../src/highlight"
import {
  LruMap,
  LruSet,
  estimateFileBytes,
  estimateRowsBytes,
  formatBytes,
  formatMemory,
  formatRatio,
  memoryReport,
  planUnload,
  rowBudgetFor,
  shouldUnload,
  unloadReason,
} from "../src/review/memory"
import type { Row } from "../src/review/model"
import type { DiffFile, DiffLine } from "../src/types"

const add = (text: string, no = 1): DiffLine => ({ kind: "add", text, oldNo: null, newNo: no })

function diffFile(path: string, hunkLines: DiffLine[][] = []): DiffFile {
  return {
    path,
    oldPath: path,
    status: "modified",
    additions: hunkLines.flat().filter((line) => line.kind === "add").length,
    deletions: hunkLines.flat().filter((line) => line.kind === "del").length,
    binary: false,
    hunks: hunkLines.map((lines, index) => ({
      header: `@@ -${index * 10 + 1},${lines.length} +${index * 10 + 1},${lines.length} @@`,
      oldStart: index * 10 + 1,
      newStart: index * 10 + 1,
      lines,
    })),
  }
}

function lineRow(text: string, comments: Comment[] = [], runs: Run[] | null = null): Row {
  return { kind: "line", line: add(text), runs, comments }
}

function hunkRow(header: string): Row {
  return { kind: "hunk", header }
}

function comment(id: string, note: string): Comment {
  return {
    id,
    path: "src/a.ts",
    side: "new",
    line: 1,
    quote: "quoted line",
    note,
    status: "queued",
  }
}

describe("estimateFileBytes", () => {
  test("an empty file still has a non-zero floor", () => {
    const file = diffFile("a.ts")
    expect(estimateFileBytes(file)).toBeGreaterThan(0)
  })

  test("the same file estimates the same bytes on every call", () => {
    const file = diffFile("src/a.ts", [[add("hello"), add("world")]])
    expect(estimateFileBytes(file)).toBe(estimateFileBytes(file))
  })

  test("more lines estimate more bytes", () => {
    const small = diffFile("src/a.ts", [[add("x")]])
    const medium = diffFile(
      "src/a.ts",
      [Array.from({ length: 100 }, (_value, index) => add(`line ${index}`))],
    )
    const large = diffFile(
      "src/a.ts",
      [Array.from({ length: 1000 }, (_value, index) => add(`line ${index}`))],
    )
    expect(estimateFileBytes(medium)).toBeGreaterThan(estimateFileBytes(small))
    expect(estimateFileBytes(large)).toBeGreaterThan(estimateFileBytes(medium))
  })

  test("more hunks estimate more bytes", () => {
    const one = diffFile("src/a.ts", [[add("x")]])
    const five = diffFile("src/a.ts", Array.from({ length: 5 }, (_value, index) => [add(`x${index}`)]))
    expect(estimateFileBytes(five)).toBeGreaterThan(estimateFileBytes(one))
  })

  test("longer text estimates more bytes than short text", () => {
    const short = diffFile("src/a.ts", [[add("x")]])
    const long = diffFile("src/a.ts", [[add("x".repeat(400))]])
    expect(estimateFileBytes(long)).toBeGreaterThan(estimateFileBytes(short))
  })

  test("a huge file stays finite and above a megabyte", () => {
    const lines = Array.from({ length: 50_000 }, (_value, index) => add(`const value${index} = compute(${index})`))
    const bytes = estimateFileBytes(diffFile("src/huge.ts", [lines]))
    expect(Number.isFinite(bytes)).toBe(true)
    expect(bytes).toBeGreaterThan(1_000_000)
  })
})

describe("estimateRowsBytes", () => {
  test("no rows estimate zero bytes", () => {
    expect(estimateRowsBytes([])).toBe(0)
  })

  test("more rows estimate more bytes", () => {
    expect(estimateRowsBytes([lineRow("x")])).toBeGreaterThan(0)
    expect(estimateRowsBytes([lineRow("x"), lineRow("y")])).toBeGreaterThan(estimateRowsBytes([lineRow("x")]))
  })

  test("a longer hunk header estimates more bytes", () => {
    expect(estimateRowsBytes([hunkRow("@@ -1 +1 @@")])).toBeGreaterThan(0)
    expect(estimateRowsBytes([hunkRow("@@ -1,900 +1,900 @@ function run()")])).toBeGreaterThan(
      estimateRowsBytes([hunkRow("@@ -1 +1 @@")]),
    )
  })

  test("word runs and comments add bytes to a line row", () => {
    const plain = lineRow("hello world")
    const withRuns = lineRow("hello world", [], [{ text: "hello", changed: true }])
    const withComment = lineRow("hello world", [comment("c1", "please rename")])
    expect(estimateRowsBytes([withRuns])).toBeGreaterThan(estimateRowsBytes([plain]))
    expect(estimateRowsBytes([withComment])).toBeGreaterThan(estimateRowsBytes([plain]))
  })

  test("a comment row estimates its body and id", () => {
    const row: Row = { kind: "comment", comment: comment("c1", "a note") }
    expect(estimateRowsBytes([row])).toBeGreaterThan(0)
    const longer: Row = { kind: "comment", comment: comment("c1", "a note that is much longer") }
    expect(estimateRowsBytes([longer])).toBeGreaterThan(estimateRowsBytes([row]))
  })
})

describe("memoryReport", () => {
  test("an empty diff with no rows totals the row bytes only", () => {
    const report = memoryReport({ files: [], rowBytes: 512, budgetBytes: 1024 })
    expect(report.totalBytes).toBe(512)
    expect(report.files).toEqual([])
    expect(report.largest).toEqual([])
    expect(report.overBudget).toBe(false)
    expect(report.headroom).toBe(512)
  })

  test("totals every file estimate plus the row bytes", () => {
    const first = diffFile("src/a.ts", [[add("one")]])
    const second = diffFile("src/b.ts", [[add("two"), add("three")]])
    const report = memoryReport({ files: [first, second], rowBytes: 700, budgetBytes: 1_000_000 })
    expect(report.totalBytes).toBe(estimateFileBytes(first) + estimateFileBytes(second) + 700)
    expect(report.files).toEqual([
      { path: "src/a.ts", bytes: estimateFileBytes(first) },
      { path: "src/b.ts", bytes: estimateFileBytes(second) },
    ])
  })

  test("largest lists the heaviest files first", () => {
    const small = diffFile("src/small.ts", [[add("x")]])
    const big = diffFile(
      "src/big.ts",
      [Array.from({ length: 200 }, (_value, index) => add(`line ${index}`))],
    )
    const medium = diffFile(
      "src/medium.ts",
      [Array.from({ length: 20 }, (_value, index) => add(`line ${index}`))],
    )
    const report = memoryReport({ files: [small, big, medium], rowBytes: 0, budgetBytes: 1_000_000 })
    expect(report.largest.map((file) => file.path)).toEqual(["src/big.ts", "src/medium.ts", "src/small.ts"])
  })

  test("ties in largest are ordered by path", () => {
    const report = memoryReport({
      files: [diffFile("b.ts"), diffFile("a.ts")],
      rowBytes: 0,
      budgetBytes: 1_000_000,
    })
    expect(report.largest.map((file) => file.path)).toEqual(["a.ts", "b.ts"])
  })

  test("headroom is what is left, and negative when over", () => {
    const file = diffFile("src/a.ts", [[add("x")]])
    const used = estimateFileBytes(file)
    const under = memoryReport({ files: [file], rowBytes: 0, budgetBytes: used + 100 })
    expect(under.headroom).toBe(100)
    expect(under.overBudget).toBe(false)
    const over = memoryReport({ files: [file], rowBytes: 0, budgetBytes: used - 100 })
    expect(over.headroom).toBe(-100)
    expect(over.overBudget).toBe(true)
  })
})

describe("shouldUnload and unloadReason", () => {
  test("under budget does not unload", () => {
    const report = memoryReport({
      files: [diffFile("a.ts")],
      rowBytes: 0,
      budgetBytes: 96 * 1024 * 1024,
    })
    expect(shouldUnload(report)).toBe(false)
    expect(unloadReason(report)).toBe("within 96.0 MB budget")
  })

  test("over budget names the overage and the total", () => {
    const file = diffFile("a.ts")
    const report = memoryReport({
      files: [file],
      rowBytes: 120 * 1024 * 1024,
      budgetBytes: 96 * 1024 * 1024,
    })
    expect(shouldUnload(report)).toBe(true)
    expect(unloadReason(report)).toBe("over budget by 24.0 MB (120.0 MB of 96.0 MB)")
  })
})

describe("planUnload", () => {
  const files = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"].map((path) => diffFile(path))

  test("a review under budget drops nothing", () => {
    expect(planUnload(files, { currentPath: "c.ts", keepRecent: 0, budgetBytes: 1000, fileBytes: () => 100 })).toEqual([])
  })

  test("an empty file list drops nothing", () => {
    expect(planUnload([], { currentPath: "", keepRecent: 0, budgetBytes: 0, fileBytes: () => 100 })).toEqual([])
  })

  test("drops the farthest files first", () => {
    const dropped = planUnload(files, { currentPath: "c.ts", keepRecent: 0, budgetBytes: 300, fileBytes: () => 100 })
    expect(dropped).toEqual(["a.ts", "e.ts"])
  })

  test("never drops the current file", () => {
    const single = [diffFile("only.ts")]
    expect(planUnload(single, { currentPath: "only.ts", keepRecent: 0, budgetBytes: 0, fileBytes: () => 100 })).toEqual([])
  })

  test("keeps the nearest neighbours", () => {
    const dropped = planUnload(files, { currentPath: "c.ts", keepRecent: 2, budgetBytes: 0, fileBytes: () => 100 })
    expect(dropped).toEqual(["a.ts", "e.ts"])
  })

  test("stops as soon as the budget fits", () => {
    const dropped = planUnload(files, { currentPath: "c.ts", keepRecent: 0, budgetBytes: 250, fileBytes: () => 100 })
    expect(dropped).toEqual(["a.ts", "e.ts", "b.ts"])
  })

  test("uses the supplied byte costs", () => {
    const uneven = [diffFile("a.ts"), diffFile("b.ts"), diffFile("c.ts")]
    const dropped = planUnload(uneven, { currentPath: "a.ts", keepRecent: 0, budgetBytes: 1000, fileBytes: () => 1000 })
    expect(dropped).toEqual(["c.ts", "b.ts"])
  })

  test("an unknown current path still drops deterministically", () => {
    const options = { currentPath: "missing.ts", keepRecent: 0, budgetBytes: 200, fileBytes: () => 100 }
    expect(planUnload(files, options)).toEqual(["a.ts", "b.ts", "c.ts"])
    expect(planUnload(files, options)).toEqual(["a.ts", "b.ts", "c.ts"])
  })

  test("leaves the input array untouched", () => {
    const order = files.map((file) => file.path)
    planUnload(files, { currentPath: "c.ts", keepRecent: 1, budgetBytes: 100, fileBytes: () => 100 })
    expect(files.map((file) => file.path)).toEqual(order)
  })
})

describe("formatBytes", () => {
  test("plain bytes keep no decimal", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(980)).toBe("980 B")
    expect(formatBytes(1023)).toBe("1023 B")
  })

  test("kilobytes, megabytes and gigabytes use one decimal", () => {
    expect(formatBytes(1024)).toBe("1.0 KB")
    expect(formatBytes(12.4 * 1024 * 1024)).toBe("12.4 MB")
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB")
  })

  test("a negative estimate keeps its sign", () => {
    expect(formatBytes(-2048)).toBe("-2.0 KB")
  })

  test("a non-finite value is not a number", () => {
    expect(formatBytes(Number.NaN)).toBe("n/a")
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("n/a")
  })
})

describe("formatRatio", () => {
  test("renders a percentage", () => {
    expect(formatRatio(50, 100)).toBe("50%")
    expect(formatRatio(1, 3)).toBe("33%")
    expect(formatRatio(150, 100)).toBe("150%")
  })

  test("no budget has no ratio", () => {
    expect(formatRatio(10, 0)).toBe("n/a")
    expect(formatRatio(10, -5)).toBe("n/a")
  })

  test("non-finite inputs have no ratio", () => {
    expect(formatRatio(Number.NaN, 100)).toBe("n/a")
    expect(formatRatio(10, Number.POSITIVE_INFINITY)).toBe("n/a")
  })
})

describe("rowBudgetFor", () => {
  test("splits the total between parsed files and rows", () => {
    const first = diffFile("src/a.ts", [[add("one"), add("two")]])
    const second = diffFile("src/b.ts", [[add("three")]])
    const fileBytes = estimateFileBytes(first) + estimateFileBytes(second)
    const split = rowBudgetFor([first, second], { totalBudgetBytes: 1_000_000 })
    expect(split.totalBytes).toBe(1_000_000)
    expect(split.fileBytes).toBe(fileBytes)
    expect(split.rowBytes).toBe(1_000_000 - fileBytes)
  })

  test("files over the total leave zero rows rather than a negative budget", () => {
    const file = diffFile("src/a.ts", [[add("x")]])
    const split = rowBudgetFor([file], { totalBudgetBytes: 1 })
    expect(split.rowBytes).toBe(0)
  })

  test("no files gives rows the whole budget", () => {
    expect(rowBudgetFor([], { totalBudgetBytes: 4096 })).toEqual({
      totalBytes: 4096,
      fileBytes: 0,
      rowBytes: 4096,
    })
  })

  test("a negative or non-finite total is zero", () => {
    expect(rowBudgetFor([], { totalBudgetBytes: -10 }).rowBytes).toBe(0)
    expect(rowBudgetFor([], { totalBudgetBytes: Number.POSITIVE_INFINITY }).rowBytes).toBe(0)
  })
})

describe("formatMemory", () => {
  test("one line shows used, ratio, budget and rows", () => {
    const report = memoryReport({
      files: [diffFile("a.ts")],
      rowBytes: 1024,
      budgetBytes: 4096,
    })
    expect(formatMemory(report)).toBe("memory 1.1 KB · 29% of 4.0 KB · rows 1.0 KB · 1 file")
  })

  test("an over-budget report ends with the overage", () => {
    const report = memoryReport({
      files: [diffFile("a.ts")],
      rowBytes: 120 * 1024 * 1024,
      budgetBytes: 96 * 1024 * 1024,
    })
    expect(formatMemory(report)).toBe(
      "memory 120.0 MB · 125% of 96.0 MB · rows 120.0 MB · 1 file · over by 24.0 MB",
    )
  })

  test("plural files and no rows", () => {
    const report = memoryReport({
      files: [diffFile("a.ts"), diffFile("b.ts")],
      rowBytes: 0,
      budgetBytes: 96 * 1024 * 1024,
    })
    expect(formatMemory(report)).toBe("memory 288 B · 0% of 96.0 MB · rows 0 B · 2 files")
  })
})

describe("LruSet", () => {
  test("keeps the most recent value last and evicts the oldest", () => {
    const evicted: string[] = []
    const set = new LruSet<string>(2, (value) => evicted.push(value))
    set.add("a")
    set.add("b")
    set.add("c")
    expect(set.values()).toEqual(["b", "c"])
    expect(evicted).toEqual(["a"])
    expect(set.size).toBe(2)
  })

  test("has counts hits and misses and refreshes the entry", () => {
    const set = new LruSet<string>(2)
    set.add("a")
    set.add("b")
    expect(set.has("a")).toBe(true)
    expect(set.has("missing")).toBe(false)
    expect(set.values()).toEqual(["b", "a"])
    expect(set.stats()).toEqual({ capacity: 2, size: 2, hits: 1, misses: 1 })
  })

  test("adding an existing value reports no change and refreshes it", () => {
    const set = new LruSet<string>(2)
    set.add("a")
    set.add("b")
    expect(set.add("a")).toBe(false)
    expect(set.add("c")).toBe(true)
    expect(set.values()).toEqual(["a", "c"])
  })

  test("delete removes without counting an eviction", () => {
    const evicted: string[] = []
    const set = new LruSet<string>(2, (value) => evicted.push(value))
    set.add("a")
    set.delete("a")
    expect(set.has("a")).toBe(false)
    expect(evicted).toEqual([])
  })

  test("clear empties the set and resets the counters", () => {
    const evicted: string[] = []
    const set = new LruSet<string>(2, (value) => evicted.push(value))
    set.add("a")
    set.has("a")
    set.has("missing")
    set.clear()
    expect(set.size).toBe(0)
    expect(set.values()).toEqual([])
    expect(evicted).toEqual([])
    expect(set.stats()).toEqual({ capacity: 2, size: 0, hits: 0, misses: 0 })
  })

  test("a capacity below one is rejected", () => {
    expect(() => new LruSet<string>(0)).toThrow(/positive integer/)
    expect(() => new LruSet<string>(1.5)).toThrow(/positive integer/)
  })
})

describe("LruMap", () => {
  test("get returns a hit and makes the entry newest", () => {
    const map = new LruMap<string, number>(2)
    map.set("a", 1)
    map.set("b", 2)
    expect(map.get("a")).toBe(1)
    expect(map.keys()).toEqual(["b", "a"])
    expect(map.stats()).toEqual({ capacity: 2, size: 2, hits: 1, misses: 0 })
  })

  test("a miss returns undefined and counts", () => {
    const map = new LruMap<string, number>(2)
    expect(map.get("missing")).toBeUndefined()
    expect(map.stats().misses).toBe(1)
  })

  test("peek reads without counting or reordering", () => {
    const map = new LruMap<string, number>(2)
    map.set("a", 1)
    map.set("b", 2)
    expect(map.peek("a")).toBe(1)
    expect(map.keys()).toEqual(["a", "b"])
    expect(map.stats().hits).toBe(0)
  })

  test("eviction calls onEvict with the value and key", () => {
    const evicted: Array<[string, number]> = []
    const map = new LruMap<string, number>(2, (value, key) => evicted.push([key, value]))
    map.set("a", 1)
    map.set("b", 2)
    map.set("c", 3)
    expect(evicted).toEqual([["a", 1]])
    expect(map.keys()).toEqual(["b", "c"])
  })

  test("updating an existing key keeps the size and does not evict", () => {
    const evicted: string[] = []
    const map = new LruMap<string, number>(2, (_value, key) => evicted.push(key))
    map.set("a", 1)
    map.set("b", 2)
    map.set("a", 10)
    expect(map.get("a")).toBe(10)
    expect(map.keys()).toEqual(["b", "a"])
    expect(evicted).toEqual([])
  })

  test("clear empties the map and resets the counters", () => {
    const map = new LruMap<string, number>(2)
    map.set("a", 1)
    map.get("a")
    map.clear()
    expect(map.size).toBe(0)
    expect(map.keys()).toEqual([])
    expect(map.stats()).toEqual({ capacity: 2, size: 0, hits: 0, misses: 0 })
  })

  test("a capacity below one is rejected", () => {
    expect(() => new LruMap<string, number>(0)).toThrow(/positive integer/)
  })
})
