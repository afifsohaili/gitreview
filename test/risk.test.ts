import { describe, expect, test } from "bun:test"
import {
  expectedTestPaths,
  rankByRisk,
  riskLabel,
  riskScore,
  testGaps,
  type RiskOptions,
} from "../src/review/risk"
import type { DiffFile, DiffLine, FileStatus } from "../src/types"

const add = (text: string, no = 1): DiffLine => ({ kind: "add", text, oldNo: null, newNo: no })
const del = (text: string, no = 1): DiffLine => ({ kind: "del", text, oldNo: no, newNo: null })

type FileInput = {
  path: string
  additions?: number
  deletions?: number
  status?: FileStatus
  binary?: boolean
  add?: string[]
  del?: string[]
}

function file(input: FileInput): DiffFile {
  const added = (input.add ?? []).map((text, index) => add(text, index + 1))
  const removed = (input.del ?? []).map((text, index) => del(text, index + 1))
  return {
    path: input.path,
    oldPath: input.path,
    status: input.status ?? "modified",
    additions: input.additions ?? added.length,
    deletions: input.deletions ?? removed.length,
    binary: input.binary ?? false,
    hunks:
      added.length + removed.length === 0
        ? []
        : [{ header: "@@ -1,1 +1,1 @@", oldStart: 1, newStart: 1, lines: [...removed, ...added] }],
  }
}

const quiet: RiskOptions = { testChanged: true }

function weightOf(reason: string): number {
  return Number(/\+(\d+)$/.exec(reason)?.[1] ?? Number.NaN)
}

function weightsOf(reasons: string[]): number {
  return reasons.reduce((total, reason) => total + weightOf(reason), 0)
}

describe("riskScore changed LOC", () => {
  test("a three-line change scores zero", () => {
    const result = riskScore(file({ path: "src/a.ts", additions: 2, deletions: 1 }), quiet)
    expect(result).toEqual({ score: 0, reasons: [] })
  })

  test("LOC buckets are 9/10, 49/50, 199/200, 499/500, 1999/2000", () => {
    const score = (loc: number) => riskScore(file({ path: "src/a.ts", additions: loc }), quiet).score
    expect(score(9)).toBe(0)
    expect(score(10)).toBe(5)
    expect(score(49)).toBe(5)
    expect(score(50)).toBe(10)
    expect(score(199)).toBe(10)
    expect(score(200)).toBe(15)
    expect(score(499)).toBe(15)
    expect(score(500)).toBe(20)
    expect(score(1999)).toBe(20)
    expect(score(2000)).toBe(25)
  })

  test("the reason names the line count and its weight", () => {
    const result = riskScore(file({ path: "src/a.ts", additions: 70, deletions: 50 }), quiet)
    expect(result.score).toBe(10)
    expect(result.reasons).toEqual(["120 changed lines +10"])
  })

  test("counts additions and deletions together", () => {
    expect(riskScore(file({ path: "src/a.ts", additions: 25, deletions: 25 }), quiet).score).toBe(10)
  })
})

describe("riskScore sensitive paths", () => {
  const table: Array<[string, number]> = [
    ["src/auth/session.ts", 25],
    ["src/payments/stripe.ts", 25],
    ["db/migrations/0001_init.sql", 20],
    ["src/crypto/hmac.ts", 25],
    ["src/config.ts", 15],
    [".github/workflows/ci.yml", 10],
  ]

  test.each(table)("%s scores %d", (path, expected) => {
    const result = riskScore(file({ path }), quiet)
    expect(result.score).toBe(expected)
    expect(result.reasons).toHaveLength(1)
    expect(weightOf(result.reasons[0])).toBe(expected)
  })

  test("a file matching two categories counts only the heavier one", () => {
    const result = riskScore(file({ path: "src/auth/config.ts" }), quiet)
    expect(result.score).toBe(25)
    expect(result.reasons).toEqual(["sensitive path: auth +25"])
  })

  test("an ordinary source path is not sensitive", () => {
    expect(riskScore(file({ path: "src/review/model.ts" }), quiet).score).toBe(0)
  })
})

