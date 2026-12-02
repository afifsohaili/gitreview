import { describe, expect, it } from "bun:test"
import { parsePatch } from "../src/patch"
import { numberOf, rowsForFile, type Row } from "../src/review/model"
import {
  isSelected,
  rangeLoc,
  selectionRange,
  validateSelection,
} from "../src/review/selection"
import { KEYMAP } from "../src/ui/keymap"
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

const fixture = (): { file: DiffFile; rows: Row[] } => {
  const [file] = parsePatch(PATCH)
  return { file, rows: rowsForFile(file, []) }
}

const comment: Comment = {
  id: "c1",
  path: "src/a.ts",
  side: "new",
  line: 4,
  quote: "more",
  note: "keep it",
  status: "queued",
}

describe("selectionRange", () => {
  it("selects a forward run of new-side lines", () => {
    const { rows } = fixture()
    const range = selectionRange(rows, 4, 6)
    expect(range).not.toBeNull()
    expect(range!.side).toBe("new")
    expect(range!.start).toBe(3)
    expect(range!.end).toBe(5)
    expect(range!.rows.map((row) => numberOf(row.line))).toEqual([3, 4, 5])
  })

  it("orders a reverse selection (cursor above anchor)", () => {
    const { rows } = fixture()
    const range = selectionRange(rows, 6, 4)
    expect(range).not.toBeNull()
    expect(range!.start).toBe(3)
    expect(range!.end).toBe(5)
    expect(range!.rows.map(numberOfOf)).toEqual([3, 4, 5])
  })

  it("skips hunk headers and comment rows", () => {
    const [file] = parsePatch(PATCH)
    const rows = rowsForFile(file, [comment])
    const commentIndex = rows.findIndex((row) => row.kind === "comment")
    expect(commentIndex).toBe(6)
    const range = selectionRange(rows, 4, commentIndex)
    expect(range).not.toBeNull()
    expect(range!.start).toBe(3)
    expect(range!.end).toBe(4)
    expect(range!.rows.map(numberOfOf)).toEqual([3, 4])
  })

  it("selects a single old-side line", () => {
    const { rows } = fixture()
    const range = selectionRange(rows, 9, 9)
    expect(range).not.toBeNull()
    expect(range!.side).toBe("old")
    expect(range!.start).toBe(11)
    expect(range!.end).toBe(11)
  })

  it("returns null when the span holds no line rows", () => {
    const rows: Row[] = [
      { kind: "hunk", header: "@@ -1 +1 @@" },
      { kind: "comment", comment },
    ]
    expect(selectionRange(rows, 0, 1)).toBeNull()
  })
})

describe("validateSelection", () => {
  it("accepts one side inside one hunk", () => {
    const { rows } = fixture()
    expect(validateSelection(rows, selectionRange(rows, 4, 6))).toBeNull()
  })

  it("rejects a mixed add/del selection", () => {
    const { rows } = fixture()
    const failure = validateSelection(rows, selectionRange(rows, 3, 4))
    expect(failure).toEqual({ reason: "mixed-side", sides: ["old", "new"] })
  })

  it("rejects a range that crosses a hunk boundary", () => {
    const { rows } = fixture()
    const failure = validateSelection(rows, selectionRange(rows, 4, 8))
    expect(failure).toEqual({ reason: "across-hunks" })
  })

  it("reports an empty selection", () => {
    const rows: Row[] = [
      { kind: "hunk", header: "@@ -1 +1 @@" },
      { kind: "comment", comment },
    ]
    expect(validateSelection(rows, selectionRange(rows, 0, 1))).toEqual({ reason: "empty" })
  })
})

describe("isSelected", () => {
  it("matches only line rows on the range's side and numbers", () => {
    const { rows } = fixture()
    const range = selectionRange(rows, 4, 6)
    expect(isSelected(rows[4], range)).toBe(true)
    expect(isSelected(rows[5], range)).toBe(true)
    expect(isSelected(rows[3], range)).toBe(false)
    expect(isSelected(rows[8], range)).toBe(false)
    expect(isSelected(rows[0], range)).toBe(false)
    expect(isSelected(rows[4], null)).toBe(false)
  })
})

describe("rangeLoc", () => {
  it("names one line without a dash", () => {
    const { rows } = fixture()
    expect(rangeLoc(selectionRange(rows, 4, 4)!)).toBe("3")
  })

  it("names a range as start-end", () => {
    const { rows } = fixture()
    expect(rangeLoc(selectionRange(rows, 4, 6)!)).toBe("3-5")
  })
})

describe("keymap", () => {
  it("leaves shift+V free for starting a selection", () => {
    const keys = KEYMAP.flatMap((entry) => entry.keys)
    expect(keys).not.toContain("V")
    expect(keys).toContain("v")
  })
})

function numberOfOf(row: Row): number {
  if (row.kind !== "line") return -1
  return numberOf(row.line)
}
