import { describe, expect, it } from "bun:test"
import { parsePatch } from "../src/patch"
import { rowsForFile, type Row } from "../src/review/model"
import { KEYMAP } from "../src/ui/keymap"
import {
  deleteCommentsInRange,
  operatorSummary,
  operatorTarget,
  osc52Sequence,
  parseOperator,
  yankPayload,
  type OperatorSource,
  type OperatorTarget,
} from "../src/ui/operators"
import type { Comment } from "../src/comments"
import type { DiffFile } from "../src/types"

const PATCH = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,5 @@
 one
 two
-old value
+new value
+more
+most
@@ -10,2 +12,2 @@
 ten
-old ten
+new ten
`

const comment: Comment = {
  id: "c1",
  path: "src/a.ts",
  side: "new",
  line: 4,
  quote: "more",
  note: "keep it",
  status: "queued",
}

const fixture = (comments: Comment[] = [comment]): { file: DiffFile; rows: Row[]; source: OperatorSource } => {
  const [file] = parsePatch(PATCH)
  const rows = rowsForFile(file, comments)
  return { file, rows, source: { path: file.path, rows } }
}

const target = (overrides: Partial<OperatorTarget>): OperatorTarget => ({
  kind: "range",
  lines: [],
  path: "src/a.ts",
  start: 0,
  end: 0,
  ...overrides,
})

describe("parseOperator", () => {
  it("reads y as a complete yank", () => {
    expect(parseOperator("y", "")).toEqual({ operator: "yank", pending: "" })
  })

  it("reads yy as a completed yank prefix", () => {
    expect(parseOperator("y", "y")).toEqual({ operator: "yank", pending: "" })
  })

  it("holds d until the second d, so dd keeps working", () => {
    expect(parseOperator("d", "")).toEqual({ operator: "delete", pending: "d" })
    expect(parseOperator("d", "d")).toEqual({ operator: "delete", pending: "" })
  })

  it("reads c as a complete comment", () => {
    expect(parseOperator("c", "")).toEqual({ operator: "comment", pending: "" })
  })

  it("returns null for an unknown key and for a mismatched pending", () => {
    expect(parseOperator("x", "")).toBeNull()
    expect(parseOperator("3", "")).toBeNull()
    expect(parseOperator("c", "d")).toBeNull()
    expect(parseOperator("d", "y")).toBeNull()
  })

  it("leaves shift keys to the caller", () => {
    expect(parseOperator("Y", "")).toBeNull()
    expect(parseOperator("D", "")).toBeNull()
  })
})

describe("operatorTarget", () => {
  it("builds a range from a forward visual span", () => {
    const { source } = fixture()
    const picked = operatorTarget(source, 4, 5, "yank")
    expect(picked).toEqual({
      kind: "range",
      lines: [3, 4],
      path: "src/a.ts",
      start: 3,
      end: 4,
    })
  })

  it("builds a line target when anchor and cursor are the same row", () => {
    const { source } = fixture()
    expect(operatorTarget(source, 4, 4, "yank")).toEqual({
      kind: "line",
      lines: [3],
      path: "src/a.ts",
      start: 3,
      end: 3,
    })
  })

  it("skips hunk headers and comment rows but keeps both sides", () => {
    const { source, rows } = fixture()
    const commentRow = rows.findIndex((row) => row.kind === "comment")
    const picked = operatorTarget(source, 3, commentRow, "yank")
    expect(picked).toEqual({
      kind: "range",
      lines: [3, 3, 4],
      path: "src/a.ts",
      start: 3,
      end: 4,
    })
  })

  it("names the comment kind for a delete", () => {
    const { source } = fixture()
    expect(operatorTarget(source, 4, 5, "delete")?.kind).toBe("comment")
  })

  it("returns null when the span holds no line rows", () => {
    const rows: Row[] = [
      { kind: "hunk", header: "@@ -1 +1 @@" },
      { kind: "comment", comment },
    ]
    expect(operatorTarget({ path: "src/a.ts", rows }, 0, 1, "yank")).toBeNull()
    expect(operatorTarget({ path: "src/a.ts", rows: [] }, 0, 0, "yank")).toBeNull()
  })
})

describe("yankPayload", () => {
  it("prints path:line for one line", () => {
    expect(yankPayload(target({ kind: "line", lines: [12], start: 12, end: 12 }), "", "path")).toBe("src/a.ts:12")
  })

  it("prints path:start-end for a range", () => {
    expect(yankPayload(target({ lines: [3, 4, 5], start: 3, end: 5 }), "", "path")).toBe("src/a.ts:3-5")
  })

  it("quotes every line", () => {
    expect(yankPayload(target({ lines: [3, 4], start: 3, end: 4 }), "one\ntwo", "quote")).toBe("> one\n> two")
  })

  it("builds a minimal unified hunk", () => {
    expect(yankPayload(target({ lines: [3, 4], start: 3, end: 4 }), "one\ntwo", "patch")).toBe(
      ["--- a/src/a.ts", "+++ b/src/a.ts", "@@ -3,2 +3,2 @@", " one", " two"].join("\n"),
    )
  })

  it("returns an empty payload when there is no text", () => {
    expect(yankPayload(target({ lines: [3], start: 3, end: 3 }), "", "quote")).toBe("")
    expect(yankPayload(target({ lines: [3], start: 3, end: 3 }), "", "patch")).toBe("")
  })

  it("drops a trailing newline instead of emitting a blank quoted line", () => {
    expect(yankPayload(target({ lines: [3], start: 3, end: 3 }), "one\n", "quote")).toBe("> one")
  })
})

describe("deleteCommentsInRange", () => {
  it("returns only queued comments inside the range", () => {
    const comments: Comment[] = [
      { ...comment, id: "in", line: 3 },
      { ...comment, id: "edge", line: 5, endLine: 7 },
      { ...comment, id: "out", line: 9 },
      { ...comment, id: "sent", line: 4, status: "sent" },
      { ...comment, id: "detached", line: 4, status: "detached" },
      { ...comment, id: "other-path", line: 4, path: "src/b.ts" },
    ]
    const picked = target({ kind: "comment", lines: [3, 4, 5], start: 3, end: 5 })
    expect(deleteCommentsInRange(comments, picked)).toEqual(["in", "edge"])
  })

  it("uses the multi-line span of a comment", () => {
    const comments: Comment[] = [{ ...comment, id: "span", line: 2, endLine: 6 }]
    expect(deleteCommentsInRange(comments, target({ kind: "comment", start: 4, end: 4 }))).toEqual(["span"])
  })

  it("returns no ids when the range is empty or nothing matches", () => {
    expect(deleteCommentsInRange([], target({ kind: "comment", start: 1, end: 2 }))).toEqual([])
    expect(deleteCommentsInRange([comment], target({ kind: "comment", start: 90, end: 99 }))).toEqual([])
  })
})

describe("operatorSummary", () => {
  it("summarises a line yank", () => {
    expect(operatorSummary("yank", target({ kind: "line", lines: [12], start: 12, end: 12 }))).toBe(
      "yanked src/a.ts:12",
    )
  })

  it("summarises a range yank with its line count", () => {
    expect(operatorSummary("yank", target({ lines: [3, 4, 5], start: 3, end: 5 }))).toBe(
      "yanked src/a.ts:3-5 (3 lines)",
    )
  })

  it("counts deleted comments, including none", () => {
    expect(operatorSummary("delete", target({ kind: "comment", lines: [3, 4], start: 3, end: 4 }), 2)).toBe(
      "deleted 2 comments in src/a.ts:3-4",
    )
    expect(operatorSummary("delete", target({ kind: "comment", lines: [3], start: 3, end: 3 }), 1)).toBe(
      "deleted 1 comment in src/a.ts:3",
    )
    expect(operatorSummary("delete", target({ kind: "comment", lines: [3], start: 3, end: 3 }), 0)).toBe(
      "no queued comments in src/a.ts:3",
    )
  })

  it("summarises comment and jump", () => {
    expect(operatorSummary("comment", target({ lines: [3, 4], start: 3, end: 4 }))).toBe("comment src/a.ts:3-4")
    expect(operatorSummary("jump", target({ kind: "line", lines: [9], start: 9, end: 9 }))).toBe(
      "jumped to src/a.ts:9",
    )
  })

  it("leaves out the colon when there is no path", () => {
    expect(operatorSummary("yank", target({ path: "", kind: "line", lines: [7], start: 7, end: 7 }))).toBe(
      "yanked 7",
    )
  })
})

describe("osc52Sequence", () => {
  it("wraps the base64 text in an OSC52 clipboard sequence", () => {
    const sequence = osc52Sequence("hi", {}, true)
    expect(sequence).not.toBeNull()
    expect(sequence).toContain("\u001b]52;c;")
    expect(sequence).toContain(Buffer.from("hi", "utf8").toString("base64"))
    expect(sequence!.endsWith("\u0007")).toBe(true)
  })

  it("wraps for tmux so the outer terminal sees it", () => {
    const sequence = osc52Sequence("hi", { TMUX: "/tmp/tmux-501/default,1,0" }, true)
    expect(sequence!.startsWith("\u001bPtmux;\u001b")).toBe(true)
  })

  it("returns null when there is no tty, no text, or a dumb terminal", () => {
    expect(osc52Sequence("hi", {}, false)).toBeNull()
    expect(osc52Sequence("", {}, true)).toBeNull()
    expect(osc52Sequence("hi", { TERM: "dumb" }, true)).toBeNull()
  })
})

describe("keymap conflicts", () => {
  it("leaves y and Y free for the operator keys", () => {
    const keys = KEYMAP.flatMap((entry) => entry.keys)
    expect(keys).not.toContain("y")
    expect(keys).not.toContain("Y")
  })

  it("keeps dd as the only delete-comment binding", () => {
    const entry = KEYMAP.find((item) => item.action === "delete-comment")
    expect(entry?.keys).toEqual(["dd"])
  })
})
