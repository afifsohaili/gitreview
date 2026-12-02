import { describe, expect, test } from "bun:test"
import { commentIndex, maxLineWidth, numberOf, rowsForFile, sideOf } from "../src/review/model"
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
