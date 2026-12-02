import { describe, expect, test } from "bun:test"
import { CHAR_DIFF_CAP, changeRuns, charRuns } from "../src/highlight"
import {
  DEFAULT_ROW_BUDGET_BYTES,
  MIN_ROW_BUDGET_BYTES,
  commentIndex,
  createRowCache,
  foldIndex,
  foldKey,
  foldStats,
  maxLineWidth,
  movedLineKeys,
  numberOf,
  rowsForFile,
  rowsForFileFolded,
  sideOf,
  toggleFold,
  type FoldRow,
} from "../src/review/model"
import { estimateRowsBytes } from "../src/review/memory"
import { foldHidingRow, foldIntent } from "../src/ui/fold"
import type { Comment } from "../src/comments"
import type { DiffFile, DiffLine } from "../src/types"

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

const contextLine = (index: number): DiffLine => ({
  kind: "context",
  text: `line ${index}`,
  oldNo: index + 1,
  newNo: index + 1,
})
const contextRun = (count: number): DiffLine[] =>
  Array.from({ length: count }, (_value, index) => contextLine(index))
const addLine = (newNo: number): DiffLine => ({ kind: "add", text: `add ${newNo}`, oldNo: null, newNo })
const delLine = (oldNo: number): DiffLine => ({ kind: "del", text: `del ${oldNo}`, oldNo, newNo: null })

function foldFile(path: string, lines: DiffLine[]): DiffFile {
  return {
    ...file,
    path,
    oldPath: path,
    additions: lines.filter((line) => line.kind === "add").length,
    deletions: lines.filter((line) => line.kind === "del").length,
    hunks: [{ header: "@@ -1 +1 @@", oldStart: 1, newStart: 1, lines }],
  }
}

type FoldedRows = ReturnType<typeof rowsForFileFolded>

function foldRows(rows: FoldedRows): FoldRow[] {
  return rows.filter((row): row is FoldRow => row.kind === "fold")
}

function lineRows(rows: FoldedRows): Extract<FoldedRows[number], { kind: "line" }>[] {
  return rows.filter((row): row is Extract<FoldedRows[number], { kind: "line" }> => row.kind === "line")
}

