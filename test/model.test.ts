import { describe, expect, test } from "bun:test"
import { CHAR_DIFF_CAP, changeRuns, charRuns } from "../src/highlight"
import {
  DEFAULT_ROW_BUDGET_BYTES,
  MIN_ROW_BUDGET_BYTES,
  commentIndex,
  createRowCache,
  maxLineWidth,
  movedLineKeys,
  numberOf,
  rowsForFile,
  sideOf,
} from "../src/review/model"
import { estimateRowsBytes } from "../src/review/memory"
import type { Comment } from "../src/comments"
import type { DiffFile } from "../src/types"

function comment(over: Partial<Comment>): Comment {
  return {
    id: over.id ?? "c1",
    path: over.path ?? "src/a.ts",
    side: over.side ?? "new",
    line: over.line ?? 2,
    quote: over.quote ?? "",
    note: over.note ?? "note",
    status: over.status ?? "queued",
    severity: over.severity,
    category: over.category,
  }
}

const file: DiffFile = {
  path: "src/a.ts",
  oldPath: "src/a.ts",
  status: "modified",
  additions: 2,
  deletions: 1,
  binary: false,
  hunks: [
    {
      header: "@@ -1,3 +1,4 @@",
      oldStart: 1,
      newStart: 1,
      lines: [
        { kind: "context", text: "same", oldNo: 1, newNo: 1 },
        { kind: "del", text: "old value", oldNo: 2, newNo: null },
        { kind: "add", text: "new value", oldNo: null, newNo: 2 },
        { kind: "add", text: "extra", oldNo: null, newNo: 3 },
      ],
    },
  ],
}

describe("rowsForFile", () => {
  test("a hunk header precedes its lines", () => {
    const rows = rowsForFile(file, [])
    expect(rows[0]).toEqual({ kind: "hunk", header: "@@ -1,3 +1,4 @@" })
    expect(rows).toHaveLength(5)
  })

  test("a comment sits under the line it belongs to", () => {
    const rows = rowsForFile(file, [comment({ line: 3, note: "why?" })])
    expect(rows.map((row) => row.kind)).toEqual(["hunk", "line", "line", "line", "line", "comment"])
    const last = rows[5]
    expect(last.kind).toBe("comment")
    if (last.kind === "comment") expect(last.comment.note).toBe("why?")
  })

  test("old-side comments attach to deleted lines only", () => {
    const rows = rowsForFile(file, [comment({ side: "old", line: 2 })])
    const line = rows.find((row) => row.kind === "line" && row.line.kind === "del")
    expect(line && line.kind === "line" ? line.comments.length : 0).toBe(1)
  })

  test("no file yields no rows", () => {
    expect(rowsForFile(undefined, [])).toEqual([])
  })

  test("word runs are computed for a changed pair", () => {
    const rows = rowsForFile(file, [])
    const del = rows.find((row) => row.kind === "line" && row.line.kind === "del")
    const add = rows.find((row) => row.kind === "line" && row.line.kind === "add")
    expect(del?.kind === "line" ? del.runs : null).not.toBeNull()
    expect(add?.kind === "line" ? add.runs : null).not.toBeNull()
  })
})

describe("line helpers", () => {
  test("sideOf and numberOf follow the line kind", () => {
    expect(sideOf(file.hunks[0].lines[1])).toBe("old")
    expect(numberOf(file.hunks[0].lines[1])).toBe(2)
    expect(sideOf(file.hunks[0].lines[2])).toBe("new")
    expect(numberOf(file.hunks[0].lines[2])).toBe(2)
  })

  test("maxLineWidth is the longest raw line", () => {
    expect(maxLineWidth(file)).toBe("old value".length)
    expect(maxLineWidth(undefined)).toBe(0)
  })
})

function withText(file: DiffFile, text: string): DiffFile {
  return {
    ...file,
    hunks: file.hunks.map((hunk) => ({
      ...hunk,
      lines: hunk.lines.map((line) => (line.kind === "add" ? { ...line, text } : line)),
    })),
  }
}

function pairFile(before: string, after: string): DiffFile {
  return {
    ...file,
    path: "src/pair.ts",
    hunks: [
      {
        header: "@@ -1 +1 @@",
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: "del", text: before, oldNo: 1, newNo: null },
          { kind: "add", text: after, oldNo: null, newNo: 1 },
        ],
      },
    ],
  }
}

function bigFile(path: string, lines = 6000): DiffFile {
  return {
    ...file,
    path,
    oldPath: path,
    additions: 0,
    deletions: 0,
    hunks: [
      {
        header: `@@ -1,${lines} +1,${lines} @@`,
        oldStart: 1,
        newStart: 1,
        lines: Array.from({ length: lines }, (_value, index) => ({
          kind: "context" as const,
          text: `value${index}`,
          oldNo: index + 1,
          newNo: index + 1,
        })),
      },
    ],
  }
}

