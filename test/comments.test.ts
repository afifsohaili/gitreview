import { describe, expect, it } from "bun:test"
import {
  buildPrompt,
  CATEGORIES,
  categoryLabel,
  makeComment,
  nextCategory,
  nextSeverity,
  reanchor,
  SEVERITIES,
  severityColor,
  severityMark,
  severityRank,
  type Comment,
} from "../src/comments"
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

describe("makeComment", () => {
  it("defaults an old-style comment to minor/question", () => {
    const made = makeComment({ path: "src/a.ts", side: "new", line: 2, quote: "new value", note: " keep it " })
    expect(made.severity).toBe("minor")
    expect(made.category).toBe("question")
    expect(made.note).toBe("keep it")
  })

  it("keeps explicit severity and category", () => {
    const made = makeComment({
      path: "src/a.ts",
      side: "old",
      line: 2,
      quote: "old value",
      note: "this leaks a token",
      severity: "blocking",
      category: "security",
    })
    expect(made.severity).toBe("blocking")
    expect(made.category).toBe("security")
  })

  it("still truncates the quote to 300 characters", () => {
    const made = makeComment({ path: "src/a.ts", side: "new", line: 2, quote: "x".repeat(400), note: "long" })
    expect(made.quote.length).toBe(300)
  })
})

describe("severity and category vocabulary", () => {
  it("lists severities in prompt order", () => {
    expect(SEVERITIES).toEqual(["blocking", "major", "minor", "nit", "praise"])
  })

  it("lists categories", () => {
    expect(CATEGORIES).toEqual(["bug", "security", "perf", "style", "test", "question"])
  })

  it("cycles severity forward and wraps praise to blocking", () => {
    expect(nextSeverity("blocking")).toBe("major")
    expect(nextSeverity("major")).toBe("minor")
    expect(nextSeverity("minor")).toBe("nit")
    expect(nextSeverity("nit")).toBe("praise")
    expect(nextSeverity("praise")).toBe("blocking")
  })

  it("cycles a legacy comment from the default severity", () => {
    expect(nextSeverity(undefined)).toBe("nit")
  })

  it("cycles category forward and wraps question to bug", () => {
    expect(nextCategory("bug")).toBe("security")
    expect(nextCategory("security")).toBe("perf")
    expect(nextCategory("perf")).toBe("style")
    expect(nextCategory("style")).toBe("test")
    expect(nextCategory("test")).toBe("question")
    expect(nextCategory("question")).toBe("bug")
  })

  it("cycles a legacy comment from the default category", () => {
    expect(nextCategory(undefined)).toBe("bug")
  })

  it("ranks severities from blocking to praise", () => {
    expect(severityRank("blocking")).toBe(0)
    expect(severityRank("major")).toBe(1)
    expect(severityRank("minor")).toBe(2)
    expect(severityRank("nit")).toBe(3)
    expect(severityRank("praise")).toBe(4)
    expect(severityRank(undefined)).toBe(2)
  })

  it("gives every severity a single-width glyph", () => {
    expect(severityMark("blocking")).toBe("■")
    expect(severityMark("major")).toBe("▲")
    expect(severityMark("minor")).toBe("●")
    expect(severityMark("nit")).toBe("·")
    expect(severityMark("praise")).toBe("★")
    expect(severityMark(undefined)).toBe("●")
    for (const severity of SEVERITIES) expect([...severityMark(severity)].length).toBe(1)
  })

  it("gives every severity a distinct hex colour", () => {
    const colours = SEVERITIES.map((severity) => severityColor(severity))
    for (const colour of colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/)
    expect(new Set(colours).size).toBe(SEVERITIES.length)
    expect(severityColor(undefined)).toBe(severityColor("minor"))
  })

  it("labels every category for humans", () => {
    expect(categoryLabel("bug")).toBe("bug")
    expect(categoryLabel("security")).toBe("security")
    expect(categoryLabel("perf")).toBe("performance")
    expect(categoryLabel("style")).toBe("style")
    expect(categoryLabel("test")).toBe("test")
    expect(categoryLabel("question")).toBe("question")
    expect(categoryLabel(undefined)).toBe("question")
  })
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

  it("keeps severity and category when the line moves", () => {
    const shifted = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
+// new header
  keep
  new value
  tail
`)
    const [moved] = reanchor([comment({ severity: "blocking", category: "security" })], shifted)
    expect(moved.severity).toBe("blocking")
    expect(moved.category).toBe("security")
  })

  it("keeps severity and category when the line is gone", () => {
    const [detached] = reanchor(
      [comment({ quote: "removed line", severity: "nit", category: "style" })],
      [file],
    )
    expect(detached.status).toBe("detached")
    expect(detached.severity).toBe("nit")
    expect(detached.category).toBe("style")
  })
})

describe("range and suggestion fields", () => {
  it("keeps endLine and suggestion from makeComment", () => {
    const made = makeComment({
      path: "src/a.ts",
      side: "new",
      line: 2,
      endLine: 4,
      quote: "new value",
      note: "tighten",
      suggestion: "const value = 1",
    })
    expect(made.endLine).toBe(4)
    expect(made.suggestion).toBe("const value = 1")
  })

  it("drops an endLine that does not extend past the start line", () => {
    const made = makeComment({ path: "src/a.ts", side: "new", line: 2, endLine: 2, quote: "x", note: "n" })
    expect(made.endLine).toBeUndefined()
  })

  it("drops a whitespace-only suggestion", () => {
    const made = makeComment({ path: "src/a.ts", side: "new", line: 2, quote: "x", note: "n", suggestion: "   \n" })
    expect(made.suggestion).toBeUndefined()
  })

  it("loads a comment saved before ranges unchanged", () => {
    const old = comment()
    expect(old.endLine).toBeUndefined()
    expect(old.suggestion).toBeUndefined()
    expect(reanchor([old], [file])).toEqual([old])
  })
})

describe("reanchor of a range comment", () => {
  it("shifts endLine by the same delta as the start line", () => {
    const shifted = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
+// new header
  keep
  new value
  tail
`)
    const [moved] = reanchor([comment({ line: 2, endLine: 3 })], shifted)
    expect(moved.line).toBe(3)
    expect(moved.endLine).toBe(4)
  })

  it("clamps endLine to the last line on its side", () => {
    const shifted = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
+// new header
  keep
  new value
  tail
`)
    const [moved] = reanchor([comment({ line: 2, endLine: 10 })], shifted)
    expect(moved.line).toBe(3)
    expect(moved.endLine).toBe(4)
  })

  it("keeps the suggestion when the line moves", () => {
    const shifted = parsePatch(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
+// new header
  keep
  new value
  tail
`)
    const [moved] = reanchor([comment({ suggestion: "const value = 1" })], shifted)
    expect(moved.suggestion).toBe("const value = 1")
  })
})

