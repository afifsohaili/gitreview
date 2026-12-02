import type { Comment } from "../comments"
import { numberOf, type FoldedRow } from "../review/model"

export type Operator = "yank" | "delete" | "comment" | "jump"

export type OperatorParse = {
  operator: Operator
  pending: string
}

export type OperatorSource = {
  path: string
  rows: readonly FoldedRow[]
}

export type OperatorTarget = {
  kind: "range" | "line" | "comment"
  lines: number[]
  path: string
  start: number
  end: number
}

export type PayloadKind = "path" | "quote" | "patch"

/**
 * Classifies one key as an operator. `pending` is the prefix the app is already
 * holding: `d` opens a `dd` prefix outside a selection, while `y` is complete
 * on its own. Shift variants stay with the caller so `Y` can mean file-path
 * yank without making `parseOperator` stateful.
 */
export function parseOperator(key: string, pending: string): OperatorParse | null {
  if (key === "y") return pending === "" || pending === "y" ? { operator: "yank", pending: "" } : null
  if (key === "c") return pending === "" ? { operator: "comment", pending: "" } : null
  if (key === "d") {
    if (pending === "d") return { operator: "delete", pending: "" }
    if (pending === "") return { operator: "delete", pending: "d" }
    return null
  }
  return null
}

function lineNumbers(rows: readonly FoldedRow[], anchor: number, cursor: number): number[] {
  const from = Math.max(0, Math.min(anchor, cursor))
  const to = Math.min(rows.length - 1, Math.max(anchor, cursor))
  const picked: number[] = []
  for (let index = from; index <= to; index++) {
    const row = rows[index]
    if (row.kind === "line") picked.push(numberOf(row.line))
  }
  return picked
}

/**
 * Resolves the rows an operator acts on. The visual anchor and cursor are row
 * indices, so hunk headers and comment rows between them are skipped the same
 * way the selection bar skips them. Returns null when the span holds no diff
 * line: an operator on a bare hunk header has nothing to act on.
 */
export function operatorTarget(
  source: OperatorSource,
  anchor: number,
  cursor: number,
  operator: Operator,
): OperatorTarget | null {
  const lines = lineNumbers(source.rows, anchor, cursor)
  if (lines.length === 0) return null
  const start = Math.min(...lines)
  const end = Math.max(...lines)
  return {
    kind: operator === "delete" ? "comment" : lines.length === 1 ? "line" : "range",
    lines,
    path: source.path,
    start,
    end,
  }
}

function loc(target: OperatorTarget): string {
  const range = target.start === target.end ? String(target.start) : `${target.start}-${target.end}`
  return target.path ? `${target.path}:${range}` : range
}

function quoteLines(quote: string): string[] {
  if (quote.length === 0) return []
  return quote.replace(/\n$/, "").split("\n")
}

/**
 * The text an operator places on the clipboard. `path` names the span, `quote`
 * is the markdown form the export uses, and `patch` is a context-only hunk the
 * viewer can paste back into a diff. `quote` holds the source text of the
 * target lines in render order; the module does not read the file.
 */
export function yankPayload(target: OperatorTarget, quote: string, kind: PayloadKind): string {
  if (kind === "path") return loc(target)
  const lines = quoteLines(quote)
  if (lines.length === 0) return ""
  if (kind === "quote") return lines.map((line) => `> ${line}`).join("\n")
  const name = target.path || "file"
  return [
    `--- a/${name}`,
    `+++ b/${name}`,
    `@@ -${target.start},${lines.length} +${target.start},${lines.length} @@`,
    ...lines.map((line) => ` ${line}`),
  ].join("\n")
}

/**
 * Queued comments whose span overlaps the target. A sent comment is already on
 * its way to the author and a detached one lost its line, so neither is
 * removed by a range delete.
 */
export function deleteCommentsInRange(comments: Comment[], target: OperatorTarget): string[] {
  return comments
    .filter((comment) => {
      if (comment.path !== target.path) return false
      if (comment.status !== "queued") return false
      const start = comment.line
      const end = comment.endLine ?? comment.line
      return start <= target.end && end >= target.start
    })
    .map((comment) => comment.id)
}

export function operatorSummary(operator: Operator, target: OperatorTarget, count?: number): string {
  const where = loc(target)
  if (operator === "yank") {
    return target.lines.length === 1
      ? `yanked ${where}`
      : `yanked ${where} (${target.lines.length} lines)`
  }
  if (operator === "delete") {
    const removed = count ?? target.lines.length
    if (removed === 0) return `no queued comments in ${where}`
    return `deleted ${removed} comment${removed === 1 ? "" : "s"} in ${where}`
  }
  if (operator === "comment") return `comment ${where}`
  return `jumped to ${where}`
}

/**
 * The OSC52 clipboard write, as an escape sequence the terminal consumes. The
 * app writes it to stdout, so no clipboard package or platform binary is
 * needed. tmux and screen need the sequence wrapped in a device-control string
 * or they swallow it. Null means this terminal cannot take the sequence and
 * the caller should fall back to the status line plus `yank.txt`.
 */
export function osc52Sequence(
  text: string,
  env: Record<string, string | undefined>,
  isTTY: boolean,
): string | null {
  if (!isTTY || text.length === 0) return null
  if (env.TERM === "dumb") return null
  const payload = Buffer.from(text, "utf8").toString("base64")
  const sequence = `\u001b]52;c;${payload}\u0007`
  const name = env.TERM ?? ""
  if (env.TMUX || name.startsWith("screen")) return `\u001bPtmux;\u001b${sequence}\u001b\\`
  return sequence
}
