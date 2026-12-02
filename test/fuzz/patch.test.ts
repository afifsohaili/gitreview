import { describe, test } from "bun:test"
import {
  generatePatch,
  patchCountProblems,
  patchNumberProblems,
  patchParseProblems,
  patchRoundTripProblems,
  seedFor,
} from "../../scripts/fuzz"

const SEEDS = Array.from({ length: 40 }, (_value, index) => seedFor(101, index))

function report(target: string, seed: number, input: string, problems: string[]): void {
  if (problems.length === 0) return
  throw new Error(
    `${target} failed for seed ${seed}\n${problems.map((problem) => `- ${problem}`).join("\n")}\ninput:\n${input}`,
  )
}

describe("fuzz: parsePatch", () => {
  test("never throws on any generated patch", () => {
    for (const seed of SEEDS) {
      const generated = generatePatch(seed)
      report("parsePatch", seed, generated.patch, patchParseProblems(generated))
    }
  })

  test("line numbers are monotonic and start at the hunk header", () => {
    for (const seed of SEEDS) {
      const generated = generatePatch(seed)
      report("line numbers", seed, generated.patch, patchNumberProblems(generated))
    }
  })

  test("additions, deletions and hunk counts match the lines", () => {
    for (const seed of SEEDS) {
      const generated = generatePatch(seed)
      report("counts", seed, generated.patch, patchCountProblems(generated))
    }
  })

  test("a re-serialized patch re-parses to the same shape", () => {
    for (const seed of SEEDS) {
      const generated = generatePatch(seed)
      report("round trip", seed, generated.patch, patchRoundTripProblems(generated))
    }
  })
})
