export type FuzzyMatch = { score: number; indices: number[] }

const BOUNDARY = /[/._-]/
const NEGATIVE = -1_000_000

function bonusAt(target: string, query: string, index: number): number {
  let score = 1
  if (target[index] === query[index]) score += 1
  if (index === 0 || BOUNDARY.test(target[index - 1] ?? "")) score += 6
  return score
}

/**
 * Best-scoring subsequence, not the first one found. A greedy scan matches the
 * `b` inside `lib/b.ts` and loses the word boundary, which is exactly the file
 * the picker should rank first, so the positions are chosen by dynamic
 * programming and scored the way a file picker wants: word boundaries, runs of
 * consecutive characters, short gaps.
 */
export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  if (!query) return { score: 0, indices: [] }
  if (query.length > target.length) return null

  const needle = query.toLowerCase()
  const haystack = target.toLowerCase().slice(0, 160)
  const rows = needle.length
  const columns = haystack.length

  const score = Array.from({ length: rows }, () => new Float64Array(columns).fill(NEGATIVE))
  const parent = Array.from({ length: rows }, () => new Int32Array(columns).fill(-1))

  for (let column = 0; column < columns; column++) {
    if (haystack[column] !== needle[0]) continue
    score[0][column] = bonusAt(target, query.toLowerCase(), column)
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
      score[row][column] = best + bonusAt(target, query.toLowerCase(), column)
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

export type RankedFile = { path: string; score: number; indices: number[] }

/** Rank paths for a query, best first. An empty query keeps the given order. */
export function rankFiles(query: string, paths: string[], limit = 50): RankedFile[] {
  if (!query.trim()) {
    return paths.slice(0, limit).map((path) => ({ path, score: 0, indices: [] }))
  }

  const ranked: RankedFile[] = []
  for (const path of paths) {
    const match = fuzzyMatch(query.trim(), path)
    if (match) ranked.push({ path, score: match.score, indices: match.indices })
  }

  ranked.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
  return ranked.slice(0, limit)
}
