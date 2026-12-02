import type { DiffFile, Side } from "./types"

export type Comment = {
  id: string
  path: string
  side: Side
  line: number
  /** The line's text, kept so the comment can be found again after an edit. */
  quote: string
  note: string
  status: "queued" | "sent" | "detached"
}

const QUOTE_LIMIT = 300

export function makeComment(input: {
  path: string
  side: Side
  line: number
  quote: string
  note: string
}): Comment {
  return {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    path: input.path,
    side: input.side,
    line: input.line,
    quote: input.quote.slice(0, QUOTE_LIMIT).trim(),
    note: input.note.trim(),
    status: "queued",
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

/** The review as one message: numbered, file:line first, the quoted line second. */
export function buildPrompt(comments: Comment[], opts: PromptOptions): string {
  const pending = comments.filter((comment) => comment.status !== "sent")
  const lines: string[] = [
    `Review vs ${opts.base} — ${opts.fileCount} file${opts.fileCount === 1 ? "" : "s"}. Comments below.`,
    "",
  ]

  pending.forEach((comment, index) => {
    const where = `${comment.path}:${comment.line}`
    const side = comment.side === "old" ? " (old side)" : ""
    lines.push(`${index + 1}. ${where}${side}`)
    if (comment.quote) lines.push(`   > ${comment.quote}`)
    lines.push(`   ${comment.note}`)
    lines.push("")
  })

  const overall = opts.overall?.trim()
  if (overall) lines.push(`Overall: ${overall}`)
  return lines.join("\n").trimEnd() + "\n"
}