describe("riskScore status flags", () => {
  test("a deleted file scores 20", () => {
    const result = riskScore(file({ path: "src/legacy.ts", status: "deleted", deletions: 2 }), quiet)
    expect(result.score).toBe(20)
    expect(result.reasons).toEqual(["file deleted +20"])
  })

  test("a binary file scores 15", () => {
    const result = riskScore(file({ path: "assets/logo.png", binary: true }), quiet)
    expect(result.score).toBe(15)
    expect(result.reasons).toEqual(["binary file +15"])
  })

  test("status binary without the flag still scores 15", () => {
    expect(riskScore(file({ path: "assets/logo.png", status: "binary" }), quiet).score).toBe(15)
  })
})

describe("riskScore public API heuristic", () => {
  test("a removed export scores 15 and names the symbol", () => {
    const result = riskScore(file({ path: "src/api.ts", del: ["export function buildIndex() {"] }), quiet)
    expect(result.score).toBe(15)
    expect(result.reasons).toEqual(["export removed: buildIndex +15"])
  })

  test("an added export scores 8 and names the symbol", () => {
    const result = riskScore(file({ path: "src/api.ts", add: ["export const newFlag = true"] }), quiet)
    expect(result.score).toBe(8)
    expect(result.reasons).toEqual(["export added: newFlag +8"])
  })

  test("a changed signature is neither removed nor added", () => {
    const result = riskScore(
      file({
        path: "src/api.ts",
        del: ["export function run() {"],
        add: ["export function run(flag: boolean) {"],
      }),
      quiet,
    )
    expect(result).toEqual({ score: 0, reasons: [] })
  })

  test("braced exports are read by name, including aliases", () => {
    const result = riskScore(file({ path: "src/api.ts", del: ["export { alpha, beta as gamma }"] }), quiet)
    expect(result.reasons).toEqual(["export removed: alpha, gamma +15"])
  })

  test("a rename reports both sides", () => {
    const result = riskScore(
      file({ path: "src/api.ts", del: ["export function oldName() {"], add: ["export function newName() {"] }),
      quiet,
    )
    expect(result.score).toBe(23)
    expect(result.reasons).toEqual(["export removed: oldName +15", "export added: newName +8"])
  })

  test("commonjs exports are read too", () => {
    const result = riskScore(file({ path: "src/api.js", del: ["module.exports.run = run"] }), quiet)
    expect(result.reasons).toEqual(["export removed: run +15"])
  })

  test("at most three names are listed", () => {
    const result = riskScore(
      file({
        path: "src/api.ts",
        del: [
          "export const a = 1",
          "export const b = 1",
          "export const c = 1",
          "export const d = 1",
        ],
      }),
      quiet,
    )
    expect(result.reasons[0]).toContain("a, b, c")
    expect(result.reasons[0]).toContain("+15")
  })
})

describe("riskScore test gap", () => {
  test("a source file with no matching test scores 15", () => {
    const result = riskScore(file({ path: "src/a.ts", additions: 1 }), { diffPaths: ["src/a.ts"] })
    expect(result.score).toBe(15)
    expect(result.reasons).toEqual(["no test change +15"])
  })

  test("a matching test in the diff clears the reason", () => {
    const result = riskScore(file({ path: "src/a.ts", additions: 1 }), {
      diffPaths: ["src/a.ts", "test/a.test.ts"],
    })
    expect(result.score).toBe(0)
    expect(result.reasons).toEqual([])
  })

  test("test files themselves are never asked for a test", () => {
    const result = riskScore(file({ path: "test/a.test.ts", additions: 1 }), { diffPaths: ["test/a.test.ts"] })
    expect(result.reasons).toEqual([])
  })

  test("docs, config and binary files are never asked for a test", () => {
    expect(riskScore(file({ path: "README.md" }), { diffPaths: [] }).score).toBe(0)
    expect(riskScore(file({ path: "package.json" }), { diffPaths: [] }).score).toBe(0)
    expect(riskScore(file({ path: "assets/logo.png", binary: true }), { diffPaths: [] }).score).toBe(15)
  })

  test("without diff paths the gap is unknown and not charged", () => {
    expect(riskScore(file({ path: "src/a.ts", additions: 1 })).score).toBe(0)
  })

  test("testChanged overrides the derived check", () => {
    expect(riskScore(file({ path: "src/a.ts", additions: 1 }), { testChanged: true }).score).toBe(0)
    expect(
      riskScore(file({ path: "src/a.ts", additions: 1 }), {
        testChanged: false,
        diffPaths: ["src/a.ts", "test/a.test.ts"],
      }).score,
    ).toBe(15)
  })
})

