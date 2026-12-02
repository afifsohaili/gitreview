import { describe, test } from "bun:test"
import { generateCode, seedFor, syntaxProblemList } from "../../scripts/fuzz"

const SEEDS = Array.from({ length: 30 }, (_value, index) => seedFor(303, index))

function report(target: string, seed: number, language: string, code: string, problems: string[]): void {
  if (problems.length === 0) return
  throw new Error(
    `${target} failed for seed ${seed} (${language})\n${problems.map((problem) => `- ${problem}`).join("\n")}\ninput:\n${code}`,
  )
}

describe("fuzz: syntax tokenizer", () => {
  test("concatenating tokens equals the input", () => {
    for (const seed of SEEDS) {
      const { code, language } = generateCode(seed)
      const problems = syntaxProblemList(code, language).filter((problem) =>
        problem.startsWith("concatenation"),
      )
      report("concatenation", seed, language, code, problems)
    }
  })

  test("tokens are contiguous, ordered, in range and never empty", () => {
    for (const seed of SEEDS) {
      const { code, language } = generateCode(seed)
      const problems = syntaxProblemList(code, language).filter(
        (problem) => !problem.startsWith("concatenation"),
      )
      report("token shape", seed, language, code, problems)
    }
  })
})
