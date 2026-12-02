import { categoryOf, SEVERITIES, severityOf, type Category, type Comment, type Severity } from "./comments"
import type { Side } from "./types"

export type ExportFormat = "markdown" | "json" | "github"

export type ExportOptions = {
  base: string
  fileCount: number
  /** Pinned clock for deterministic output; defaults to now. */
  generatedAt?: string
}

/**
 * A comment plus the fields wave 3 adds: a visual range end and a suggested
 * replacement. Both are optional so every existing comment exports unchanged.
 */
export type ReviewComment = Comment & {
  endLine?: number
  suggestion?: string
}

export type ExportSummary = {
  total: number
  bySeverity: Record<Severity, number>
}

export type JsonComment = {
  id: string
  path: string
  side: Side
  line: number
  endLine: number | null
  severity: Severity
  category: Category
  status: Comment["status"]
  quote: string
  note: string
  suggestion: string | null
}

export type GithubComment = {
  path: string
  line: number
  side: "RIGHT" | "LEFT"
  body: string
}

export type GithubReview = {
  body: string
  event: "COMMENT"
  comments: GithubComment[]
  excluded: number
}

const SEVERITY_LABEL: Record<Severity, string> = {
  blocking: "Blocking",
  major: "Major",
  minor: "Minor",
  nit: "Nit",
  praise: "Praise",
}

const EXTENSIONS: Record<ExportFormat, string> = {
  markdown: "md",
  json: "json",
  github: "github.json",
}

function active(comments: ReviewComment[]): ReviewComment[] {
  return comments.filter((comment) => comment.status !== "sent")
}

function sorted(comments: ReviewComment[]): ReviewComment[] {
  return [...comments].sort((left, right) => {
    if (left.path !== right.path) return left.path < right.path ? -1 : 1
    if (left.line !== right.line) return left.line - right.line
    if (left.id !== right.id) return left.id < right.id ? -1 : 1
    return 0
  })
}

function summarize(comments: ReviewComment[]): ExportSummary {
  const bySeverity = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0])) as Record<Severity, number>
  for (const comment of comments) bySeverity[severityOf(comment)] += 1
  return { total: comments.length, bySeverity }
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

function suggestionOf(comment: ReviewComment): string | null {
  if (comment.suggestion === undefined) return null
  const text = comment.suggestion.replace(/\s+$/, "")
  return text.trim().length === 0 ? null : text
}

function locationOf(comment: ReviewComment): string {
  const end = comment.endLine
  return end !== undefined && end > comment.line
    ? `${comment.path}:${comment.line}-${end}`
    : `${comment.path}:${comment.line}`
}

function quoteBlock(quote: string): string {
  return quote
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")
}

function longestBacktickRun(text: string): number {
  let longest = 0
  let run = 0
  for (const char of text) {
    run = char === "`" ? run + 1 : 0
    if (run > longest) longest = run
  }
  return longest
}

function marksOf(comment: ReviewComment): string[] {
  const marks: string[] = []
  if (comment.side === "old") marks.push("old")
  if (comment.status === "detached") marks.push("detached")
  return marks
}

/** The review as a document: a severity table, then one section per file. */
export function toMarkdown(comments: ReviewComment[], opts: ExportOptions): string {
  const included = sorted(active(comments))
  const summary = summarize(included)
  const lines = [
    `# Review vs ${opts.base}`,
    "",
    `${plural(opts.fileCount, "file")}, ${plural(included.length, "comment")}.`,
    "",
    "| Severity | Count |",
    "| --- | --- |",
    ...SEVERITIES.map((severity) => `| ${SEVERITY_LABEL[severity]} | ${summary.bySeverity[severity]} |`),
    `| **Total** | ${summary.total} |`,
  ]

  let currentPath: string | null = null
  for (const comment of included) {
    if (comment.path !== currentPath) {
      currentPath = comment.path
      lines.push("", `## \`${comment.path}\``)
    }
    const marks = marksOf(comment)
    const suffix = marks.length > 0 ? ` (${marks.join(", ")})` : ""
    lines.push("", `### \`${locationOf(comment)}\`${suffix} — ${severityOf(comment)}/${categoryOf(comment)}`)
    if (comment.quote) lines.push("", quoteBlock(comment.quote))
    if (comment.note) lines.push("", comment.note)
    const suggestion = suggestionOf(comment)
    if (suggestion !== null) {
      const fence = "`".repeat(Math.max(3, longestBacktickRun(suggestion) + 1))
      lines.push("", `${fence}suggestion`, suggestion, fence)
    }
  }

  return lines.join("\n") + "\n"
}