describe("riskScore sum and cap", () => {
  test("combined reasons add up", () => {
    const result = riskScore(
      file({
        path: "src/auth/session.ts",
        status: "deleted",
        additions: 120,
        deletions: 80,
        del: ["export function verify() {"],
      }),
      { diffPaths: ["src/auth/session.ts"] },
    )
    expect(result.score).toBe(90)
    expect(weightsOf(result.reasons)).toBe(90)
    expect(result.reasons).toHaveLength(5)
  })

  test("the score is capped at 100 and the reasons keep their weights", () => {
    const result = riskScore(
      file({
        path: "src/auth/keys.ts",
        status: "deleted",
        additions: 2000,
        del: ["export const oldKey = 1"],
        add: ["export const newKey = 2"],
      }),
      { diffPaths: ["src/auth/keys.ts"] },
    )
    expect(weightsOf(result.reasons)).toBe(108)
    expect(result.score).toBe(100)
  })

  test("the same input always returns the same result", () => {
    const input = file({ path: "src/auth/session.ts", additions: 30, del: ["export const token = 1"] })
    const first = riskScore(input, { diffPaths: ["src/auth/session.ts"] })
    const second = riskScore(input, { diffPaths: ["src/auth/session.ts"] })
    expect(second).toEqual(first)
  })
})

describe("riskLabel", () => {
  test("boundaries are 25, 50 and 75", () => {
    expect(riskLabel(0)).toBe("low")
    expect(riskLabel(24)).toBe("low")
    expect(riskLabel(25)).toBe("medium")
    expect(riskLabel(49)).toBe("medium")
    expect(riskLabel(50)).toBe("high")
    expect(riskLabel(74)).toBe("high")
    expect(riskLabel(75)).toBe("critical")
    expect(riskLabel(100)).toBe("critical")
  })

  test("negative and non-finite scores are low", () => {
    expect(riskLabel(-10)).toBe("low")
    expect(riskLabel(Number.NaN)).toBe("low")
  })
})

describe("expectedTestPaths", () => {
  test("maps src/x.ts to test/x.test.ts first", () => {
    expect(expectedTestPaths("src/x.ts")[0]).toBe("test/x.test.ts")
  })

  test("mirrors nested directories", () => {
    expect(expectedTestPaths("src/x/y.ts")[0]).toBe("test/x/y.test.ts")
  })

  test("offers __tests__ and sibling candidates", () => {
    const paths = expectedTestPaths("src/x/y.ts")
    expect(paths).toContain("src/x/y.test.ts")
    expect(paths).toContain("src/x/__tests__/y.test.ts")
  })

  test("maps Go files to _test.go", () => {
    expect(expectedTestPaths("pkg/foo/bar.go")).toEqual(["pkg/foo/bar_test.go"])
  })

  test("maps Python files to test_", () => {
    expect(expectedTestPaths("pkg/x.py")[0]).toBe("pkg/test_x.py")
    expect(expectedTestPaths("pkg/x.py")).toContain("tests/test_x.py")
  })

  test("has no candidates for docs and config", () => {
    expect(expectedTestPaths("README.md")).toEqual([])
    expect(expectedTestPaths("package.json")).toEqual([])
  })
})

