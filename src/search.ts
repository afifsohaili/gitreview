import { isCaseSensitive } from "./fuzzy"
import { numberOf, sideOf } from "./review/model"
import type { DiffFile, Side } from "./types"

export type SearchMatch = {
  path: string
  side: Side
  line: number
  text: string
  start: number
  end: number
}

export type SearchOptions = {
  regex?: boolean
  caseSensitive?: boolean
  maxMatches?: number
  maxFileBytes?: number
}

export type SearchSuccess = {
  ok: true
  matches: SearchMatch[]
  truncated: boolean
  skippedFiles: number
}

export type SearchFailure = {
  ok: false
  kind: "invalid-regex"
  query: string
  message: string
}

export type SearchOutcome = SearchSuccess | SearchFailure

export const MATCH_LIMIT = 10_000
export const FILE_BYTE_LIMIT = 2_000_000

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g

function escapeLiteral(source: string): string {
  return source.replace(REGEX_SPECIAL, "\\$&")
}

function fileBytes(file: DiffFile): number {
  let bytes = 0
  for (const hunk of file.hunks) for (const line of hunk.lines) bytes += line.text.length
  return bytes
}

/**
 * Search every diff line, literal or regex. Smart case: a lowercase query
 * ignores case, one uppercase letter makes it exact. Matches come back in file
 * order, then line order.
 */
export function findMatches(files: DiffFile[], query: string, options: SearchOptions = {}): SearchOutcome {
  if (!query || !query.trim()) {
    return { ok: true, matches: [], truncated: false, skippedFiles: 0 }
  }

  const caseSensitive = options.caseSensitive ?? isCaseSensitive(query)
  const source = options.regex ? query : escapeLiteral(query)
  let pattern: RegExp
  try {
    pattern = new RegExp(source, caseSensitive ? "g" : "gi")
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      kind: "invalid-regex",
      query,
      message: `findMatches: invalid regex ${JSON.stringify(query)}: ${reason}. Escape metacharacters or turn off regex mode.`,
    }
  }

  const maxMatches = options.maxMatches ?? MATCH_LIMIT
  const maxFileBytes = options.maxFileBytes ?? FILE_BYTE_LIMIT
  const matches: SearchMatch[] = []
  let truncated = false
  let skippedFiles = 0

  scan: for (const file of files) {
    if (file.binary) continue
    if (fileBytes(file) > maxFileBytes) {
      skippedFiles += 1
      continue
    }

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        for (const found of line.text.matchAll(pattern)) {
          if (found[0].length === 0) continue
          matches.push({
            path: file.path,
            side: sideOf(line),
            line: numberOf(line),
            text: line.text,
            start: found.index ?? 0,
            end: (found.index ?? 0) + found[0].length,
          })
          if (matches.length > maxMatches) {
            matches.pop()
            truncated = true
            break scan
          }
        }
      }
    }
  }

  return { ok: true, matches, truncated, skippedFiles }
}

function sameMatch(first: SearchMatch, second: SearchMatch): boolean {
  return (
    first.path === second.path &&
    first.side === second.side &&
    first.line === second.line &&
    first.start === second.start &&
    first.end === second.end
  )
}

/** Step through matches, wrapping at both ends. */
export function nextMatch(
  matches: SearchMatch[],
  current: SearchMatch | null,
  direction: 1 | -1 = 1,
): SearchMatch | null {
  if (matches.length === 0) return null
  const index = current ? matches.findIndex((match) => sameMatch(match, current)) : -1
  if (index === -1) return direction === 1 ? matches[0] : matches[matches.length - 1]
  return matches[(index + direction + matches.length) % matches.length]
}

export type HighlightRun = { text: string; match: boolean }

/** Split a line into plain and matched runs for the renderer. */
export function highlightMatches(text: string, match: Pick<SearchMatch, "start" | "end"> | null): HighlightRun[] {
  if (!match) return [{ text, match: false }]
  const start = Math.max(0, Math.min(match.start, text.length))
  const end = Math.max(start, Math.min(match.end, text.length))
  if (start === end) return [{ text, match: false }]

  const runs: HighlightRun[] = []
  if (start > 0) runs.push({ text: text.slice(0, start), match: false })
  runs.push({ text: text.slice(start, end), match: true })
  if (end < text.length) runs.push({ text: text.slice(end), match: false })
  return runs
}