function toJsonComment(comment: ReviewComment): JsonComment {
  return {
    id: comment.id,
    path: comment.path,
    side: comment.side,
    line: comment.line,
    endLine: comment.endLine ?? null,
    severity: severityOf(comment),
    category: categoryOf(comment),
    status: comment.status,
    quote: comment.quote,
    note: comment.note,
    suggestion: suggestionOf(comment),
  }
}

/** The review as data: versioned, sorted, and free of functions. */
export function toJson(comments: ReviewComment[], opts: ExportOptions): string {
  const included = sorted(active(comments))
  const payload = {
    version: 1,
    base: opts.base,
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    summary: summarize(included),
    comments: included.map(toJsonComment),
  }
  return JSON.stringify(payload, null, 2) + "\n"
}

function canAttach(comment: ReviewComment): boolean {
  if (comment.status === "detached") return false
  return Number.isInteger(comment.line) && comment.line > 0
}

function githubBody(comment: ReviewComment): string {
  const parts: string[] = []
  if (comment.note) parts.push(comment.note)
  if (comment.quote) parts.push(quoteBlock(comment.quote))
  const suggestion = suggestionOf(comment)
  if (suggestion !== null) parts.push("```suggestion\n" + suggestion + "\n```")
  return parts.join("\n\n")
}

/** A GitHub review body plus the comments GitHub can pin to a diff line. */
export function toGithubReview(comments: ReviewComment[], opts: ExportOptions): GithubReview {
  const included = sorted(active(comments))
  const placed = included.filter(canAttach)
  const excluded = included.length - placed.length
  const summary = summarize(included)

  const body = [
    `Review vs ${opts.base} — ${plural(opts.fileCount, "file")}. ${plural(included.length, "comment")}.`,
  ]
  if (summary.total > 0) {
    body.push(
      SEVERITIES.filter((severity) => summary.bySeverity[severity] > 0)
        .map((severity) => `${summary.bySeverity[severity]} ${severity}`)
        .join(", "),
    )
  }
  if (excluded > 0) body.push(`${plural(excluded, "comment")} could not be attached to a diff line.`)

  return {
    body: body.join("\n"),
    event: "COMMENT",
    comments: placed.map((comment) => ({
      path: comment.path,
      line: comment.line,
      side: comment.side === "old" ? "LEFT" : "RIGHT",
      body: githubBody(comment),
    })),
    excluded,
  }
}

/** One unified-diff hunk replacing the quoted line or range with the suggestion. */
export function toPatchSuggestion(comment: ReviewComment): string | null {
  const suggestion = suggestionOf(comment)
  if (suggestion === null) return null

  const removed = comment.quote.length > 0 ? comment.quote.split("\n") : []
  const added = suggestion.split("\n")
  const start = Math.max(comment.line, 1)
  const newStart = removed.length === 0 ? start + 1 : start
  const lines = [`@@ -${start},${removed.length} +${newStart},${added.length} @@`]
  for (const line of removed) lines.push(`-${line}`)
  for (const line of added) lines.push(`+${line}`)
  return lines.join("\n") + "\n"
}

/** The exact text to put on the clipboard for a format. */
export function toClipboard(comments: ReviewComment[], opts: ExportOptions, format: ExportFormat): string {
  switch (format) {
    case "markdown":
      return toMarkdown(comments, opts)
    case "json":
      return toJson(comments, opts)
    case "github":
      return JSON.stringify(toGithubReview(comments, opts), null, 2) + "\n"
  }
}

function slugify(base: string): string {
  return base
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
}

/** A flat, path-separator-free file name for an exported review. */
export function exportFileName(format: ExportFormat, base: string): string {
  const slug = slugify(base)
  return slug ? `review-${slug}.${EXTENSIONS[format]}` : `review.${EXTENSIONS[format]}`
}
