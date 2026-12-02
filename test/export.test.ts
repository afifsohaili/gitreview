import { describe, expect, it } from "bun:test"
import {
  exportFileName,
  toClipboard,
  toGithubReview,
  toJson,
  toMarkdown,
  toPatchSuggestion,
  type ExportOptions,
  type ReviewComment,
} from "../src/export"

const opts: ExportOptions = {
  base: "origin/main",
  fileCount: 3,
  generatedAt: "2026-12-02T00:00:00.000Z",
}

const comment = (over: Partial<ReviewComment> = {}): ReviewComment => ({
  id: "c1",
  path: "src/a.ts",
  side: "new",
  line: 2,
  quote: "new value",
  note: "keep it",
  status: "queued",
  ...over,
})

const mixed: ReviewComment[] = [
  comment({ id: "c1", severity: "blocking", category: "bug", suggestion: "kept value" }),
  comment({ id: "c2", line: 4, endLine: 6, quote: "tail", note: "why?", severity: "minor", category: "question" }),
  comment({ id: "c3", path: "src/z.ts", side: "old", line: 1, quote: "old value", note: "removed", severity: "nit", category: "style" }),
  comment({ id: "c4", path: "src/z.ts", line: 9, note: "already said", status: "sent" }),
]

describe("toMarkdown", () => {
  it("writes the whole review exactly", () => {
    expect(toMarkdown(mixed, opts)).toBe(
      `# Review vs origin/main

3 files, 3 comments.

| Severity | Count |
| --- | --- |
| Blocking | 1 |
| Major | 0 |
| Minor | 1 |
| Nit | 1 |
| Praise | 0 |
| **Total** | 3 |

## \`src/a.ts\`

### \`src/a.ts:2\` — blocking/bug

> new value

keep it

\`\`\`suggestion
kept value
\`\`\`

### \`src/a.ts:4-6\` — minor/question

> tail

why?

## \`src/z.ts\`

### \`src/z.ts:1\` (old) — nit/style

> old value

removed
`,
    )
  })

  it("counts severities in fixed order, zeros included", () => {
    const markdown = toMarkdown(mixed, opts)
    expect(markdown).toContain("| Blocking | 1 |\n| Major | 0 |\n| Minor | 1 |\n| Nit | 1 |\n| Praise | 0 |\n| **Total** | 3 |")
  })

  it("treats a comment without a severity as minor and marks it detached", () => {
    const markdown = toMarkdown([comment({ id: "d1", status: "detached", note: "line is gone" })], {
      base: "HEAD",
      fileCount: 1,
      generatedAt: opts.generatedAt,
    })
    expect(markdown).toContain("| Minor | 1 |")
    expect(markdown).toContain("### `src/a.ts:2` (detached) — minor/question")
    expect(markdown).toContain("line is gone")
  })

  it("quotes every line of a multi-line quote", () => {
    const markdown = toMarkdown([comment({ id: "m1", quote: "one\ntwo" })], opts)
    expect(markdown).toContain("> one\n> two\n\nkeep it")
  })

  it("widens the fence when the suggestion contains a triple backtick", () => {
    const markdown = toMarkdown([comment({ id: "f1", suggestion: "```\ncode\n```" })], opts)
    expect(markdown).toContain("````suggestion\n```\ncode\n```\n````")
  })

  it("writes an empty review without a file section", () => {
    expect(toMarkdown([], { base: "HEAD", fileCount: 0, generatedAt: opts.generatedAt })).toBe(
      `# Review vs HEAD

0 files, 0 comments.

| Severity | Count |
| --- | --- |
| Blocking | 0 |
| Major | 0 |
| Minor | 0 |
| Nit | 0 |
| Praise | 0 |
| **Total** | 0 |
`,
    )
  })
})

describe("toJson", () => {
  it("sorts by path, then line, then id and keeps the schema stable", () => {
    const parsed = JSON.parse(
      toJson(
        [
          comment({ id: "b", path: "src/z.ts", line: 2 }),
          comment({ id: "c", path: "src/a.ts", line: 9 }),
          comment({ id: "a", path: "src/a.ts", line: 9 }),
          comment({ id: "d", path: "src/a.ts", line: 2 }),
        ],
        opts,
      ),
    )
    expect(parsed.version).toBe(1)
    expect(parsed.base).toBe("origin/main")
    expect(parsed.generatedAt).toBe("2026-12-02T00:00:00.000Z")
    expect(parsed.comments.map((entry: { id: string }) => entry.id)).toEqual(["d", "a", "c", "b"])
  })

  it("writes comment records with primitive values only", () => {
    const parsed = JSON.parse(toJson([mixed[0]], opts))
    expect(parsed.comments).toEqual([
      {
        id: "c1",
        path: "src/a.ts",
        side: "new",
        line: 2,
        endLine: null,
        severity: "blocking",
        category: "bug",
        status: "queued",
        quote: "new value",
        note: "keep it",
        suggestion: "kept value",
      },
    ])
    expect(parsed.summary).toEqual({
      total: 1,
      bySeverity: { blocking: 1, major: 0, minor: 0, nit: 0, praise: 0 },
    })
  })

  it("is byte-identical for the same input", () => {
    expect(toJson(mixed, opts)).toBe(toJson(mixed, opts))
  })

  it("round-trips through JSON.parse", () => {
    const parsed = JSON.parse(toJson(mixed, opts))
    expect(parsed.summary.total).toBe(3)
    expect(parsed.comments).toHaveLength(3)
    expect(parsed.comments[0].path).toBe("src/a.ts")
    expect(parsed.comments[2]).toMatchObject({ path: "src/z.ts", side: "old", line: 1 })
  })

  it("writes an empty comment list", () => {
    const parsed = JSON.parse(toJson([], { base: "HEAD", fileCount: 0, generatedAt: opts.generatedAt }))
    expect(parsed.comments).toEqual([])
    expect(parsed.summary.total).toBe(0)
  })
})

