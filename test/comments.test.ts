import { describe, expect, it } from "bun:test"
import { buildPrompt, makeComment, reanchor, type Comment } from "../src/comments"
import { parsePatch } from "../src/patch"

const file = {
  path: "src/a.ts",
  oldPath: "src/a.ts",
  status: "modified" as const,
  additions: 1,
  deletions: 1,
  binary: false,
  hunks: [
    {
      header: "@@ -1,2 +1,2 @@",
      oldStart: 1,
      newStart: 1,
      lines: [
        { kind: "context" as const, text: "keep", oldNo: 1, newNo: 1 },
        { kind: "del" as const, text: "old value", oldNo: 2, newNo: null },
        { kind: "add" as const, text: "new value", oldNo: null, newNo: 2 },
      ],
    },
  ],
}

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1",
  path: "src/a.ts",
  side: "new" as const,
  line: 2,
  quote: "new value",
  note: "keep it",
  status: "queued" as const,
  ...over,
})

describe("reanchor", () => {
  it("keeps a comment on its line when nothing moved", () => {
    expect(reanchor([comment()], [file])).toEqual([comment()])
  })

  it("follows the quoted text when lines were added above", () => {
    const shifted = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
+// new header
 keep
 new value
 tail
`)
    const [moved] = reanchor([comment()], shifted)
    expect(moved.line).toBe(3)
    expect(moved.status).toBe("queued")
  })

  it("marks a comment detached when its line is gone", () => {
    const [detached] = reanchor([comment({ quote: "removed line" })], [file])
    expect(detached.status).toBe("detached")
  })

  it("leaves sent comments alone", () => {
    const sent = comment({ status: "sent" })
    expect(reanchor([sent], [])[0]).toEqual(sent)
  })
})

describe("buildPrompt", () => {
  it("numbers comments, names file:line, quotes the line, leaves sent ones out", () => {
    const prompt = buildPrompt(
      [comment(), comment({ id: "c2", side: "old", line: 2, quote: "old value", note: "why remove?" }), comment({ id: "c3", status: "sent", note: "already said" })],
      { base: "origin/develop", fileCount: 191, overall: "The rest reads fine." },
    )
    expect(prompt).toContain("Review vs origin/develop — 191 files.")
    expect(prompt).toContain("1. src/a.ts:2\n   > new value\n   keep it")
    expect(prompt).toContain("2. src/a.ts:2 (old side)\n   > old value\n   why remove?")
    expect(prompt).not.toContain("already said")
    expect(prompt.trimEnd().endsWith("Overall: The rest reads fine.")).toBe(true)
  })

  it("omits the overall line when there is no note", () => {
    const prompt = buildPrompt([comment()], { base: "HEAD", fileCount: 1 })
    expect(prompt).not.toContain("Overall:")
  })
})
