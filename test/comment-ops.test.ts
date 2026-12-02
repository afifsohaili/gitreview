import { describe, expect, it } from "bun:test"
import type { Comment } from "../src/comments"
import type { DiffFile, LineKind } from "../src/types"
import {
  applyToAll,
  findDuplicates,
  mergeDuplicates,
  moveComment,
  normalizeNote,
  occurrences,
  OCCURRENCE_LIMIT,
  summarizeOps,
} from "../src/review/comment-ops"

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1",
  path: "src/a.ts",
  side: "new",
  line: 2,
  quote: "const value = 1",
  note: "extract this",
  status: "queued",
  ...over,
})

type LineSpec = {
  text: string
  kind?: LineKind
  oldNo?: number | null
  newNo?: number | null
}

const file = (path: string, lines: LineSpec[]): DiffFile => ({
  path,
  oldPath: path,
  status: "modified",
  additions: lines.filter((line) => line.kind === "add").length,
  deletions: lines.filter((line) => line.kind === "del").length,
  binary: false,
  hunks: [
    {
      header: "@@ -1,99 +1,99 @@",
      oldStart: 1,
      newStart: 1,
      lines: lines.map((line, index) => {
        const kind = line.kind ?? "context"
        return {
          kind,
          text: line.text,
          oldNo: line.oldNo === undefined ? (kind === "add" ? null : index + 1) : line.oldNo,
          newNo: line.newNo === undefined ? (kind === "del" ? null : index + 1) : line.newNo,
        }
      }),
    },
  ],
})

describe("normalizeNote", () => {
  it("lowercases and collapses whitespace", () => {
    expect(normalizeNote("  Fix   THIS\tnow \n")).toBe("fix this now")
  })

  it("strips trailing punctuation", () => {
    expect(normalizeNote("Add a test.")).toBe("add a test")
    expect(normalizeNote("Really?!...")).toBe("really")
    expect(normalizeNote("One, two; three:")).toBe("one, two; three")
  })

  it("keeps punctuation inside the note", () => {
    expect(normalizeNote("don't use any")).toBe("don't use any")
  })

  it("normalises unicode case, spaces and punctuation", () => {
    expect(normalizeNote("Café  déjà vu…")).toBe("café déjà vu")
    expect(normalizeNote("修正してください。")).toBe("修正してください")
  })

  it("returns an empty string for an empty note", () => {
    expect(normalizeNote("")).toBe("")
    expect(normalizeNote("   ... ")).toBe("")
  })
})

describe("findDuplicates", () => {
  it("groups the same path and normalised note", () => {
    const groups = findDuplicates([
      comment({ id: "a", note: "Extract this." }),
      comment({ id: "b", note: "  extract   THIS " }),
    ])
    expect(groups).toEqual([{ path: "src/a.ts", note: "extract this", ids: ["a", "b"] }])
  })

  it("keeps the same note on different paths in separate groups", () => {
    const groups = findDuplicates([
      comment({ id: "a", path: "src/a.ts" }),
      comment({ id: "b", path: "src/b.ts" }),
      comment({ id: "c", path: "src/b.ts" }),
    ])
    expect(groups).toEqual([{ path: "src/b.ts", note: "extract this", ids: ["b", "c"] }])
  })

  it("ignores sent comments and includes detached ones", () => {
    const groups = findDuplicates([
      comment({ id: "a", status: "detached" }),
      comment({ id: "b", status: "sent" }),
      comment({ id: "c" }),
    ])
    expect(groups).toEqual([{ path: "src/a.ts", note: "extract this", ids: ["a", "c"] }])
  })

  it("keeps groups and ids in first-appearance order", () => {
    const groups = findDuplicates([
      comment({ id: "z", note: "second" }),
      comment({ id: "y", note: "first" }),
      comment({ id: "x", note: "Second!" }),
      comment({ id: "w", note: "first." }),
    ])
    expect(groups.map((group) => group.ids)).toEqual([
      ["z", "x"],
      ["y", "w"],
    ])
  })

  it("does not group empty or punctuation-only notes", () => {
    expect(findDuplicates([comment({ id: "a", note: " " }), comment({ id: "b", note: "..." })])).toEqual([])
  })

  it("returns nothing for no comments", () => {
    expect(findDuplicates([])).toEqual([])
  })
})

