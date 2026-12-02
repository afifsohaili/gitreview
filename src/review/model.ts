import type { DiffFile, DiffLine, Side } from "../types"
import type { Comment } from "../comments"
import { changeRuns, type Run } from "../highlight"

export type Row =
  | { kind: "hunk"; header: string }
  | { kind: "line"; line: DiffLine; runs: Run[] | null; comments: Comment[] }
  | { kind: "comment"; comment: Comment }

export type LineRow = Extract<Row, { kind: "line" }>
export type CommentRow = Extract<Row, { kind: "comment" }>

export const sideOf = (line: DiffLine): Side => (line.kind === "del" ? "old" : "new")
export const numberOf = (line: DiffLine): number =>
  line.kind === "del" ? (line.oldNo ?? 0) : (line.newNo ?? 0)

/** Rows for one file: hunk headers, diff lines with word runs, and attached comments. */
export function rowsForFile(file: DiffFile | undefined, comments: Comment[]): Row[] {
  if (!file) return []
  const byLine = new Map<string, Comment[]>()
  for (const comment of comments) {
    if (comment.path !== file.path) continue
    const key = `${comment.side}:${comment.line}`
    byLine.set(key, [...(byLine.get(key) ?? []), comment])
  }

  const out: Row[] = []
  for (const hunk of file.hunks) {
    out.push({ kind: "hunk", header: hunk.header })
    for (let i = 0; i < hunk.lines.length; i++) {
      const line = hunk.lines[i]
      let runs: Run[] | null = null
      if (line.kind === "del" && hunk.lines[i + 1]?.kind === "add") {
        runs = changeRuns(line.text, hunk.lines[i + 1].text)[0]
      } else if (line.kind === "add" && hunk.lines[i - 1]?.kind === "del") {
        runs = changeRuns(hunk.lines[i - 1].text, line.text)[1]
      }
      const attached = byLine.get(`${sideOf(line)}:${numberOf(line)}`) ?? []
      out.push({ kind: "line", line, runs, comments: attached })
      for (const comment of attached) out.push({ kind: "comment", comment })
    }
  }
  return out
}

export function maxLineWidth(file: DiffFile | undefined): number {
  if (!file) return 0
  let longest = 0
  for (const hunk of file.hunks) for (const line of hunk.lines) longest = Math.max(longest, line.text.length)
  return longest
}

export type CommentIndex = {
  count: (path: string) => number
  queued: Comment[]
  detached: Comment[]
  sent: Comment[]
}

/** One pass over comments, so per-file counts are O(1) during render. */
export function commentIndex(comments: Comment[]): CommentIndex {
  const byPath = new Map<string, number>()
  const queued: Comment[] = []
  const detached: Comment[] = []
  const sent: Comment[] = []
  for (const comment of comments) {
    if (comment.status === "queued") queued.push(comment)
    else if (comment.status === "detached") detached.push(comment)
    else sent.push(comment)
    if (comment.status !== "sent") byPath.set(comment.path, (byPath.get(comment.path) ?? 0) + 1)
  }
  return { count: (path) => byPath.get(path) ?? 0, queued, detached, sent }
}