describe("foldUnchanged rows", () => {
  test("context 3 folds the middle of a long unchanged hunk", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", contextRun(10)), [], {})
    expect(rows.map((row) => row.kind)).toEqual([
      "hunk",
      "line",
      "line",
      "line",
      "fold",
      "line",
      "line",
      "line",
    ])
    expect(foldRows(rows)).toEqual([{ kind: "fold", hidden: 4, afterLine: 2 }])
    expect(lineRows(rows).map((row) => numberOf(row.line))).toEqual([1, 2, 3, 8, 9, 10])
  })

  test("context 0 folds a run at the hunk start", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", [...contextRun(3), addLine(4)]), [], {
      context: 0,
    })
    expect(rows.map((row) => row.kind)).toEqual(["hunk", "fold", "line"])
    expect(foldRows(rows)).toEqual([{ kind: "fold", hidden: 3, afterLine: -1 }])
  })

  test("context 0 folds a run at the hunk end", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", [addLine(1), ...contextRun(4)]), [], {
      context: 0,
    })
    expect(rows.map((row) => row.kind)).toEqual(["hunk", "line", "fold"])
    expect(foldRows(rows)).toEqual([{ kind: "fold", hidden: 4, afterLine: 0 }])
  })

  test("context 1 keeps one line at each side of the fold", () => {
    const input = contextRun(5)
    const rows = rowsForFileFolded(foldFile("src/fold.ts", input), [], { context: 1 })
    expect(lineRows(rows).map((row) => row.line)).toEqual([input[0], input[4]])
    expect(foldRows(rows)).toEqual([{ kind: "fold", hidden: 3, afterLine: 0 }])
  })

  test("an expanded key restores the hidden lines and drops the fold row", () => {
    const input = contextRun(10)
    const file = foldFile("src/fold.ts", input)
    const folded = rowsForFileFolded(file, [], { context: 3 })
    const [fold] = foldIndex(folded)
    const expanded = new Set([foldKey(file.path, fold)])

    const open = rowsForFileFolded(file, [], { context: 3, expanded })
    expect(foldRows(open)).toEqual([])
    expect(lineRows(open).map((row) => row.line)).toEqual(input)
  })

  test("expanding one fold leaves the other folded", () => {
    const file = foldFile("src/fold.ts", [...contextRun(8), addLine(9), ...contextRun(8)])
    const folded = rowsForFileFolded(file, [], { context: 1 })
    const folds = foldIndex(folded)
    expect(folds).toHaveLength(2)
    const expanded = new Set([foldKey(file.path, folds[0])])

    const open = rowsForFileFolded(file, [], { context: 1, expanded })
    expect(foldRows(open)).toHaveLength(1)
    expect(foldRows(open)[0]).toEqual({
      kind: "fold",
      hidden: folds[1].hidden,
      afterLine: folds[1].afterLine,
    })
  })

  test("a comment inside a hidden run splits the run around it", () => {
    const file = foldFile("src/fold.ts", contextRun(10))
    const rows = rowsForFileFolded(file, [comment({ path: "src/fold.ts", line: 5 })], { context: 3 })

    expect(rows.map((row) => row.kind)).toEqual([
      "hunk",
      "line",
      "line",
      "line",
      "fold",
      "line",
      "comment",
      "fold",
      "line",
      "line",
      "line",
    ])
    expect(foldRows(rows)).toEqual([
      { kind: "fold", hidden: 1, afterLine: 2 },
      { kind: "fold", hidden: 2, afterLine: 4 },
    ])
    expect(lineRows(rows).map((row) => numberOf(row.line))).toEqual([1, 2, 3, 5, 8, 9, 10])
  })

  test("a comment on a visible context line does not add a fold", () => {
    const rows = rowsForFileFolded(
      foldFile("src/fold.ts", contextRun(10)),
      [comment({ path: "src/fold.ts", line: 2 })],
      { context: 3 },
    )
    expect(foldRows(rows)).toEqual([{ kind: "fold", hidden: 4, afterLine: 2 }])
    expect(rows.filter((row) => row.kind === "comment")).toHaveLength(1)
  })

  test("a run of exactly twice the context does not fold", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", contextRun(6)), [], { context: 3 })
    expect(foldRows(rows)).toEqual([])
    expect(lineRows(rows)).toHaveLength(6)
  })

  test("keeps folds inside their own hunk", () => {
    const first = contextRun(10)
    const second = contextRun(10)
    const twoHunks: DiffFile = {
      ...file,
      path: "src/fold.ts",
      hunks: [
        { header: "@@ -1,10 +1,10 @@", oldStart: 1, newStart: 1, lines: first },
        { header: "@@ -20,10 +20,10 @@", oldStart: 20, newStart: 20, lines: second },
      ],
    }
    const rows = rowsForFileFolded(twoHunks, [], { context: 3 })
    expect(foldRows(rows)).toEqual([
      { kind: "fold", hidden: 4, afterLine: 2 },
      { kind: "fold", hidden: 4, afterLine: 2 },
    ])
    expect(rows.filter((row) => row.kind === "hunk")).toHaveLength(2)
  })

  test("no file yields no rows", () => {
    expect(rowsForFileFolded(undefined, [], {})).toEqual([])
  })

  test("does not mutate the file, its lines, comments, or the expanded set", () => {
    const input = contextRun(10)
    const file = foldFile("src/fold.ts", input)
    const comments = [comment({ path: "src/fold.ts", line: 5 })]
    const expanded = new Set<string>()
    const before = JSON.stringify({ file, comments })

    rowsForFileFolded(file, comments, { context: 1, expanded })

    expect(JSON.stringify({ file, comments })).toBe(before)
    expect(expanded.size).toBe(0)
  })
})

describe("foldIndex", () => {
  test("returns each fold with its row index", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", contextRun(10)), [], { context: 3 })
    expect(foldIndex(rows)).toEqual([{ index: 4, kind: "fold", hidden: 4, afterLine: 2 }])
  })

  test("returns no folds for rows without fold rows", () => {
    expect(foldIndex(rowsForFile(foldFile("src/fold.ts", contextRun(6)), []))).toEqual([])
  })

  test("keys are stable for the same path and fold", () => {
    const file = foldFile("src/fold.ts", contextRun(10))
    const first = foldIndex(rowsForFileFolded(file, [], { context: 3 }))[0]
    const second = foldIndex(rowsForFileFolded(file, [], { context: 3 }))[0]

    expect(foldKey(file.path, first)).toBe("src/fold.ts:2:4")
    expect(foldKey(file.path, first)).toBe(foldKey(file.path, second))
  })
})