describe("buildPrompt", () => {
  it("prints a range as path:start-end with one side suffix", () => {
    const prompt = buildPrompt(
      [comment({ side: "old", line: 2, endLine: 4, quote: "old value", note: "rewrite this" })],
      { base: "HEAD", fileCount: 1 },
    )
    expect(prompt).toBe(`Review vs HEAD — 1 file. Comments below.

1. [minor/question] src/a.ts:2-4 (old side)
   > old value
   rewrite this
`)
  })

  it("prints a suggestion as a fenced block after the note", () => {
    const prompt = buildPrompt(
      [comment({ note: "use a constant", suggestion: "const value = 1\nconst next = 2" })],
      { base: "HEAD", fileCount: 1 },
    )
    expect(prompt).toBe(`Review vs HEAD — 1 file. Comments below.

1. [minor/question] src/a.ts:2
   > new value
   use a constant
   \`\`\`suggestion
   const value = 1
   const next = 2
   \`\`\`
`)
  })

  it("prints a suggestion-only comment without an empty note line", () => {
    const prompt = buildPrompt([comment({ note: "", suggestion: "const value = 1" })], {
      base: "HEAD",
      fileCount: 1,
    })
    expect(prompt).toBe(`Review vs HEAD — 1 file. Comments below.

1. [minor/question] src/a.ts:2
   > new value
   \`\`\`suggestion
   const value = 1
   \`\`\`
`)
  })

  it("numbers comments, names file:line, quotes the line, leaves sent ones out", () => {
    const prompt = buildPrompt(
      [comment(), comment({ id: "c2", side: "old", line: 2, quote: "old value", note: "why remove?" }), comment({ id: "c3", status: "sent", note: "already said" })],
      { base: "origin/develop", fileCount: 191, overall: "The rest reads fine." },
    )
    expect(prompt).toContain("Review vs origin/develop — 191 files.")
    expect(prompt).toContain("1. [minor/question] src/a.ts:2\n   > new value\n   keep it")
    expect(prompt).toContain("2. [minor/question] src/a.ts:2 (old side)\n   > old value\n   why remove?")
    expect(prompt).not.toContain("already said")
    expect(prompt.trimEnd().endsWith("Overall: The rest reads fine.")).toBe(true)
  })

  it("omits the overall line when there is no note", () => {
    const prompt = buildPrompt([comment()], { base: "HEAD", fileCount: 1 })
    expect(prompt).not.toContain("Overall:")
  })

  it("groups by severity, tags both fields, and counts the header", () => {
    const prompt = buildPrompt(
      [
        comment({ id: "a", severity: "minor", category: "style", note: "nit note", quote: "q1" }),
        comment({ id: "b", severity: "blocking", category: "security", note: "block note", quote: "q2" }),
        comment({ id: "c", severity: "major", category: "bug", note: "major note", quote: "q3" }),
      ],
      { base: "HEAD", fileCount: 1 },
    )
    expect(prompt).toBe(`Review vs HEAD — 1 file. Comments below.
1 blocking, 1 major, 1 minor

1. [blocking/security] src/a.ts:2
   > q2
   block note

2. [major/bug] src/a.ts:2
   > q3
   major note

3. [minor/style] src/a.ts:2
   > q1
   nit note
`)
  })

  it("groups praise last and nit before it", () => {
    const prompt = buildPrompt(
      [
        comment({ id: "a", severity: "praise", category: "test", note: "nice" }),
        comment({ id: "b", severity: "nit", category: "style", note: "tiny" }),
        comment({ id: "c", severity: "blocking", category: "bug", note: "stop" }),
      ],
      { base: "main", fileCount: 2 },
    )
    expect(prompt).toBe(`Review vs main — 2 files. Comments below.
1 blocking, 1 nit, 1 praise

1. [blocking/bug] src/a.ts:2
   > new value
   stop

2. [nit/style] src/a.ts:2
   > new value
   tiny

3. [praise/test] src/a.ts:2
   > new value
   nice
`)
  })

  it("writes no summary when every comment shares one severity", () => {
    const prompt = buildPrompt(
      [
        comment({ id: "a", severity: "minor", note: "one" }),
        comment({ id: "b", severity: "minor", note: "two" }),
      ],
      { base: "HEAD", fileCount: 1 },
    )
    expect(prompt).not.toContain("2 minor")
    expect(prompt.startsWith(`Review vs HEAD — 1 file. Comments below.
`)).toBe(true)
  })

  it("counts a single comment without pluralising the severity", () => {
    const prompt = buildPrompt(
      [comment({ id: "a", severity: "blocking", note: "stop" }), comment({ id: "b", severity: "major", note: "soon" })],
      { base: "HEAD", fileCount: 1 },
    )
    expect(prompt).toContain("1 blocking, 1 major\n")
    expect(prompt).not.toContain("1 blockings")
    expect(prompt).not.toContain("1 majors")
  })

  it("treats comments saved before this feature as minor/question", () => {
    const prompt = buildPrompt([comment({ severity: undefined, category: undefined })], { base: "HEAD", fileCount: 1 })
    expect(prompt).toContain("1. [minor/question] src/a.ts:2")
  })

  it("keeps the 300-character quote truncation in the prompt", () => {
    const prompt = buildPrompt(
      [makeComment({ path: "src/a.ts", side: "new", line: 2, quote: "y".repeat(400), note: "long line" })],
      { base: "HEAD", fileCount: 1 },
    )
    expect(prompt).toContain(`   > ${"y".repeat(300)}\n`)
    expect(prompt).not.toContain("y".repeat(301))
  })
})
