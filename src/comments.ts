import type { DiffFile, Side } from "./types"

export const SEVERITIES = ["blocking", "major", "minor", "nit", "praise"] as const
export type Severity = (typeof SEVERITIES)[number]

export const CATEGORIES = ["bug", "security", "perf", "style", "test", "question"] as const
export type Category = (typeof CATEGORIES)[number]

export const DEFAULT_SEVERITY: Severity = "minor"
export const DEFAULT_CATEGORY: Category = "question"

export type Comment = {
  id: string
  path: string
  side: Side
  line: number
  /** The line's text, kept so the comment can be found again after an edit. */
  quote: string
  note: string
  status: "queued" | "sent" | "detached"
  severity?: Severity
  category?: Category
}

const QUOTE_LIMIT = 300

const SEVERITY_MARK: Record<Severity, string> = {
  blocking: "■",
  major: "▲",
  minor: "●",
  nit: "·",
  praise: "★",
}

const SEVERITY_COLOR: Record<Severity, string> = {
  blocking: "#f85149",
  major: "#db6d28",
  minor: "#e3b341",
  nit: "#8b949e",
  praise: "#3fb950",
}

const CATEGORY_LABEL: Record<Category, string> = {
  bug: "bug",
  security: "security",
  perf: "performance",
  style: "style",
  test: "test",
  question: "question",
}

export function severityOf(comment: Comment): Severity {
  return comment.severity ?? DEFAULT_SEVERITY
}

export function categoryOf(comment: Comment): Category {
  return comment.category ?? DEFAULT_CATEGORY
}

export function nextSeverity(current?: Severity): Severity {
  const index = SEVERITIES.indexOf(current ?? DEFAULT_SEVERITY)
  return SEVERITIES[(index + 1) % SEVERITIES.length]
}

export function nextCategory(current?: Category): Category {
  const index = CATEGORIES.indexOf(current ?? DEFAULT_CATEGORY)
  return CATEGORIES[(index + 1) % CATEGORIES.length]
}

export function severityMark(severity?: Severity): string {
  return SEVERITY_MARK[severity ?? DEFAULT_SEVERITY]
}

export function severityColor(severity?: Severity): string {
  return SEVERITY_COLOR[severity ?? DEFAULT_SEVERITY]
}

export function categoryLabel(category?: Category): string {
  return CATEGORY_LABEL[category ?? DEFAULT_CATEGORY]
}

export function severityRank(severity?: Severity): number {
  return SEVERITIES.indexOf(severity ?? DEFAULT_SEVERITY)
}

export function makeComment(input: {
  path: string
  side: Side
  line: number
  quote: string
  note: string
  severity?: Severity
  category?: Category
}): Comment {
  return {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    path: input.path,
    side: input.side,
    line: input.line,
    quote: input.quote.slice(0, QUOTE_LIMIT).trim(),
    note: input.note.trim(),
    status: "queued",
    severity: input.severity ?? DEFAULT_SEVERITY,
    category: input.category ?? DEFAULT_CATEGORY,
  }
}

/**
 * Find each comment's line again after the file changed: same file, same side,
 * same text, nearest to the line it was written on. A comment whose line no
 * longer exists is marked detached rather than moved to a line it never saw.
 */
export function reanchor(comments: Comment[], files: DiffFile[]): Comment[] {
  const byPath = new Map(files.map((file) => [file.path, file]))

  return comments.map((comment) => {
    if (comment.status === "sent") return comment
    const file = byPath.get(comment.path)
    if (!file) return { ...comment, status: "detached" as const }

    let best: { line: number; distance: number } | null = null
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        const number = comment.side === "new" ? line.newNo : line.oldNo
        if (number === null || line.text.trim() !== comment.quote) continue
        const distance = Math.abs(number - comment.line)
        if (!best || distance < best.distance) best = { line: number, distance }
      }
    }

    if (!best) return { ...comment, status: "detached" as const }
    return { ...comment, line: best.line, status: "queued" as const }
  })
}

export type PromptOptions = {
  base: string
  fileCount: number
  overall?: string
}

/** The review as one message: grouped by severity, numbered, file:line first, the quoted line second. */
export function buildPrompt(comments: Comment[], opts: PromptOptions): string {
  const pending = comments.filter((comment) => comment.status !== "sent")
  const groups = SEVERITIES.map((severity) => ({
    severity,
    items: pending.filter((comment) => severityOf(comment) === severity),
  })).filter((group) => group.items.length > 0)
  const summary = groups.map((group) => `${group.items.length} ${group.severity}`).join(", ")

  const lines: string[] = [
    `Review vs ${opts.base} — ${opts.fileCount} file${opts.fileCount === 1 ? "" : "s"}. Comments below.`,
  ]
  if (groups.length > 1) lines.push(summary)
  lines.push("")

  let number = 0
  for (const group of groups) {
    for (const comment of group.items) {
      number += 1
      const where = `${comment.path}:${comment.line}`
      const side = comment.side === "old" ? " (old side)" : ""
      lines.push(`${number}. [${group.severity}/${categoryOf(comment)}] ${where}${side}`)
      if (comment.quote) lines.push(`   > ${comment.quote}`)
      lines.push(`   ${comment.note}`)
      lines.push("")
    }
  }

  const overall = opts.overall?.trim()
  if (overall) lines.push(`Overall: ${overall}`)
  return lines.join("\n").trimEnd() + "\n"
}