describe("toggleFold", () => {
  test("adds a key without mutating the input set", () => {
    const expanded = new Set(["a"])
    const next = toggleFold(expanded, "b")
    expect([...next]).toEqual(["a", "b"])
    expect([...expanded]).toEqual(["a"])
  })

  test("removes a key that is already expanded", () => {
    const next = toggleFold(new Set(["a", "b"]), "a")
    expect([...next]).toEqual(["b"])
    expect(toggleFold(next, "b").size).toBe(0)
  })

  test("toggling twice restores the original set", () => {
    const expanded = new Set(["a"])
    const once = toggleFold(expanded, "b")
    expect([...toggleFold(once, "b")]).toEqual(["a"])
  })
})

describe("foldStats", () => {
  test("counts rows, folds and hidden lines", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", contextRun(10)), [], { context: 3 })
    expect(foldStats(rows)).toEqual({ rows: 8, folds: 1, hidden: 4 })
  })

  test("counts every fold of a multi-fold file", () => {
    const rows = rowsForFileFolded(foldFile("src/fold.ts", [...contextRun(8), addLine(9), ...contextRun(8)]), [], {
      context: 1,
    })
    expect(foldStats(rows)).toEqual({ rows: 8, folds: 2, hidden: 12 })
  })

  test("reports zero for rows without folds", () => {
    const rows = rowsForFile(foldFile("src/fold.ts", contextRun(6)), [])
    expect(foldStats(rows)).toEqual({ rows: 7, folds: 0, hidden: 0 })
  })
})

describe("foldIntent", () => {
  test("za on a fold row opens that fold", () => {
    expect(foldIntent("toggle", true, 0)).toBe("fold")
  })

  test("za on any other row keeps the directory toggle", () => {
    expect(foldIntent("toggle", false, 2)).toBe("directory")
  })

  test("zc clears the file's folds before the directory", () => {
    expect(foldIntent("close", true, 1)).toBe("folds")
    expect(foldIntent("close", false, 2)).toBe("folds")
  })

  test("zc with no expanded folds still closes the directory", () => {
    expect(foldIntent("close", false, 0)).toBe("directory")
  })

  test("zo stays the directory-open key", () => {
    expect(foldIntent("open", true, 3)).toBe("directory")
    expect(foldIntent("open", false, 0)).toBe("directory")
  })
})

describe("foldHidingRow", () => {
  test("maps a hidden line to the fold that swallows it", () => {
    const file = foldFile("src/fold.ts", contextRun(10))
    const plain = rowsForFile(file, [])
    const folded = rowsForFileFolded(file, [], { context: 3 })
    const target = plain.findIndex((row) => row.kind === "line" && numberOf(row.line) === 5)

    expect(foldHidingRow(folded, plain, target)).toEqual({
      kind: "fold",
      hidden: 4,
      afterLine: 2,
    })
  })

  test("returns null for a visible line", () => {
    const file = foldFile("src/fold.ts", contextRun(10))
    const plain = rowsForFile(file, [])
    const folded = rowsForFileFolded(file, [], { context: 3 })
    const target = plain.findIndex((row) => row.kind === "line" && numberOf(row.line) === 1)

    expect(foldHidingRow(folded, plain, target)).toBeNull()
  })

  test("returns null when no fold hides the row", () => {
    const file = foldFile("src/fold.ts", contextRun(6))
    const plain = rowsForFile(file, [])
    const folded = rowsForFileFolded(file, [], { context: 3 })
    const target = plain.findIndex((row) => row.kind === "line" && numberOf(row.line) === 3)

    expect(foldHidingRow(folded, plain, target)).toBeNull()
  })

  test("returns null for an index outside the plain rows", () => {
    const file = foldFile("src/fold.ts", contextRun(10))
    const plain = rowsForFile(file, [])
    const folded = rowsForFileFolded(file, [], { context: 3 })

    expect(foldHidingRow(folded, plain, -1)).toBeNull()
    expect(foldHidingRow(folded, plain, plain.length)).toBeNull()
  })
})