describe("createRowCache", () => {
  test("returns the same array for the same file and comments", () => {
    const cache = createRowCache()
    const first = cache.rowsForFile(file, [])
    expect(cache.rowsForFile(file, [])).toBe(first)
  })

  test("returns the same array for an equal comment set in a new array", () => {
    const cache = createRowCache()
    const comments = [comment({ line: 3, note: "why?" })]
    const first = cache.rowsForFile(file, comments)
    const equal = comments.map((item) => ({ ...item }))
    expect(cache.rowsForFile(file, equal)).toBe(first)
  })

  test("rebuilds when the file content changes", () => {
    const cache = createRowCache()
    const first = cache.rowsForFile(file, [])
    const changed = cache.rowsForFile(withText(file, "next value"), [])
    expect(changed).not.toBe(first)
    const add = changed.find((row) => row.kind === "line" && row.line.kind === "add")
    expect(add?.kind === "line" ? add.line.text : "").toBe("next value")
  })

  test("rebuilds when a comment is added to that file", () => {
    const cache = createRowCache()
    const first = cache.rowsForFile(file, [])
    const changed = cache.rowsForFile(file, [comment({ line: 3 })])
    expect(changed).not.toBe(first)
    expect(changed.some((row) => row.kind === "comment")).toBe(true)
  })

  test("rebuilds when a comment's severity changes", () => {
    const cache = createRowCache()
    const before = cache.rowsForFile(file, [comment({ line: 3, severity: "minor" })])
    const after = cache.rowsForFile(file, [comment({ line: 3, severity: "blocking" })])
    expect(after).not.toBe(before)
    const row = after.find((item) => item.kind === "comment")
    expect(row?.kind === "comment" ? row.comment.severity : null).toBe("blocking")
  })

  test("rebuilds when a comment's category changes", () => {
    const cache = createRowCache()
    const before = cache.rowsForFile(file, [comment({ line: 3, category: "question" })])
    const after = cache.rowsForFile(file, [comment({ line: 3, category: "security" })])
    expect(after).not.toBe(before)
  })

  test("a comment on another file does not rebuild this file", () => {
    const cache = createRowCache()
    const first = cache.rowsForFile(file, [])
    expect(cache.rowsForFile(file, [comment({ path: "src/other.ts" })])).toBe(first)
  })

  test("runs match the chosen run function for a table of pairs", () => {
    const cache = createRowCache()
    const pairs: [string, string][] = [
      ["", ""],
      ["hello", ""],
      ["", "hello"],
      ["const value = 1", "const value = 2"],
      ["same text", "same text"],
      ["a a a b", "a a b a"],
      ["one  space", "one space"],
      ["日本語 テスト", "日本語 テスト2"],
      ["👋 hello", "👋 world"],
      ["x", "x y z"],
    ]

    for (const [before, after] of pairs) {
      const rows = cache.rowsForFile(pairFile(before, after), [])
      const del = rows.find((row) => row.kind === "line" && row.line.kind === "del")
      const add = rows.find((row) => row.kind === "line" && row.line.kind === "add")
      const [expectedDel, expectedAdd] =
        before.length <= CHAR_DIFF_CAP && after.length <= CHAR_DIFF_CAP
          ? charRuns(before, after)
          : changeRuns(before, after)
      expect(del?.kind === "line" ? del.runs : null).toEqual(expectedDel)
      expect(add?.kind === "line" ? add.runs : null).toEqual(expectedAdd)
    }
  })

  test("chooses char runs for a pair at the cap", () => {
    const cache = createRowCache()
    const before = `${"x".repeat(CHAR_DIFF_CAP - 1)}a`
    const after = `${"x".repeat(CHAR_DIFF_CAP - 1)}b`
    const rows = cache.rowsForFile(pairFile(before, after), [])
    const del = rows.find((row) => row.kind === "line" && row.line.kind === "del")
    const add = rows.find((row) => row.kind === "line" && row.line.kind === "add")
    const changed = (runs: { text: string; changed: boolean }[] | null): string =>
      (runs ?? []).filter((run) => run.changed).map((run) => run.text).join("")

    expect(changed(del?.kind === "line" ? del.runs : null)).toBe("a")
    expect(changed(add?.kind === "line" ? add.runs : null)).toBe("b")
  })

  test("uses word runs for a pair one character over the cap", () => {
    const cache = createRowCache()
    const before = `${"x".repeat(CHAR_DIFF_CAP)}a`
    const after = `${"x".repeat(CHAR_DIFF_CAP)}b`
    const rows = cache.rowsForFile(pairFile(before, after), [])
    const del = rows.find((row) => row.kind === "line" && row.line.kind === "del")
    const add = rows.find((row) => row.kind === "line" && row.line.kind === "add")
    const [expectedDel, expectedAdd] = changeRuns(before, after)

    expect(del?.kind === "line" ? del.runs : null).toEqual(expectedDel)
    expect(add?.kind === "line" ? add.runs : null).toEqual(expectedAdd)
    expect(expectedDel.every((run) => run.changed)).toBe(true)
    expect(expectedAdd.every((run) => run.changed)).toBe(true)
  })

  test("maxLineWidth is recomputed when the file is replaced", () => {
    const cache = createRowCache()
    expect(cache.maxLineWidth(file)).toBe("old value".length)
    const wider = withText(file, "a much wider replacement line")
    expect(cache.maxLineWidth(wider)).toBe("a much wider replacement line".length)
    expect(cache.maxLineWidth(undefined)).toBe(0)
  })

  test("the cache stays bounded by bytes and clear empties it", () => {
    const cache = createRowCache()

    for (let index = 0; index < 300; index++) {
      cache.rowsForFile({ ...file, path: `src/f${index}.ts` }, [])
    }
    expect(cache.stats().rows).toBe(300)
    expect(cache.stats().rowsBytes).toBeGreaterThan(0)
    expect(cache.stats().rowsBytes).toBeLessThan(DEFAULT_ROW_BUDGET_BYTES)

    const lines = Array.from({ length: 10001 }, (_value, index) =>
      index % 2 === 0
        ? { kind: "del" as const, text: `before ${index}`, oldNo: index, newNo: null }
        : { kind: "add" as const, text: `after ${index}`, oldNo: null, newNo: index },
    )
    cache.rowsForFile(
      { ...file, path: "src/pairs.ts", hunks: [{ header: "@@", oldStart: 1, newStart: 1, lines }] },
      [],
    )
    expect(cache.stats().pairs).toBeGreaterThan(0)
    expect(cache.stats().pairs).toBeLessThanOrEqual(4000)
    expect(cache.stats().pairsBytes).toBeGreaterThan(0)

    cache.clear()
    expect(cache.stats()).toEqual({ rows: 0, pairs: 0, rowsBytes: 0, pairsBytes: 0 })
  })

  test("a custom pair limit bounds the pair cache", () => {
    const cache = createRowCache({ pairLimit: 2 })
    cache.rowsForFile(pairFile("one", "two"), [])
    cache.rowsForFile(pairFile("three", "four"), [])
    cache.rowsForFile(pairFile("five", "six"), [])
    expect(cache.stats().pairs).toBe(2)
  })
})