describe("mergeDuplicates", () => {
  it("keeps the oldest id and records the removed ids", () => {
    const result = mergeDuplicates([
      comment({ id: "c9", note: "Extract this" }),
      comment({ id: "c10", note: "extract this." }),
      comment({ id: "c8", note: "EXTRACT THIS" }),
    ])
    expect(result.merged).toEqual([{ kept: "c10", removed: ["c9", "c8"] }])
    expect(result.comments.map((item) => item.id)).toEqual(["c10"])
    expect(result.comments[0].note).toBe("extract this.")
  })

  it("widens the range to the minimum and maximum line", () => {
    const result = mergeDuplicates([
      comment({ id: "a", line: 6, endLine: 8 }),
      comment({ id: "b", line: 2 }),
      comment({ id: "c", line: 4, endLine: 10 }),
    ])
    expect(result.comments[0].line).toBe(2)
    expect(result.comments[0].endLine).toBe(10)
  })

  it("joins different notes once each", () => {
    const result = mergeDuplicates([
      comment({ id: "a", note: "Extract this." }),
      comment({ id: "b", note: "extract this" }),
      comment({ id: "c", note: "EXTRACT THIS." }),
    ])
    expect(result.comments[0].note).toBe("Extract this.")
  })

  it("never loses severity and keeps a category", () => {
    const result = mergeDuplicates([
      comment({ id: "a", severity: "nit", category: "style" }),
      comment({ id: "b", severity: "blocking" }),
      comment({ id: "c", severity: "major", category: "security" }),
    ])
    expect(result.comments[0].severity).toBe("blocking")
    expect(result.comments[0].category).toBe("style")
  })

  it("takes a category from a removed duplicate", () => {
    const result = mergeDuplicates([
      comment({ id: "a", severity: "minor" }),
      comment({ id: "b", severity: "major", category: "security" }),
    ])
    expect(result.comments[0].severity).toBe("major")
    expect(result.comments[0].category).toBe("security")
  })

  it("leaves sent and ungrouped comments untouched in place", () => {
    const sent = comment({ id: "s", status: "sent", note: "extract this" })
    const other = comment({ id: "o", note: "different note", line: 9 })
    const result = mergeDuplicates([sent, other, comment({ id: "a" }), comment({ id: "b" })])
    expect(result.comments.map((item) => item.id)).toEqual(["s", "o", "a"])
    expect(result.comments[0]).toBe(sent)
    expect(result.comments[1]).toBe(other)
  })

  it("returns the comments unchanged when nothing duplicates", () => {
    const items = [comment({ id: "a" }), comment({ id: "b", note: "other" })]
    const result = mergeDuplicates(items)
    expect(result.comments).toEqual(items)
    expect(result.merged).toEqual([])
  })
})

describe("occurrences", () => {
  it("finds exact text across files with the right side and line", () => {
    const files = [
      file("src/a.ts", [
        { text: "keep", kind: "context" },
        { text: "const value = 1", kind: "add", oldNo: null, newNo: 7 },
      ]),
      file("src/b.ts", [
        { text: "const value = 1", kind: "del", oldNo: 3, newNo: null },
      ]),
    ]
    expect(occurrences([], comment(), files)).toEqual([
      { path: "src/a.ts", line: 7, side: "new" },
      { path: "src/b.ts", line: 3, side: "old" },
    ])
  })

  it("matches whole line text only", () => {
    const files = [
      file("src/a.ts", [
        { text: "const value = 12", kind: "add", oldNo: null, newNo: 1 },
        { text: "// const value = 1", kind: "add", oldNo: null, newNo: 2 },
      ]),
    ]
    expect(occurrences([], comment(), files)).toEqual([])
  })

  it("uses the comment's side for a context line", () => {
    const files = [file("src/a.ts", [{ text: "const value = 1", oldNo: 4, newNo: 9 }])]
    expect(occurrences([], comment({ side: "old" }), files)).toEqual([
      { path: "src/a.ts", line: 4, side: "old" },
    ])
    expect(occurrences([], comment({ side: "new" }), files)).toEqual([
      { path: "src/a.ts", line: 9, side: "new" },
    ])
  })

  it("caps the result at OCCURRENCE_LIMIT", () => {
    const lines: LineSpec[] = Array.from({ length: OCCURRENCE_LIMIT + 10 }, (_value, index) => ({
      text: "const value = 1",
      kind: "add" as const,
      oldNo: null,
      newNo: index + 1,
    }))
    expect(occurrences([], comment(), [file("src/a.ts", lines)]).length).toBe(OCCURRENCE_LIMIT)
  })

  it("returns nothing for an empty quote or no files", () => {
    expect(occurrences([], comment({ quote: "" }), [file("src/a.ts", [{ text: "" }])])).toEqual([])
    expect(occurrences([], comment(), [])).toEqual([])
  })
})

