import type { FoldedRow, FoldRow, Row } from "../review/model"

export type FoldMode = "open" | "close" | "toggle"
export type FoldIntent = "fold" | "folds" | "directory"

/**
 * What `zo`/`zc`/`za` should do for the row under the cursor. A fold row only
 * exists while it is collapsed, so `za` on one opens it. `zc` clears every
 * expanded fold in the file and only falls back to the directory when the file
 * has none. `zo` stays the directory-open key.
 */
export function foldIntent(mode: FoldMode, onFold: boolean, expandedCount: number): FoldIntent {
  if (mode === "toggle" && onFold) return "fold"
  if (mode === "close" && expandedCount > 0) return "folds"
  return "directory"
}

function sameRow(left: Row, right: Row): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === "line" && right.kind === "line") return left.line === right.line
  if (left.kind === "comment" && right.kind === "comment") return left.comment === right.comment
  return left.kind === "hunk" && right.kind === "hunk"
}

/**
 * The collapsed fold that hides `plain[target]`. `rows` is the folded list for
 * the same file; walking both maps a hidden line back to the fold row that
 * swallowed it. A search hit on a hidden line uses this to open only that fold.
 */
export function foldHidingRow(
  rows: readonly FoldedRow[],
  plain: readonly Row[],
  target: number,
): FoldRow | null {
  if (target < 0 || target >= plain.length) return null
  let at = 0
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    if (row.kind !== "fold") {
      at++
      continue
    }
    let after: Row | undefined
    for (let skip = index + 1; skip < rows.length; skip++) {
      const candidate = rows[skip]
      if (candidate.kind === "fold") continue
      after = candidate
      break
    }
    while (at < plain.length) {
      if (at === target) return row
      if (after && sameRow(after, plain[at])) break
      at++
    }
  }
  return null
}
