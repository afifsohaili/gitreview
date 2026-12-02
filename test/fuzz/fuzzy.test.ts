import { describe, test } from "bun:test"
import { buildIndex, rankFiles, rankIndex } from "../../src/fuzzy"
import { generateFuzzyCase, fuzzyMatchProblems, fuzzyRankProblems, seedFor } from "../../scripts/fuzz"

const SEEDS = Array.from({ length: 30 }, (_value, index) => seedFor(202, index))

function report(target: string, seed: number, problems: string[]): void {
  if (problems.length === 0) return
  throw new Error(
    `${target} failed for seed ${seed}\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
  )
}

describe("fuzz: fuzzy matcher", () => {
  test("indices ascend, stay in range, and spell the query", () => {
    for (const seed of SEEDS) {
      const { queries, paths } = generateFuzzyCase(seed)
      for (const query of queries) report("fuzzyMatch", seed, fuzzyMatchProblems(query, paths))
    }
  })

  test("score is finite and ranking is deterministic", () => {
    for (const seed of SEEDS) {
      const { queries, paths } = generateFuzzyCase(seed)
      report("rankFiles", seed, fuzzyRankProblems(queries, paths))
    }
  })

  test("an empty query keeps the given order", () => {
    for (const seed of SEEDS) {
      const { paths } = generateFuzzyCase(seed)
      const limit = 7
      const ranked = rankFiles("", paths, limit)
      const expected = paths.slice(0, limit)
      if (ranked.map((entry) => entry.path).join("\u0000") !== expected.join("\u0000")) {
        throw new Error(`empty query reordered paths for seed ${seed}`)
      }
      const viaIndex = rankIndex(buildIndex(paths), "  ", limit)
      if (viaIndex.map((entry) => entry.path).join("\u0000") !== expected.join("\u0000")) {
        throw new Error(`blank query reordered paths for seed ${seed}`)
      }
    }
  })
})