describe("budgeted row cache", () => {
  const files = ["a", "b", "c", "d", "e", "f"].map((name) => bigFile(`src/${name}.ts`))

  test("a tiny budget evicts by bytes", () => {
    const cache = createRowCache({ rowBudgetBytes: MIN_ROW_BUDGET_BYTES })
    for (const item of files) cache.rowsForFile(item, [])
    const stats = cache.stats()
    expect(stats.rows).toBeGreaterThan(0)
    expect(stats.rows).toBeLessThan(files.length)
    expect(stats.rowsBytes).toBeLessThanOrEqual(MIN_ROW_BUDGET_BYTES)
  })

  test("evicts the least recently used entry and keeps the touched one", () => {
    const cache = createRowCache({ rowBudgetBytes: MIN_ROW_BUDGET_BYTES })
    const first = cache.rowsForFile(files[0], [])
    cache.rowsForFile(files[1], [])
    expect(cache.stats().rows).toBe(2)
    expect(cache.rowsForFile(files[0], [])).toBe(first)
    cache.rowsForFile(files[2], [])
    expect(cache.stats().rows).toBe(2)
    expect(cache.rowsForFile(files[0], [])).toBe(first)
  })

  test("evictExcept keeps the current file and drops the rest", () => {
    const cache = createRowCache()
    const first = cache.rowsForFile(file, [])
    const other = cache.rowsForFile(pairFile("one", "two"), [])
    const bytes = cache.stats().rowsBytes
    expect(cache.stats().rows).toBe(2)
    cache.evictExcept(["src/a.ts"])
    expect(cache.stats().rows).toBe(1)
    expect(cache.stats().rowsBytes).toBe(estimateRowsBytes(first))
    expect(cache.stats().rowsBytes).toBeLessThan(bytes)
    expect(cache.rowsForFile(file, [])).toBe(first)
    expect(cache.rowsForFile(pairFile("one", "two"), [])).not.toBe(other)
  })

  test("stats reports the estimated bytes of rows and pairs", () => {
    const cache = createRowCache()
    const rows = cache.rowsForFile(file, [])
    const stats = cache.stats()
    expect(stats.rows).toBe(1)
    expect(stats.rowsBytes).toBe(estimateRowsBytes(rows))
    expect(stats.pairs).toBe(1)
    expect(stats.pairsBytes).toBeGreaterThan(0)
  })

  test("setBudget clamps to one megabyte and evicts immediately", () => {
    const cache = createRowCache()
    expect(cache.setBudget(1024)).toBe(MIN_ROW_BUDGET_BYTES)
    expect(cache.setBudget(Number.NaN)).toBe(MIN_ROW_BUDGET_BYTES)
    expect(cache.setBudget(Number.POSITIVE_INFINITY)).toBe(MIN_ROW_BUDGET_BYTES)
    expect(cache.setBudget(8 * 1024 * 1024)).toBe(8 * 1024 * 1024)

    const first = cache.rowsForFile(files[0], [])
    const second = cache.rowsForFile(files[1], [])
    cache.rowsForFile(files[2], [])
    expect(cache.stats().rows).toBe(3)
    cache.setBudget(1024)
    expect(cache.stats().rows).toBe(2)
    expect(cache.stats().rowsBytes).toBeLessThanOrEqual(MIN_ROW_BUDGET_BYTES)
    expect(cache.rowsForFile(files[1], [])).toBe(second)
    expect(cache.rowsForFile(files[0], [])).not.toBe(first)
  })

  test("ten thousand inserts stay under the budget", () => {
    const cache = createRowCache({ rowBudgetBytes: MIN_ROW_BUDGET_BYTES })
    for (let index = 0; index < 10_000; index++) {
      cache.rowsForFile(bigFile(`src/f${index}.ts`, 100), [])
    }
    expect(cache.stats().rows).toBeLessThan(10_000)
    expect(cache.stats().rowsBytes).toBeLessThanOrEqual(MIN_ROW_BUDGET_BYTES)
  })
})