describe("testGaps", () => {
  const sources = (gaps: Array<{ source: string }>) => gaps.map((gap) => gap.source)

  test("an empty diff has no gaps", () => {
    expect(testGaps([])).toEqual([])
  })

  test("names the mirror test for a flat TS source", () => {
    const gaps = testGaps([file({ path: "src/x.ts" })])
    expect(gaps).toHaveLength(1)
    expect(gaps[0].source).toBe("src/x.ts")
    expect(gaps[0].expectedTests[0]).toBe("test/x.test.ts")
  })

  test("names the nested mirror test", () => {
    const gaps = testGaps([file({ path: "src/x/y.ts" })])
    expect(gaps[0].expectedTests[0]).toBe("test/x/y.test.ts")
  })

  test("is quiet when the mirror test changed", () => {
    expect(testGaps([file({ path: "src/x/y.ts" }), file({ path: "test/x/y.test.ts" })])).toEqual([])
  })

  test("is quiet when a sibling .test file changed", () => {
    expect(testGaps([file({ path: "src/x/y.ts" }), file({ path: "src/x/y.test.ts" })])).toEqual([])
  })

  test("is quiet when an __tests__ file changed", () => {
    expect(testGaps([file({ path: "src/x/y.ts" }), file({ path: "src/x/__tests__/y.test.ts" })])).toEqual([])
  })

  test("handles Go", () => {
    expect(sources(testGaps([file({ path: "pkg/foo/bar.go" })]))).toEqual(["pkg/foo/bar.go"])
    expect(testGaps([file({ path: "pkg/foo/bar.go" }), file({ path: "pkg/foo/bar_test.go" })])).toEqual([])
  })

  test("handles Python", () => {
    expect(testGaps([file({ path: "pkg/x.py" })])[0].expectedTests[0]).toBe("pkg/test_x.py")
    expect(testGaps([file({ path: "pkg/x.py" }), file({ path: "pkg/test_x.py" })])).toEqual([])
    expect(testGaps([file({ path: "pkg/x.py" }), file({ path: "tests/test_x.py" })])).toEqual([])
  })

  test("skips test files", () => {
    const files = [
      file({ path: "test/a.test.ts" }),
      file({ path: "src/x/__tests__/y.ts" }),
      file({ path: "pkg/bar_test.go" }),
      file({ path: "test_x.py" }),
    ]
    expect(testGaps(files)).toEqual([])
  })

  test("skips docs, config and binaries", () => {
    const files = [
      file({ path: "README.md" }),
      file({ path: "docs/guide.md" }),
      file({ path: "package.json" }),
      file({ path: "tsconfig.json" }),
      file({ path: ".github/workflows/ci.yml" }),
      file({ path: "assets/logo.png", binary: true }),
      file({ path: "src/bytes.ts", binary: true }),
    ]
    expect(testGaps(files)).toEqual([])
  })

  test("a deleted source still expects its test removed", () => {
    expect(sources(testGaps([file({ path: "src/gone.ts", status: "deleted" })]))).toEqual(["src/gone.ts"])
  })

  test("keeps input order across several gaps", () => {
    const files = [file({ path: "src/b.ts" }), file({ path: "src/a.py" }), file({ path: "pkg/c.go" })]
    expect(sources(testGaps(files))).toEqual(["src/b.ts", "src/a.py", "pkg/c.go"])
  })
})

describe("rankByRisk", () => {
  test("highest score first", () => {
    const files = [
      file({ path: "src/typo.ts", additions: 1 }),
      file({ path: "src/auth/session.ts", additions: 300 }),
      file({ path: "src/model.ts", additions: 80 }),
    ]
    const ranked = rankByRisk(files)
    expect(ranked.map((item) => item.path)).toEqual(["src/auth/session.ts", "src/model.ts", "src/typo.ts"])
  })

  test("ties keep input order", () => {
    const files = [
      file({ path: "src/a.ts", additions: 10 }),
      file({ path: "src/b.ts", additions: 10 }),
      file({ path: "src/c.ts", additions: 10 }),
    ]
    expect(rankByRisk(files).map((item) => item.path)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"])
  })

  test("returns a new array and leaves the input untouched", () => {
    const files = [file({ path: "src/a.ts", additions: 1 }), file({ path: "src/b.ts", additions: 300 })]
    const ranked = rankByRisk(files)
    expect(ranked).not.toBe(files)
    expect(files.map((item) => item.path)).toEqual(["src/a.ts", "src/b.ts"])
  })

  test("uses the whole diff to decide test gaps", () => {
    const files = [
      file({ path: "src/covered.ts", additions: 10 }),
      file({ path: "src/uncovered.ts", additions: 10 }),
      file({ path: "test/covered.test.ts", additions: 1 }),
    ]
    expect(rankByRisk(files).map((item) => item.path)).toEqual([
      "src/uncovered.ts",
      "src/covered.ts",
      "test/covered.test.ts",
    ])
  })
})
