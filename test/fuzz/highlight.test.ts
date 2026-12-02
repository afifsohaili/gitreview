import { describe, test } from "bun:test"
import { generatePair, highlightProblemList, seedFor } from "../../scripts/fuzz"

const SEEDS = Array.from({ length: 30 }, (_value, index) => seedFor(404, index))

function report(target: string, seed: number, before: string, after: string, problems: string[]): void {
  if (problems.length === 0) return
  throw new Error(
    `${target} failed for seed ${seed}\n${problems.map((problem) => `- ${problem}`).join("\n")}\nbefore:\n${before}\nafter:\n${after}`,
  )
}

describe("fuzz: change runs", () => {
  test("runs concatenate to both sides", () => {
    for (const seed of SEEDS) {
      const { before, after } = generatePair(seed)
      const problems = highlightProblemList(before, after).filter((problem) =>
        problem.startsWith("concatenation"),
      )
      report("concatenation", seed, before, after, problems)
    }
  })

  test("runs never overlap and never come back empty", () => {
    for (const seed of SEEDS) {
      const { before, after } = generatePair(seed)
      const problems = highlightProblemList(before, after).filter(
        (problem) => !problem.startsWith("concatenation"),
      )
      report("run shape", seed, before, after, problems)
    }
  })
})