describe("movedLineKeys", () => {
  const moveFile = (): DiffFile => ({
    ...file,
    path: "src/move.ts",
    hunks: [
      {
        header: "@@ -1,2 +1,1 @@",
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: "del", text: "moved line", oldNo: 2, newNo: null },
          { kind: "context", text: "kept", oldNo: 3, newNo: 1 },
        ],
      },
      {
        header: "@@ -10,1 +9,2 @@",
        oldStart: 10,
        newStart: 9,
        lines: [
          { kind: "add", text: "moved line", oldNo: null, newNo: 10 },
          { kind: "add", text: "fresh", oldNo: null, newNo: 11 },
        ],
      },
    ],
  })

  test("maps a moved addition to the deleted line and back", () => {
    const keys = movedLineKeys(moveFile())
    expect([...keys.added]).toEqual([[10, 2]])
    expect([...keys.deleted]).toEqual([[2, 10]])
  })

  test("returns empty maps for no file", () => {
    const keys = movedLineKeys(undefined)
    expect(keys.added.size).toBe(0)
    expect(keys.deleted.size).toBe(0)
  })

  test("caches the keys per file", () => {
    const cache = createRowCache()
    const moved = moveFile()
    const first = cache.movedLineKeys(moved)
    expect(cache.movedLineKeys(moved)).toBe(first)
    expect([...first.added]).toEqual([[10, 2]])
  })

  test("reads the file without mutating it", () => {
    const moved = moveFile()
    const before = JSON.stringify(moved)
    rowsForFile(moved, [])
    movedLineKeys(moved)
    createRowCache().movedLineKeys(moved)
    expect(JSON.stringify(moved)).toBe(before)
  })
})

describe("commentIndex", () => {
  test("counts only comments that are not sent", () => {
    const index = commentIndex([
      comment({ id: "a", path: "x.ts" }),
      comment({ id: "b", path: "x.ts", status: "detached" }),
      comment({ id: "c", path: "x.ts", status: "sent" }),
      comment({ id: "d", path: "y.ts" }),
    ])
    expect(index.count("x.ts")).toBe(2)
    expect(index.count("y.ts")).toBe(1)
    expect(index.count("missing.ts")).toBe(0)
  })

  test("partitions queued, detached and sent", () => {
    const index = commentIndex([
      comment({ id: "a", status: "queued" }),
      comment({ id: "b", status: "detached" }),
      comment({ id: "c", status: "sent" }),
    ])
    expect(index.queued.map((c) => c.id)).toEqual(["a"])
    expect(index.detached.map((c) => c.id)).toEqual(["b"])
    expect(index.sent.map((c) => c.id)).toEqual(["c"])
  })
})
