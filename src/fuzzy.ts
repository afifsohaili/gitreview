export type FuzzyMatch = { score: number; indices: number[] }

const BOUNDARY = /[/._-]/
const NEGATIVE = -1_000_000
const MAX_SCAN = 160
const BASENAME_CHAR = 2
const BASENAME_HEAD = 8
const CACHE_QUERIES = 16
const CACHE_ROWS = 4000

/** Lowercase queries match loosely; one uppercase letter turns matching exact. */
export function isCaseSensitive(query: string): boolean {
  return /[A-Z]/.test(query)
}

function basenameStart(path: string): number {
  return path.lastIndexOf("/") + 1
}

function bonusAt(target: string, needle: string, index: number, base: number, exactCase: boolean): number {
  let score = 1
  if (exactCase && target[index] === needle[index]) score += 1
  if (index === 0 || BOUNDARY.test(target[index - 1] ?? "")) score += 6
  if (index >= base) score += BASENAME_CHAR
  return score
}

/**
 * Best-scoring subsequence, not the first one found. A greedy scan matches the
 * `b` inside `lib/b.ts` and loses the word boundary, which is exactly the file
 * the picker should rank first, so the positions are chosen by dynamic
 * programming and scored the way a file picker wants: word boundaries, runs of
 * consecutive characters, short gaps, and characters inside the basename.
 */
function scorePath(needle: string, target: string, haystack: string, base: number, exactCase: boolean): FuzzyMatch | null {
  const rows = needle.length
  const columns = Math.min(haystack.length, MAX_SCAN)
  if (rows === 0) return { score: 0, indices: [] }
  if (rows > columns) return null

  const score = Array.from({ length: rows }, () => new Float64Array(columns).fill(NEGATIVE))
  const parent = Array.from({ length: rows }, () => new Int32Array(columns).fill(-1))

  for (let column = 0; column < columns; column++) {
    if (haystack[column] !== needle[0]) continue
    score[0][column] = bonusAt(target, needle, column, base, exactCase)
    if (column >= base) score[0][column] += BASENAME_HEAD
  }

  for (let row = 1; row < rows; row++) {
    for (let column = row; column < columns; column++) {
      if (haystack[column] !== needle[row]) continue
      let best = NEGATIVE
      let bestFrom = -1
      for (let previous = row - 1; previous < column; previous++) {
        const before = score[row - 1][previous]
        if (before <= NEGATIVE / 2) continue
        const gap = column - previous - 1
        const step = gap === 0 ? 8 : -Math.min(6, gap)
        const candidate = before + step
        if (candidate > best) {
          best = candidate
          bestFrom = previous
        }
      }
      if (bestFrom === -1) continue
      score[row][column] = best + bonusAt(target, needle, column, base, exactCase)
      parent[row][column] = bestFrom
    }
  }

  let last = -1
  let best = NEGATIVE
  for (let column = 0; column < columns; column++) {
    if (score[rows - 1][column] > best) {
      best = score[rows - 1][column]
      last = column
    }
  }
  if (last === -1) return null

  const indices = new Array<number>(rows)
  indices[rows - 1] = last
  for (let row = rows - 1; row > 0; row--) indices[row - 1] = parent[row][indices[row]]
  return { score: best, indices }
}

export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  if (!query) return { score: 0, indices: [] }
  const exactCase = isCaseSensitive(query)
  const needle = exactCase ? query : query.toLowerCase()
  const haystack = exactCase ? target : target.toLowerCase()
  return scorePath(needle, target, haystack, basenameStart(target), exactCase)
}

export type RankedFile = { path: string; score: number; indices: number[] }

/**
 * Prepared paths so a keystroke does not lowercase or rescan the same path
 * again. `cache` keeps the last sorted results, which makes backspacing through
 * a query instant.
 */
export type FuzzyIndex = {
  readonly paths: readonly string[]
  readonly lower: readonly string[]
  readonly base: readonly number[]
  readonly cache: Map<string, RankedFile[]>
  readonly candidates: Map<string, number[]>
  scored: number
}

export function buildIndex(paths: readonly string[]): FuzzyIndex {
  const lower: string[] = new Array(paths.length)
  const base: number[] = new Array(paths.length)
  for (let index = 0; index < paths.length; index++) {
    lower[index] = paths[index].slice(0, MAX_SCAN).toLowerCase()
    base[index] = basenameStart(paths[index])
  }
  return { paths, lower, base, cache: new Map(), candidates: new Map(), scored: 0 }
}

function compareRanked(first: RankedFile, second: RankedFile): number {
  if (second.score !== first.score) return second.score - first.score
  if (first.path.length !== second.path.length) return first.path.length - second.path.length
  return first.path < second.path ? -1 : first.path > second.path ? 1 : 0
}

function remember(index: FuzzyIndex, query: string, ranked: RankedFile[], positions: number[]): void {
  if (ranked.length > CACHE_ROWS) return
  index.cache.set(query, ranked)
  index.candidates.set(query, positions)
  while (index.cache.size > CACHE_QUERIES) {
    const oldest = index.cache.keys().next().value
    if (oldest === undefined) break
    index.cache.delete(oldest)
    index.candidates.delete(oldest)
  }
}

/** A path that misses a query prefix cannot match the longer query. */
function candidatesFor(index: FuzzyIndex, query: string): number[] | null {
  let best: number[] | null = null
  let bestLength = 0
  for (const [key, positions] of index.candidates) {
    if (key.length > bestLength && query.startsWith(key)) {
      best = positions
      bestLength = key.length
    }
  }
  return best
}

/** Rank prepared paths for a query, best first. An empty query keeps the given order. */
export function rankIndex(index: FuzzyIndex, query: string, limit = 50): RankedFile[] {
  const needle = query.trim()
  if (!needle) {
    const head = index.paths.slice(0, limit)
    return head.map((path) => ({ path, score: 0, indices: [] }))
  }

  const cached = index.cache.get(needle)
  if (cached) return cached.slice(0, limit)

  const exactCase = isCaseSensitive(needle)
  const folded = exactCase ? needle : needle.toLowerCase()
  const pool = candidatesFor(index, needle)
  const ranked: RankedFile[] = []
  const positions: number[] = []

  const poolLength = pool ? pool.length : index.paths.length
  for (let offset = 0; offset < poolLength; offset++) {
    const position = pool ? pool[offset] : offset
    const path = index.paths[position]
    const haystack = exactCase ? path : index.lower[position]
    const match = scorePath(folded, path, haystack, index.base[position], exactCase)
    if (!match) continue
    ranked.push({ path, score: match.score, indices: match.indices })
    positions.push(position)
  }
  index.scored += poolLength

  ranked.sort(compareRanked)
  remember(index, needle, ranked, positions)
  return ranked.slice(0, limit)
}

/** Rank paths for a query, best first. An empty query keeps the given order. */
export function rankFiles(query: string, paths: string[], limit = 50): RankedFile[] {
  return rankIndex(buildIndex(paths), query, limit)
}
