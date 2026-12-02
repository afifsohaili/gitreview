import type { DiffFile, DiffLine } from "./types"

export type Run = { text: string; changed: boolean }

export type MovedLine = { path: string; line: number; otherPath: string; otherLine: number }

export type MovedLinesOptions = { crossFile?: boolean }

export type HunkContext = {
  functionName: string | null
  contextBefore: string[]
  contextAfter: string[]
}

export const CHAR_DIFF_CAP = 2_000
const CHAR_DIFF_CELLS = 1_000_000

const TOKEN = /\s+|[^\s]+/g

function tokens(value: string): string[] {
  return value.match(TOKEN) ?? []
}

function pushRun(runs: Run[], text: string, changed: boolean): void {
  if (!text) return
  const last = runs[runs.length - 1]
  if (last && last.changed === changed) last.text += text
  else runs.push({ text, changed })
}

/**
 * Word-level runs for a removed/added pair: the shared head and tail stay plain,
 * everything between them is the change. Char ranges would jitter inside
 * identifiers, so the unit is a word or a whitespace run.
 */
export function changeRuns(before: string, after: string): [Run[], Run[]] {
  if (!before && !after) return [[], []]

  const a = tokens(before)
  const b = tokens(after)

  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++

  let tail = 0
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++
  }

  const build = (list: string[]): Run[] => {
    const runs: Run[] = []
    const push = (text: string, changed: boolean) => {
      if (!text) return
      const last = runs[runs.length - 1]
      if (last && last.changed === changed) last.text += text
      else runs.push({ text, changed })
    }
    for (let i = 0; i < list.length; i++) push(list[i], i >= head && i < list.length - tail)
    return runs
  }

  return [build(a), build(b)]
}

function diffMiddle(left: string[], right: string[], before: Run[], after: Run[]): void {
  const rows = left.length
  const columns = right.length
  const width = columns + 1
  const table = new Uint32Array((rows + 1) * width)

  for (let row = rows - 1; row >= 0; row--) {
    for (let column = columns - 1; column >= 0; column--) {
      table[row * width + column] =
        left[row] === right[column]
          ? table[(row + 1) * width + column + 1] + 1
          : Math.max(table[(row + 1) * width + column], table[row * width + column + 1])
    }
  }

  let row = 0
  let column = 0
  while (row < rows && column < columns) {
    if (left[row] === right[column]) {
      pushRun(before, left[row], false)
      pushRun(after, right[column], false)
      row++
      column++
      continue
    }
    if (table[(row + 1) * width + column] >= table[row * width + column + 1]) {
      pushRun(before, left[row], true)
      row++
    } else {
      pushRun(after, right[column], true)
      column++
    }
  }
  while (row < rows) {
    pushRun(before, left[row], true)
    row++
  }
  while (column < columns) {
    pushRun(after, right[column], true)
    column++
  }
}

/**
 * Character-level runs for a removed/added pair. The shared prefix and suffix
 * stay plain and the middle is diffed by code point, so a surrogate pair is
 * never split. Pairs longer than `CHAR_DIFF_CAP`, or whose middle needs more
 * than `CHAR_DIFF_CELLS` table cells, mark the middle changed without diffing:
 * the result still concatenates back to both inputs.
 */
export function charRuns(before: string, after: string): [Run[], Run[]] {
  if (!before && !after) return [[], []]

  const left = Array.from(before)
  const right = Array.from(after)
  const limit = Math.min(left.length, right.length)

  let prefix = 0
  while (prefix < limit && left[prefix] === right[prefix]) prefix++

  let suffix = 0
  while (
    suffix < limit - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) {
    suffix++
  }

  const beforeRuns: Run[] = []
  const afterRuns: Run[] = []
  pushRun(beforeRuns, left.slice(0, prefix).join(""), false)
  pushRun(afterRuns, right.slice(0, prefix).join(""), false)

  const beforeMiddle = left.slice(prefix, left.length - suffix)
  const afterMiddle = right.slice(prefix, right.length - suffix)
  const overCap =
    left.length > CHAR_DIFF_CAP ||
    right.length > CHAR_DIFF_CAP ||
    beforeMiddle.length * afterMiddle.length > CHAR_DIFF_CELLS

  if (overCap) {
    pushRun(beforeRuns, beforeMiddle.join(""), true)
    pushRun(afterRuns, afterMiddle.join(""), true)
  } else {
    diffMiddle(beforeMiddle, afterMiddle, beforeRuns, afterRuns)
  }

  pushRun(beforeRuns, left.slice(left.length - suffix).join(""), false)
  pushRun(afterRuns, right.slice(right.length - suffix).join(""), false)

  return [beforeRuns, afterRuns]
}

function moveKey(text: string): string | null {
  const trimmed = text.trim()
  return trimmed.length > 0 ? trimmed : null
}

function deletedLines(file: DiffFile, into: Map<string, { path: string; line: number }[]>): void {
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind !== "del" || line.oldNo === null) continue
      const key = moveKey(line.text)
      if (!key) continue
      const bucket = into.get(key)
      const entry = { path: file.path, line: line.oldNo }
      if (bucket) bucket.push(entry)
      else into.set(key, [entry])
    }
  }
}

/**
 * Added lines whose text also appears as a deleted line: the same file by
 * default, any file with `crossFile`. Whitespace-only lines never match, so
 * re-adding a blank line is not reported as a move. Each deleted line pairs
 * with at most one added line.
 */
export function movedLines(files: DiffFile[], options: MovedLinesOptions = {}): MovedLine[] {
  const shared = new Map<string, { path: string; line: number }[]>()
  if (options.crossFile) {
    for (const file of files) deletedLines(file, shared)
  }

  const moves: MovedLine[] = []
  for (const file of files) {
    const local = new Map<string, { path: string; line: number }[]>()
    if (!options.crossFile) deletedLines(file, local)
    const pool = options.crossFile ? shared : local

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add" || line.newNo === null) continue
        const key = moveKey(line.text)
        if (!key) continue
        const match = pool.get(key)?.shift()
        if (!match) continue
        moves.push({
          path: file.path,
          line: line.newNo,
          otherPath: match.path,
          otherLine: match.line,
        })
      }
    }
  }
  return moves
}

/**
 * Function name from a `@@ ... @@ name` header, plus the context lines directly
 * before the first change and directly after the last one. Both lists stop at
 * the hunk edge, so context is never borrowed from a neighbouring hunk.
 */
export function hunkContext(header: string, lines: DiffLine[]): HunkContext {
  const open = header.indexOf("@@")
  const close = open === -1 ? -1 : header.indexOf("@@", open + 2)
  const name = close === -1 ? "" : header.slice(close + 2).trim()

  let firstChange = -1
  let lastChange = -1
  for (let index = 0; index < lines.length; index++) {
    if (lines[index].kind === "context") continue
    if (firstChange === -1) firstChange = index
    lastChange = index
  }

  const contextBefore: string[] = []
  const contextAfter: string[] = []
  if (firstChange !== -1) {
    for (let index = firstChange - 1; index >= 0 && lines[index].kind === "context"; index--) {
      contextBefore.unshift(lines[index].text)
    }
    for (
      let index = lastChange + 1;
      index < lines.length && lines[index].kind === "context";
      index++
    ) {
      contextAfter.push(lines[index].text)
    }
  }

  return { functionName: name.length > 0 ? name : null, contextBefore, contextAfter }
}