describe("applyToAll", () => {
  it("creates one queued comment per uncommented occurrence", () => {
    const files = [
      file("src/a.ts", [
        { text: "other", kind: "add", oldNo: null, newNo: 1 },
        { text: "const value = 1", kind: "add", oldNo: null, newNo: 2 },
      ]),
      file("src/b.ts", [{ text: "const value = 1", kind: "add", oldNo: null, newNo: 5 }]),
    ]
    const made = applyToAll([comment()], comment(), files, () => "fresh")
    expect(made).toEqual([
      {
        id: "fresh",
        path: "src/b.ts",
        side: "new",
        line: 5,
        quote: "const value = 1",
        note: "extract this",
        status: "queued",
        severity: "minor",
        category: "question",
      },
    ])
  })

  it("copies note, severity and category", () => {
    const files = [file("src/b.ts", [{ text: "const value = 1", kind: "add", oldNo: null, newNo: 5 }])]
    const source = comment({ severity: "blocking", category: "security" })
    const [made] = applyToAll([source], source, files, () => "fresh")
    expect(made.note).toBe(source.note)
    expect(made.severity).toBe("blocking")
    expect(made.category).toBe("security")
  })

  it("skips a location that already has a comment", () => {
    const files = [file("src/a.ts", [{ text: "const value = 1", kind: "add", oldNo: null, newNo: 4 }])]
    const existing = comment({ id: "old", line: 4 })
    expect(applyToAll([existing], comment(), files, () => "fresh")).toEqual([])
  })

  it("skips the same line on the other side", () => {
    const files = [file("src/a.ts", [{ text: "const value = 1", oldNo: 4, newNo: 9 }])]
    const existing = comment({ id: "old", side: "old", line: 4 })
    expect(applyToAll([existing], comment({ side: "new", line: 9 }), files, () => "fresh")).toEqual([])
  })

  it("takes ids from the factory in occurrence order", () => {
    const files = [
      file("src/a.ts", [
        { text: "const value = 1", kind: "add", oldNo: null, newNo: 1 },
        { text: "const value = 1", kind: "add", oldNo: null, newNo: 2 },
        { text: "const value = 1", kind: "add", oldNo: null, newNo: 3 },
      ]),
    ]
    let next = 0
    const made = applyToAll([comment()], comment(), files, () => `id-${next++}`)
    expect(made.map((item) => item.id)).toEqual(["id-0", "id-1"])
  })

  it("returns nothing when there are no files", () => {
    expect(applyToAll([comment()], comment(), [], () => "fresh")).toEqual([])
  })
})

describe("moveComment", () => {
  it("resets a detached comment to queued at the target", () => {
    const moved = moveComment(comment({ status: "detached" }), {
      path: "src/z.ts",
      side: "old",
      line: 12,
      quote: "old value",
    })
    expect(moved.status).toBe("queued")
    expect(moved.path).toBe("src/z.ts")
    expect(moved.side).toBe("old")
    expect(moved.line).toBe(12)
    expect(moved.quote).toBe("old value")
  })

  it("drops the range on a move", () => {
    const moved = moveComment(comment({ endLine: 8 }), {
      path: "src/z.ts",
      side: "new",
      line: 3,
      quote: "new value",
    })
    expect(moved.endLine).toBeUndefined()
  })

  it("keeps identity, note, severity, category and suggestion", () => {
    const source = comment({
      id: "stay",
      severity: "major",
      category: "bug",
      suggestion: "const value = 2",
    })
    const moved = moveComment(source, { path: "src/z.ts", side: "new", line: 3, quote: "value" })
    expect(moved.id).toBe("stay")
    expect(moved.note).toBe("extract this")
    expect(moved.severity).toBe("major")
    expect(moved.category).toBe("bug")
    expect(moved.suggestion).toBe("const value = 2")
  })
})

describe("summarizeOps", () => {
  it("says so when nothing merged", () => {
    expect(summarizeOps({ comments: [], merged: [] })).toBe("No duplicate comments.")
  })

  it("counts a single group and comment", () => {
    expect(summarizeOps({ comments: [], merged: [{ kept: "a", removed: ["b"] }] })).toBe(
      "Merged 1 duplicate group, removed 1 comment.",
    )
  })

  it("pluralises groups and comments", () => {
    expect(
      summarizeOps({
        comments: [],
        merged: [
          { kept: "a", removed: ["b", "c"] },
          { kept: "d", removed: ["e"] },
        ],
      }),
    ).toBe("Merged 2 duplicate groups, removed 3 comments.")
  })
})