describe("toGithubReview", () => {
  it("builds the review body and comment bodies, excluding what GitHub cannot place", () => {
    const review = toGithubReview(
      [
        ...mixed,
        comment({ id: "x1", status: "detached" }),
        comment({ id: "x2", side: "old", line: 0, note: "no line" }),
      ],
      opts,
    )
    expect(review.event).toBe("COMMENT")
    expect(review.body).toBe(
      "Review vs origin/main — 3 files. 5 comments.\n1 blocking, 3 minor, 1 nit\n2 comments could not be attached to a diff line.",
    )
    expect(review.excluded).toBe(2)
    expect(review.comments).toEqual([
      {
        path: "src/a.ts",
        line: 2,
        side: "RIGHT",
        body: "keep it\n\n> new value\n\n```suggestion\nkept value\n```",
      },
      { path: "src/a.ts", line: 4, side: "RIGHT", body: "why?\n\n> tail" },
      { path: "src/z.ts", line: 1, side: "LEFT", body: "removed\n\n> old value" },
    ])
  })

  it("omits the excluded line when everything can be placed", () => {
    const review = toGithubReview([comment()], opts)
    expect(review.body).toBe("Review vs origin/main — 3 files. 1 comment.\n1 minor")
    expect(review.excluded).toBe(0)
  })

  it("writes an empty review with an empty body summary", () => {
    expect(toGithubReview([], { base: "HEAD", fileCount: 0, generatedAt: opts.generatedAt })).toEqual({
      body: "Review vs HEAD — 0 files. 0 comments.",
      event: "COMMENT",
      comments: [],
      excluded: 0,
    })
  })
})

describe("toPatchSuggestion", () => {
  it("writes a one-line hunk at the comment's line", () => {
    expect(toPatchSuggestion(comment({ line: 12, quote: "  const x = 1", suggestion: "  const x = 2" }))).toBe(
      "@@ -12,1 +12,1 @@\n-  const x = 1\n+  const x = 2\n",
    )
  })

  it("writes counts for a multi-line quote and a multi-line suggestion", () => {
    expect(toPatchSuggestion(comment({ line: 5, quote: "a\nb", suggestion: "c\nd\ne" }))).toBe(
      "@@ -5,2 +5,3 @@\n-a\n-b\n+c\n+d\n+e\n",
    )
  })

  it("returns null when there is no suggestion", () => {
    expect(toPatchSuggestion(comment())).toBeNull()
    expect(toPatchSuggestion(comment({ suggestion: "   " }))).toBeNull()
  })
})

describe("toClipboard", () => {
  it("returns the markdown document", () => {
    expect(toClipboard(mixed, opts, "markdown")).toBe(toMarkdown(mixed, opts))
  })

  it("returns the JSON document", () => {
    expect(toClipboard(mixed, opts, "json")).toBe(toJson(mixed, opts))
  })

  it("returns the GitHub payload as JSON text", () => {
    expect(JSON.parse(toClipboard(mixed, opts, "github"))).toEqual(toGithubReview(mixed, opts))
  })

  it("returns something for an empty review in every format", () => {
    const empty = { base: "HEAD", fileCount: 0, generatedAt: opts.generatedAt }
    for (const format of ["markdown", "json", "github"] as const) {
      expect(toClipboard([], empty, format).length).toBeGreaterThan(0)
    }
  })
})

describe("exportFileName", () => {
  it("turns a branch with a slash into a flat file name", () => {
    expect(exportFileName("markdown", "feature/x")).toBe("review-feature-x.md")
    expect(exportFileName("json", "origin/main")).toBe("review-origin-main.json")
    expect(exportFileName("github", "feature/x")).toBe("review-feature-x.github.json")
  })

  it("keeps unicode letters instead of dropping their marks", () => {
    expect(exportFileName("markdown", "機能/ブランチ")).toBe("review-機能-ブランチ.md")
    expect(exportFileName("markdown", "café/naïve")).toBe("review-café-naïve.md")
  })

  it("never emits a path separator or a traversal segment", () => {
    const name = exportFileName("markdown", "../../etc/passwd")
    expect(name).not.toContain("/")
    expect(name).not.toContain("\\")
    expect(name).not.toContain("..")
    expect(name.endsWith(".md")).toBe(true)
  })

  it("falls back to review when the base has no usable characters", () => {
    expect(exportFileName("json", "///")).toBe("review.json")
  })
})
